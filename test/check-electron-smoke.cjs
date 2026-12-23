'use strict';
// Run: LICENSE_TEST_OFF=1 LOGIN_TEST_USER='TEST USER' xvfb-run -a node_modules/.bin/electron --no-sandbox --disable-gpu test/check-electron-smoke.cjs
// Whole flow against a fake Tally on this computer: settings, open a made-up statement, check, save the Excel.
const { app, dialog } = require('electron');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const XLSX = require('xlsx');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brc-check-'));
app.setPath('userData', dir);

const rows = [...Array.from({ length: 19 }, (_, i) => [`line ${i + 1}`]),
  ['Txn Date', 'Value Date', 'Description', 'Ref No./Cheque No.', 'Branch Code', 'Debit', 'Credit', 'Balance'],
  [46366, 46366, 'BY TRANSFER-UPI/CR/600000111111/TEST ONE/X/y--', '', 1, ' ', 1500, 1],
  [46366, 46366, 'BY TRANSFER-UPI/CR/600000222222/TEST TWO/X/y--', 'CHQ TESTREF', 1, ' ', 2000, 1],
  [46366, 46366, 'CASH DEPOSIT', '', 4321, ' ', 300, 1],
  [46367, 46367, 'BY TRANSFER-UPI/CR/600000333333/TEST THREE/X/y--', '', 1, ' ', 400, 1]];
const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Sheet1');
const stmt = path.join(dir, 'statement.xlsx'); fs.writeFileSync(stmt, XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }));
// A statement with money in and out over two dates, for the bank reconciliation (made-up lines).
const recoRows = [['Txn Date', 'Value Date', 'Description', 'Ref No./Cheque No.', 'Branch Code', 'Debit', 'Credit', 'Balance'],
  [46366, 46366, 'BY TRANSFER-UPI/CR/600000111111/TEST ONE/X/y--', '', 1, ' ', 1500, 11500],
  [46366, 46366, 'BY TRANSFER-UPI/CR/600000222222/TEST TWO/X/y--', '', 1, ' ', 2000, 13500],
  [46366, 46366, 'CASH DEPOSIT', '', 1, ' ', 300, 13800],
  [46367, 46367, 'TO CLEARING CHQ PAID', '000123456', 1, 5000, ' ', 8800],
  [46367, 46367, 'SERVICE CHARGES', '', 1, 59, ' ', 8741]];
const recoBook = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(recoBook, XLSX.utils.aoa_to_sheet(recoRows), 'Sheet1');
const recoStmt = path.join(dir, 'reco.xlsx'); fs.writeFileSync(recoStmt, XLSX.write(recoBook, { type: 'buffer', bookType: 'xlsx' }));
let openFile = stmt; let out = path.join(dir, 'out.xlsx');
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [openFile] });
dialog.showSaveDialog = async () => ({ canceled: false, filePath: out });

const requests = []; const imported = [];
// A company with thousands of ledgers (made-up names): the second bank's preview must stay quick.
const manyLedgers = Array.from({ length: Number(process.env.MANY_LEDGERS || 3000) }, (_, i) => `<LEDGER NAME="Test Party ${i}"><PARENT>Test Area ${i % 40}</PARENT><ISBILLWISEON>Yes</ISBILLWISEON></LEDGER>`).join('');
const { assertCreateVouchersOnly, assertAlterOneVoucherOnly } = require('../src/tally.cjs');
let fixMode = false; const altered = [];
const tally = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => { body += c; }); req.on('end', () => {
    requests.push(body);
    if (/<TALLYREQUEST>Import Data/.test(body) && /ACTION="Alter"/.test(body)) {
      assertAlterOneVoucherOnly(body);
      const num = /TAGVALUE="([^"]+)"/.exec(body)[1];
      const i = imported.findIndex((v) => v.includes(`<VOUCHERNUMBER>${num}</VOUCHERNUMBER>`));
      altered.push(num);
      if (i >= 0) imported[i] = /<VOUCHER [\s\S]*<\/VOUCHER>/.exec(body)[0];
      res.end(`<RESPONSE><CREATED>0</CREATED><ALTERED>${i >= 0 ? 1 : 0}</ALTERED><DELETED>0</DELETED><ERRORS>${i >= 0 ? 0 : 1}</ERRORS><EXCEPTIONS>0</EXCEPTIONS></RESPONSE>`);
      return;
    }
    if (/<TALLYREQUEST>Import Data/.test(body)) {
      assertCreateVouchersOnly(body);
      imported.push(/<VOUCHER [\s\S]*<\/VOUCHER>/.exec(body)[0]);
      res.end('<RESPONSE><CREATED>1</CREATED><ALTERED>0</ALTERED><DELETED>0</DELETED><LASTVCHID>9</LASTVCHID><ERRORS>0</ERRORS><EXCEPTIONS>0</EXCEPTIONS></RESPONSE>');
      return;
    }
    let data = '';
    if (/BRCCompanyList/.test(body)) data = '<COMPANY NAME="Test Co (Backup)"></COMPANY>';
    else if (/BRCLedgerList/.test(body)) data = `<LEDGER NAME="Test Bank"><PARENT>Bank Accounts</PARENT></LEDGER><LEDGER NAME="Test Receipts"><PARENT>${fixMode ? 'Holding Banks' : 'Suspense A/c'}</PARENT></LEDGER>`
      + '<LEDGER NAME="Axis Test"><PARENT>Bank Accounts</PARENT></LEDGER><LEDGER NAME="Test Customer"><PARENT>Sundry Debtors</PARENT><ISBILLWISEON>Yes</ISBILLWISEON></LEDGER><LEDGER NAME="Test Holding"><PARENT>Holding Banks</PARENT></LEDGER>'
      + manyLedgers;
    else if (/BRCGroupList/.test(body)) data = '<GROUP NAME="Holding Banks"><PARENT>Bank Accounts</PARENT></GROUP><GROUP NAME="Suspense A/c"><PARENT>Primary</PARENT></GROUP>'
      + Array.from({ length: 40 }, (_, i) => `<GROUP NAME="Test Area ${i}"><PARENT>${i % 4 ? `Test Area ${i - 1}` : 'Sundry Debtors'}</PARENT></GROUP>`).join('');
    else if (/BRCVoucherTypes/.test(body)) data = '<VOUCHERTYPE NAME="Receipt"><PARENT>Receipt</PARENT><NUMBERINGMETHOD>Manual</NUMBERINGMETHOD></VOUCHERTYPE>';
    else if (/BRCLedgerBalance/.test(body)) data = '<LEDGER NAME="Test Bank"><CLOSINGBALANCE>-9099.00</CLOSINGBALANCE></LEDGER>';
    else if (/20261211/.test(body)) data = '<VOUCHER VCHTYPE="Payment"><DATE>20261211</DATE><VOUCHERNUMBER>P1</VOUCHERNUMBER><NARRATION>rent</NARRATION>'
      + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Bank</LEDGERNAME><AMOUNT>5000.00</AMOUNT><BANKALLOCATIONS.LIST><INSTRUMENTNUMBER>123456</INSTRUMENTNUMBER></BANKALLOCATIONS.LIST></ALLLEDGERENTRIES.LIST>'
      + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Rent</LEDGERNAME><AMOUNT>-5000.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>'
      + '<VOUCHER VCHTYPE="Payment"><DATE>20261211</DATE><VOUCHERNUMBER>P2</VOUCHERNUMBER><NARRATION>cheque to a supplier</NARRATION>'
      + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Bank</LEDGERNAME><AMOUNT>700.00</AMOUNT></ALLLEDGERENTRIES.LIST>'
      + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Supplier</LEDGERNAME><AMOUNT>-700.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>'
      // The same voucher type used with another bank: its number counts for the serial, the voucher is not this bank's.
      + '<VOUCHER VCHTYPE="Receipt"><DATE>20261211</DATE><VOUCHERNUMBER>RCT/0045</VOUCHERNUMBER><NARRATION>other bank</NARRATION>'
      + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Other Bank</LEDGERNAME><AMOUNT>-50.00</AMOUNT></ALLLEDGERENTRIES.LIST>'
      + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Receipts</LEDGERNAME><AMOUNT>50.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>';
    else if (!/20261210/.test(body)) data = '';
    else data = '<VOUCHER VCHTYPE="Receipt"><DATE>20261210</DATE><VOUCHERNUMBER>R1</VOUCHERNUMBER><NARRATION>UPI 600000111111</NARRATION>'
      + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Bank</LEDGERNAME><AMOUNT>-1500.00</AMOUNT></ALLLEDGERENTRIES.LIST>'
      + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Party</LEDGERNAME><AMOUNT>1500.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>'
      + '<VOUCHER VCHTYPE="Receipt"><DATE>20261210</DATE><VOUCHERNUMBER>R2</VOUCHERNUMBER><NARRATION>cheque</NARRATION>'
      + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Bank</LEDGERNAME><AMOUNT>-999.00</AMOUNT></ALLLEDGERENTRIES.LIST>'
      + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Party</LEDGERNAME><AMOUNT>999.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>' + imported.join('');
    res.end(`<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION>${data}</COLLECTION></DATA></BODY></ENVELOPE>`);
  });
});

const fail = (why) => { console.log('FAIL', why); app.exit(1); };
const { PAGE_AUDIT } = require('./contrast-audit.cjs');
const AUDIT_THEMES = [
  ...['graphite', 'black', 'ocean'].flatMap((palette) => ['dark', 'light'].map((mode) => ({ name: `${palette} ${mode}`, mode, palette }))),
  // Custom colours, including awkward ones: a mid-grey background, a pale yellow one and a strong red primary.
  { name: 'custom default', palette: 'custom', custom: { bg: '#1b1a17', primary: '#e8b04a', highlight: '#58a6c9' } },
  { name: 'custom mid grey', palette: 'custom', custom: { bg: '#777777', primary: '#2050ff', highlight: '#00ff88' } },
  { name: 'custom pale yellow', palette: 'custom', custom: { bg: '#fff6c8', primary: '#ffe100', highlight: '#ffffff' } },
  { name: 'custom brown', palette: 'custom', custom: { bg: '#3b2a1e', primary: '#d9822b', highlight: '#c8a27a' } },
  { name: 'custom light blue', palette: 'custom', custom: { bg: '#cfe6ff', primary: '#cc0000', highlight: '#0050aa' } },
];
tally.listen(0, '127.0.0.1', () => {
  const port = tally.address().port;
  app.on('web-contents-created', (_e, wc) => wc.on('did-finish-load', async () => {
    try {
      const js = (s) => wc.executeJavaScript(s).catch((e) => { throw new Error(`${e.message} in: ${s.slice(0, 160)}`); });
      const wait = (ms) => new Promise((res) => setTimeout(res, ms));
      // Contrast in every theme at a few points of the flow (karty, 21 Dec 2026: hover washed text out).
      const contrastBad = [];
      const contrast = async (label) => {
        const was = await js(`window.BRCTheme ? JSON.stringify(window.BRCTheme.current()) : document.documentElement.dataset.theme`);
        for (const t of AUDIT_THEMES) {
          await js(`window.BRCTheme ? window.BRCTheme.apply(${JSON.stringify(t)}, false) : (document.documentElement.dataset.theme = ${JSON.stringify(t.mode)})`);
          const r = await js(PAGE_AUDIT);
          for (const b of r.bad) contrastBad.push({ where: label, theme: t.name || t.mode, ...b });
          if (process.env.CONTRAST_LOG) console.log('contrast', label, t.name || t.mode, r.checked, 'texts', r.hovered, 'hoverable', r.bad.length, 'bad');
        }
        await js(`window.BRCTheme ? window.BRCTheme.apply(${was}, false) : (document.documentElement.dataset.theme = ${JSON.stringify(was)})`);
      };
      await js(`window.brc.saveSettings({ host: '127.0.0.1', port: ${port}, sbiLedger: 'test bank', sbiVoucherType: 'Receipt', sbiLastSerial: 'RCT/0042', sbiTargetLedger: 'Test Receipts', sbiTransactionType: 'e-Fund Transfer' })`);
      const kept = await js(`window.brc.getSettings()`);
      if (kept.sbiLastSerial !== 'RCT/0042' || kept.sbiTargetLedger !== 'Test Receipts') return fail('import details not kept');
      // The page asks for the date first: pick 10/12/2026.
      await wait(500);
      if (!(await js(`document.getElementById('dateDialog').open`))) return fail('date not asked at start');
      await js(`document.getElementById('dateInput').value = '2026-12-10'; document.getElementById('dateForm').requestSubmit()`);
      await wait(600);
      // Theme: dark by default; the toggle switches to light and back, and the choice is remembered.
      const th0 = await js(`document.documentElement.dataset.theme + ' ' + getComputedStyle(document.body).backgroundColor`);
      if (th0 !== 'dark rgb(18, 19, 22)') return fail(`default theme ${th0}`);
      await js(`document.getElementById('themeToggle').click()`);
      const th1 = await js(`document.documentElement.dataset.theme + ' ' + localStorage.getItem('brc-theme') + ' ' + getComputedStyle(document.body).backgroundColor`);
      if (!/^light light rgb\(228, 227, 223\)/.test(th1)) return fail(`light theme ${th1}`);
      const wantTheme = /^(night|dark)$/.test(process.env.THEME || '') ? 'dark' : 'light';
      if (wantTheme === 'dark') await js(`document.getElementById('themeToggle').click()`);
      const head = await js(`document.getElementById('workingDate').textContent`);
      if (!/10\/12\/2026/.test(head)) return fail(`working date shows ${head}`);
      // Settings › UTR search: add a label, try a narration, save.
      await js(`document.getElementById('openSettings').click()`);
      await wait(200);
      await js(`(() => { const i = document.getElementById('utrLabelNew'); i.value = ' txn id: '; document.getElementById('utrLabelAdd').click(); document.getElementById('utrTryText').value = 'Received UTR :97612'; document.getElementById('utrTryUtr').value = '097612'; document.getElementById('utrTryRun').click(); })()`);
      await wait(400);
      const utrUi = await js(`document.getElementById('utrLabels').textContent + ' | ' + document.getElementById('utrTryResult').textContent`);
      if (!/UTRUTR NOUTR NUMBERREF NORRNTXN ID×/.test(utrUi) || !/"UTR :97612" gives 97612.*report shows 97612.*matches the statement UTR 097612 \(after the label UTR\)/.test(utrUi)) return fail(`utr settings ${utrUi}`);
      if (process.env.SHOT_SETTINGS) { await js(`document.getElementById('utrTryResult').scrollIntoView()`); await wait(300); fs.writeFileSync(process.env.SHOT_SETTINGS, (await wc.capturePage()).toPNG()); }
      await js(`document.getElementById('settingsForm').requestSubmit()`);
      await wait(400);
      const savedLabels = await js(`window.brc.getSettings().then((s) => s.utrLabels.join(',') + ' ' + document.getElementById('settings').open)`);
      if (savedLabels !== 'TXN ID false') return fail(`utr labels saved ${savedLabels}`);
      // Check before any upload: lists the date's receipts already in Tally.
      if (await js(`document.getElementById('check').disabled`)) return fail('check locked before upload');
      await js(`document.getElementById('check').click()`);
      await wait(1000);
      const before = await js(`document.querySelectorAll('#table tbody tr').length + ' ' + document.querySelector('#summary .card strong').textContent + ' ' + document.getElementById('filterBar').hidden`);
      if (before !== '2 2 true') return fail(`check before upload shows ${before}`);
      const lastBefore = await js(`(document.getElementById('lastEntry').hidden ? 'hidden' : document.querySelector('#lastEntry .le-f.big b').textContent + ' ' + /not in the same form/.test(document.getElementById('lastEntry').textContent))`);
      if (lastBefore !== 'RCT/0045 false') return fail(`last entry before upload shows ${lastBefore}`);
      if (process.env.SHOT_BEFORE) { await wait(1600); fs.writeFileSync(process.env.SHOT_BEFORE, (await wc.capturePage()).toPNG()); }
      await js(`document.getElementById('openStatement').click()`);
      await wait(800);
      // Search the statement and set a transaction type for the found lines.
      await js(`(() => { const q = document.getElementById('search'); q.value = 'cash'; q.dispatchEvent(new Event('input')); const t = document.getElementById('searchType'); t.value = 'Cash'; t.dispatchEvent(new Event('input')); })()`);
      if (process.env.SHOT_SEARCH) fs.writeFileSync(process.env.SHOT_SEARCH, (await wc.capturePage()).toPNG());
      await contrast('search with matches');
      const found = await js(`document.querySelectorAll('#table tbody tr').length + ' ' + document.getElementById('searchCount').textContent + ' ' + document.getElementById('applyType').disabled`);
      if (found !== '1 1 of 3 line(s) on 10/12/2026 match false') return fail(`search shows ${found}`);
      await js(`document.getElementById('applyType').click()`);
      await wait(600);
      const typed = await js(`(async () => document.querySelector('#table tbody td.ttype').textContent + ' ' + (await window.brc.getSettings()).sbiTypeRules.map((r) => r.match + '=' + r.type).join(','))()`);
      if (typed !== 'Cash cash=Cash') return fail(`rule shows ${typed}`);
      // Reference / cheque number into the narration for the lines found by search.
      await js(`(() => { const q = document.getElementById('search'); q.value = 'test two'; q.dispatchEvent(new Event('input')); })()`);
      const refBtn = await js(`document.getElementById('applyRef').disabled`);
      if (refBtn !== false) return fail('ref button disabled for a line with a reference');
      await js(`document.getElementById('applyRef').click()`); await wait(600);
      const refSet = await js(`(async () => [...document.querySelectorAll('#table tbody .flag')].map((f) => f.textContent).join(',') + ' ' + (await window.brc.getSettings()).sbiRefRules.join(',') + ' ' + document.getElementById('refRules').textContent.includes('"test two"'))()`);
      if (refSet !== 'in narration test two true') return fail(`ref rule ${refSet}`);
      if ((await js(`document.getElementById('applyRef').disabled`)) !== true) return fail('ref button still on for a search already set');
      if (process.env.SHOT_REF) fs.writeFileSync(process.env.SHOT_REF, (await wc.capturePage()).toPNG());
      // Branch into the narration for the lines found by search (cash deposits: no UTR, one per branch a day).
      await js(`(() => { const q = document.getElementById('search'); q.value = 'cash'; q.dispatchEvent(new Event('input')); })()`);
      if ((await js(`document.getElementById('applyBranch').disabled`)) !== false) return fail('branch button disabled for a line with a branch');
      await js(`document.getElementById('applyBranch').click()`); await wait(600);
      const brSet = await js(`(async () => [...document.querySelectorAll('#table tbody td')].map((t) => t.textContent).filter((t) => /4321/.test(t)).join(',') + ' ' + (await window.brc.getSettings()).sbiBranchRules.join(',') + ' ' + document.getElementById('branchRules').textContent.includes('"cash"'))()`);
      if (brSet !== '4321 in narration cash true') return fail(`branch rule ${brSet}`);
      if ((await js(`document.getElementById('applyBranch').disabled`)) !== true) return fail('branch button still on for a search already set');
      if (process.env.SHOT_BRANCH) fs.writeFileSync(process.env.SHOT_BRANCH, (await wc.capturePage()).toPNG());
      await js(`(() => { const q = document.getElementById('search'); q.value = ''; q.dispatchEvent(new Event('input')); })()`);
      const issue = await js(`document.getElementById('issue').hidden ? '' : document.getElementById('issue').textContent`);
      if (!/Date issue/.test(issue) || !/11\/12\/2026/.test(issue)) return fail(`issue shows "${issue}"`);
      const offdate = await js(`document.querySelectorAll('#table tr.offdate').length`);
      if (offdate !== 1) return fail(`offdate rows ${offdate}`);
      await js(`document.getElementById('check').click()`);
      await wait(1200);
      const shown = await js(`[...document.querySelectorAll('[data-count]')].map((e) => e.textContent).join(',') + ' ' + document.querySelectorAll('#table tbody tr').length`);
      if (shown !== '1,1,1,1,1,0,1 2') return fail(`page shows ${shown}`);
      const summary = await js(`[...document.querySelectorAll('#summary .card strong')].map((e) => e.textContent).join(',')`);
      if (process.env.SHOT_PAGE) fs.writeFileSync(process.env.SHOT_PAGE, (await wc.capturePage()).toPNG());
      // The mouse wheel (0.23.1, karty 22 Dec 2026): the page scrolls from the top bar, the space under it and the space
      // left and right of the table; over the table, the page first until the whole table shows, then the table, and at
      // the table's top the page again. Real wheel input; made-up filler rows make the table long enough to scroll.
      const wheelAt = async (x, y, down) => {
        wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) }); await wait(60);
        wc.sendInputEvent({ type: 'mouseWheel', x: Math.round(x), y: Math.round(y), deltaX: 0, deltaY: down ? -120 : 120, wheelTicksY: down ? -1 : 1, canScroll: true });
        await wait(450);
      };
      const tops = () => js(`({ page: Math.round(document.getElementById('dailyView').scrollTop), table: Math.round(document.getElementById('table').scrollTop) })`);
      const box = (sel) => js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }; })()`);
      await js(`(() => { const b = document.querySelector('#table tbody'); for (let i = 0; i < 120; i++) b.insertAdjacentHTML('beforeend', '<tr class="wheel-filler"><td>filler ' + i + '</td></tr>'); const v = document.getElementById('dailyView'); const t = document.getElementById('table'); t.scrollTop = 0; v.scrollTop = 0; v.scrollTop = t.getBoundingClientRect().top - v.getBoundingClientRect().top - 300; })()`);
      await wait(200);
      const wheelBad = [];
      let t0 = await tops(); let tb = await box('#table');
      await wheelAt(tb.x, Math.min(tb.y, tb.top + 40), true);
      let t1 = await tops();
      if (!(t1.page > t0.page && t1.table === 0)) wheelBad.push(`down over a half-shown table should move the page first: ${JSON.stringify([t0, t1])}`);
      for (let i = 0; i < 20 && (await box('#table')).bottom > (await box('#dailyView')).bottom + 1; i++) await wheelAt(tb.x, (await box('#table')).top + 40, true);
      t0 = await tops(); tb = await box('#table');
      await wheelAt(tb.x, tb.y, true);
      t1 = await tops();
      if (!(t1.table > t0.table)) wheelBad.push(`down over a fully shown table should scroll the table: ${JSON.stringify([t0, t1])}`);
      t0 = t1; await wheelAt(tb.x, tb.y, false); t1 = await tops();
      if (!(t1.table < t0.table && t1.page === t0.page)) wheelBad.push(`up over a scrolled table should scroll the table: ${JSON.stringify([t0, t1])}`);
      await js(`document.getElementById('table').scrollTop = 0`); await wait(100);
      t0 = await tops(); await wheelAt(tb.x, tb.y, false); t1 = await tops();
      if (!(t1.page < t0.page && t1.table === 0)) wheelBad.push(`up at the table's top should scroll the page: ${JSON.stringify([t0, t1])}`);
      const side = await box('.sidebar'); const bar = await box('.topbar');
      const spots = [['left of the table', side.right + 12, tb.y], ['right of the table', tb.right + 12, tb.y], ['top bar', bar.x, bar.y], ['under the top bar', bar.x, bar.bottom + 9], ['above the top bar', bar.x, bar.top - 9]];
      for (const [name, x, y] of spots) {
        await js(`document.getElementById('dailyView').scrollTop = 1e6`); await wait(100);
        t0 = await tops(); await wheelAt(x, y, false); t1 = await tops();
        if (!(t1.page < t0.page)) wheelBad.push(`wheel up ${name} should scroll the page: ${JSON.stringify([t0, t1])}`);
        await js(`document.getElementById('dailyView').scrollTop -= 200`); await wait(100);
        t0 = await tops(); await wheelAt(x, y, true); t1 = await tops();
        if (!(t1.page > t0.page)) wheelBad.push(`wheel down ${name} should scroll the page: ${JSON.stringify([t0, t1])}`);
      }
      await js(`document.querySelectorAll('#table tr.wheel-filler').forEach((r) => r.remove()); document.getElementById('dailyView').scrollTop = 0; document.getElementById('table').scrollTop = 0`);
      wc.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
      if (wheelBad.length) return fail(`mouse wheel: ${wheelBad.join('; ')}`);
      for (const t of ['report', 'notEntered', 'toCheck', 'entered', 'tallyOnly']) { await js(`document.querySelector('[data-tab="${t}"]').click()`); await contrast(`page, ${t} tab`); }
      await js(`document.querySelector('[data-tab="report"]').click()`);
      // Pictures of the UTR report in each palette, the mouse over the first row (SHOT_THEMES=folder).
      if (process.env.SHOT_THEMES) {
        const was = await js(`JSON.stringify(window.BRCTheme.current())`);
        for (const t of AUDIT_THEMES.filter((x) => !/mid grey|pale yellow|light blue/.test(x.name))) {
          await js(`window.BRCTheme.apply(${JSON.stringify(t)}, false)`); await js(`document.getElementById('tabs').scrollIntoView({ block: 'start' })`); await wait(150);
          const at = await js(`(() => { const r = document.querySelector('#table tbody tr').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
          wc.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y }); await wait(150);
          fs.writeFileSync(path.join(process.env.SHOT_THEMES, `${t.name.replace(/\s+/g, '-')}.png`), (await wc.capturePage()).toPNG());
        }
        wc.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
        await js(`window.BRCTheme.apply(${was}, false)`);
      }
      if (summary !== '3,2,1,1,1,1') return fail(`summary shows ${summary}`);
      const cleared = await js(`(() => { document.querySelector('[data-tab="entered"]').click(); return document.querySelectorAll('#table .cleared').length; })()`);
      if (cleared !== 1) return fail(`cleared marks ${cleared}`);
      const day = await js(`window.brc.openDay('2026-12-10')`);
      const counts = Object.fromEntries(Object.entries(day.banks.sbi.result.totals).map(([k, v]) => [k, v.count]));
      await js(`window.brc.save('2026-12-10', 'sbi')`);
      const saved = XLSX.read(fs.readFileSync(out), { type: 'buffer' });
      if (saved.SheetNames.join('|') !== 'Summary|UTR report|Not entered|To check|Entered (cleared)|In Tally only|Other dates') return fail(saved.SheetNames.join('|'));
      if (requests.some((b) => !/<TALLYREQUEST>Export<\/TALLYREQUEST>/.test(b))) return fail('non-export request');
      if (!requests.some((b) => /20261210/.test(b)) || requests.some((b) => /20261211/.test(b) && !/BRCTypeVouchers/.test(b)) || !requests.some((b) => /BRCTypeVouchers/.test(b) && /20261211/.test(b))) return fail('asked Tally for the wrong date');
      // Don't-import list: the CASH DEPOSIT line (To check) goes to Skipped, without asking Tally again, and comes back
      // when the word is taken off.
      const asked = requests.length;
      await js(`(() => { const q = document.getElementById('search'); q.value = 'cash dep'; q.dispatchEvent(new Event('input')); })()`);
      if ((await js(`document.getElementById('applySkip').disabled`)) !== false) return fail('skip button disabled');
      await js(`document.getElementById('applySkip').click()`); await wait(800);
      await js(`(() => { const q = document.getElementById('search'); q.value = ''; q.dispatchEvent(new Event('input')); })()`);
      const skipShown = await js(`(async () => [document.querySelector('[data-count="toCheck"]').textContent, document.querySelector('[data-count="skipped"]').textContent, document.getElementById('skippedTab').hidden, (await window.brc.getSettings()).sbiSkipWords.join(','), document.getElementById('skipRules').textContent.includes('"cash dep"'), [...document.querySelectorAll('#summary .card strong')].length].join(' '))()`);
      if (skipShown !== '0 1 false cash dep true 7') return fail(`skip shows ${skipShown}`);
      await js(`document.querySelector('[data-tab="skipped"]').click()`);
      if (process.env.SHOT_SKIP) fs.writeFileSync(process.env.SHOT_SKIP, (await wc.capturePage()).toPNG());
      const skipRow = await js(`[...document.querySelectorAll('#table tbody tr td')].slice(-2).map((t) => t.textContent).join('|')`);
      if (skipRow !== 'cash dep|To check') return fail(`skipped row ${skipRow}`);
      await js(`window.brc.save('2026-12-10', 'sbi')`);
      if (!XLSX.read(fs.readFileSync(out), { type: 'buffer' }).SheetNames.includes('Skipped')) return fail('no Skipped sheet');
      // Settings shows the list for the bank on screen.
      await js(`document.getElementById('openSettings').click()`); await wait(300);
      const inSettings = await js(`(document.querySelector('#sbiSettings').hidden ? 'hidden ' : '') + document.querySelector('#sbiSettings .rule-lists').textContent`);
      if (!/Don't import 1"cash dep"/.test(inSettings)) return fail(`settings list ${inSettings}`);
      if (process.env.SHOT_SKIPSET) { await js(`document.querySelector('#sbiSettings .rule-lists').scrollIntoView({ block: 'center' })`); await wait(300); fs.writeFileSync(process.env.SHOT_SKIPSET, (await wc.capturePage()).toPNG()); }
      await contrast('settings, bank');
      for (const pnl of ['tally', 'pairs', 'utr', 'diag', 'fix', 'people', 'look']) { await js(`document.querySelector('#setNav [data-set-panel="${pnl}"]')?.click()`); await contrast(`settings, ${pnl}`); }
      // Settings › Colours: palettes, light or dark, and custom colours, kept on this computer.
      {
        const before = await js(`JSON.stringify(window.BRCTheme.current())`);
        const pick = async (key) => { await js(`document.querySelector('#paletteList [data-palette="${key}"]').click()`); await wait(80); };
        await pick('black');
        const blk = await js(`[document.documentElement.dataset.palette, document.documentElement.dataset.theme, localStorage.getItem('brc-palette'), getComputedStyle(document.body).backgroundColor, document.querySelector('#paletteList .current').dataset.palette, document.getElementById('customBox').hidden, document.getElementById('themeToggle').disabled].join(' ')`);
        if (!/^black (dark|light) black rgb\((0, 0, 0|255, 255, 255)\) black true false$/.test(blk)) return fail(`black palette ${blk}`);
        await js(`document.getElementById('modeLight').click()`); await wait(80);
        const blkL = await js(`document.documentElement.dataset.theme + ' ' + getComputedStyle(document.body).backgroundColor + ' ' + localStorage.getItem('brc-theme')`);
        if (blkL !== 'light rgb(255, 255, 255) light') return fail(`black light ${blkL}`);
        await pick('ocean');
        await js(`document.getElementById('modeDark').click()`); await wait(80);
        const oc = await js(`document.documentElement.dataset.palette + ' ' + getComputedStyle(document.body).backgroundColor + ' ' + getComputedStyle(document.documentElement).getPropertyValue('--t-brand-fill').trim()`);
        if (oc !== 'ocean rgb(10, 18, 32) #8ee6b0') return fail(`blue and green ${oc}`);
        await pick('custom');
        await js(`(() => { const i = document.getElementById('customBg'); i.value = '#fff6c8'; i.dispatchEvent(new Event('input')); const p = document.getElementById('customPrimary'); p.value = '#cc0000'; p.dispatchEvent(new Event('input')); })()`); await wait(80);
        const cu = await js(`[document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor, getComputedStyle(document.documentElement).getPropertyValue('--t-brand-fill').trim(), getComputedStyle(document.documentElement).getPropertyValue('--t-brand-ink').trim(), JSON.parse(localStorage.getItem('brc-custom')).bg, document.getElementById('customBox').hidden, document.getElementById('themeToggle').disabled, document.getElementById('modeDark').hidden, document.getElementById('customBgHex').textContent].join(' ')`);
        if (cu !== 'light rgb(255, 246, 200) #cc0000 #ffffff #fff6c8 false true true #fff6c8') return fail(`custom colours ${cu}`);
        if (process.env.SHOT_LOOK) fs.writeFileSync(process.env.SHOT_LOOK, (await wc.capturePage()).toPNG());
        await contrast('settings, look with custom box');
        await pick('graphite');
        const gr = await js(`document.documentElement.dataset.palette + ' ' + document.documentElement.style.getPropertyValue('--t-bg') + '|' + document.getElementById('themeToggle').disabled`);
        if (gr !== 'graphite |false') return fail(`back to graphite ${gr}`);
        await js(`window.BRCTheme.apply(${before}, true)`);
      }
      await js(`document.getElementById('settings').close()`);
      await js(`document.querySelector('[data-remove-skip]').click()`); await wait(800);
      const unskipped = await js(`document.querySelector('[data-count="toCheck"]').textContent + ' ' + document.getElementById('skippedTab').hidden`);
      if (unskipped !== '1 true') return fail(`after removing the word ${unskipped}`);
      if (requests.length !== asked) return fail('the skip list asked Tally again');
      await js(`document.querySelector('[data-tab="report"]').click()`);
      // The date's page is kept: change to the 11th (empty), then back to the 10th with the arrow.
      // The sidebar has the sections (two banks, Several days, the reconciliation), not a list of dates.
      if (await js(`!!document.getElementById('dayList') || document.querySelectorAll('.side-nav button').length !== 4 || !/10\\/12\\/2026/.test(document.querySelector('#nav-sbi small').textContent)`)) return fail('sidebar still lists dates');
      await js(`document.getElementById('nextDay').click()`);
      await wait(600);
      const empty = await js(`document.querySelector('#table .empty') ? 1 : 0`);
      await js(`document.getElementById('prevDay').click()`);
      await wait(800);
      const back = await js(`document.querySelectorAll('[data-count]')[0].textContent + ' ' + document.getElementById('workingDate').textContent`);
      if (!empty || !/^1 .*10\/12\/2026/.test(back)) return fail(`page per date: empty=${empty} back=${back}`);
      const readOnly = requests.length;
      // Post to Tally: preview, backup confirmation, post, read back.
      // SMOKE_SIZE=1366x728: a small laptop screen, to see the posting pop-ups fit.
      if (process.env.SMOKE_SIZE) { const [sw, sh] = process.env.SMOKE_SIZE.split('x').map(Number); require('electron').BrowserWindow.fromWebContents(wc).setContentSize(sw, sh); await wait(300); }
      await js(`document.getElementById('postTally').click()`);
      await wait(1000);
      const pv = await js(`({ open: document.getElementById('postDialog').open, rows: document.querySelectorAll('#postTable input[data-key]').length, ticked: document.querySelectorAll('#postTable input[data-key]:checked').length, company: document.getElementById('postSetup').textContent, backup: !document.getElementById('backupBox').hidden, disabled: document.getElementById('postRun').disabled, serial: document.querySelector('#postTable tbody td:nth-child(2)').textContent, last: document.getElementById('postLast').hidden ? '' : document.querySelector('#postLast .le-f.big b').textContent, notes: document.getElementById('postNotes').textContent })`);
      const moved = await js(`window.brc.post('2026-12-10', 'sbi', ['x'], true, 'RCT/0040').then((r) => [r.moved, r.was, r.plan.lastSerial, r.plan.vouchers[0].number].join(' '), (e) => e.message)`);
      if (moved !== 'true RCT/0040 RCT/0045 RCT/0046' || requests.some((b) => /Import Data/.test(b))) return fail(`serial guard ${moved}`);
      if (!pv.open || pv.rows !== 2 || pv.ticked !== 1 || !/Posting into Tally company: Test Co \(Backup\)/.test(pv.company) || !pv.backup || !pv.disabled || pv.serial !== 'RCT/0046' || pv.last !== 'RCT/0045' || !/RCT\/0045, the last "Receipt" voucher number in Tally/.test(pv.notes)) return fail(`preview ${JSON.stringify(pv)}`);
      if (requests.some((b) => !/<TALLYREQUEST>Export<\/TALLYREQUEST>/.test(b))) return fail('preview wrote to Tally');
      const brPv = await js(`document.getElementById('postTable').textContent`);
      if (!/CASH DEPOSIT Branch 4321 Rs\. 300\.00/.test(brPv)) return fail(`branch not in the preview narration: ${brPv.slice(0, 300)}`);
      // Amount in the narration for this date only (0.24.0): starts from the account's setting, kept on the date's page.
      {
        const amt = () => js(`({ on: document.getElementById('postAmount').checked, note: document.getElementById('postAmountNote').textContent, setup: document.getElementById('postSetup').textContent, narr: [...document.querySelectorAll('#postTable [data-narr-key]')].map((e) => e.textContent) })`);
        const a0 = await amt();
        if (!a0.on || !/As set for this account/.test(a0.note) || !/Amount in narration: yes ·/.test(a0.setup) || !a0.narr.length || !a0.narr.every((n) => / Rs\. /.test(n))) return fail(`amount box at start ${JSON.stringify(a0)}`);
        await js(`document.getElementById('postAmount').click()`); await wait(400);
        const a1 = await amt();
        if (a1.on || !/For this date only\. This account's setting is with the amount/.test(a1.note) || !/Amount in narration: no \(for this date\)/.test(a1.setup) || a1.narr.some((n) => / Rs\. /.test(n)) || !a1.narr.some((n) => /CASH DEPOSIT Branch 4321$/.test(n))) return fail(`amount box off ${JSON.stringify(a1)}`);
        if (process.env.SHOT_AMOUNT) fs.writeFileSync(process.env.SHOT_AMOUNT, (await wc.capturePage()).toPNG());
        const kept = await js(`window.brc.previewPost('2026-12-10', 'sbi').then((p) => [p.narrationAmount, p.narrationAmountDefault, p.narrationAmountFrom, p.vouchers.every((v) => !/ Rs\\. /.test(v.narration))].join(' '))`);
        if (kept !== 'false true date true') return fail(`amount choice not kept for the date: ${kept}`);
        const other = await js(`window.brc.previewPost('2026-12-11', 'sbi').then((p) => p.narrationAmountFrom, (e) => 'none: ' + e.message)`);
        if (other === 'date') return fail('amount choice leaked to another date');
        const key0 = await js(`document.querySelector('#postTable input[data-key]').dataset.key`);
        const guard = await js(`window.brc.post('2026-12-10', 'sbi', [${JSON.stringify(key0)}], true, undefined, undefined, undefined, true).then(() => 'posted', (e) => e.message)`);
        if (!/without the amount, not as shown\. Nothing was posted/.test(guard) || requests.some((b) => /Import Data/.test(b))) return fail(`amount guard ${guard}`);
        await js(`document.getElementById('postAmount').click()`); await wait(400);
        const a2 = await amt();
        if (!a2.on || !/As set for this account/.test(a2.note) || !a2.narr.every((n) => / Rs\. /.test(n))) return fail(`amount box back on ${JSON.stringify(a2)}`);
        const back2 = await js(`window.brc.previewPost('2026-12-10', 'sbi').then((p) => p.narrationAmountFrom)`);
        if (back2 !== 'settings') return fail(`back to Settings ${back2}`);
      }
      // Select all / Unselect all; serial numbers follow the ticked lines only.
      const sel = (act) => js(`(() => { ${act}; return [...document.querySelectorAll('#postTable tbody tr')].map((r) => (r.querySelector('input').checked ? 'x' : 'o') + r.children[1].textContent).join(',') + ' | ' + document.getElementById('postTotals').textContent + ' | ' + document.getElementById('postRun').disabled; })()`);
      const s0 = await sel("document.getElementById('postSelectNone').click()");
      if (!/^o–,o– \| 0 of 2 ticked · ₹0\.00 · Select all leaves the 1 "To check" line\(s\) unticked.* \| true$/.test(s0)) return fail(`unselect all ${s0}`);
      const s1 = await sel("document.getElementById('postSelectAll').click()");
      if (!/^xRCT\/0046,o– \| 1 of 2 ticked · ₹2,000\.00/.test(s1)) return fail(`select all ${s1}`);
      const s2 = await sel("const b = document.querySelectorAll('#postTable input[data-key]'); b[1].click(); b[0].click()");
      if (!/^o–,xRCT\/0046 \| 1 of 2 ticked · ₹300\.00/.test(s2)) return fail(`numbers follow ticks ${s2}`);
      const s3 = await sel("const b = document.querySelectorAll('#postTable input[data-key]'); b[0].click()");
      if (!/^xRCT\/0046,xRCT\/0047 \| 2 of 2 ticked · ₹2,300\.00/.test(s3)) return fail(`both ticked ${s3}`);
      await sel("document.querySelectorAll('#postTable input[data-key]')[1].click()");
      if (process.env.SHOT) fs.writeFileSync(process.env.SHOT, (await wc.capturePage()).toPNG());
      // Mouse wheel in Check before posting (0.23.1): over the heading the pop-up's body scrolls; at the table's top too.
      {
        const wheelAt = async (x, y, down) => {
          wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) }); await wait(60);
          wc.sendInputEvent({ type: 'mouseWheel', x: Math.round(x), y: Math.round(y), deltaX: 0, deltaY: down ? -120 : 120, wheelTicksY: down ? -1 : 1, canScroll: true });
          await wait(450);
        };
        const pos = await js(`(() => { const b = document.querySelector('#postTable tbody'); for (let i = 0; i < 80; i++) b.insertAdjacentHTML('beforeend', '<tr class="wheel-filler"><td>filler ' + i + '</td></tr>'); const body = document.getElementById('postBody'); const pad = document.createElement('div'); pad.id = 'wheelPad'; pad.style.height = '900px'; body.appendChild(pad); body.scrollTop = 0; const h = document.querySelector('#postDialog .dialog-head').getBoundingClientRect(); return { x: (h.left + h.right) / 2, y: (h.top + h.bottom) / 2 }; })()`);
        await wait(150);
        const pt = () => js(`[Math.round(document.getElementById('postBody').scrollTop), Math.round(document.getElementById('postTable').scrollTop)]`);
        let a = await pt(); await wheelAt(pos.x, pos.y, true); let b = await pt();
        if (!(b[0] > a[0])) return fail(`wheel over the pop-up heading didn't scroll it ${a} ${b}`);
        await js(`(() => { const body = document.getElementById('postBody'); const t = document.getElementById('postTable'); body.scrollTop += t.getBoundingClientRect().top - body.getBoundingClientRect().top - 40; t.scrollTop = 0; })()`); await wait(150);
        const tp = await js(`(() => { const r = document.getElementById('postTable').getBoundingClientRect(); return { x: (r.left + r.right) / 2, y: r.top + 60 }; })()`);
        a = await pt(); await wheelAt(tp.x, tp.y, false); b = await pt();
        if (!(b[0] < a[0] && b[1] === 0)) return fail(`wheel up at the preview table's top didn't scroll the pop-up ${a} ${b}`);
        await js(`document.querySelectorAll('#postTable tr.wheel-filler').forEach((r) => r.remove()); document.getElementById('wheelPad').remove(); document.getElementById('postBody').scrollTop = 0`);
        wc.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
      }
      await contrast('posting preview');
      await js(`(() => { const c = document.getElementById('backupConfirmed'); c.checked = true; c.dispatchEvent(new Event('change')); document.getElementById('postForm').requestSubmit(); })()`);
      await wait(400);
      if (requests.some((b) => /Import Data/.test(b))) return fail('posted before the confirmation');
      const conf = await js(`document.getElementById('confirmDialog').open + ' | ' + document.getElementById('confirmTitle').textContent + ' | ' + [...document.querySelectorAll('#confirmBody td')].map((t) => t.textContent).join(';')`);
      if (!/^true \| Post 1 entry into Tally\? \| Dr Test Bank \(bank\);1;₹2,000\.00;Cr Test Receipts;1;₹2,000\.00;e-Fund Transfer;1;₹2,000\.00$/.test(conf)) return fail(`confirm shows ${conf}`);
      if (process.env.SHOT_CONFIRM) fs.writeFileSync(process.env.SHOT_CONFIRM, (await wc.capturePage()).toPNG());
      await contrast('post confirm');
      await js(`document.getElementById('confirmForm').requestSubmit()`);
      await wait(2000);
      const prog = await js(`document.querySelector('#postProgress .plabel').textContent + ' ' + document.querySelector('#postProgress .bar').getAttribute('aria-valuenow')`);
      if (prog !== '1 posted, 1 found in Tally 100') return fail(`post progress ${prog}`);
      const done = await js(`document.getElementById('postMessage').textContent + ' | ' + [...document.querySelectorAll('#postTable .landed')].length`);
      if (!/Posted 1 into "Test Co \(Backup\)"; 1 found in Tally on read-back/.test(done) || !/\| 1$/.test(done)) return fail(`post shows ${done}`);
      const writes = requests.filter((b) => !/<TALLYREQUEST>Export<\/TALLYREQUEST>/.test(b));
      if (writes.length !== 1 || !/<VOUCHERNUMBER>RCT\/0046<\/VOUCHERNUMBER>/.test(writes[0]) || !/600000222222/.test(writes[0]) || !/Rs\. 2,000\.00/.test(writes[0])) return fail('wrong import sent');
      if (requests.some((b) => /SVFROMDATE[^>]*>(\d+)<\/SVFROMDATE><SVTODATE[^>]*>(?!\1)/.test(b))) return fail('asked Tally for a date range');
      if (requests.some((b) => /BRCTakenNumbers/.test(b))) return fail('asked Tally for the whole year');
      const after = await js(`window.brc.getSettings()`);
      if (after.sbiLastSerial !== 'RCT/0046' || after.backupConfirmed !== true) return fail(`settings after post ${after.sbiLastSerial} ${after.backupConfirmed}`);
      const again = await js(`window.brc.previewPost('2026-12-10', 'sbi')`);
      if (again.vouchers.length !== 1 || !again.vouchers[0].hold || again.cleared !== 2) return fail(`second preview ${again.vouchers.length} ${again.cleared}`);
      // A ticked "To check" line posts too.
      const hold = await js(`window.brc.post('2026-12-10', 'sbi', [${JSON.stringify('KEY')}], false)`.replace('"KEY"', JSON.stringify(again.vouchers[0].key)));
      if (hold.posted !== 1 || hold.landedCount !== 1 || hold.landed[0].number !== 'RCT/0047') return fail(`to-check post ${JSON.stringify(hold.landed)}`);
      const lastWrite = requests.filter((b) => /Import Data/.test(b)).pop();
      if (!/<TRANSACTIONTYPE>Cash<\/TRANSACTIONTYPE>/.test(lastWrite) || !/<TRANSACTIONTYPE>e-Fund Transfer<\/TRANSACTIONTYPE>/.test(writes[0])) return fail('transaction type by search not used');
      if (!writes.concat([lastWrite]).every((w) => /<STATUS>No<\/STATUS><PAYMENTMODE>Transacted<\/PAYMENTMODE>/.test(w) && /<PAYMENTFAVOURING>Test Receipts<\/PAYMENTFAVOURING>/.test(w))) return fail('posted bank details have no payment mode');
      if (!writes.concat([lastWrite]).some((w) => /<NARRATION>BY TRANSFER-UPI\/CR\/600000222222\/TEST TWO\/X\/y-- Ref No\. CHQ TESTREF Rs\. 2,000\.00<\/NARRATION>/.test(w))) return fail(`posted narration ${writes.concat([lastWrite]).map((w) => /<NARRATION>[^<]*/.exec(w)).join(' / ')}`);
      if (writes.concat([lastWrite]).some((w) => /CASH DEPOSIT Ref No/.test(w))) return fail('reference added to a line not found by the search');
      if (process.env.SHOT_DONE) fs.writeFileSync(process.env.SHOT_DONE, (await wc.capturePage()).toPNG());

      // ---------- Bank reconciliation: read only, both sides, one date at a time ----------
      await js(`document.getElementById('postDialog').close()`);
      // Settings: compare a posted receipt with another voucher, field by field, read only.
      {
        const before = requests.length;
        out = path.join(dir, 'compare.txt');
        await js(`(() => { document.getElementById('openSettings').click(); document.getElementById('diagDate').value = '2026-12-10'; })()`);
        const typed = await js(`document.getElementById('diagType').value`);
        if (typed !== 'Receipt') return fail(`compare voucher type ${typed}`);
        await js(`document.getElementById('diagRead').click()`); await wait(600);
        const opts = await js(`[...document.getElementById('diagA').options].map((o) => o.textContent.split(' · ')[0]).join(',')`);
        if (opts !== 'R1,R2,RCT/0046,RCT/0047') return fail(`compare list ${opts}`);
        await js(`(() => { document.getElementById('diagA').value = '2'; document.getElementById('diagB').value = '0'; document.getElementById('diagCompare').click(); })()`);
        const keyRows = await js(`[...document.querySelectorAll('#diagResult tr.key td.path')].map((t) => t.textContent).join('|')`);
        if (!/ALLLEDGERENTRIES.LIST\[Test Bank\]\/BANKALLOCATIONS.LIST\/PAYMENTMODE/.test(keyRows) || /VOUCHERNUMBER/.test(keyRows)) return fail(`compare rows ${keyRows}`);
        await js(`document.getElementById('diagSave').click()`); await wait(300);
        const txt = fs.readFileSync(out, 'utf8');
        if (!/Differences that are likely the cause/.test(txt) || !/PAYMENTMODE = Transacted/.test(txt)) return fail('compare text file');
        if (requests.slice(before).some((b) => !/<TALLYREQUEST>Export<\/TALLYREQUEST>/.test(b) || !/<SVFROMDATE[^>]*>20261210<\/SVFROMDATE><SVTODATE[^>]*>20261210</.test(b))) return fail('compare was not a one-date read');
        if (process.env.SHOT_DIAG) { await js(`document.getElementById('diagResult').scrollIntoView({ block: 'end' })`); await wait(150); }
        if (process.env.SHOT_DIAG) fs.writeFileSync(process.env.SHOT_DIAG, (await wc.capturePage()).toPNG());
        // Fix receipts posted before 0.10.3: nothing to fix while the Cr ledger is not a bank ledger.
        await js(`(() => { document.getElementById('fixBank').value = 'sbi'; document.getElementById('fixDate').value = '2026-12-10'; document.getElementById('fixRead').click(); })()`); await wait(600);
        const notBank = await js(`document.getElementById('fixMessage').textContent`);
        if (!/not in Settings › Post as Inter Bank Transfer/.test(notBank)) return fail(`fix not-bank ${notBank}`);
        // With the Cr ledger under a bank group, the posted receipt is offered, and only the ticked one is changed after the confirm.
        fixMode = true;
        await js(`document.getElementById('fixRead').click()`); await wait(700);
        const fixRows = await js(`[...document.querySelectorAll('#fixList input[type=checkbox]')].map((b) => b.dataset.number).join(',')`);
        const fixMsg = await js(`document.getElementById('fixMessage').textContent`);
        if (!fixRows || /R1|R2/.test(fixRows)) return fail(`fix rows ${fixRows} / ${fixMsg}`);
        const firstFix = fixRows.split(',')[0];
        const writesPre = requests.filter((b) => /Import Data/.test(b)).length;
        await js(`document.getElementById('fixRun').click()`); await wait(200);
        const confirmText = await js(`document.getElementById('fixConfirm').hidden + ' ' + document.getElementById('fixConfirmText').textContent`);
        if (!/^false This changes \d+ voucher/.test(confirmText)) return fail(`fix confirm ${confirmText}`);
        if (requests.filter((b) => /Import Data/.test(b)).length !== writesPre) return fail('fix wrote before the confirm');
        await js(`document.getElementById('fixNo').click()`); await wait(100);
        await js(`(() => { document.querySelectorAll('#fixList input[type=checkbox]').forEach((b) => { b.checked = b.dataset.number === ${JSON.stringify(firstFix)}; }); })()`);
        await js(`document.getElementById('fixRun').click()`); await wait(100);
        await js(`document.getElementById('fixYes').click()`); await wait(1200);
        const fixDone = await js(`document.getElementById('fixMessage').textContent`);
        if (altered.join(',') !== firstFix || !/^1 of 1 fixed/.test(fixDone) || !/each now has the new bank details/.test(fixDone)) return fail(`fix result ${altered.join(',')} / ${fixDone}`);
        const after = imported.find((v) => v.includes(`<VOUCHERNUMBER>${firstFix}</VOUCHERNUMBER>`));
        if (!/<TRANSACTIONTYPE>Inter Bank Transfer<\/TRANSACTIONTYPE><TRANSFERMODE>NEFT<\/TRANSFERMODE><PAYMENTFAVOURING>Test Receipts<\/PAYMENTFAVOURING><BANKPARTYNAME>Test Receipts<\/BANKPARTYNAME>/.test(after)) return fail('fixed voucher bank details');
        if (process.env.SHOT_FIX) { await js(`document.getElementById('fixMessage').scrollIntoView({ block: 'end' })`); await wait(150); fs.writeFileSync(process.env.SHOT_FIX, (await wc.capturePage()).toPNG()); }
        fixMode = false;
        // Settings › Post as Inter Bank Transfer: a pair typed in is listed and kept with Save.
        await js(`(() => { document.getElementById('ibBank').value = 'Test Bank'; document.getElementById('ibLedger').value = 'Test Receipts'; document.getElementById('ibAdd').click(); })()`); await wait(100);
        const pairText = await js(`document.getElementById('interBankPairs').textContent`);
        if (!/Test Bank → Test Receipts/.test(pairText)) return fail(`pair list ${pairText}`);
        if (process.env.SHOT_PAIR) { await js(`document.getElementById('ibAdd').scrollIntoView({ block: 'center' })`); await wait(150); fs.writeFileSync(process.env.SHOT_PAIR, (await wc.capturePage()).toPNG()); }
        await js(`document.getElementById('saveSettings').click()`); await wait(600);
        const savedPairs = await js(`window.brc.getSettings().then((s) => JSON.stringify(s.interBankPairs))`);
        if (savedPairs !== '[{"bank":"Test Bank","ledger":"Test Receipts"}]') return fail(`pairs saved ${savedPairs}`);
        await js(`document.getElementById('settings').close()`);
      }
      const writesBefore = requests.filter((b) => !/<TALLYREQUEST>Export<\/TALLYREQUEST>/.test(b)).length;
      const recoStart = requests.length;
      await js(`document.getElementById('navReco').click()`);
      await wait(500);
      const views = await js(`document.getElementById('dailyView').hidden + ' ' + document.getElementById('recoView').hidden + ' ' + document.getElementById('navReco').getAttribute('aria-current') + ' ' + document.getElementById('recoRun').disabled`);
      if (views !== 'true false page true') return fail(`reco view ${views}`);
      openFile = recoStmt;
      await js(`document.getElementById('recoOpen').click()`);
      await wait(800);
      const opened = await js(`document.getElementById('recoFrom').value + ' ' + document.getElementById('recoTo').value + ' ' + document.querySelectorAll('#recoSTable tbody tr').length + ' ' + document.getElementById('recoRun').disabled`);
      if (opened !== '2026-12-10 2026-12-11 5 false') return fail(`reco opened ${opened}`);
      await js(`document.getElementById('recoRun').click()`);
      await wait(1800);
      const recoReqs = requests.slice(recoStart);
      if (recoReqs.some((b) => !/<TALLYREQUEST>Export<\/TALLYREQUEST>/.test(b))) return fail('reconciliation wrote to Tally');
      if (recoReqs.some((b) => /SVFROMDATE[^>]*>(\d+)<\/SVFROMDATE><SVTODATE[^>]*>(?!\1)/.test(b))) return fail('reconciliation asked Tally for a date range');
      const rr = await js(`({ s: [...document.querySelectorAll('#recoSTable tbody .pill')].map((p) => p.textContent).join(','), t: [...document.querySelectorAll('#recoTTable tbody .pill')].map((p) => p.textContent).join(','), cards: [...document.querySelectorAll('#recoSummary .card strong')].map((e) => e.textContent).join('|'), msg: document.getElementById('recoMessage').textContent })`);
      if (rr.s !== 'Matched,Matched,Matched,Matched,Not in Tally') return fail(`reco statement ${JSON.stringify(rr)}`);
      if (rr.t !== 'Matched,Not in bank,Matched,Matched,Matched,Not in bank') return fail(`reco tally ${JSON.stringify(rr)}`);
      if (rr.cards !== '4 of 5|Differ by − ₹358.00|− ₹1,259.00|− ₹901.00') return fail(`reco cards ${rr.cards}`);
      if (recoReqs.some((b) => /BRCLedgerBalance/.test(b))) return fail('reconciliation still reads the ledger balance');
      const made = await js(`[...document.querySelectorAll('#recoSummary table tbody tr')].map((tr) => [...tr.cells].map((c) => c.textContent.trim()).filter(Boolean).join(' ')).join(' / ')`);
      if (/balance/i.test(made) || !/Net total − ₹1,259.00 − ₹901.00 − ₹358.00/.test(made) || !/Debits in the bank, not in Tally \(1\) Show − ₹59.00/.test(made)) return fail(`reco check table ${made}`);
      // P1's bank details have no payment mode while the posted receipts have one: flagged.
      const gap = await js(`[...document.querySelectorAll('#recoTTable small.brs-gap')].map((e) => e.closest('td').querySelector('b').textContent).join(',') + '|' + /Not in Tally BRS/.test(document.getElementById('recoSummary').textContent)`);
      if (gap !== 'P1|true') return fail(`not in Tally BRS flag ${gap}`);
      const res = await js(`window.brc.recoGet('sbi')`);
      const hows = res.result.pairs.map((p) => p.how).sort().join(',');
      if (hows !== 'Amount and date,Cheque no.,UTR,UTR') return fail(`reco matched by ${hows}`);
      // Filters: Tally by voucher number, statement by "Show" debits not in Tally.
      await js(`(() => { const v = document.getElementById('ftVch'); v.value = 'P2'; v.dispatchEvent(new Event('input')); })()`);
      const ftv = await js(`document.querySelectorAll('#recoTTable tbody tr').length + ' ' + document.querySelector('#recoTTable tbody td:nth-child(2) b').textContent`);
      if (ftv !== '1 P2') return fail(`tally filter ${ftv}`);
      await js(`(() => { const v = document.getElementById('ftVch'); v.value = ''; v.dispatchEvent(new Event('input')); document.querySelector('#recoSummary button[data-show="bankOut"]').click(); })()`);
      const shownOut = await js(`[...document.querySelectorAll('#recoSTable tbody td:nth-child(2)')].map((t) => t.textContent).join('|')`);
      if (shownOut !== 'SERVICE CHARGES') return fail(`show debits not in Tally ${shownOut}`);
      await js(`(() => { for (const id of ['fsDir', 'fsStatus']) { const v = document.getElementById(id); v.value = ''; v.dispatchEvent(new Event('change')); } const a = document.getElementById('fsAmount'); a.value = '5000'; a.dispatchEvent(new Event('input')); })()`);
      await js(`document.querySelector('#recoSTable tr[data-pair]').click()`);
      const picked = await js(`document.querySelectorAll('#recoSplit tr.is-picked').length + ' ' + document.querySelector('#recoTTable tr.is-picked td:nth-child(2) b').textContent`);
      if (picked !== '2 P1') return fail(`matched pair highlight ${picked}`);
      await js(`(() => { const a = document.getElementById('fsAmount'); a.value = ''; a.dispatchEvent(new Event('input')); })()`);
      // Layout: the two tables are one screen tall, "Go to entries" scrolls the summary away,
      // the wheel over a table first brings it fully into view, and "Hide summary" hides it.
      {
        const { BrowserWindow } = require('electron');
        BrowserWindow.fromWebContents(wc).setSize(1400, 860); await wait(300);
        await js(`document.getElementById('recoView').scrollTop = 0`); await wait(100);
        const lay = await js(`(() => { const p = document.getElementById('recoView'); const sp = document.getElementById('recoSplit').getBoundingClientRect(); return { page: p.clientHeight, split: Math.round(sp.height), bar: !document.getElementById('recoBar').hidden }; })()`);
        if (!lay.bar || lay.split < lay.page - 100 || lay.split > lay.page) return fail(`reco tables height ${JSON.stringify(lay)}`);
        await js(`(() => { document.getElementById('recoSTable').dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true })); })()`); await wait(150);
        const wheeled = await js(`document.getElementById('recoView').scrollTop + ' ' + document.getElementById('recoSTable').scrollTop`);
        if (!/^[1-9]\d* 0$/.test(wheeled)) return fail(`wheel over the table did not move the page first ${wheeled}`);
        await js(`document.getElementById('recoGoEntries').click()`); await wait(300);
        const went = await js(`(() => { const p = document.getElementById('recoView').getBoundingClientRect(); const b = document.getElementById('recoBar').getBoundingClientRect(); const s = document.getElementById('recoSplit').getBoundingClientRect(); const sum = document.getElementById('recoSummary').getBoundingClientRect(); return { bar: Math.round(b.top - p.top), splitEnd: Math.round(p.bottom - s.bottom), summaryGone: sum.bottom <= p.top + 1 }; })()`);
        if (went.bar < 0 || went.bar > 30 || went.splitEnd < 0 || !went.summaryGone) return fail(`go to entries ${JSON.stringify(went)}`);
        await js(`document.getElementById('recoFocus').click()`); await wait(150);
        const focus = await js(`(() => { const p = document.getElementById('recoView'); return [getComputedStyle(document.getElementById('recoSummary')).display, getComputedStyle(p.querySelector('.reco-tools')).display, document.getElementById('recoFocus').textContent, document.getElementById('recoGoEntries').hidden, p.scrollHeight <= p.clientHeight + 140].join('|'); })()`);
        if (focus !== 'none|none|Show summary|true|true') return fail(`hide summary ${focus}`);
        if (process.env.SHOT_FOCUS) fs.writeFileSync(process.env.SHOT_FOCUS, (await wc.capturePage()).toPNG());
        await js(`document.getElementById('recoFocus').click()`); await wait(150);
        const back = await js(`getComputedStyle(document.getElementById('recoSummary')).display + '|' + document.getElementById('recoFocus').textContent + '|' + document.getElementById('recoView').scrollTop`);
        if (back !== 'grid|Hide summary|0') return fail(`show summary ${back}`);
      }
      if (process.env.SHOT_RECO) {
        const { BrowserWindow } = require('electron');
        BrowserWindow.fromWebContents(wc).setSize(1600, 1000);
        await wait(500); await js(`document.getElementById('recoView').scrollTop = 0`); await wait(200);
        fs.writeFileSync(process.env.SHOT_RECO, (await wc.capturePage()).toPNG());
      }
      await js(`document.getElementById('recoView').scrollTop = 0`); await contrast('reconciliation');
      out = path.join(dir, 'reco-out.xlsx');
      await js(`document.getElementById('recoSave').click()`);
      await wait(800);
      const rb = XLSX.read(fs.readFileSync(out), { type: 'buffer' });
      if (rb.SheetNames.join('|') !== 'Reconciliation|Statement|Tally|Matched') return fail(`reco workbook ${rb.SheetNames.join('|')}`);
      const recoSheet = XLSX.utils.sheet_to_json(rb.Sheets.Reconciliation, { header: 1 });
      const diffRow = recoSheet.find((r) => r[0] === 'Net total for the period');
      if (!diffRow || diffRow[3] !== -358) return fail(`reco workbook difference ${JSON.stringify(diffRow)}`);
      if (recoSheet.some((r) => /balance/i.test(String(r[0] || '')))) return fail('reco workbook still has balance rows');
      if (requests.filter((b) => !/<TALLYREQUEST>Export<\/TALLYREQUEST>/.test(b)).length !== writesBefore) return fail('reconciliation wrote to Tally');
      await js(`document.getElementById('nav-sbi').click()`);
      if (await js(`document.getElementById('dailyView').hidden || !document.getElementById('recoView').hidden`)) return fail('back to Daily check');
      // ---------- Second bank: its own section, a ledger per line, bill-wise ledgers On Account ----------
      {
        if (await js(`document.getElementById('bankTitle').textContent !== 'SBI' || !!document.getElementById('bank') || document.getElementById('ledgerTools').hidden`)) return fail('SBI section has no ledger tools');
        await js(`(() => { document.getElementById('openSettings').click(); const f = { otherName: 'Axis Test Bank', otherLedger: 'Axis Test', otherVoucherType: 'Receipt', otherLastSerial: 'RCT/0050', otherTargetLedger: 'Test Receipts', otherTransactionType: 'e-Fund Transfer' }; for (const [k, v] of Object.entries(f)) document.getElementById(k).value = v; document.getElementById('settingsForm').requestSubmit(); })()`);
        await wait(800);
        await js(`document.getElementById('nav-other').click()`); await wait(400);
        const sec = await js(`[document.getElementById('bankTitle').textContent, document.getElementById('nav-other').getAttribute('aria-current'), document.getElementById('nav-sbi').getAttribute('aria-current'), /10\\/12\\/2026/.test(document.querySelector('#nav-other small').textContent), document.querySelector('#nav-other .nav-text').firstChild.textContent].join('|')`);
        if (sec !== 'Axis Test Bank|page||true|Axis Test Bank') return fail(`second bank section ${sec}`);
        openFile = stmt;
        await js(`document.getElementById('openStatement').click()`); await wait(800);
        await js(`(() => { const q = document.getElementById('search'); q.value = 'test one'; q.dispatchEvent(new Event('input')); const l = document.getElementById('searchLedger'); l.value = 'Test Customer'; l.dispatchEvent(new Event('input')); })()`);
        if (await js(`document.getElementById('ledgerTools').hidden || document.getElementById('applyLedger').disabled`)) return fail('ledger by search not offered for the second bank');
        await js(`document.getElementById('applyLedger').click()`); await wait(600);
        await js(`(() => { const q = document.getElementById('search'); q.value = ''; q.dispatchEvent(new Event('input')); })()`);
        const lcells = await js(`(async () => [...document.querySelectorAll('#table tbody td.lcell')].map((t) => t.textContent).join(',') + ' ' + JSON.stringify((await window.brc.getSettings()).otherLedgerRules) + ' ' + (await window.brc.getSettings()).sbiLedgerRules)()`);
        if (lcells !== 'Test Customer,Test Receipts,Test Receipts,Test Receipts [{"match":"test one","ledger":"Test Customer"}] ') return fail(`ledger column ${lcells}`);
        await js(`document.getElementById('check').click()`); await wait(1200);
        if (process.env.SHOT_OTHER) fs.writeFileSync(process.env.SHOT_OTHER, (await wc.capturePage()).toPNG());
        const t0 = Date.now();
        await js(`document.getElementById('postTally').click()`);
        for (let i = 0; i < 100 && !(await js(`document.getElementById('postDialog').open`)); i += 1) await wait(50);
        const previewMs = Date.now() - t0; console.log(`second bank preview with ${(process.env.MANY_LEDGERS || 3000)} more ledgers: ${previewMs} ms`);
        if (previewMs > 4000) return fail(`second bank preview took ${previewMs} ms`);
        await wait(300);
        const notes2 = await js(`document.getElementById('postNotes').textContent`);
        if (!/Lines go ledger by ledger: the default ledger first/.test(notes2)) return fail(`second bank notes ${notes2}`);
        const pv2 = await js(`[...document.querySelectorAll('#postTable tbody tr')].map((r) => (r.querySelector('input[data-key]').checked ? 'x' : 'o') + (r.querySelector('input[data-key]').disabled ? 'd' : '') + ':' + r.querySelector('.ledger-pick').value + ':' + r.querySelector('.ledger-note').textContent + ':' + r.querySelector('[data-type-key]').getAttribute('data-type')).join(' / ') + ' | ' + /Cr the ledger on each line/.test(document.getElementById('postSetup').textContent)`);
        // Listed in posting order: the default ledger's lines first, then the search ledger's.
        if (pv2 !== 'x:Test Receipts:Default from Settings:e-Fund Transfer / o:Test Receipts:Default from Settings:e-Fund Transfer / x:Test Customer:By search: test one · On Account:e-Fund Transfer | true') return fail(`second bank preview ${pv2}`);
        if (process.env.SHOT_LEDGER) fs.writeFileSync(process.env.SHOT_LEDGER, (await wc.capturePage()).toPNG());
        const pick = (i, name) => js(`(() => { const p = document.querySelectorAll('#postTable .ledger-pick')[${i}]; p.value = ${JSON.stringify(name)}; p.dispatchEvent(new Event('change', { bubbles: true })); const r = p.closest('tr'); return [r.querySelector('input[data-key]').checked, r.querySelector('input[data-key]').disabled, p.value, r.querySelector('.ledger-note').textContent, r.querySelector('[data-type-key]').getAttribute('data-type')].join('|'); })()`);
        const unknown = await pick(0, 'No Such Ledger');
        if (unknown !== 'false|true|No Such Ledger|Tally has no ledger called "No Such Ledger".|e-Fund Transfer') return fail(`unknown ledger ${unknown}`);
        const holding = await pick(0, 'test holding');
        if (holding !== 'true|false|Test Holding|Picked for this line · bank account|Inter Bank Transfer') return fail(`picked ledger ${holding}`);
        // Transaction type: Set for ticked changes every ticked line; a line's own box wins over Inter Bank and is kept.
        const types = () => js(`[...document.querySelectorAll('#postTable [data-type-key]')].map((t) => t.getAttribute('data-type') + (t.querySelector('select').value ? '*' : '')).join(',')`);
        await js(`(() => { document.getElementById('postTypeAll').value = 'Cheque'; document.getElementById('postTypeApply').click(); })()`);
        const bulk = await types();
        if (bulk !== 'Cheque*,e-Fund Transfer,Cheque*') return fail(`set for ticked ${bulk}`);
        const typePick = (i, t) => js(`(() => { const s = document.querySelectorAll('#postTable select[data-type-pick]')[${i}]; s.value = ${JSON.stringify(t)}; s.dispatchEvent(new Event('change', { bubbles: true })); return s.closest('td').querySelector('.type-note').textContent; })()`);
        await typePick(2, '');
        const cashNote = await typePick(0, 'Cash');
        if (!/^Picked for this line · not Inter Bank/.test(cashNote) || await types() !== 'Cash*,e-Fund Transfer,e-Fund Transfer') return fail(`type pick ${cashNote} ${await types()}`);
        await wait(400);
        const keptType = await js(`window.brc.openDay('2026-12-10').then((d) => JSON.stringify(Object.values(d.banks.other.types || {})))`);
        if (keptType !== '["Cash"]') return fail(`type kept ${keptType}`);
        const keptPick = await js(`window.brc.openDay('2026-12-10').then((d) => Object.values(d.banks.other.ledgers || {}).join(',') + ' ' + Object.keys(d.banks.sbi.ledgers || {}).length)`);
        if (keptPick !== 'Test Holding 0') return fail(`pick kept ${keptPick}`);
        // Post only the bill-wise line, through the confirm.
        await js(`(() => { const b = document.querySelectorAll('#postTable input[data-key]'); b[0].click(); document.getElementById('postForm').requestSubmit(); })()`); await wait(400);
        const conf2 = await js(`[...document.querySelectorAll('#confirmBody td')].map((t) => t.textContent).join(';')`);
        if (!/^Dr Axis Test \(bank\);1;₹1,500\.00;Cr Test Customer \(On Account\);1;₹1,500\.00;/.test(conf2)) return fail(`second bank confirm ${conf2}`);
        const writes0 = requests.filter((b) => /Import Data/.test(b)).length;
        await js(`document.getElementById('confirmForm').requestSubmit()`); await wait(2000);
        const w2 = requests.filter((b) => /Import Data/.test(b));
        if (w2.length !== writes0 + 1) return fail(`second bank posted ${w2.length - writes0}`);
        const x = w2[w2.length - 1];
        if (!/<LEDGERNAME>Test Customer<\/LEDGERNAME><ISDEEMEDPOSITIVE>No<\/ISDEEMEDPOSITIVE><ISPARTYLEDGER>Yes<\/ISPARTYLEDGER><AMOUNT>1500\.00<\/AMOUNT><BILLALLOCATIONS\.LIST><BILLTYPE>On Account<\/BILLTYPE><AMOUNT>1500\.00<\/AMOUNT><\/BILLALLOCATIONS\.LIST>/.test(x) || !/<LEDGERNAME>Axis Test<\/LEDGERNAME>/.test(x) || !/600000111111/.test(x) || /<LEDGERNAME>Axis Test[\s\S]*<BILLALLOCATIONS\.LIST>/.test(x)) return fail(`second bank voucher ${x.slice(0, 900)}`);
        const res2 = await js(`[...document.querySelectorAll('#postTable thead th')].map((t) => t.textContent).join(',') + ' | ' + document.querySelector('#postTable tbody tr').children[2].textContent`);
        if (!/Cr ledger/.test(res2) || !/Test Customer On Account/.test(res2)) return fail(`second bank result ${res2}`);
        // A second post with the ledger the preview did not show is refused.
        const again2 = await js(`window.brc.previewPost('2026-12-10', 'other')`);
        const k = again2.vouchers.find((v) => !v.hold).key;
        const refused = await js(`window.brc.post('2026-12-10', 'other', [${JSON.stringify(k)}], true, ${JSON.stringify(again2.lastSerial)}, { ${JSON.stringify(k)}: 'Test Receipts' }).then(() => 'posted', (e) => e.message)`);
        if (!/is not the one shown \(Test Holding now\)\. Nothing was posted/.test(refused) || requests.filter((b) => /Import Data/.test(b)).length !== writes0 + 1) return fail(`ledger guard ${refused}`);
        const refusedType = await js(`window.brc.post('2026-12-10', 'other', [${JSON.stringify(k)}], true, ${JSON.stringify(again2.lastSerial)}, { ${JSON.stringify(k)}: 'Test Holding' }, { ${JSON.stringify(k)}: 'Inter Bank Transfer' }).then(() => 'posted', (e) => e.message)`);
        if (!/transaction type of 1 ticked entry is not the one shown \(Cash now\)\. Nothing was posted/.test(refusedType) || requests.filter((b) => /Import Data/.test(b)).length !== writes0 + 1) return fail(`type guard ${refusedType}`);
        await js(`document.getElementById('postDialog').close()`);
        // The page's table is one screen tall and scrolls inside.
        const tableH = await js(`document.getElementById('table').getBoundingClientRect().height`);
        if (tableH < 420) return fail(`table height ${tableH}`);
        // Settings: one section per bank; the second bank's ledger rules are listed there and can be added.
        await js(`document.getElementById('openSettings').click()`); await wait(300);
        const setUi = await js(`[document.getElementById('otherSetHead').textContent, document.querySelector('#otherSettings .rule-list').textContent, !!document.querySelector('#sbiSettings #sbiTargetLedger'), !!document.querySelector('#otherSettings #otherTargetLedger')].join('|')`);
        if (setUi !== 'Axis Test Bank|Send to ledger 1"test one" → Test Customer×|true|true') return fail(`settings per bank ${setUi}`);
        if (process.env.SHOT_BANKSET) fs.writeFileSync(process.env.SHOT_BANKSET, (await wc.capturePage()).toPNG());
        // Each bank's own Inter Bank tick is the pair "bank ledger → default ledger" in the shared list.
        const ibTick = await js(`(() => { const t = document.getElementById('otherInterBank'); const was = t.checked; t.click(); const on = document.getElementById('interBankPairs').textContent; t.click(); return [was, /Axis Test → Test Receipts/.test(on), /Axis Test → Test Receipts/.test(document.getElementById('interBankPairs').textContent), t.checked].join('|'); })()`);
        if (ibTick !== 'false|true|false|false') return fail(`bank inter bank tick ${ibTick}`);
        await js(`(() => { const b = document.getElementById('otherSettings'); b.querySelector('[data-r="kind"]').value = 'LedgerRules'; b.querySelector('[data-r="match"]').value = 'test two'; b.querySelector('[data-r="value"]').value = 'Test Holding'; b.querySelector('[data-r="add"]').click(); document.getElementById('settingsForm').requestSubmit(); })()`); await wait(600);
        const lrSaved = await js(`window.brc.getSettings().then((s) => s.otherLedgerRules.map((r) => r.match + '=' + r.ledger).join(','))`);
        if (lrSaved !== 'test two=Test Holding,test one=Test Customer') return fail(`settings ledger rules ${lrSaved}`);
        await js(`document.getElementById('nav-sbi').click()`); await wait(300);
        if (await js(`document.getElementById('bankTitle').textContent !== 'SBI' || document.getElementById('nav-sbi').getAttribute('aria-current') !== 'page'`)) return fail('back to SBI');
      }
      // ---------- A bank account added from the sidebar: its own section and settings, then removed ----------
      {
        await js(`document.getElementById('addBankNav').click()`); await wait(200);
        await js(`(() => { document.getElementById('newBankName').value = 'Test New Bank'; document.getElementById('newBankLedger').value = 'Test Bank'; document.getElementById('addBankForm').requestSubmit(); })()`); await wait(800);
        const added = await js(`(async () => { const s = await window.brc.getSettings(); return [s.banks.map((b) => b.id + '=' + b.name).join(','), s.bank1Ledger, document.getElementById('settings').open, !document.querySelector('#bank1Settings').hidden, !!document.getElementById('nav-bank1')].join('|'); })()`);
        if (added !== 'sbi=SBI,other=Axis Test Bank,bank1=Test New Bank|Test Bank|true|true|true') return fail(`bank added ${added}`);
        if (process.env.SHOT_NEWBANK) fs.writeFileSync(process.env.SHOT_NEWBANK, (await wc.capturePage()).toPNG());
        await js(`(() => { document.getElementById('bank1VoucherType').value = 'Receipt'; document.getElementById('bank1TargetLedger').value = 'Test Receipts'; const b = document.getElementById('bank1Settings'); b.querySelector('[data-r="kind"]').value = 'RefRules'; b.querySelector('[data-r="kind"]').dispatchEvent(new Event('change', { bubbles: true })); b.querySelector('[data-r="match"]').value = 'test two'; b.querySelector('[data-r="add"]').click(); document.getElementById('settingsForm').requestSubmit(); })()`); await wait(700);
        const kept = await js(`window.brc.getSettings().then((s) => [s.bank1VoucherType, s.bank1TargetLedger, s.bank1RefRules.join(','), (s.sbiRefRules || []).join(',')].join('|'))`);
        if (kept !== 'Receipt|Test Receipts|test two|test two') return fail(`new bank settings ${kept}`);
        await js(`document.getElementById('nav-bank1').click()`); await wait(400);
        const page = await js(`[document.getElementById('bankTitle').textContent, document.getElementById('setupNote').hidden, document.getElementById('nav-bank1').getAttribute('aria-current')].join('|')`);
        if (page !== 'Test New Bank|true|page') return fail(`new bank page ${page}`);
        openFile = stmt;
        await js(`document.getElementById('openStatement').click()`); await wait(800);
        const hits = await js(`document.getElementById('refRules').textContent`);
        if (!/"test two" 1 line/.test(hits)) return fail(`rule hits ${hits}`);
        await js(`document.getElementById('openSettings').click()`); await wait(300);
        await js(`document.querySelector('#bank1Settings [data-remove-bank]').click()`); await wait(200);
        const askText = await js(`document.getElementById('removeBankDialog').open + ' ' + document.getElementById('removeBankText').textContent`);
        if (!/^true Its settings and its 1 rule\(s\) go/.test(askText)) return fail(`remove ask ${askText}`);
        await js(`document.getElementById('removeBankForm').requestSubmit()`); await wait(800);
        const gone = await js(`(async () => { const s = await window.brc.getSettings(); return [s.banks.map((b) => b.id).join(','), s.bank1Ledger === undefined, !!document.getElementById('nav-bank1'), document.getElementById('bankTitle').textContent].join('|'); })()`);
        if (gone !== 'sbi,other|true|false|SBI') return fail(`bank removed ${gone}`);
        await js(`document.getElementById('settings').close()`);
      }
      if (process.env.SHOT_SET) { await js(`document.getElementById('openSettings').click()`); await wait(500); fs.writeFileSync(process.env.SHOT_SET, (await wc.capturePage()).toPNG()); }
      if (contrastBad.length) { console.log(JSON.stringify(contrastBad, null, 1)); return fail(`${contrastBad.length} text(s) below the contrast floor`); }
      console.log('PASS', JSON.stringify(counts), `${readOnly} read-only requests, then 1 voucher posted and read back; second bank: ledger by search, pick, On Account posted; reconciliation 4 matched, 4 of 5 rows in Tally, totals differ by 358, read only`);
      app.exit(0);
    } catch (err) { fail(err.message); }
  }));
  require('../src/main.cjs');
});
setTimeout(() => fail('timeout'), 240000); // the contrast check in 11 colour sets takes most of it
