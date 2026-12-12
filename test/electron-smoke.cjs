'use strict';
// Run: xvfb-run -a node_modules/.bin/electron --no-sandbox --disable-gpu test/electron-smoke.cjs
// Loads the real window and checks the page starts, the bridge is there and no script was blocked.
const { app } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'brc-smoke-')));
const problems = [];
app.on('web-contents-created', (_e, wc) => {
  wc.on('console-message', (e) => { const level = e.level ?? e; const msg = e.message ?? ''; if (level === 'error' || level === 3 || /Content Security Policy|Uncaught/i.test(msg)) problems.push(msg); });
  wc.on('did-finish-load', async () => {
    try {
      await new Promise((r) => setTimeout(r, 800));
      const state = await wc.executeJavaScript(`({ api: typeof window.brc, fns: Object.keys(window.brc || {}).sort().join(','), title: document.querySelector('h1').textContent, msg: document.getElementById('message').textContent, port: document.getElementById('port').value })`);
      const ok = state.api === 'object' && state.fns === 'check,getSettings,loadLedgers,openStatement,save,saveSettings,testTally' && state.port === '9007' && !problems.length;
      console.log(ok ? 'PASS' : 'FAIL', JSON.stringify(state), problems.join(' | '));
      app.exit(ok ? 0 : 1);
    } catch (err) { console.log('FAIL', err.message); app.exit(1); }
  });
});
require('../src/main.cjs');
setTimeout(() => { console.log('FAIL timeout'); app.exit(1); }, 20000);
