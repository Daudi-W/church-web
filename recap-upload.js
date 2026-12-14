/* 2026 年度回顧素材獨立上傳頁：免登入 Google、步驟自動收合與捲動、大字大按鈕長輩友善版。 */
(function () {
  'use strict';

  var STORAGE_KEY = 'ty_recap_2026_passcode';
  var CONCURRENCY = 4;
  var $ = function (id) { return document.getElementById(id); };
  var base = String((window.MinistryFilesConfig || {}).apiBase || '').replace(/\/$/, '');
  var passcode = '';
  var config = null;
  var months = [];
  var currentEvents = [];
  var selectedMonth = null;
  var selectedTarget = null; // { id, name, label }
  var uploadJobs = [];
  var activeWorkers = 0;
  var wakeLock = null;
  var toastTimer;

  function formatBytes(n) {
    n = Number(n);
    if (!Number.isFinite(n) || n < 0) return '';
    if (n < 1024) return n + ' B';
    var unit = Math.min(3, Math.floor(Math.log(n) / Math.log(1024)));
    return (n / Math.pow(1024, unit)).toFixed(unit > 1 ? 1 : 0) + ' ' + ['B', 'KB', 'MB', 'GB'][unit];
  }

  function chunkRange(offset, total, limit) {
    var end = Math.min(total, offset + limit);
    return { start: offset, end: end, header: 'bytes ' + offset + '-' + (end - 1) + '/' + total };
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function toast(message) {
    clearTimeout(toastTimer);
    $('toast').textContent = message;
    $('toast').hidden = false;
    toastTimer = setTimeout(function () { $('toast').hidden = true; }, 4500);
  }

  function scrollToSection(node) {
    if (!node) return;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame(function () {
      node.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    });
  }

  function displayMonthName(name) {
    return String(name || '').replace(/^00_/, '');
  }

  function setMonthCollapsed(collapsed) {
    $('monthSection').classList.toggle('is-collapsed', collapsed);
    $('monthSummary').hidden = !collapsed;
    $('monthBody').hidden = collapsed;
    if (collapsed && selectedMonth) $('monthSummaryText').textContent = displayMonthName(selectedMonth.name);
  }

  function setEventCollapsed(collapsed) {
    $('eventSection').classList.toggle('is-collapsed', collapsed);
    $('eventSummary').hidden = !collapsed;
    $('eventBody').hidden = collapsed;
    if (collapsed && selectedTarget) $('eventSummaryText').textContent = selectedTarget.name;
  }

  async function api(path, options) {
    options = options || {};
    var headers = Object.assign({ 'X-Upload-Passcode': passcode }, options.headers || {});
    var response;
    try {
      response = await fetch(base + path, Object.assign({}, options, { cache: 'no-store', headers: headers }));
    } catch (e) {
      throw new Error('連線暫時中斷，請確認網路後再試一次。');
    }
    var data;
    try { data = await response.json(); } catch (e) { throw new Error('伺服器暫時沒有回應，請稍後再試。'); }
    if (!response.ok) {
      var err = new Error(data.error || '暫時無法完成操作。');
      err.code = data.code;
      err.status = response.status;
      throw err;
    }
    return data;
  }

  function jsonApi(path, body) {
    return api(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  }

  function isMediaFile(file) {
    var type = String(file.type || '').toLowerCase();
    if (type.indexOf('image/') === 0 || type.indexOf('video/') === 0) return true;
    var ext = (String(file.name || '').toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || '';
    return /^(jpe?g|png|gif|webp|heic|heif|bmp|tiff?|raw|dng|mp4|mov|m4v|avi|mkv|webm|3gp|mts|m2ts)$/.test(ext);
  }

  function showGateError(message) {
    $('gateError').textContent = message;
    $('gateError').hidden = false;
  }

  async function unlockWithPasscode(code) {
    passcode = String(code || '').trim();
    if (!passcode) { showGateError('請輸入上傳通關碼。'); return; }
    $('gateError').hidden = true;
    $('passcodeSubmit').disabled = true;
    $('passcodeSubmit').textContent = '驗證中…';
    try {
      config = await api('/api/public-upload/config');
      var res = await api('/api/public-upload/folders');
      months = res.folders || [];
      try { sessionStorage.setItem(STORAGE_KEY, passcode); } catch (e) { /* ignore */ }
      $('gate').hidden = true;
      $('workspace').hidden = false;
      setMonthCollapsed(false);
      renderMonths();
    } catch (error) {
      passcode = '';
      try { sessionStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignore */ }
      $('gate').hidden = false;
      $('workspace').hidden = true;
      showGateError(error.message || '通關碼不正確，請再確認一次。');
    } finally {
      $('passcodeSubmit').disabled = false;
      $('passcodeSubmit').textContent = '進入上傳';
    }
  }

  function renderMonths() {
    $('monthGrid').replaceChildren();
    $('specialMonthWrap').replaceChildren();
    var regular = months.filter(function (m) { return !/^00_/.test(m.name); });
    var special = months.filter(function (m) { return /^00_/.test(m.name); });

    regular.forEach(function (m) {
      var btn = el('button', 'month-btn' + (selectedMonth && selectedMonth.id === m.id ? ' active' : ''), m.name);
      btn.type = 'button';
      btn.addEventListener('click', function () { selectMonth(m); });
      $('monthGrid').append(btn);
    });

    $('specialMonthWrap').hidden = special.length === 0;
    special.forEach(function (m) {
      var label = displayMonthName(m.name) + '（樂齡、小組、不確定月份點這裡）';
      var btn = el('button', 'special-month-btn' + (selectedMonth && selectedMonth.id === m.id ? ' active' : ''), label);
      btn.type = 'button';
      btn.addEventListener('click', function () { selectMonth(m); });
      $('specialMonthWrap').append(btn);
    });
  }

  async function selectMonth(month) {
    selectedMonth = month;
    selectedTarget = null;
    $('newEventForm').hidden = true;
    $('uploadSection').hidden = true;
    setMonthCollapsed(true);
    setEventCollapsed(false);
    $('eventSection').hidden = false;
    $('eventDesc').textContent = '正在讀取「' + displayMonthName(month.name) + '」的活動分類…';
    $('eventList').replaceChildren();
    scrollToSection($('eventSection'));

    try {
      var res = await api('/api/public-upload/folders?folderId=' + encodeURIComponent(month.id));
      currentEvents = res.folders || [];
      renderEvents(month, currentEvents);
    } catch (error) {
      $('eventDesc').textContent = error.message;
    }
  }

  function renderEvents(month, events) {
    var mLabel = displayMonthName(month.name);
    $('eventDesc').textContent = '點選「' + mLabel + '」的分類，或按最下方新增活動';
    $('eventList').replaceChildren();

    events.forEach(function (ev) {
      var chip = el('button', 'chip' + (selectedTarget && selectedTarget.id === ev.id ? ' active' : ''), ev.name);
      chip.type = 'button';
      chip.addEventListener('click', function () {
        selectTarget({ id: ev.id, name: ev.name, label: mLabel + ' / ' + ev.name });
      });
      $('eventList').append(chip);
    });

    var generalChip = el('button', 'chip general-chip' + (selectedTarget && selectedTarget.id === month.id ? ' active' : ''), '其他／不確定活動名稱（直接放 ' + mLabel + '）');
    generalChip.type = 'button';
    generalChip.addEventListener('click', function () {
      selectTarget({ id: month.id, name: '直接放 ' + mLabel, label: mLabel });
    });
    $('eventList').append(generalChip);

    var addChip = el('button', 'chip add-chip', '＋ 新增其他活動名稱');
    addChip.type = 'button';
    addChip.addEventListener('click', function () {
      $('newEventForm').hidden = false;
      $('newEventError').hidden = true;
      $('newEventName').value = '';
      scrollToSection($('newEventForm'));
      $('newEventName').focus();
    });
    $('eventList').append(addChip);
  }

  function selectTarget(target) {
    selectedTarget = target;
    $('newEventForm').hidden = true;
    setEventCollapsed(true);
    $('destPath').textContent = target.label;
    $('uploadSection').hidden = false;
    scrollToSection($('uploadSection'));
  }

  function renderUploads() {
    if (!uploadJobs.length) {
      $('uploads').hidden = true;
      $('uploadSummary').hidden = true;
      $('uploadingWarn').hidden = true;
      $('doneActions').hidden = true;
      return;
    }
    var doneCount = uploadJobs.filter(function (j) { return j.state === 'done'; }).length;
    var errCount = uploadJobs.filter(function (j) { return j.state === 'error'; }).length;
    var activeCount = uploadJobs.filter(function (j) { return j.state === 'uploading' || j.state === 'waiting'; }).length;
    var allDone = doneCount === uploadJobs.length;

    $('uploadingWarn').hidden = activeCount === 0;
    $('doneActions').hidden = !allDone;
    $('uploadSummary').hidden = false;
    $('uploadSummary').className = 'upload-summary' + (allDone ? ' all-done' : '');
    $('uploadSummary').textContent = allDone
      ? '✓ 全部上傳完成！（共 ' + doneCount + ' 個檔案，感謝你的分享）'
      : '上傳進度：已完成 ' + doneCount + ' / ' + uploadJobs.length + ' 個檔案' + (errCount ? '（' + errCount + ' 個失敗可重試）' : '');

    $('uploads').hidden = false;
    $('uploads').replaceChildren();
    uploadJobs.forEach(function (job) {
      var item = el('div', 'upload-item' + (job.state === 'done' ? ' is-done' : job.state === 'error' ? ' is-error' : ''));
      var top = el('div', 'upload-top');
      top.append(el('span', 'upload-name', job.file.name), el('span', 'upload-dest', job.destination));
      var progress = el('progress');
      progress.max = job.file.size;
      progress.value = job.offset;
      item.append(top, progress, el('div', 'upload-detail', job.message));

      if (job.state === 'error') {
        var actions = el('div', 'upload-actions');
        var retry = el('button', 'button', '重新嘗試');
        retry.type = 'button';
        retry.addEventListener('click', function () {
          job.state = 'waiting';
          job.message = '排隊等待重試…';
          renderUploads();
          runUploads();
        });
        actions.append(retry);
        item.append(actions);
      }
      $('uploads').append(item);
    });
  }

  async function acquireWakeLock() {
    if (wakeLock || !navigator.wakeLock || !navigator.wakeLock.request) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', function () { wakeLock = null; });
    } catch (e) { /* 裝置不支援或省電模式時靜默略過 */ }
  }

  function releaseWakeLock() {
    if (!wakeLock) return;
    try { wakeLock.release(); } catch (e) { /* ignore */ }
    wakeLock = null;
  }

  async function uploadOne(job) {
    job.state = 'uploading';
    job.message = '準備上傳…';
    renderUploads();
    try {
      if (!job.handle) {
        var mimeType = (job.file.type && (job.file.type.indexOf('image/') === 0 || job.file.type.indexOf('video/') === 0))
          ? job.file.type : 'application/octet-stream';
        var session = await jsonApi('/api/public-upload/uploads/start', {
          parentId: job.parentId,
          name: job.file.name,
          size: job.file.size,
          mimeType: mimeType
        });
        job.handle = session.handle;
        job.chunk = session.chunkBytes;
        job.uploadUrl = session.uploadUrl || '';
      } else {
        var status = await jsonApi('/api/public-upload/uploads/status', { handle: job.handle });
        if (status.done) { job.offset = job.file.size; job.state = 'done'; }
        else job.offset = status.offset;
      }
      while (job.state !== 'done' && job.offset < job.file.size) {
        var range = chunkRange(job.offset, job.file.size, job.chunk);
        var prevOffset = job.offset;
        var result = null;
        if (job.uploadUrl) {
          try {
            var putRes = await fetch(job.uploadUrl, {
              method: 'PUT',
              headers: { 'Content-Range': range.header },
              body: job.file.slice(range.start, range.end)
            });
            if (putRes.status === 200 || putRes.status === 201) {
              // 直傳成功且 Google 回 200/201 代表整檔完成，免再多問一次後端 status。
              result = { done: true };
            }
          } catch (e) {
            job.uploadUrl = '';
          }
          if (!result) {
            result = await jsonApi('/api/public-upload/uploads/status', { handle: job.handle });
            if (!job.uploadUrl && !result.done) { job.offset = result.offset; continue; }
          }
        } else {
          result = await api('/api/public-upload/uploads/chunk', {
            method: 'PUT',
            headers: { 'X-Upload-Handle': job.handle, 'Content-Range': range.header },
            body: job.file.slice(range.start, range.end)
          });
        }
        if (result.done) {
          job.offset = job.file.size;
          job.state = 'done';
        } else {
          job.offset = result.offset;
          if (job.offset <= prevOffset || job.offset >= job.file.size) {
            throw new Error('上傳進度尚未確認，請重新嘗試。');
          }
        }
        var pct = Math.min(100, Math.round(job.offset / job.file.size * 100));
        job.message = '上傳中・' + pct + '%（' + formatBytes(job.offset) + ' / ' + formatBytes(job.file.size) + '）';
        renderUploads();
      }
      if (job.state === 'done') {
        job.message = '✓ 上傳完成（' + formatBytes(job.file.size) + '）';
      }
    } catch (error) {
      job.state = 'error';
      if (error.code === 'BAD_UPLOAD' || error.code === 'NOT_FOUND') {
        job.handle = ''; job.offset = 0; job.uploadUrl = '';
      }
      job.message = (error.message || '上傳失敗') + '，請按「重新嘗試」。';
    }
    renderUploads();
  }

  function runUploads() {
    while (activeWorkers < CONCURRENCY) {
      var next = uploadJobs.find(function (j) { return j.state === 'waiting'; });
      if (!next) break;
      next.state = 'uploading';
      activeWorkers++;
      acquireWakeLock();
      uploadOne(next).finally(function () {
        activeWorkers--;
        runUploads();
        if (activeWorkers === 0) releaseWakeLock();
      });
    }
  }

  function addFiles(files) {
    if (!config || !selectedTarget) { toast('請先選擇月份與活動。'); return; }
    var added = 0;
    Array.from(files).forEach(function (file) {
      if (!isMediaFile(file)) {
        toast('「' + file.name + '」不是照片或影片檔，已略過。');
        return;
      }
      if (!file.size || file.size > config.maxUploadBytes) {
        toast('「' + file.name + '」為空白或超過大小上限。');
        return;
      }
      var dup = uploadJobs.some(function (j) {
        return j.state !== 'done' && j.file.name === file.name && j.file.size === file.size && j.file.lastModified === file.lastModified && j.parentId === selectedTarget.id;
      });
      if (dup) return;
      uploadJobs.push({
        file: file,
        parentId: selectedTarget.id,
        destination: selectedTarget.label,
        offset: 0,
        state: 'waiting',
        message: '排隊等待上傳…'
      });
      added++;
    });
    if (added) {
      renderUploads();
      scrollToSection($('uploadSummary'));
      runUploads();
    }
  }

  $('passcodeForm').addEventListener('submit', function (e) {
    e.preventDefault();
    unlockWithPasscode($('passcodeInput').value);
  });

  $('changeMonthBtn').addEventListener('click', function () {
    setMonthCollapsed(false);
    $('eventSection').hidden = true;
    $('uploadSection').hidden = true;
    renderMonths();
    scrollToSection($('monthSection'));
  });

  $('changeEventBtn').addEventListener('click', function () {
    setEventCollapsed(false);
    $('uploadSection').hidden = true;
    if (selectedMonth) renderEvents(selectedMonth, currentEvents);
    scrollToSection($('eventSection'));
  });

  $('cancelNewEvent').addEventListener('click', function () {
    $('newEventForm').hidden = true;
  });

  $('newEventForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    if (!selectedMonth) return;
    var name = $('newEventName').value.trim();
    if (!name) {
      $('newEventError').textContent = '請輸入活動名稱。';
      $('newEventError').hidden = false;
      return;
    }
    $('createEventBtn').disabled = true;
    $('newEventError').hidden = true;
    try {
      var res = await jsonApi('/api/public-upload/folders', { parentId: selectedMonth.id, name: name });
      var folder = res.folder;
      var listRes = await api('/api/public-upload/folders?folderId=' + encodeURIComponent(selectedMonth.id));
      currentEvents = listRes.folders || [];
      selectTarget({ id: folder.id, name: folder.name, label: displayMonthName(selectedMonth.name) + ' / ' + folder.name });
      toast(res.existing ? '已選擇既有活動「' + folder.name + '」。' : '已建立「' + folder.name + '」，可以開始上傳。');
    } catch (error) {
      $('newEventError').textContent = error.message;
      $('newEventError').hidden = false;
    } finally {
      $('createEventBtn').disabled = false;
    }
  });

  $('pickBtn').addEventListener('click', function () { $('fileInput').click(); });
  $('moreSameBtn').addEventListener('click', function () { $('fileInput').click(); });
  $('switchNextBtn').addEventListener('click', function () {
    setMonthCollapsed(false);
    $('eventSection').hidden = true;
    $('uploadSection').hidden = true;
    renderMonths();
    scrollToSection($('monthSection'));
  });

  $('fileInput').addEventListener('change', function () {
    addFiles($('fileInput').files);
    $('fileInput').value = '';
  });
  ['dragenter', 'dragover'].forEach(function (evt) {
    $('dropZone').addEventListener(evt, function (e) {
      e.preventDefault();
      $('dropZone').classList.add('dragging');
    });
  });
  ['dragleave', 'drop'].forEach(function (evt) {
    $('dropZone').addEventListener(evt, function (e) {
      e.preventDefault();
      $('dropZone').classList.remove('dragging');
      if (evt === 'drop') addFiles(e.dataTransfer.files);
    });
  });

  window.addEventListener('beforeunload', function (e) {
    if (uploadJobs.some(function (j) { return j.state === 'uploading' || j.state === 'waiting'; })) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  function boot() {
    if (!base) {
      showGateError('尚未設定上傳服務網址，請聯繫同工。');
      return;
    }
    var hashParams = new URLSearchParams(location.hash.slice(1));
    var hashCode = hashParams.get('code');
    if (hashCode) {
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
      unlockWithPasscode(hashCode);
      return;
    }
    var saved = '';
    try { saved = sessionStorage.getItem(STORAGE_KEY) || ''; } catch (e) { /* ignore */ }
    if (saved) unlockWithPasscode(saved);
  }

  boot();
})();
