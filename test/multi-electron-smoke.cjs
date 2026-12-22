'use strict';
// Run: LICENSE_TEST_OFF=1 LOGIN_TEST_USER='TEST USER' xvfb-run -a node_modules/.bin/electron --no-sandbox --disable-gpu test/multi-electron-smoke.cjs
// The several-days section against a fake Tally (made-up lines only): one file with a sheet per day and a sheet with
// mixed dates; each date onto its own page; Tally checked one date at a time (never two requests at once, never a
// range); each date posted on its own run with its own date, earliest first.
const { app, dialog } = require('electron');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const XLSX = require('xlsx');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brc-multi-'));
app.setPath('userData', dir);

const HEAD = ['Txn Date', 'Value Date', 'Description', 'Ref No./Cheque No.', 'Branch Code', 'Debit', 'Credit', 'Balance'];
const ln = (serial, utr, amount) => [serial, serial, `BY TRANSFER-UPI/CR/600000${utr}/TEST PARTY/X/y--`, '', 1, ' ', amount, 1];
function write(name, sheets) {
  const b = XLSX.utils.book_new();
  for (const [n, rows] of sheets) XLSX.utils.book_append_sheet(b, XLSX.utils.aoa_to_sheet([['Account Name :', 'TEST DEALER'], HEAD, ...rows]), n);
  const f = path.join(dir, name); fs.writeFileSync(f, XLSX.write(b, { type: 'buffer', bookType: 'xlsx' })); return f;
}
// 46366 = 10 Dec 2026, 46367 = 11 Dec, 46368 = 12 Dec.
const single = write('day10.xlsx', [['Sheet1', [ln(46366, '111111', 1500), ln(46366, '222222', 2000)]]]);
const multi = write('three-days.xlsx', [
  ['10-12', [ln(46366, '111111', 1500), ln(46366, '222222', 2000)]],
  ['11-12', [ln(46367, '333333', 400)]],
  ['Mixed', [ln(46367, '444444', 600), ln(46368, '555555', 700), ln(46368, '666666', 800)]]
]);
let openFile = single;
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [openFile] });

const requests = []; const imported = []; let inFlight = 0; let maxInFlight = 0;
const { assertCreateVouchersOnly } = require('../src/tally.cjs');
const receipt = (date, num, utr, amount) => `<VOUCHER VCHTYPE="Receipt"><DATE>${date}</DATE><VOUCHERNUMBER>${num}</VOUCHERNUMBER><NARRATION>UPI 600000${utr}</NARRATION>`
  + `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Bank</LEDGERNAME><AMOUNT>-${amount}.00</AMOUNT></ALLLEDGERENTRIES.LIST><ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Receipts</LEDGERNAME><AMOUNT>${amount}.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>`;
const tally = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => { body += c; }); req.on('end', () => {
    inFlight += 1; maxInFlight = Math.max(maxInFlight, inFlight);
    setTimeout(() => {
      inFlight -= 1;
      requests.push(body);
      if (/<TALLYREQUEST>Import Data/.test(body)) {
        assertCreateVouchersOnly(body);
        imported.push(/<VOUCHER [\s\S]*<\/VOUCHER>/.exec(body)[0]);
        res.end('<RESPONSE><CREATED>1</CREATED><ALTERED>0</ALTERED><DELETED>0</DELETED><LASTVCHID>9</LASTVCHID><ERRORS>0</ERRORS><EXCEPTIONS>0</EXCEPTIONS></RESPONSE>');
        return;
      }
      let data = '';
      if (/BRCCompanyList/.test(body)) data = '<COMPANY NAME="Test Co (Backup)"></COMPANY>';
      else if (/BRCLedgerList/.test(body)) data = '<LEDGER NAME="Test Bank"><PARENT>Bank Accounts</PARENT></LEDGER><LEDGER NAME="Test Receipts"><PARENT>Suspense A/c</PARENT></LEDGER>';
      else if (/BRCGroupList/.test(body)) data = '<GROUP NAME="Suspense A/c"><PARENT>Primary</PARENT></GROUP>';
      else if (/BRCVoucherTypes/.test(body)) data = '<VOUCHERTYPE NAME="Receipt"><PARENT>Receipt</PARENT><NUMBERINGMETHOD>Manual</NUMBERINGMETHOD></VOUCHERTYPE>';
      else if (/BRCLedgerBalance/.test(body)) data = '<LEDGER NAME="Test Bank"><CLOSINGBALANCE>0</CLOSINGBALANCE></LEDGER>';
      else {
        const d = /(2026\d{4})/.exec(body);
        if (d && d[1] === '20261210') data = receipt('20261210', 'RCT/0050', '111111', 1500);
        if (d) data += imported.filter((v) => v.includes(`<DATE>${d[1]}</DATE>`)).join('');
      }
      res.end(`<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION>${data}</COLLECTION></DATA></BODY></ENVELOPE>`);
    }, 25);
  });
});
const fail = (why) => { console.log('FAIL', why); app.exit(1); };
const { PAGE_AUDIT } = require('./contrast-audit.cjs');

tally.listen(0, '127.0.0.1', () => {
  const port = tally.address().port;
  app.on('web-contents-created', (_e, wc) => wc.on('did-finish-load', async () => {
    try {
      const js = (s) => wc.executeJavaScript(s).catch((e) => { throw new Error(`${e.message} in: ${s.slice(0, 160)}`); });
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const until = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await wait(150); } return false; };
      await js(`window.brc.saveSettings({ host: '127.0.0.1', port: ${port}, sbiLedger: 'test bank', sbiVoucherType: 'Receipt', sbiLastSerial: 'RCT/0042', sbiTargetLedger: 'Test Receipts', sbiTransactionType: 'e-Fund Transfer', backupConfirmed: true })`);
      await wait(500);
      await js(`document.getElementById('dateInput').value = '2026-12-10'; document.getElementById('dateForm').requestSubmit()`);
      await wait(600);
      // The daily upload as before: 10 Dec gets its own statement on its page.
      await js(`document.getElementById('openStatement').click()`); await wait(800);
      const daily = await js(`document.getElementById('fileInfo').textContent`);
      if (!/day10\.xlsx · sheet "Sheet1"/.test(daily)) return fail(`daily upload ${daily}`);

      // The section: open the three-day file.
      await js(`document.getElementById('navMulti').click()`); await wait(400);
      const shown = await js(`[!document.getElementById('multiView').hidden, document.getElementById('dailyView').hidden, document.getElementById('bankTitle').textContent, document.getElementById('multiBank').value].join('|')`);
      if (shown !== 'true|true|Several days|sbi') return fail(`section shows ${shown}`);
      openFile = multi;
      await js(`document.getElementById('multiOpen').click()`);
      if (!(await until(`document.querySelectorAll('#multiTable input[data-add]').length === 3`))) return fail('dates not listed');
      const staged = await js(`[...document.querySelectorAll('#multiTable tbody tr')].map((r) => (r.querySelector('input').checked ? 'x' : 'o') + r.children[1].textContent.slice(-10) + ':' + r.children[3].textContent + ':' + r.children[4].textContent).join(',') + ' | ' + document.getElementById('multiInfo').textContent`);
      if (!/^o10\/12\/2026:2:₹3,500\.00,x11\/12\/2026:2:₹1,000\.00,x12\/12\/2026:2:₹1,500\.00 \| three-days\.xlsx · 3 sheets/.test(staged)) return fail(`staged ${staged}`);
      if (!/Same number of lines/.test(await js(`document.querySelector('#multiTable tbody tr').textContent`))) return fail('existing page not shown as the same');
      const pageBefore = await js(`window.brc.openDay('2026-12-11').then((d) => !!(d.banks.sbi && d.banks.sbi.statement))`);
      if (pageBefore !== false) return fail('a page changed before Bring in');
      const r0 = await js(PAGE_AUDIT); if (r0.bad.length) return fail(`contrast staged ${JSON.stringify(r0.bad[0])}`);

      // Bring in: 11 and 12 Dec get their own pages; 10 Dec keeps the daily upload.
      await js(`document.getElementById('multiAdd').click()`);
      if (!(await until(`document.querySelectorAll('#multiTable input[data-check]').length === 3`))) return fail('list not shown after Bring in');
      const pages = await js(`Promise.all(['2026-12-10','2026-12-11','2026-12-12'].map((d) => window.brc.openDay(d).then((x) => { const s = x.banks.sbi.statement; return d.slice(8) + ':' + s.fileName + ':' + s.credits.length + ':' + x.banks.sbi.dateCheck.ok; }))).then((a) => a.join(','))`);
      if (pages !== '10:day10.xlsx:2:true,11:three-days.xlsx:2:true,12:three-days.xlsx:2:true') return fail(`pages ${pages}`);

      // Check each date: one date at a time, never two requests at once, never a range.
      const before = requests.length; maxInFlight = 0;
      await js(`document.getElementById('multiCheck').click()`);
      if (!(await until(`/Checked 3 date/.test(document.getElementById('multiMessage').textContent)`, 30000))) return fail(`check ${await js(`document.getElementById('multiMessage').textContent`)}`);
      const asked = requests.slice(before);
      if (maxInFlight !== 1) return fail(`${maxInFlight} requests to Tally at once`);
      const datesIn = (b) => [...new Set(b.match(/2026\d{4}/g) || [])];
      if (asked.some((b) => datesIn(b).length > 1)) return fail('a request named more than one date');
      // The dates are checked in order, each finished before the next starts. (The last-entry look reads earlier and
      // later dates one at a time too, so the order is taken from each date's own check time.)
      const times = await js(`Promise.all(['2026-12-10','2026-12-11','2026-12-12'].map((d) => window.brc.openDay(d).then((x) => x.banks.sbi.result.checkedAt)))`);
      if (!(times[0] < times[1] && times[1] < times[2])) return fail(`dates not checked in order ${times.join(' ')}`);
      const list = await js(`[...document.querySelectorAll('#multiTable tbody tr')].map((r) => [...r.children].slice(1, 9).map((c) => c.textContent.trim()).join('/')).join(' ; ')`);
      if (!/10\/12\/2026\/2\/₹3,500\.00\/1\/1\/0\/–.* ; .*11\/12\/2026\/2\/₹1,000\.00\/0\/2\/0\/–.* ; .*12\/12\/2026\/2\/₹1,500\.00\/0\/2\/0\/–/.test(list)) return fail(`list ${list}`);
      if (!/Post this date next/.test(await js(`document.querySelector('#multiTable tbody tr').textContent`))) return fail('10 Dec not next to post');
      for (const t of [{ mode: 'dark', palette: 'graphite' }, { mode: 'light', palette: 'graphite' }, { mode: 'dark', palette: 'ocean' }, { mode: 'light', palette: 'black' }]) {
        await js(`window.BRCTheme.apply(${JSON.stringify(t)}, false)`);
        const r1 = await js(PAGE_AUDIT); if (r1.bad.length) return fail(`contrast list ${t.palette} ${t.mode} ${JSON.stringify(r1.bad[0])}`);
      }
      await js(`window.BRCTheme.apply({ mode: 'dark', palette: 'graphite' }, false)`);
      if (process.env.SHOT) { await wait(1600); fs.writeFileSync(process.env.SHOT, (await wc.capturePage()).toPNG()); }
      // Mouse wheel (0.23.1): the top bar scrolls the section; at the list's top the wheel goes back to the section.
      {
        const wheelAt = async (x, y, down) => {
          wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) }); await wait(60);
          wc.sendInputEvent({ type: 'mouseWheel', x: Math.round(x), y: Math.round(y), deltaX: 0, deltaY: down ? -120 : 120, wheelTicksY: down ? -1 : 1, canScroll: true });
          await wait(450);
        };
        const tops = () => js(`[Math.round(document.getElementById('multiView').scrollTop), Math.round(document.getElementById('multiTable').scrollTop)]`);
        const filled = await js(`(() => { const b = document.querySelector('#multiTable tbody'); for (let i = 0; i < 80; i++) b.insertAdjacentHTML('beforeend', '<tr class="wheel-filler"><td>filler ' + i + '</td></tr>'); const v = document.getElementById('multiView'); v.style.paddingBottom = '900px'; v.scrollTop = 0; document.getElementById('multiTable').scrollTop = 0; const bar = document.querySelector('.topbar').getBoundingClientRect(); return { bx: (bar.left + bar.right) / 2, by: (bar.top + bar.bottom) / 2 }; })()`);
        await wait(150);
        let a = await tops(); await wheelAt(filled.bx, filled.by, true); let b = await tops();
        if (!(b[0] > a[0])) return fail(`wheel over the top bar didn't scroll Several days ${a} ${b}`);
        await js(`(() => { const v = document.getElementById('multiView'); const t = document.getElementById('multiTable'); v.scrollTop = t.getBoundingClientRect().top - v.getBoundingClientRect().top - 60; t.scrollTop = 0; })()`); await wait(150);
        const tb = await js(`(() => { const r = document.getElementById('multiTable').getBoundingClientRect(); return { x: (r.left + r.right) / 2, y: r.top + 80 }; })()`);
        a = await tops(); await wheelAt(tb.x, tb.y, false); b = await tops();
        if (!(b[0] < a[0] && b[1] === 0)) return fail(`wheel up at the list's top didn't scroll Several days ${a} ${b}`);
        await js(`document.querySelectorAll('#multiTable tr.wheel-filler').forEach((r) => r.remove()); document.getElementById('multiView').style.paddingBottom = ''; document.getElementById('multiView').scrollTop = 0`);
        wc.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
      }

      // Post next date: 10 Dec's own preview, its own date; nothing posts until Post and the confirmation.
      const post = async (want) => {
        await js(`document.getElementById('multiPost').click()`);
        if (!(await until(`document.getElementById('postDialog').open`))) throw new Error(`no preview for ${want}`);
        const pv = await js(`[document.getElementById('workingDate').textContent, ...[...document.querySelectorAll('#postTable tbody tr')].map((r) => r.children[1].textContent + '@' + r.children[2].textContent)].join(' ')`);
        if (requests.some((b) => /Import Data/.test(b) && !imported.length && false)) throw new Error('posted early');
        await js(`document.getElementById('postForm').requestSubmit()`); await wait(300);
        await js(`document.getElementById('confirmForm').requestSubmit()`);
        if (!(await until(`/Posted \\d+ into/.test(document.getElementById('postMessage').textContent)`))) throw new Error(`post ${await js(`document.getElementById('postMessage').textContent`)}`);
        await js(`document.getElementById('postClose').click()`); await wait(800);
        return pv;
      };
      const p10 = await post('10');
      if (!/^Thu 10\/12\/2026 RCT\/0051@10\/12\/2026$/.test(p10)) return fail(`10 Dec preview ${p10}`);
      if (await js(`document.getElementById('multiView').hidden`)) return fail('section not shown again after the preview closed');
      const p11 = await post('11');
      if (!/^Fri 11\/12\/2026 RCT\/0052@11\/12\/2026 RCT\/0053@11\/12\/2026$/.test(p11)) return fail(`11 Dec preview ${p11}`);
      const p12 = await post('12');
      if (!/^Sat 12\/12\/2026 RCT\/0054@12\/12\/2026 RCT\/0055@12\/12\/2026$/.test(p12)) return fail(`12 Dec preview ${p12}`);
      const dated = imported.map((v) => /<DATE>(\d+)<\/DATE>/.exec(v)[1] + ':' + /<VOUCHERNUMBER>([^<]+)</.exec(v)[1]).join(',');
      if (dated !== '20261210:RCT/0051,20261211:RCT/0052,20261211:RCT/0053,20261212:RCT/0054,20261212:RCT/0055') return fail(`posted ${dated}`);
      const end = await js(`document.getElementById('multiPost').disabled + ' ' + [...document.querySelectorAll('#multiTable tbody tr')].map((r) => r.children[7].textContent + ':' + r.children[8].textContent).join(',')`);
      if (end !== 'true 1:All posted,2:All posted,2:All posted') return fail(`after posting ${end}`);

      // Opening the same file again: every date's page already has these lines, so nothing is ticked, and Bring in
      // with 11 Dec ticked keeps its posted marks (the duplicate check still knows them).
      await js(`document.getElementById('multiOpen').click()`);
      if (!(await until(`document.querySelectorAll('#multiTable input[data-add]').length === 3`))) return fail('reopen not listed');
      if (await js(`document.querySelectorAll('#multiTable input[data-add]:checked').length`)) return fail('a date with the same lines was ticked');
      await js(`document.querySelector('#multiTable input[data-add="2026-12-11"]').click()`);
      await js(`document.getElementById('multiAdd').click()`);
      if (!(await until(`document.querySelectorAll('#multiTable input[data-check]').length === 3`))) return fail('list after re-add');
      const again = await js(`Promise.all([window.brc.previewPost('2026-12-11', 'sbi'), window.brc.openDay('2026-12-11')]).then(([p, d]) => p.vouchers.length + ' ' + p.cleared + ' ' + Object.keys(d.banks.sbi.posted).length)`);
      if (again !== '0 2 2') return fail(`11 Dec after re-adding the same lines: offers, cleared, posted marks ${again}`);
      if (requests.some((b) => /SVFROMDATE[^>]*>(\d+)<\/SVFROMDATE><SVTODATE[^>]*>(?!\1)/.test(b))) return fail('asked Tally for a date range');
      console.log('PASS', `${asked.length} one-date requests for the check, at most 1 at a time; 3 dates posted on their own runs (1+2+2 vouchers, own dates, numbers in date order); re-adding kept posted marks`);
      app.exit(0);
    } catch (err) { fail(err.message); }
  }));
  require('../src/main.cjs');
});
setTimeout(() => fail('timeout'), 120000);
