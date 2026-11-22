/* 最後更新：2026-11-03（讀取條、站內預覽、上一層）。權限只採用檔案後端驗證結果；不讀 svcWhoami 快取判角色。 */
(function () {
  'use strict';
  var FOLDER = 'application/vnd.google-apps.folder';
  function formatBytes(n) {
    n = Number(n); if (!Number.isFinite(n) || n < 0) return '';
    if (n < 1024) return n + ' B';
    var unit = Math.min(3, Math.floor(Math.log(n) / Math.log(1024)));
    return (n / Math.pow(1024, unit)).toFixed(unit > 1 ? 1 : 0) + ' ' + ['B', 'KB', 'MB', 'GB'][unit];
  }
  function chunkRange(offset, total, limit) {
    if (![offset, total, limit].every(Number.isSafeInteger) || offset < 0 || total <= offset || limit <= 0) throw new Error('上傳進度不正確。');
    var end = Math.min(total, offset + limit);
    return { start: offset, end: end, header: 'bytes ' + offset + '-' + (end - 1) + '/' + total };
  }
  function apiBase(raw) {
    try {
      var url = new URL(raw);
      var local = /^(localhost|127\.0\.0\.1)$/.test(url.hostname);
      if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) return '';
      return url.href.replace(/\/$/, '');
    } catch (e) { return ''; }
  }
  function canPreview(mimeType) {
    return ['application/pdf', 'image/jpeg', 'image/png', 'image/gif', 'image/webp'].indexOf(mimeType) !== -1;
  }
  function folderLink(href, id) {
    var url = new URL('files.html', href);
    if (!/^https?:$/.test(url.protocol) || !/^[A-Za-z0-9_!-]{10,200}$/.test(id)) throw new Error('資料夾連結不正確。');
    url.search = ''; url.hash = 'folder=' + encodeURIComponent(id);
    return url.href;
  }
  // 依 Drive 回傳的 mimeType 判斷類型；mimeType 籠統（如 octet-stream）時再看副檔名。
  function fileKind(file) {
    var mime = String(file && file.mimeType || '').toLowerCase();
    var ext = (String(file && file.name || '').toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || '';
    if (mime === 'application/vnd.google-apps.folder') return 'folder';
    if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
    if (/wordprocessing|msword|google-apps\.document|opendocument\.text/.test(mime) || /^(docx?|odt|pages|rtf)$/.test(ext)) return 'word';
    if (/presentation|powerpoint/.test(mime) || /^(pptx?|ppsx?|key|odp)$/.test(ext)) return 'ppt';
    if (/spreadsheet|ms-excel/.test(mime) || /^(xlsx?|csv|numbers|ods)$/.test(ext)) return 'excel';
    if (mime.indexOf('video/') === 0 || /^(mp4|mov|m4v|avi|mkv|webm|wmv)$/.test(ext)) return 'video';
    if (mime.indexOf('image/') === 0 || /^(jpe?g|png|gif|webp|heic|svg)$/.test(ext)) return 'image';
    if (mime.indexOf('audio/') === 0 || /^(mp3|m4a|wav|aac|flac)$/.test(ext)) return 'audio';
    if (/zip|rar|7z|compressed/.test(mime) || /^(zip|rar|7z)$/.test(ext)) return 'zip';
    return 'other';
  }
  if (typeof module === 'object' && module.exports) module.exports = { formatBytes: formatBytes, chunkRange: chunkRange, apiBase: apiBase, folderLink: folderLink, canPreview: canPreview, fileKind: fileKind };
  if (typeof document === 'undefined') return;

  var $ = function (id) { return document.getElementById(id); };
  var preview = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).get('preview') === '1';
  var base = apiBase((window.MinistryFilesConfig || {}).apiBase || '');
  var me, currentId, items = [], nextPage = '', rootFolders = [], requestVersion = 0, busy = false, uploadJobs = [], toastTimer, manageAction;
  var previewFolders = ['小幼苗製作 SOP', '兒童歡慶教案', '主日活動照片與影片', '老師教育訓練', '教會主要活動教案', '季會議', '注音字型'];
  var sampleFolders = previewFolders.map(function (name, index) { return { id: 'preview-folder-' + index, name: name, mimeType: FOLDER, modifiedTime: '2026-11-02T04:00:00Z' }; });
  // 檔案類型小圖：文件類顯示文字標籤，影片／圖片／音訊／資料夾畫圖形。顏色沿用各軟體的辨識色。
  var KIND_STYLE = {
    folder: ['#4d7c69', '資料夾'], pdf: ['#c5221f', 'PDF'], word: ['#2b579a', 'Word'], ppt: ['#c43e1c', 'PPT'], excel: ['#217346', 'Excel'],
    video: ['#6f4bc8', '影片'], image: ['#0b7f86', '圖片'], audio: ['#b55d00', '音訊'], zip: ['#5f6b7a', '壓縮'], other: ['#7b8794', '檔案']
  };
  var GLYPH = {
    video: 'M15.5 21.5v11l9.5-5.5z',
    image: 'M10 33l6.5-8 4.5 5 3-3.5 6 6.5zM26 19.5a2.5 2.5 0 1 1 0 .01z',
    audio: 'M18 32.5a3 3 0 1 1-1.5-2.6V20l9-2.5v12a3 3 0 1 1-1.5-2.6v-6.6l-6 1.7z'
  };
  function svgNode(tag, attrs) {
    var node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.keys(attrs).forEach(function (k) { node.setAttribute(k, attrs[k]); }); return node;
  }
  function kindIcon(kind) {
    var style = KIND_STYLE[kind] || KIND_STYLE.other, svg = svgNode('svg', { viewBox: '0 0 40 44', focusable: 'false' });
    var wrap = el('span', 'file-icon kind-' + kind); wrap.setAttribute('aria-hidden', 'true'); wrap.title = style[1];
    if (kind === 'folder') {
      svg.append(svgNode('path', { d: 'M3 10a3 3 0 0 1 3-3h10l4 4h14a3 3 0 0 1 3 3v20a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z', fill: style[0] }));
      svg.append(svgNode('path', { d: 'M3 15h34', stroke: '#fff', 'stroke-opacity': '.35', 'stroke-width': '1.5' }));
    } else {
      svg.append(svgNode('path', { d: 'M8 2h18l10 10v28a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z', fill: style[0] }));
      svg.append(svgNode('path', { d: 'M26 2v8a2 2 0 0 0 2 2h8z', fill: '#fff', 'fill-opacity': '.4' }));
      if (GLYPH[kind]) svg.append(svgNode('path', { d: GLYPH[kind], fill: '#fff' }));
      else { var text = svgNode('text', { x: '21', y: '32', 'text-anchor': 'middle', fill: '#fff', 'font-size': style[1].length > 3 ? '9.5' : '11', 'font-weight': '700' }); text.textContent = style[1]; svg.append(text); }
    }
    wrap.append(svg); return wrap;
  }
  function el(tag, className, text) {
    var node = document.createElement(tag); if (className) node.className = className;
    if (text !== undefined) node.textContent = text; return node;
  }
  function button(text, className, action) {
    var node = el('button', className || 'button', text); node.type = 'button'; node.addEventListener('click', action); return node;
  }
  function toast(message) {
    clearTimeout(toastTimer); $('toast').textContent = message; $('toast').hidden = false;
    toastTimer = setTimeout(function () { $('toast').hidden = true; }, 4500);
  }
  // 讀取中進度：與服事平台共用 progress.js（頂端細條依平常時間推算、按下的按鈕轉圈、等太久提示）。上傳另有自己的進度，不計入。
  function beginProgress(options) {
    if (!window.ChurchProgress) return null;
    var write = !!(options && options.method && options.method !== 'GET');
    return ChurchProgress.begin({ write: write, expected: write ? 4000 : 2500, button: ChurchProgress.pressedButton() });
  }
  function skeleton() {
    var box = el('div', 'skeleton-list'); box.append(el('span', 'sr-only', '正在讀取檔案…'));
    for (var i = 0; i < 4; i++) {
      var row = el('div', 'sk-row'); row.setAttribute('aria-hidden', 'true');
      var text = el('div'); text.append(el('div', 'sk-line'), el('div', 'sk-line short'));
      row.append(el('div', 'sk-icon'), text); box.append(row);
    }
    return box;
  }
  function gate(title, message, login) {
    $('gateProgress').hidden = true; $('gate').classList.add('is-error');
    $('gate').hidden = false; $('workspace').hidden = true; $('gateTitle').textContent = title; $('gateMessage').textContent = message;
    $('gateLogin').hidden = !login; $('gateRetry').hidden = !!login;
    $('gateLogin').href = PlatformModule.loginHref('files');
  }
  async function request(path, options) {
    var progress = path.indexOf('/api/uploads/') !== 0 ? beginProgress(options) : null;
    try { return await sendRequest(path, options); } finally { if (progress) progress.end(); }
  }
  async function sendRequest(path, options) {
    options = options || {};
    if (preview) {
      if (path === '/api/me') return { name: '示範同工', admin: false, canUpload: false, rootId: 'preview-root', chunkBytes: 8388608, maxUploadBytes: 10737418240 };
      if (path.indexOf('/api/folders?') === 0) {
        var query = new URLSearchParams(path.split('?')[1]); var id = query.get('folderId') || 'preview-root';
        var parent = sampleFolders.find(function (f) { return f.id === id; });
        var list = id === 'preview-root' ? sampleFolders : [
          { id: 'preview-file-1', name: '本週教案.pdf', mimeType: 'application/pdf', size: 2480000, modifiedTime: '2026-11-01T06:00:00Z' },
          { id: 'preview-file-2', name: '同工預備事項.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 142000, modifiedTime: '2026-10-28T06:00:00Z' },
          { id: 'preview-file-3', name: '主日課程簡報.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', size: 8650000, modifiedTime: '2026-10-27T06:00:00Z' },
          { id: 'preview-file-4', name: '詩歌帶動跳.mp4', mimeType: 'video/mp4', size: 186000000, modifiedTime: '2026-10-26T06:00:00Z' },
          { id: 'preview-file-5', name: '出席點名表.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 32000, modifiedTime: '2026-10-25T06:00:00Z' },
          { id: 'preview-file-6', name: '活動照片.jpg', mimeType: 'image/jpeg', size: 3200000, modifiedTime: '2026-10-24T06:00:00Z' },
          { id: 'preview-file-7', name: '背景音樂.mp3', mimeType: 'audio/mpeg', size: 4100000, modifiedTime: '2026-10-23T06:00:00Z' },
          { id: 'preview-file-8', name: '手工材料清單.zip', mimeType: 'application/zip', size: 920000, modifiedTime: '2026-10-22T06:00:00Z' }
        ];
        var search = query.get('search') || '';
        return { path: [{ id: 'preview-root', name: '全部資料夾' }].concat(parent ? [{ id: parent.id, name: parent.name }] : []),
          files: list.filter(function (f) { return f.name.toLowerCase().indexOf(search.toLowerCase()) !== -1; }), nextPageToken: '' };
      }
      throw new Error('這是畫面預覽，尚未接通上傳與管理。');
    }
    var token = PlatformModule.getToken();
    if (!token) { PlatformModule.requirePlatformLogin('files'); throw new Error('請先登入教會平台。'); }
    var response;
    try {
      response = await fetch(base + path, Object.assign({}, options, { cache: 'no-store', headers: Object.assign({ Authorization: 'Bearer ' + token }, options.headers || {}) }));
    } catch (e) { throw new Error('連線暫時中斷。檔案仍保留在你的裝置，可以重新嘗試。'); }
    var data;
    try { data = await response.json(); } catch (e) { throw new Error('檔案服務暫時沒有回應，請稍後重試。'); }
    if (response.status === 401) {
      gate('請重新登入', data.error || '登入已過期，請回平台重新登入。', true);
      PlatformModule.requirePlatformLogin('files', { afterRejectedToken: true, reason: 'session_expired' });
    }
    if (response.status === 403 && (data.code === 'ACCOUNT_DISABLED' || data.code === 'TEAM_REQUIRED')) gate('目前無法開啟檔案區', data.error, false);
    if (!response.ok) { var error = new Error(data.error || '暫時無法完成操作。'); error.code = data.code; throw error; }
    return data;
  }
  function jsonRequest(path, body, method) { return request(path, { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
  function navigate(id) {
    $('searchInput').value = ''; var hash = '#folder=' + encodeURIComponent(id);
    if (location.hash === hash) loadFolder(id); else location.hash = hash;
  }
  function fromHash() { return new URLSearchParams(location.hash.slice(1)).get('folder') || (me && me.rootId); }
  function renderNav() {
    $('folderNav').replaceChildren();
    rootFolders.forEach(function (folder) {
      var node = button(folder.name, 'folder-nav' + (currentId === folder.id ? ' active' : ''), function () { navigate(folder.id); });
      $('folderNav').append(node);
    });
    $('allFiles').classList.toggle('active', currentId === me.rootId);
  }
  var previewJob, upTarget = '';
  function closePreview() {
    if (previewJob) { previewJob.controller.abort(); if (previewJob.url) URL.revokeObjectURL(previewJob.url); previewJob = null; }
    $('pvBody').replaceChildren(); $('pvActions').replaceChildren();
    if ($('previewDialog').open) $('previewDialog').close();
  }
  // 站內預覽：顯示旌旗綠進度與百分比，載完才顯示；不再開空白新分頁讓人以為卡住。
  async function showPreview(file) {
    closePreview();
    var job = previewJob = { controller: new AbortController(), url: '' };
    var bar = el('div', 'pv-bar'); var fill = el('span'); bar.append(fill);
    var label = el('p', 'pv-status', '正在載入預覽…');
    var total = Number(file.size) || 0;
    $('pvTitle').textContent = file.name; $('pvBody').replaceChildren(label, bar); $('previewDialog').showModal();
    try {
      var response = await fetch(base + '/preview', { method: 'POST', cache: 'no-store', signal: job.controller.signal,
        body: new URLSearchParams({ fileId: file.id, sessionToken: PlatformModule.getToken() || '' }) });
      if (!response.ok) { var data = {}; try { data = await response.json(); } catch (e) { } throw new Error(data.error || '暫時無法預覽，請改用下載。'); }
      var reader = response.body.getReader(); var parts = []; var received = 0;
      for (;;) {
        var step = await reader.read(); if (step.done) break;
        parts.push(step.value); received += step.value.byteLength;
        if (total) { var percent = Math.min(100, Math.round(received / total * 100)); fill.style.width = percent + '%'; label.textContent = '正在載入預覽・' + percent + '%（' + formatBytes(received) + ' / ' + formatBytes(total) + '）'; }
        else label.textContent = '正在載入預覽・' + formatBytes(received);
      }
      if (previewJob !== job) return;
      job.url = URL.createObjectURL(new Blob(parts, { type: file.mimeType }));
      var view;
      if (file.mimeType === 'application/pdf') { view = el('iframe', 'pv-frame'); view.title = file.name; view.src = job.url; }
      else { view = el('img', 'pv-image'); view.alt = file.name; view.src = job.url; }
      $('pvBody').replaceChildren(view);
      $('pvActions').replaceChildren(
        button('在新分頁開啟', 'button', function () { window.open(job.url, '_blank', 'noopener'); }),
        button('↓ 下載', 'button primary', function () { openFile(file, false); }));
    } catch (error) {
      if (previewJob !== job || error.name === 'AbortError') return;
      $('pvBody').replaceChildren(el('p', 'pv-status', error.message || '連線暫時中斷，請稍後重試。'));
      $('pvActions').replaceChildren(button('↓ 改用下載', 'button primary', function () { openFile(file, false); }));
    }
  }
  function openFile(file, inline) {
    if (preview) { toast(inline ? '畫面預覽尚未接通實際檔案預覽。' : '畫面預覽尚未接通下載。'); return; }
    if (inline) { showPreview(file); return; }
    var form = el('form'); form.method = 'POST'; form.action = base + (inline ? '/preview' : '/download'); form.target = '_blank'; form.rel = 'noopener'; form.hidden = true;
    var fields = { fileId: file.id, sessionToken: PlatformModule.getToken() || '' };
    Object.keys(fields).forEach(function (name) { var input = el('input'); input.name = name; input.value = fields[name]; form.append(input); });
    document.body.append(form); form.submit(); form.remove();
    toast(inline ? '已在新分頁開啟預覽。' : '已開啟下載，請查看瀏覽器的下載進度。');
  }
  function download(file) { openFile(file, false); }
  function openManage(kind, file) {
    if (preview) return;
    manageAction = { kind: kind, file: file, parentId: currentId };
    $('dialogTitle').textContent = kind === 'new' ? '新增資料夾' : kind === 'rename' ? '重新命名' : '移到垃圾桶';
    $('dialogMessage').textContent = kind === 'trash' ? '「' + file.name + '」會移到雲端硬碟的垃圾桶，不會永久刪除。' : '請使用同工容易辨認的名稱。';
    $('dialogName').value = file ? file.name : '';
    $('dialogName').hidden = kind === 'trash'; $('dialogLabel').hidden = kind === 'trash';
    $('dialogSave').textContent = kind === 'trash' ? '移到垃圾桶' : '儲存';
    $('dialogSave').className = 'button ' + (kind === 'trash' ? 'danger' : 'primary');
    $('dialogError').textContent = ''; $('manageDialog').showModal();
    if (kind !== 'trash') $('dialogName').focus();
  }
  function renderFiles() {
    $('fileList').replaceChildren(); $('itemCount').textContent = items.length + ' 個項目' + (nextPage ? '・尚有更多' : '');
    if (!items.length) $('fileList').append(el('div', 'empty', nextPage ? '這批沒有符合的項目，可以載入更多。' : $('searchInput').value.trim() ? '這個資料夾裡找不到符合的檔案。' : '這個資料夾目前沒有檔案。'));
    items.forEach(function (file) {
      var isFolder = file.mimeType === FOLDER; var row = el('div', 'file-row');
      row.append(kindIcon(isFolder ? 'folder' : fileKind(file)));
      var info = el('div'); info.append(button(file.name, 'file-name', function () { if (isFolder) navigate(file.id); else openFile(file, canPreview(file.mimeType)); }));
      var date = file.modifiedTime ? new Date(file.modifiedTime).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }) : '';
      info.append(el('div', 'file-meta', [isFolder ? '資料夾' : formatBytes(file.size), date].filter(Boolean).join(' · '))); row.append(info);
      var actions = el('div', 'row-actions');
      if (canPreview(file.mimeType)) actions.append(button('預覽', 'button quiet', function () { openFile(file, true); }));
      actions.append(button(isFolder ? '開啟 →' : '↓ 下載', 'button quiet', function () { if (isFolder) navigate(file.id); else download(file); }));
      if (me.admin && !preview) {
        var menu = el('details'); var summary = el('summary', '', '⋯'); summary.setAttribute('aria-label', '管理「' + file.name + '」'); menu.append(summary);
        var options = el('div', 'menu'); options.append(button('重新命名', '', function () { menu.open = false; openManage('rename', file); }));
        if (!isFolder) options.append(button('移到垃圾桶', 'danger', function () { menu.open = false; openManage('trash', file); }));
        menu.append(options); actions.append(menu);
      }
      row.append(actions); $('fileList').append(row);
    });
    $('loadMore').hidden = !nextPage;
  }
  async function loadFolder(id, append) {
    if (!me) return;
    var version = ++requestVersion; var search = $('searchInput').value.trim(); var page = append ? nextPage : '';
    $('fileList').setAttribute('aria-busy', 'true'); $('loadError').hidden = true; $('loadMore').disabled = true;
    if (!append) { $('fileList').replaceChildren(skeleton()); }
    try {
      var query = new URLSearchParams({ folderId: id, search: search }); if (page) query.set('pageToken', page);
      var data = await request('/api/folders?' + query);
      if (version !== requestVersion) return;
      currentId = id; nextPage = data.nextPageToken || '';
      items = append ? items.concat(data.files.filter(function (file) { return !items.some(function (old) { return old.id === file.id; }); })) : data.files;
      $('folderTitle').textContent = id === me.rootId ? '全部資料夾' : data.path[data.path.length - 1].name;
      $('breadcrumbs').replaceChildren();
      // 不在最上層時顯示「上一層」，走錯資料夾可一鍵回去。
      upTarget = data.path.length > 1 ? data.path[data.path.length - 2].id : ''; $('upFolder').hidden = !upTarget;
      data.path.forEach(function (part, index) {
        if (index) $('breadcrumbs').append(el('span', '', '›'));
        $('breadcrumbs').append(button(index === 0 ? '全部資料夾' : part.name, '', function () { navigate(part.id); }));
      });
      if (id === me.rootId && !search && !append) rootFolders = data.files.filter(function (file) { return file.mimeType === FOLDER; });
      renderNav(); renderFiles();
    } catch (error) {
      if (version !== requestVersion) return;
      $('loadError').textContent = error.message; $('loadError').hidden = false;
      if (!append) $('fileList').replaceChildren(el('div', 'empty', '讀取失敗，請按「重新整理」再試。'));
    } finally {
      if (version === requestVersion) { $('fileList').setAttribute('aria-busy', 'false'); $('loadMore').disabled = false; }
    }
  }
  function renderUploads() {
    $('uploads').hidden = !uploadJobs.length; $('uploads').replaceChildren();
    uploadJobs.forEach(function (job) {
      var row = el('div', 'upload-item'); row.append(el('strong', 'upload-label', job.file.name));
      var progress = el('progress'); progress.max = job.file.size; progress.value = job.offset; progress.setAttribute('aria-label', job.file.name + ' 上傳進度'); row.append(progress);
      row.append(el('div', 'upload-detail', job.message || (formatBytes(job.offset) + ' / ' + formatBytes(job.file.size))));
      if (job.state === 'error' || job.state === 'paused') {
        var controls = el('div', 'upload-buttons'); controls.append(button('重新嘗試', 'button', function () { if (!busy) { job.state = 'waiting'; runUploads(); } })); row.append(controls);
      } else if (job.state === 'uploading') {
        row.append(button('暫停', 'button', function () { job.pause = true; job.message = '正在暫停…'; renderUploads(); }));
      }
      $('uploads').append(row);
    });
  }
  async function runUploads() {
    if (busy) return; busy = true;
    for (var job of uploadJobs) {
      if (job.state !== 'waiting') continue;
      job.state = 'uploading'; job.pause = false; job.message = '準備上傳到「' + job.destination + '」…'; renderUploads();
      try {
        if (!job.handle) {
          var session = await jsonRequest('/api/uploads/start', { parentId: job.parentId, name: job.file.name, size: job.file.size, mimeType: job.file.type || 'application/octet-stream' });
          job.handle = session.handle; job.chunk = session.chunkBytes; job.uploadUrl = session.uploadUrl || '';
        } else {
          var status = await jsonRequest('/api/uploads/status', { handle: job.handle });
          if (status.done) { job.offset = job.file.size; job.state = 'done'; }
          else job.offset = status.offset;
        }
        while (job.state !== 'done' && job.offset < job.file.size && !job.pause) {
          var range = chunkRange(job.offset, job.file.size, job.chunk);
          var previousOffset = job.offset; var result;
          if (job.uploadUrl) {
            // 檔案直接傳給 Google，不經檔案站後端；進度一律以後端向 Google 核對的結果為準。
            try { await fetch(job.uploadUrl, { method: 'PUT', headers: { 'Content-Range': range.header }, body: job.file.slice(range.start, range.end) }); }
            catch (e) { job.uploadUrl = ''; }
            result = await jsonRequest('/api/uploads/status', { handle: job.handle });
            // 直傳不通（例如瀏覽器擋跨站）時，這個檔案改走後端轉送，從 Google 已收到的位置接續。
            if (!job.uploadUrl && !result.done) { job.offset = result.offset; continue; }
          } else {
            result = await request('/api/uploads/chunk', { method: 'PUT', headers: { 'X-Upload-Handle': job.handle, 'Content-Range': range.header }, body: job.file.slice(range.start, range.end) });
          }
          if (result.done) { job.offset = job.file.size; job.state = 'done'; }
          else { job.offset = result.offset; if (job.offset <= previousOffset || job.offset >= job.file.size) throw new Error('上傳進度尚未確認，請重新嘗試。'); }
          job.message = '上傳到「' + job.destination + '」・' + formatBytes(job.offset) + ' / ' + formatBytes(job.file.size); renderUploads();
        }
        if (job.pause && job.state !== 'done') { job.state = 'paused'; job.message = '已暫停。保持這個頁面開啟，即可繼續上傳。'; }
        else if (job.state === 'done') { job.message = '上傳完成・' + job.destination; if (currentId === job.parentId) await loadFolder(currentId); }
      } catch (error) {
        job.state = 'error';
        if (error.code === 'BAD_UPLOAD' || error.code === 'NOT_FOUND') { job.handle = ''; job.offset = 0; job.uploadUrl = ''; }
        job.message = error.message + ' 保持頁面開啟，再按「重新嘗試」。';
      }
      renderUploads();
    }
    busy = false;
  }
  function addFiles(files) {
    if (preview || !me || !currentId) return;
    var added = 0;
    Array.from(files).forEach(function (file) {
      if (!file.size || file.size > me.maxUploadBytes) { toast('「' + file.name + '」為空白或超過 ' + formatBytes(me.maxUploadBytes) + ' 上限。'); return; }
      if (uploadJobs.some(function (job) { return job.state !== 'done' && job.file.name === file.name && job.file.size === file.size && job.file.lastModified === file.lastModified && job.parentId === currentId; })) return;
      uploadJobs.push({ file: file, parentId: currentId, destination: $('folderTitle').textContent, offset: 0, state: 'waiting' }); added++;
    });
    if (added) { renderUploads(); runUploads(); }
  }
  $('shareFolder').addEventListener('click', async function () {
    if (preview || !currentId) { toast('本機預覽不能分享給其他人；正式上線後可複製連結。'); return; }
    try {
      await navigator.clipboard.writeText(folderLink(location.href, currentId));
      toast('已複製此資料夾連結；接收者仍須具備兒童／幼幼事工權限。');
    } catch (error) { toast('無法自動複製，請直接複製瀏覽器網址列。'); }
  });
  $('allFiles').addEventListener('click', function () { navigate(me.rootId); });
  $('refresh').addEventListener('click', function () { loadFolder(fromHash()); });
  $('gateRetry').addEventListener('click', function () { location.reload(); });
  $('searchForm').addEventListener('submit', function (event) { event.preventDefault(); loadFolder(currentId || me.rootId); });
  $('loadMore').addEventListener('click', function () { loadFolder(currentId, true); });
  $('newFolder').addEventListener('click', function () { openManage('new'); });
  $('chooseFiles').addEventListener('click', function () { if (!preview) $('fileInput').click(); });
  $('dropZone').addEventListener('click', function () { if (!preview) $('fileInput').click(); });
  $('dropZone').addEventListener('keydown', function (event) { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (!preview) $('fileInput').click(); } });
  $('fileInput').addEventListener('change', function () { addFiles($('fileInput').files); $('fileInput').value = ''; });
  ['dragenter', 'dragover'].forEach(function (name) { $('dropZone').addEventListener(name, function (event) { event.preventDefault(); if (!preview) $('dropZone').classList.add('dragging'); }); });
  ['dragleave', 'drop'].forEach(function (name) { $('dropZone').addEventListener(name, function (event) { event.preventDefault(); $('dropZone').classList.remove('dragging'); if (name === 'drop') addFiles(event.dataTransfer.files); }); });
  $('dialogCancel').addEventListener('click', function () { $('manageDialog').close(); });
  $('pvClose').addEventListener('click', closePreview);
  $('upFolder').addEventListener('click', function () { if (upTarget) navigate(upTarget); });
  $('previewDialog').addEventListener('close', function () { if (previewJob && !$('previewDialog').open) closePreview(); });
  $('manageForm').addEventListener('submit', async function (event) {
    event.preventDefault(); if (!manageAction) return;
    $('dialogSave').disabled = true; $('dialogError').textContent = '';
    try {
      if (manageAction.kind === 'new') await jsonRequest('/api/folders', { parentId: manageAction.parentId, name: $('dialogName').value });
      else await jsonRequest('/api/files/' + encodeURIComponent(manageAction.file.id), { name: $('dialogName').value }, manageAction.kind === 'trash' ? 'DELETE' : 'PATCH');
      $('manageDialog').close(); toast('已完成，檔案清單已更新。'); await loadFolder(currentId);
    } catch (error) { $('dialogError').textContent = error.message; }
    finally { $('dialogSave').disabled = false; }
  });
  window.addEventListener('hashchange', function () { if (me) { $('searchInput').value = ''; loadFolder(fromHash()); } });
  window.addEventListener('beforeunload', function (event) { if (uploadJobs.some(function (job) { return job.state !== 'done'; })) { event.preventDefault(); event.returnValue = ''; } });
  async function boot() {
    if (!preview && !base) { gate('檔案站準備中', '尚未接通儲存服務，請稍後由教會平台入口開啟。', false); return; }
    if (!preview && !PlatformModule.getToken()) { PlatformModule.requirePlatformLogin('files'); return; }
    try {
      me = await request('/api/me'); PlatformModule.markModuleAuthenticated('files');
      $('identity').replaceChildren(el('strong', '', me.name), el('span', '', preview ? '畫面預覽' : me.admin ? '檔案管理員' : '事工同工'));
      $('newFolder').hidden = !me.admin; $('chooseFiles').disabled = preview;
      $('shareFolder').disabled = preview;
      $('dropZone').setAttribute('aria-disabled', String(preview)); $('previewBanner').hidden = !preview;
      $('gate').hidden = true; $('workspace').hidden = false; currentId = fromHash(); await loadFolder(currentId);
    } catch (error) { if (!$('workspace').hidden) return; gate('目前無法開啟檔案區', error.message, false); }
  }
  boot();
})();
