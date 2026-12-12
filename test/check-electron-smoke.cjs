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
  [46366, 46366, 'CASH DEPOSIT', '', 1, ' ', 300, 1]];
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
      await js(`window.brc.saveSettings({ host: '127.0.0.1', port: ${port}, sbiLedger: 'test bank' })`);
      const opened = await js(`window.brc.openStatement('sbi')`);
      if (opened.credits.length !== 3 || opened.headingRow !== 20) return fail(`statement ${JSON.stringify(opened.credits.length)}`);
      const r = await js(`window.brc.check()`);
      const counts = Object.fromEntries(Object.entries(r.totals).map(([k, v]) => [k, v.count]));
      if (JSON.stringify(counts) !== JSON.stringify({ notEntered: 1, toCheck: 1, entered: 1, tallyOnly: 1 })) return fail(JSON.stringify(counts));
      await js(`window.brc.save()`);
      const saved = XLSX.read(fs.readFileSync(out), { type: 'buffer' });
      if (saved.SheetNames.join('|') !== 'Not entered|To check|Entered|In Tally only') return fail(saved.SheetNames.join('|'));
      if (requests.some((b) => !/<TALLYREQUEST>Export<\/TALLYREQUEST>/.test(b))) return fail('non-export request');
      // The page itself: click through the same flow and read the tab counts.
      await js(`document.getElementById('openStatement').click()`);
      await new Promise((res) => setTimeout(res, 800));
      await js(`document.getElementById('check').click()`);
      await new Promise((res) => setTimeout(res, 1200));
      const shown = await js(`[...document.querySelectorAll('[data-count]')].map((e) => e.textContent).join(',') + ' ' + document.querySelectorAll('#table tbody tr').length`);
      if (shown !== '1,1,1,1 1') return fail(`page shows ${shown}`);
      console.log('PASS', JSON.stringify(counts), `${requests.length} read-only requests`);
      app.exit(0);
    } catch (err) { fail(err.message); }
  }));
  require('../src/main.cjs');
});
setTimeout(() => fail('timeout'), 30000);
