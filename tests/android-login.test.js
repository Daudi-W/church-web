const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

for (const page of ['service.html', 'sandbox.html']) {
  const html = fs.readFileSync(require.resolve('../' + page), 'utf8');
  const start = html.indexOf('function setupBrowserTip()');
  const end = html.indexOf("window.addEventListener('load', initGoogleLogin)", start);
  for (const [ua, android, inApp] of [
    ['Android Chrome/131', true, false],
    ['Android Line/14', true, true],
    ['iPhone Safari', false, false],
    ['Macintosh Chrome/131', false, false]
  ]) {
    test(page + ' login ' + ua, () => {
      assert.match(html, /id="androidLoginHelp" hidden/);
      const elements = {};
      const document = { getElementById(id) {
        return elements[id] ||= { style: {}, hidden: true };
      }};
      let options, target;
      const google = { accounts: { id: {
        initialize(config) { options = config; },
        renderButton(el) { target = el; }
      }}};
      const onGoogleLogin = () => {};
      vm.runInNewContext(html.slice(start, end) + '\ninitGoogleLogin();', {
        google, window: { google }, document, navigator: { userAgent: ua },
        location: { search: '' }, CLIENT_ID: 'test', onGoogleLogin
      });
      assert.equal(options.use_fedcm_for_button, android);
      assert.equal(options.button_auto_select, false);
      assert.equal(options.auto_select, false);
      assert.equal(options.callback, onGoogleLogin);
      assert.equal(target, elements.gBtn);
      assert.equal(target.style.display === 'none', inApp);
      assert.equal(document.getElementById('androidLoginHelp').hidden, !android || inApp);
    });
  }
}
