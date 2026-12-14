'use strict';
// Bank reconciliation: made-up lines only.
const test = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');
const { reconcile, totals, periodDays, recoWorkbook } = require('../src/reco.cjs');
const { readLines, toBalance } = require('../src/statement.cjs');

const line = (date, amount, extra = {}) => ({ row: 1, date, description: '', ref: '', utr: '', balance: null, amount, ...extra });
const entry = (date, amount, extra = {}) => ({ date, voucher: 'V', type: 'Receipt', narration: '', instruments: [], parties: [], amount, ...extra });

test('periodDays lists every date, both ends included, at most 31', () => {
  assert.deepEqual(periodDays('2026-12-30', '2027-01-02'), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  assert.deepEqual(periodDays('2026-12-10', '2026-12-10'), ['2026-12-10']);
  assert.throws(() => periodDays('2026-12-11', '2026-12-10'), /before the From date/);
  assert.throws(() => periodDays('2026-01-01', '2026-02-15'), /31 days or fewer/);
  assert.throws(() => periodDays('', '2026-12-10'), /Pick the From and To/);
});

test('reconcile matches by cheque number, then UTR, then amount and date', () => {
  const lines = [
    line('2026-12-10', 150000, { utr: '111111' }),
    line('2026-12-11', -500000, { ref: '000123456' }),
    line('2026-12-12', 30000),
    line('2026-12-12', -5900)
  ];
  const entries = [
    entry('2026-12-10', 30000),                                         // same amount as the cash line, but 2 days away
    entry('2026-12-10', 150000, { narration: 'UPI 600000111111' }),
    entry('2026-12-11', -500000, { instruments: ['123456'], type: 'Payment' }),
    entry('2026-12-12', 30000),                                         // nearer: this one is matched
    entry('2026-12-11', -70000, { type: 'Payment' })
  ];
  const r = reconcile(lines, entries, { from: '2026-12-10', to: '2026-12-12' });
  assert.deepEqual(r.pairs.map((p) => `${p.s}-${p.t}:${p.how}`).sort(), ['S1-T2:UTR', 'S2-T3:Cheque no.', 'S3-T4:Amount and date']);
  const sm = r.summary;
  assert.deepEqual(sm.bankInNotTally, { count: 0, amount: 0 });
  assert.deepEqual(sm.bankOutNotTally, { count: 1, amount: -5900 });
  assert.deepEqual(sm.tallyInNotBank, { count: 1, amount: 30000 });
  assert.deepEqual(sm.tallyOutNotBank, { count: 1, amount: -70000 });
  assert.equal(sm.matched.count, 3);
});

test('reconcile does not match a different direction, amount, or a date more than 3 days away', () => {
  const r = reconcile([line('2026-12-01', 10000), line('2026-12-01', 20000)], [entry('2026-12-01', -10000), entry('2026-12-05', 20000)]);
  assert.equal(r.pairs.length, 0);
});

test('totals: every statement row in Tally, and the statement total against Tally\'s total for the same dates', () => {
  const lines = [line('2026-12-10', 150000, { utr: '111111', balance: 1150000 }), line('2026-12-11', -5900, { balance: 1144100 })];
  const entries = [entry('2026-12-10', 150000, { narration: 'UPI 600000111111' }), entry('2026-12-10', 99900), entry('2026-12-11', -70000)];
  const r = reconcile(lines, entries);
  assert.equal(r.summary.statement.opening, undefined);
  const t = totals(r.summary);
  assert.deepEqual(t.rows, { total: 2, inTally: 1, missing: 1 });
  assert.equal(t.allRowsIn, false); assert.equal(t.totalsMatch, false); assert.equal(t.ok, false);
  assert.deepEqual(t.in, { statement: 150000, tally: 249900, difference: -99900 });
  assert.deepEqual(t.out, { statement: 5900, tally: 70000, difference: -64100 });
  assert.deepEqual(t.net, { statement: 144100, tally: 179900, difference: -35800 });
  // The difference is made up of the unmatched items.
  const sm = r.summary;
  assert.equal(sm.bankInNotTally.amount + sm.bankOutNotTally.amount - sm.tallyInNotBank.amount - sm.tallyOutNotBank.amount, t.net.difference);
  const all = totals(reconcile(lines, [entries[0], entry('2026-12-11', -5900)]).summary);
  assert.equal(all.ok, true); assert.equal(all.net.difference, 0);
  // Every row in Tally, but Tally has one more entry: the totals differ.
  const extra = totals(reconcile(lines, [entries[0], entry('2026-12-11', -5900), entry('2026-12-11', 1000)]).summary);
  assert.equal(extra.allRowsIn, true); assert.equal(extra.totalsMatch, false); assert.equal(extra.in.difference, -1000);
});

test('readLines reads money in and out and the balance column', () => {
  const rows = [['Txn Date', 'Description', 'Ref No./Cheque No.', 'Debit', 'Credit', 'Balance'],
    ['10/12/2026', 'BY TRANSFER-UPI/CR/600000111111/TEST/X/y', '', '', '1,500.00', '11,500.00'],
    ['11/12/2026', 'SERVICE CHARGES', '', '59.00', '', '11,441.00 Cr'],
    ['', '', '', '', '', '']];
  const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'S');
  const st = readLines(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }), 'made-up.xlsx');
  assert.equal(st.lines.length, 2);
  assert.deepEqual(st.lines.map((l) => [l.date, l.amount, l.balance]), [['2026-12-10', 150000, 1150000], ['2026-12-11', -5900, 1144100]]);
  assert.equal(st.lines[0].utr, '111111');
  assert.equal(st.from, '2026-12-10'); assert.equal(st.to, '2026-12-11'); assert.equal(st.hasBalance, true);
  assert.equal(toBalance('250.00 Dr'), -25000);
});

test('recoWorkbook has the reconciliation, both sides and the matched pairs', () => {
  const r = reconcile([line('2026-12-10', 150000, { utr: '111111', balance: 1150000 })], [entry('2026-12-10', 150000, { narration: 'UPI 600000111111' })], { from: '2026-12-10', to: '2026-12-10' });
  const result = { ...r, totals: totals(r.summary) };
  const book = XLSX.read(recoWorkbook(result, { bank: 'Test bank', ledger: 'Test Bank' }), { type: 'buffer' });
  assert.deepEqual(book.SheetNames, ['Reconciliation', 'Statement', 'Tally', 'Matched']);
  const rows = XLSX.utils.sheet_to_json(book.Sheets.Reconciliation, { header: 1 });
  assert.deepEqual(rows.find((x) => x[0] === 'Net total for the period'), ['Net total for the period', 1500, 1500, 0]);
  assert.deepEqual(rows.find((x) => x[0] === 'Statement rows entered in Tally'), ['Statement rows entered in Tally', '1 of 1']);
  assert.ok(!rows.some((x) => /balance/i.test(String(x[0]))));
});
