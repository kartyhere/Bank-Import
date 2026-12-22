'use strict';
// Run: LICENSE_TEST_OFF=1 LOGIN_TEST_USER='TEST USER' xvfb-run -a node_modules/.bin/electron --no-sandbox --disable-gpu test/filters-electron-smoke.cjs
// Save and load filters (0.21.0) in the real window: save from one computer's settings, load on a "new computer",
// check the confirm list, Cancel, then load, and that the file holds nothing private. Made-up names only.
const { app, dialog } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brc-filters-'));
app.setPath('userData', dir);
const out = path.join(dir, 'saved filters.json');
// One computer: settings with rules, the Tally connection and a serial (which must stay out of the file).
fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ host: '10.0.0.5', company: 'Test Co', banks: [{ id: 'sbi', name: 'SBI' }, { id: 'other', name: 'Axis Test Bank' }],
  sbiLedger: 'Test Bank', sbiLastSerial: 'RCT/0045', sbiVoucherType: 'Receipt', sbiSkipWords: ['600001', 'CLG'], sbiTypeRules: [{ match: 'CASH DEPOSIT', type: 'Cash' }],
  otherLedger: 'Axis Test', otherLedgerRules: [{ match: 'TEST PARTY', ledger: 'Test Customer' }], utrLabels: ['TXN ID'], interBankPairs: [{ bank: 'Test Bank', ledger: 'Test Suspense' }] }));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: out });
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [out] });
const problems = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let phase = 0;
app.on('web-contents-created', (_e, wc) => {
  wc.on('console-message', (e) => { const level = e.level ?? e; const msg = e.message ?? ''; if (level === 'error' || level === 3 || /Content Security Policy|Uncaught/i.test(msg)) problems.push(msg); });
  wc.on('did-finish-load', async () => {
    phase += 1;
    const js = (code) => wc.executeJavaScript(`(async () => { ${code} })()`);
    const fails = [];
    const check = (ok, what) => { if (!ok) fails.push(what); };
    try {
      await wait(800);
      await js(`const d = document.getElementById('dateDialog'); if (d.open) document.getElementById('dateForm').requestSubmit(); return true;`);
      await wait(300);
      if (phase === 1) {
        // The rules box button opens Settings on the filters panel.
        await js(`document.getElementById('settings').showModal(); document.getElementById('settings').close(); document.getElementById('rulesFile').click(); return true;`);
        await wait(300);
        const shown = await js(`const p = document.querySelector('#settings .set-panel[data-panel="filters"]'); return { open: document.getElementById('settings').open, visible: p && !p.hidden, nav: !!document.querySelector('[data-set-panel="filters"].current') };`);
        check(shown.open && shown.visible && shown.nav, `filters panel opens from the rules box: ${JSON.stringify(shown)}`);
        await js(`document.getElementById('filtersSave').click(); return true;`);
        await wait(800);
        const saved = await js(`return document.getElementById('filtersMessage').textContent;`);
        check(/Saved 4 rules for 2 bank accounts, 1 UTR search rule and 1 Inter Bank Transfer pair/.test(saved), `save message: ${saved}`);
        const text = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '';
        check(/"kind": "bank-receipt-check-filters"/.test(text) && /TEST PARTY/.test(text), 'file written with the rules');
        for (const left of ['10.0.0.5', 'Test Co', 'RCT/0045', 'password', 'TEST USER']) check(!text.includes(left), `file must not hold ${left}`);
        // A "new computer": settings back to nothing, and the window opens again.
        fs.writeFileSync(path.join(dir, 'settings.json'), '{}');
        if (fails.length) { console.log('FAIL', fails.join(' ; ')); app.exit(1); return; }
        wc.reload();
        return;
      }
      await js(`document.getElementById('rulesFile').click(); return true;`);
      await wait(300);
      await js(`document.getElementById('filtersOpen').click(); return true;`);
      await wait(800);
      const ask = await js(`return { shown: !document.getElementById('filtersConfirm').hidden, head: document.getElementById('filtersConfirmHead').textContent, items: [...document.querySelectorAll('#filtersConfirmList li')].map((li) => li.textContent) };`);
      check(ask.shown && /would add or change 6 filters/.test(ask.head), `confirm head: ${JSON.stringify(ask)}`);
      check(ask.items.some((t) => /^Axis Test Bank \(set up in the bank account that had no Tally ledger yet\): 1 new rule/.test(t)), `confirm list: ${JSON.stringify(ask.items)}`);
      const before = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
      check(!(before.sbiSkipWords || []).length && !(before.otherLedgerRules || []).length, 'nothing saved before Load these filters');
      await js(`document.getElementById('filtersNo').click(); return true;`);
      await wait(200);
      const cancelled = await js(`return { hidden: document.getElementById('filtersConfirm').hidden, msg: document.getElementById('filtersMessage').textContent };`);
      check(cancelled.hidden && /Nothing was loaded/.test(cancelled.msg), `cancel: ${JSON.stringify(cancelled)}`);
      await js(`document.getElementById('filtersOpen').click(); return true;`);
      await wait(800);
      await js(`document.getElementById('filtersYes').click(); return true;`);
      await wait(1000);
      const after = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
      check(JSON.stringify(after.sbiSkipWords) === '["600001","CLG"]' && after.otherLedgerRules?.[0]?.ledger === 'Test Customer' && after.banks?.[1]?.name === 'Axis Test Bank'
        && after.otherLedger === 'Axis Test' && JSON.stringify(after.utrLabels) === '["TXN ID"]' && after.host === '127.0.0.1' && !after.sbiLastSerial, `settings after load: ${JSON.stringify(after)}`);
      const page = await js(`return { msg: document.getElementById('filtersMessage').textContent, skip: [...document.querySelectorAll('#sbiSettings .rule-lists')].map((n) => n.textContent).join(' '), nav: [...document.querySelectorAll('#setNav .nav-text')].map((n) => n.textContent).join('|') };`);
      check(/Loaded 6 filters from saved filters\.json/.test(page.msg) && /CLG/.test(page.skip) && /Axis Test Bank/.test(page.nav), `page after load: ${JSON.stringify(page)}`);
      // Loading the same file again finds nothing new.
      await js(`document.getElementById('filtersOpen').click(); return true;`);
      await wait(800);
      const again = await js(`return { hidden: document.getElementById('filtersConfirm').hidden, msg: document.getElementById('filtersMessage').textContent };`);
      check(again.hidden && /nothing that isn't here already/.test(again.msg), `second load: ${JSON.stringify(again)}`);
      // A file that isn't a filters file is refused in plain words.
      fs.writeFileSync(out, '{"hello":1}');
      await js(`document.getElementById('filtersOpen').click(); return true;`);
      await wait(600);
      const bad = await js(`return document.getElementById('filtersMessage').textContent;`);
      check(/not a filters file/.test(bad), `bad file: ${bad}`);
      check(!problems.length, `console: ${problems.join(' | ')}`);
      console.log(fails.length ? 'FAIL' : 'PASS', fails.join(' ; '));
      app.exit(fails.length ? 1 : 0);
    } catch (err) { console.log('FAIL', err.message); app.exit(1); }
  });
});
require('../src/main.cjs');
setTimeout(() => { console.log('FAIL timeout'); app.exit(1); }, 30000);
