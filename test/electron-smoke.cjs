'use strict';
// Run: LICENSE_TEST_OFF=1 LOGIN_TEST_USER='TEST USER' xvfb-run -a node_modules/.bin/electron --no-sandbox --disable-gpu test/electron-smoke.cjs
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
      const state = await wc.executeJavaScript(`(() => { try { return ({ api: typeof window.brc, fns: Object.keys(window.brc || {}).sort().join(','), title: document.querySelector('h1').textContent, port: document.getElementById('port').value,
        dateAsked: document.getElementById('dateDialog').open, today: document.getElementById('dateToday').textContent, picked: document.getElementById('dateInput').value, cancelHidden: document.getElementById('dateCancel').hidden, importFields: ['sbiVoucherType','sbiLastSerial','sbiTargetLedger','otherVoucherType','otherLastSerial','otherTargetLedger'].every((id) => document.getElementById(id)) }); } catch (e) { return { error: String(e && e.stack || e) }; } })()`);
      const now = new Date(); const p = (n) => String(n).padStart(2, '0');
      const iso = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
      const ok = state.api === 'object' && state.fns === 'active,addBank,addUser,applyFilters,cancelFilters,check,diagSave,diagVouchers,fixRead,fixRun,getSettings,listDays,listUsers,loadLedgers,multiAdd,multiCheck,multiDrop,multiGet,multiOpen,onProgress,onSession,openDay,openFilters,openStatement,pickLedger,pickType,post,previewPost,recoGet,recoOpenStatement,recoRun,recoSave,removeBank,removeUser,save,saveFilters,saveSettings,setNarrationAmount,setUserPassword,signOut,testTally,today,utrTry,who'
        && state.port === '9007' && state.dateAsked && state.picked === iso && state.cancelHidden && state.importFields && /Today on this computer/.test(state.today) && !problems.length;
      console.log(ok ? 'PASS' : 'FAIL', JSON.stringify(state), problems.join(' | '));
      app.exit(ok ? 0 : 1);
    } catch (err) { console.log('FAIL', err.message); app.exit(1); }
  });
});
require('../src/main.cjs');
setTimeout(() => { console.log('FAIL timeout'); app.exit(1); }, 20000);
