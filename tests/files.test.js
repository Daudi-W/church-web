const test = require('node:test');
const assert = require('node:assert/strict');
const { formatBytes, chunkRange, apiBase, folderLink, canPreview } = require('../files.js');

test('大型影片區段不重疊、不漏位元組，最後一段可不滿區塊', () => {
  const total = 2 * 1024 ** 3 + 17, limit = 8 * 1024 ** 2;
  let offset = 0, parts = 0;
  while (offset < total) {
    const range = chunkRange(offset, total, limit);
    assert.equal(range.start, offset);
    assert.ok(range.end > offset && range.end <= total);
    assert.equal(range.header, `bytes ${offset}-${range.end - 1}/${total}`);
    offset = range.end; parts++;
  }
  assert.equal(offset, total); assert.equal(parts, 257);
  assert.throws(() => chunkRange(total, total, limit));
  assert.throws(() => chunkRange(-1, total, limit));
});
test('檔案大小以 KB、MB、GB 顯示，不產生 NaN', () => {
  assert.equal(formatBytes(2048), '2 KB'); assert.equal(formatBytes(2 * 1024 ** 3), '2.0 GB');
  assert.equal(formatBytes(undefined), ''); assert.equal(formatBytes(-1), '');
});
test('API 網址禁止主動內容、憑證、參數及一般 HTTP，只允許本機開發 HTTP', () => {
  assert.equal(apiBase('https://files.example.invalid/'), 'https://files.example.invalid');
  for (const value of ['javascript:alert(1)', 'http://evil.example', 'https://user:pass@files.example', 'https://files.example?token=anything', 'https://files.example#anything', '']) assert.equal(apiBase(value), '');
  assert.equal(apiBase('http://127.0.0.1:8080/'), 'http://127.0.0.1:8080');
});

test('分享連結只帶資料夾位置，不帶登入或預覽參數', () => {
  assert.equal(folderLink('https://example.invalid/church-web/files.html?token=secret&preview=1#anything', 'child_folder_12345'), 'https://example.invalid/church-web/files.html#folder=child_folder_12345');
  assert.equal(folderLink('https://example.invalid/files.html', 'drive123456!sabcdef'), 'https://example.invalid/files.html#folder=drive123456!sabcdef');
  assert.throws(() => folderLink('https://example.invalid/files.html', '../private'));
});

test('只預覽 PDF 與安全點陣圖片，文件簡報影片仍下載', () => {
  for (const mime of ['application/pdf','image/jpeg','image/png','image/gif','image/webp']) assert.equal(canPreview(mime), true);
  for (const mime of ['text/html','image/svg+xml','video/mp4','application/msword','application/vnd.google-apps.document',undefined]) assert.equal(canPreview(mime), false);
});

test('檔案類型圖示依 mimeType 判斷，籠統類型再看副檔名', () => {
  const { fileKind } = require('../files.js');
  const cases = [
    [{ mimeType: 'application/vnd.google-apps.folder', name: '教案' }, 'folder'],
    [{ mimeType: 'application/pdf', name: 'a.pdf' }, 'pdf'],
    [{ mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', name: 'a.docx' }, 'word'],
    [{ mimeType: 'application/msword', name: 'a.doc' }, 'word'],
    [{ mimeType: 'application/vnd.google-apps.document', name: '線上文件' }, 'word'],
    [{ mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', name: 'a.pptx' }, 'ppt'],
    [{ mimeType: 'application/vnd.google-apps.presentation', name: '線上簡報' }, 'ppt'],
    [{ mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name: 'a.xlsx' }, 'excel'],
    [{ mimeType: 'video/quicktime', name: 'a.mov' }, 'video'],
    [{ mimeType: 'image/heic', name: 'a.heic' }, 'image'],
    [{ mimeType: 'audio/mpeg', name: 'a.mp3' }, 'audio'],
    [{ mimeType: 'application/zip', name: 'a.zip' }, 'zip'],
    [{ mimeType: 'application/octet-stream', name: '舊教案.PPT' }, 'ppt'],
    [{ mimeType: 'application/octet-stream', name: '點名.key.mp4' }, 'video'],
    [{ mimeType: 'text/plain', name: '說明.txt' }, 'other'],
    [{}, 'other'], [undefined, 'other']
  ];
  for (const [file, kind] of cases) assert.equal(fileKind(file), kind, JSON.stringify(file));
});
