'use strict';
// Made-up data only: no real names, accounts, UPI handles or UTRs.
const test = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');
const { readDays, dayStatement, carryPosted, previewDay } = require('../src/multiday.cjs');
const { creditKey } = require('../src/post.cjs');
const { dateCheck } = require('../src/days.cjs');

const HEAD = ['Txn Date', 'Value Date', 'Description', 'Ref No./Cheque No.', 'Branch Code', 'Debit', 'Credit', 'Balance'];
const line = (serial, utr, amount, name = 'TEST PARTY') => [serial, serial, `BY TRANSFER-UPI/CR/600000${utr}/${name}/TESTBANK--`, 'TRANSFER FROM 9999999999999', 1111, '', amount, 100000];
const debit = (serial) => [serial, serial, 'TO TRANSFER-UPI/DR/600000999999/TEST SUPPLIER--', '', 1111, 500, '', 99500];
function book(sheets) {
  const b = XLSX.utils.book_new();
  for (const [name, rows] of sheets) XLSX.utils.book_append_sheet(b, XLSX.utils.aoa_to_sheet([['Account Name :', 'TEST DEALER'], [], HEAD, ...rows]), name);
  return XLSX.write(b, { type: 'buffer', bookType: 'xlsx' });
}
// 46366 = 10 Dec 2026, 46367 = 11 Dec, 46368 = 12 Dec.

test('one sheet per day: every sheet is read and grouped by date', () => {
  const r = readDays(book([
    ['10-12', [line(46366, '100001', 1500), line(46366, '100002', 2500), debit(46366)]],
    ['11-12', [line(46367, '100003', 1000)]],
    ['Notes', []],
    ['12-12', [line(46368, '100004', 700), line(46368, '100005', 300)]]
  ]), 'days.xlsx');
  assert.deepEqual(r.days.map((d) => [d.date, d.count, d.amount]), [['2026-12-10', 2, 400000], ['2026-12-11', 1, 100000], ['2026-12-12', 2, 100000]]);
  assert.equal(r.from, '2026-12-10'); assert.equal(r.to, '2026-12-12');
  assert.equal(r.credits, 5); assert.equal(r.skipped.debit, 1);
  assert.deepEqual(r.days[0].sheets, ['10-12']);
  assert.equal(r.sheets.length, 3, 'a sheet with no credit lines is not listed');
});

test('one sheet with several dates: lines are split by their own date, file order kept inside a date', () => {
  const r = readDays(book([['Sheet1', [line(46366, '200001', 100), line(46367, '200002', 200), line(46366, '200003', 300), line(46368, '200004', 400)]]]), 'one.xlsx');
  assert.deepEqual(r.days.map((d) => d.date), ['2026-12-10', '2026-12-11', '2026-12-12']);
  assert.deepEqual(r.days[0].credits.map((c) => c.utr), ['200001', '200003']);
});

test('both layouts mixed, and a line repeated on the next day\'s sheet is kept once', () => {
  const r = readDays(book([
    ['A', [line(46366, '300001', 100), line(46367, '300002', 200)]],
    ['B', [line(46367, '300002', 200), line(46367, '300003', 300), line(46368, '300004', 400)]]
  ]), 'mix.xlsx');
  assert.equal(r.repeated, 1);
  const d11 = r.days.find((d) => d.date === '2026-12-11');
  assert.equal(d11.count, 2); assert.deepEqual(d11.sheets, ['A', 'B']);
});

test('two equal lines on the same sheet are both kept (two real payments)', () => {
  const r = readDays(book([['S', [line(46366, '400001', 100), line(46366, '400001', 100)]]]), 's.xlsx');
  assert.equal(r.days[0].count, 2); assert.equal(r.repeated, 0);
});

test('a day\'s page statement holds only that date, so its date check is clean', () => {
  const r = readDays(book([['S', [line(46366, '500001', 100), line(46367, '500002', 200)]]]), 's.xlsx');
  const st = dayStatement({ ...r, fileName: 's.xlsx' }, r.days[1], '2026-12-22T00:00:00Z');
  assert.equal(st.credits.length, 1);
  assert.equal(st.multiDay.from, '2026-12-10');
  const dc = dateCheck(st.credits, '2026-12-11');
  assert.equal(dc.ok, true); assert.equal(dc.onDate, 1);
  // the same key as the daily upload would give for the same row
  assert.equal(creditKey(st.credits[0]), creditKey(r.days[1].credits[0]));
});

test('posted marks follow the same lines when a page is replaced (rows moved)', () => {
  const old = [{ date: '2026-12-10', row: 5, utr: '600001', amount: 100, description: 'X' }, { date: '2026-12-10', row: 6, utr: '600002', amount: 200, description: 'Y' }];
  const posted = { [creditKey(old[0])]: { number: '41' } };
  const next = [{ date: '2026-12-10', row: 22, utr: '600002', amount: 200, description: 'Y' }, { date: '2026-12-10', row: 21, utr: '600001', amount: 100, description: 'X' }];
  const out = carryPosted(old, posted, next, creditKey);
  assert.equal(out[creditKey(next[1])].number, '41');
  assert.equal(out[creditKey(next[0])], undefined);
  assert.equal(out[creditKey(old[0])].number, '41', 'the old mark stays too');
});

test('preview flags a date whose page already has this bank\'s statement', () => {
  const r = readDays(book([['S', [line(46366, '700001', 100)]]]), 's.xlsx');
  const d = r.days[0];
  assert.equal(previewDay(d, null).existing, null);
  const same = previewDay(d, { statement: { fileName: 'a.xlsx', credits: d.credits }, posted: { k: {} } });
  assert.equal(same.existing.same, true); assert.equal(same.existing.posted, 1);
  const other = previewDay(d, { statement: { fileName: 'b.xlsx', credits: [{ ...d.credits[0], amount: 5 }] } });
  assert.equal(other.existing.same, false);
});

test('no dated credits, or too many dates, is an error', () => {
  assert.throws(() => readDays(book([['S', [debit(46366)]]]), 's.xlsx'), /no credit lines/);
  const many = []; for (let i = 0; i < 70; i += 1) many.push(line(46300 + i, String(800000 + i), 100));
  assert.throws(() => readDays(book([['S', many]]), 's.xlsx'), /at most 62/);
});
