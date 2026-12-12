'use strict';
// Run: xvfb-run -a node_modules/.bin/electron --no-sandbox --disable-gpu test/check-electron-smoke.cjs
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
  [46366, 46366, 'BY TRANSFER-UPI/CR/600000222222/TEST TWO/X/y--', '', 1, ' ', 2000, 1],
  [46366, 46366, 'CASH DEPOSIT', '', 1, ' ', 300, 1],
  [46367, 46367, 'BY TRANSFER-UPI/CR/600000333333/TEST THREE/X/y--', '', 1, ' ', 400, 1]];
const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Sheet1');
const stmt = path.join(dir, 'statement.xlsx'); fs.writeFileSync(stmt, XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }));
const out = path.join(dir, 'out.xlsx');
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [stmt] });
dialog.showSaveDialog = async () => ({ canceled: false, filePath: out });

const requests = [];
const tally = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => { body += c; }); req.on('end', () => {
    requests.push(body);
    let data = '';
    if (/BRCLedgerList/.test(body)) data = '<LEDGER NAME="Test Bank"><PARENT>Bank Accounts</PARENT></LEDGER>';
    else data = '<VOUCHER VCHTYPE="Receipt"><DATE>20261210</DATE><VOUCHERNUMBER>R1</VOUCHERNUMBER><NARRATION>UPI 600000111111</NARRATION>'
      + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Bank</LEDGERNAME><AMOUNT>-1500.00</AMOUNT></ALLLEDGERENTRIES.LIST>'
      + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Party</LEDGERNAME><AMOUNT>1500.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>'
      + '<VOUCHER VCHTYPE="Receipt"><DATE>20261210</DATE><VOUCHERNUMBER>R2</VOUCHERNUMBER><NARRATION>cheque</NARRATION>'
      + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Bank</LEDGERNAME><AMOUNT>-999.00</AMOUNT></ALLLEDGERENTRIES.LIST>'
      + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Party</LEDGERNAME><AMOUNT>999.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>';
    res.end(`<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION>${data}</COLLECTION></DATA></BODY></ENVELOPE>`);
  });
});

const fail = (why) => { console.log('FAIL', why); app.exit(1); };
tally.listen(0, '127.0.0.1', () => {
  const port = tally.address().port;
  app.on('web-contents-created', (_e, wc) => wc.on('did-finish-load', async () => {
    try {
      const js = (s) => wc.executeJavaScript(s);
      const wait = (ms) => new Promise((res) => setTimeout(res, ms));
      await js(`window.brc.saveSettings({ host: '127.0.0.1', port: ${port}, sbiLedger: 'test bank', sbiVoucherType: 'Receipt', sbiLastSerial: 'RCT/0042', sbiTargetLedger: 'Test Receipts' })`);
      const kept = await js(`window.brc.getSettings()`);
      if (kept.sbiLastSerial !== 'RCT/0042' || kept.sbiTargetLedger !== 'Test Receipts') return fail('import details not kept');
      // The page asks for the date first: pick 10/12/2026.
      await wait(500);
      if (!(await js(`document.getElementById('dateDialog').open`))) return fail('date not asked at start');
      await js(`document.getElementById('dateInput').value = '2026-12-10'; document.getElementById('dateForm').requestSubmit()`);
      await wait(600);
      const head = await js(`document.getElementById('workingDate').textContent`);
      if (!/10\/12\/2026/.test(head)) return fail(`working date shows ${head}`);
      await js(`document.getElementById('openStatement').click()`);
      await wait(800);
      const issue = await js(`document.getElementById('issue').hidden ? '' : document.getElementById('issue').textContent`);
      if (!/Date issue/.test(issue) || !/11\/12\/2026/.test(issue)) return fail(`issue shows "${issue}"`);
      const offdate = await js(`document.querySelectorAll('#table tr.offdate').length`);
      if (offdate !== 1) return fail(`offdate rows ${offdate}`);
      await js(`document.getElementById('check').click()`);
      await wait(1200);
      const shown = await js(`[...document.querySelectorAll('[data-count]')].map((e) => e.textContent).join(',') + ' ' + document.querySelectorAll('#table tbody tr').length`);
      if (shown !== '1,1,1,1,1,1 2') return fail(`page shows ${shown}`);
      const summary = await js(`[...document.querySelectorAll('#summary .card strong')].map((e) => e.textContent).join(',')`);
      if (summary !== '3,2,1,1,1,1') return fail(`summary shows ${summary}`);
      const cleared = await js(`(() => { document.querySelector('[data-tab="entered"]').click(); return document.querySelectorAll('#table .cleared').length; })()`);
      if (cleared !== 1) return fail(`cleared marks ${cleared}`);
      const day = await js(`window.brc.openDay('2026-12-10')`);
      const counts = Object.fromEntries(Object.entries(day.banks.sbi.result.totals).map(([k, v]) => [k, v.count]));
      await js(`window.brc.save('2026-12-10', 'sbi')`);
      const saved = XLSX.read(fs.readFileSync(out), { type: 'buffer' });
      if (saved.SheetNames.join('|') !== 'Summary|UTR report|Not entered|To check|Entered (cleared)|In Tally only|Other dates') return fail(saved.SheetNames.join('|'));
      if (requests.some((b) => !/<TALLYREQUEST>Export<\/TALLYREQUEST>/.test(b))) return fail('non-export request');
      if (!requests.some((b) => /20261210/.test(b)) || requests.some((b) => /20261211/.test(b))) return fail('asked Tally for the wrong date');
      // The date's page is kept: change to the 11th (empty), then back to the 10th from the list.
      await js(`document.getElementById('nextDay').click()`);
      await wait(600);
      const empty = await js(`document.querySelector('#table .empty') ? 1 : 0`);
      await js(`document.querySelector('#dayList button[data-date="2026-12-10"]').click()`);
      await wait(800);
      const back = await js(`document.querySelectorAll('[data-count]')[0].textContent + ' ' + document.getElementById('workingDate').textContent`);
      if (!empty || !/^1 .*10\/12\/2026/.test(back)) return fail(`page per date: empty=${empty} back=${back}`);
      console.log('PASS', JSON.stringify(counts), `${requests.length} read-only requests`);
      app.exit(0);
    } catch (err) { fail(err.message); }
  }));
  require('../src/main.cjs');
});
setTimeout(() => fail('timeout'), 30000);
