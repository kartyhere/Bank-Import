'use strict';
// Run: LICENSE_TEST_OFF=1 LOGIN_TEST_USER='TEST USER' xvfb-run -a node_modules/.bin/electron --no-sandbox --disable-gpu test/utr-rules-electron-smoke.cjs
// 0.23.0 (karty, 22 Dec 2026), against a fake Tally with made-up data:
// - a statement line whose reference is only in its Ref No. column, and one whose reference is in the Tally voucher's
//   Ref. No., both count as already entered and show as matched in the UTR report; with the Ref No. tick off in
//   Settings › UTR search the first is missed again (the cause of karty's missed matches);
// - Settings › UTR search: the ticks, a "not a UTR" rule, the try box with a pasted statement line, all saved;
// - "Look in: Ref No. only" on the page makes a rule that looks only in the Ref No. column, shown with its column;
// - the filters file carries the new rules and ticks. SHOT_UTR / SHOT_RULES = PNG files for pictures.
const { app, dialog } = require('electron');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const XLSX = require('xlsx');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brc-utr-'));
app.setPath('userData', dir);

const rows = [['Txn Date', 'Value Date', 'Description', 'Ref No./Cheque No.', 'Branch Code', 'Debit', 'Credit', 'Balance'],
  // The longest number in the description is an account number: the UTR column shows its last six (the wrong ones).
  [46366, 46366, 'BY TRANSFER-INB IMPS/P2A/99999999999999/TEST ONE', 'TRANSFER-SBIY 600000412345', 1, ' ', 2500, 1],
  // The reference is in the description; Tally has it in the voucher's Ref. No., not the narration.
  [46366, 46366, 'BY TRANSFER-NEFT*TEST0000001*N600000777777*TEST TWO', '', 1, ' ', 1000, 1],
  // Not in Tally; TRANSFER-SBIY is in its description, not its Ref No.
  [46366, 46366, 'TRANSFER-SBIY UPI/CR/600000555555/TEST THREE', '', 1, ' ', 300, 1]];
const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Sheet1');
const stmt = path.join(dir, 'statement.xlsx'); fs.writeFileSync(stmt, XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }));
const filtersOut = path.join(dir, 'filters.json');
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [stmt] });
dialog.showSaveDialog = async () => ({ canceled: false, filePath: filtersOut });

const requests = [];
const tally = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => { body += c; }); req.on('end', () => {
    requests.push(body);
    if (/<TALLYREQUEST>Import Data/.test(body)) { res.statusCode = 500; res.end('no writes in this test'); return; }
    let data = '';
    if (/BRCCompanyList/.test(body)) data = '<COMPANY NAME="Test Co"></COMPANY>';
    else if (/BRCLedgerList/.test(body)) data = '<LEDGER NAME="Test Bank"><PARENT>Bank Accounts</PARENT></LEDGER><LEDGER NAME="Test Receipts"><PARENT>Suspense A/c</PARENT></LEDGER>';
    else if (/BRCGroupList/.test(body)) data = '<GROUP NAME="Suspense A/c"><PARENT>Primary</PARENT></GROUP>';
    else if (/BRCVoucherTypes/.test(body)) data = '<VOUCHERTYPE NAME="Receipt"><PARENT>Receipt</PARENT><NUMBERINGMETHOD>Manual</NUMBERINGMETHOD></VOUCHERTYPE>';
    else if (/BRCLedgerVouchers/.test(body) && /20261210/.test(body)) data = '<VOUCHER VCHTYPE="Receipt"><DATE>20261210</DATE><VOUCHERNUMBER>R1</VOUCHERNUMBER><NARRATION>Recd TEST ONE ref 600000412345</NARRATION>'
      + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Bank</LEDGERNAME><AMOUNT>-2500.00</AMOUNT></ALLLEDGERENTRIES.LIST>'
      + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Party</LEDGERNAME><AMOUNT>2500.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>'
      + '<VOUCHER VCHTYPE="Receipt"><DATE>20261210</DATE><VOUCHERNUMBER>R2</VOUCHERNUMBER><NARRATION>Recd TEST TWO</NARRATION><REFERENCE>N600000777777</REFERENCE>'
      + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Bank</LEDGERNAME><AMOUNT>-1000.00</AMOUNT></ALLLEDGERENTRIES.LIST>'
      + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Party</LEDGERNAME><AMOUNT>1000.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>';
    res.end(`<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION>${data}</COLLECTION></DATA></BODY></ENVELOPE>`);
  });
});

const fail = (why) => { console.log('FAIL', why); app.exit(1); };
tally.listen(0, '127.0.0.1', () => {
  const port = tally.address().port;
  app.on('web-contents-created', (_e, wc) => wc.on('did-finish-load', async () => {
    try {
      const js = (s) => wc.executeJavaScript(s).catch((e) => { throw new Error(`${e.message} in: ${s.slice(0, 160)}`); });
      const wait = (ms) => new Promise((res) => setTimeout(res, ms));
      const until = async (test, ms = 6000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await js(test)) return true; await wait(150); } return false; };
      await js(`window.brc.saveSettings({ host: '127.0.0.1', port: ${port}, sbiLedger: 'Test Bank', sbiVoucherType: 'Receipt', sbiLastSerial: 'RCT/0042', sbiTargetLedger: 'Test Receipts', sbiTransactionType: 'e-Fund Transfer' })`);
      await wait(500);
      if (!(await js(`document.getElementById('dateDialog').open`))) return fail('date not asked at start');
      await js(`document.getElementById('dateInput').value = '2026-12-10'; document.getElementById('dateForm').requestSubmit()`);
      await wait(600);
      await js(`document.getElementById('openStatement').click()`);
      await wait(800);
      const report = async () => {
        await js(`document.getElementById('check').click()`);
        if (!(await until(`!!(document.querySelector('[data-tab="report"]') && document.querySelector('[data-count="report"]').textContent)`))) throw new Error('check did not finish');
        await wait(400);
        await js(`document.querySelector('[data-tab="report"]').click()`);
        await wait(200);
        return js(`[...document.querySelectorAll('#table tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((t) => t.textContent).filter((_, i) => i === 0 || i === 2 || i === 6).join('|')).join(' / ') + ' # ' + [...document.querySelectorAll('[data-count]')].map((e) => e.dataset.count + '=' + e.textContent).join(',')`);
      };
      // 1. Default search: both Tally entries match the statement.
      const r1 = await report();
      if (!/Receipt R1\|412345\|Matches the statement \(number in its Ref No\. column\)/.test(r1) || !/Receipt R2\|777777\|Matches the statement/.test(r1) || !/entered=2/.test(r1) || !/notEntered=1/.test(r1)) return fail(`report with the new search: ${r1}`);
      if (!requests.some((b) => /BRCLedgerVouchers/.test(b) && /Reference/.test(b) && /BillAllocations\.Name/.test(b))) return fail('Ref. No. and bill names not asked for');
      if (process.env.SHOT_UTR) fs.writeFileSync(process.env.SHOT_UTR, (await wc.capturePage()).toPNG());
      // 2. Settings › UTR search: every tick on, untick the Ref No. column, add a "not a UTR" word, try a pasted line, save.
      await js(`document.getElementById('openSettings').click()`); await wait(200);
      await js(`document.querySelector('[data-set-panel="utr"]').click()`); await wait(200);
      const ticks = await js(`['utrEveryNumber','utrRefColumn','utrInstrument','utrReference','utrBills'].map((id) => document.getElementById(id).checked).join(',')`);
      if (ticks !== 'true,true,true,true,true') return fail(`ticks at start ${ticks}`);
      await js(`(() => { document.getElementById('utrRefColumn').checked = false; document.getElementById('utrLabelNew').value = 'mob'; document.getElementById('utrRuleKind').value = 'ignore'; document.getElementById('utrLabelAdd').click();
        document.getElementById('utrTryText').value = 'Recd TEST ONE ref 600000412345'; document.getElementById('utrTryUtr').value = 'BY TRANSFER-INB IMPS/P2A/99999999999999 TRANSFER-SBIY 600000412345'; document.getElementById('utrTryRun').click(); })()`);
      await wait(400);
      const tryUi = await js(`document.getElementById('utrIgnore').textContent + ' | ' + document.getElementById('utrTryResult').textContent`);
      if (!/not a UTR:MOB×/.test(tryUi) || !/tries 999999, 412345/.test(tryUi) || !/matches the number from the statement's description 412345/.test(tryUi)) return fail(`utr settings ${tryUi}`);
      await js(`document.getElementById('utrTryResult').scrollIntoView()`); await wait(200);
      if (process.env.SHOT_SETTINGS) fs.writeFileSync(process.env.SHOT_SETTINGS, (await wc.capturePage()).toPNG());
      await js(`document.getElementById('settingsForm').requestSubmit()`); await wait(400);
      const saved = await js(`window.brc.getSettings().then((s) => JSON.stringify([s.utrIgnore, s.utrSearch]))`);
      if (saved !== '[["MOB"],{"refColumn":false,"everyNumber":true,"instrument":true,"reference":true,"bills":true}]') return fail(`utr search saved ${saved}`);
      // 3. With the Ref No. column off, the first line is missed again (what happened before 0.23.0).
      const r2 = await report();
      if (!/Receipt R1\|\d*\|UTR not found in the statement/.test(r2) || !/entered=1/.test(r2)) return fail(`report with the Ref No. column off: ${r2}`);
      // 4. A rule that looks only in the Ref No. column: catches line 1 (Ref No.) but not line 3 (description).
      await js(`(() => { const q = document.getElementById('search'); q.value = 'transfer-sbiy'; q.dispatchEvent(new Event('input')); })()`);
      const anyCol = await js(`document.getElementById('searchCount').textContent`);
      await js(`(() => { const s = document.getElementById('searchIn'); s.value = 'ref'; s.dispatchEvent(new Event('change')); })()`);
      const refCol = await js(`document.getElementById('searchCount').textContent`);
      if (process.env.SHOT_SEARCH) { await js(`document.getElementById('filterBar').scrollIntoView()`); await wait(200); fs.writeFileSync(process.env.SHOT_SEARCH, (await wc.capturePage()).toPNG()); }
      if (!/^2 of 3/.test(anyCol) || !/^1 of 3/.test(refCol)) return fail(`search counts: ${anyCol} / ${refCol}`);
      await js(`document.getElementById('applySkip').click()`); await wait(700);
      const skip = await js(`(async () => (await window.brc.getSettings()).sbiSkipWords.join(',') + ' | ' + document.getElementById('skipRules').textContent + ' | ' + document.getElementById('message').textContent)()`);
      if (!/^\[Ref No\.\] transfer-sbiy \|/.test(skip) || !/Ref No\. "transfer-sbiy"/.test(skip) || !/in the Ref No\. column will not be imported/.test(skip)) return fail(`ref-only rule ${skip}`);
      await js(`(() => { const q = document.getElementById('search'); q.value = ''; q.dispatchEvent(new Event('input')); const s = document.getElementById('searchIn'); s.value = 'any'; s.dispatchEvent(new Event('change')); document.getElementById('rulesBox').open = true; })()`);
      await wait(300);
      if (process.env.SHOT_RULES) { await js(`document.getElementById('rulesBox').scrollIntoView()`); await wait(200); fs.writeFileSync(process.env.SHOT_RULES, (await wc.capturePage()).toPNG()); }
      // 5. Settings › the bank account: a rule added with "Description only" keeps its column.
      await js(`document.getElementById('openSettings').click()`); await wait(200);
      await js(`document.querySelector('[data-set-panel="bank:sbi"]').click()`); await wait(200);
      await js(`(() => { const n = document.querySelector('[data-bank-set="sbi"]'); n.querySelector('[data-r="match"]').value = 'cash dep'; n.querySelector('[data-r="in"]').value = 'desc'; n.querySelector('[data-r="kind"]').value = 'TypeRules'; n.querySelector('[data-r="kind"]').dispatchEvent(new Event('change', { bubbles: true })); n.querySelector('[data-r="value"]').value = 'Cash'; n.querySelector('[data-r="add"]').click(); })()`);
      await js(`document.getElementById('settingsForm').requestSubmit()`); await wait(400);
      const typeRules = await js(`window.brc.getSettings().then((s) => s.sbiTypeRules.map((r) => r.match + '=' + r.type).join(','))`);
      if (typeRules !== '[Description] cash dep=Cash') return fail(`settings rule ${typeRules}`);
      // 6. The filters file carries the new rules and ticks.
      const savedFile = await js(`window.brc.saveFilters()`);
      const file = JSON.parse(fs.readFileSync(filtersOut, 'utf8'));
      const sbi = file.banks.find((b) => b.id === 'sbi');
      if (!savedFile || JSON.stringify(file.utrIgnore) !== '["MOB"]' || file.utrSearch.refColumn !== false || sbi.SkipWords[0] !== '[Ref No.] transfer-sbiy' || sbi.TypeRules[0].match !== '[Description] cash dep') return fail(`filters file ${JSON.stringify({ utrIgnore: file.utrIgnore, utrSearch: file.utrSearch, sbi })}`);
      if (requests.some((b) => /<TALLYREQUEST>Import Data/.test(b))) return fail('wrote to Tally');
      console.log('PASS UTR report matches by the Ref No. column and the voucher\'s Ref. No.; tick off misses it again; not-a-UTR word, try box and ticks saved; Ref No.-only and Description-only rules kept with their column; filters file carries them');
      app.exit(0);
    } catch (err) { fail(err.stack || err.message); }
  }));
  require('../src/main.cjs');
});
setTimeout(() => { console.log('FAIL timeout'); app.exit(1); }, 60000);
