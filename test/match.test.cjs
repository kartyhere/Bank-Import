'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');
const { matchCredits, applySkip, workbook } = require('../src/match.cjs');

const credit = (utr, amount, extra = {}) => ({ date: '2026-12-10', description: `TEST ${utr}`, ref: '', amount, utr, ...extra });
const receipt = (voucher, narration, amount, extra = {}) => ({ date: '2026-12-10', voucher, type: 'Receipt', narration, amount, instruments: [], parties: ['Test Party'], ...extra });

test('sorts credits into the four tabs', () => {
  const credits = [
    credit('111111', 150000),            // entered (full UTR in narration)
    credit('222222', 200000),            // to check: amount differs
    credit('333333', 300000),            // not entered
    credit('', 400000),                  // to check: no UTR
    credit('555555', 500000)             // entered via instrument number, six digits only
  ];
  const receipts = [
    receipt('1', 'Recd by UPI 600000111111', 150000),
    receipt('2', 'NEFT UTR 222222', 210000),
    receipt('3', 'cash', 400000),
    receipt('4', '', 500000, { instruments: ['555555'] }),
    receipt('5', 'other receipt 999999', 99900)
  ];
  const r = matchCredits(credits, receipts);
  assert.deepEqual(r.entered.map((c) => c.utr), ['111111', '555555']);
  assert.deepEqual(r.toCheck.map((c) => c.utr), ['222222', '']);
  assert.match(r.toCheck[0].reason, /amount differs/);
  assert.match(r.toCheck[1].hint, /same amount/);
  assert.deepEqual(r.notEntered.map((c) => c.utr), ['333333']);
  assert.deepEqual(r.tallyOnly.map((x) => x.voucher), ['3', '5']);
  assert.equal(r.totals.entered.amount, 650000);
  assert.deepEqual(r.entered.map((c) => c.status), ['cleared', 'cleared']);
  assert.equal(r.notEntered[0].status, 'import');
  assert.deepEqual(r.toCheck.map((c) => c.status), ['hold', 'hold']);
  assert.deepEqual(r.summary.statement, { count: 5, amount: 1550000 });
  assert.deepEqual(r.summary.tally, { count: 5, amount: 1359900 });
  assert.equal(r.summary.cleared.count, 2);
  assert.equal(r.summary.toImport.count, 1);
  assert.equal(r.summary.tallyNoUtr, 1);
  assert.deepEqual(r.report.map((x) => [x.voucher, x.tallyUtr, x.difference, x.result]), [
    ['1', '111111', 0, 'Matches the statement'],
    ['2', '222222', -10000, 'Amount differs from the statement'],
    ['3', '', null, 'No UTR number in the Tally narration'],
    ['4', '555555', 0, 'Matches the statement'],
    ['5', '999999', null, 'UTR not found in the statement']
  ]);
});

test('six digits must end a number in the narration, not sit inside it', () => {
  const r = matchCredits([credit('123456', 100)], [receipt('1', 'ref 1234567', 100)]);
  assert.equal(r.notEntered.length, 1);
});

test('one Tally voucher is used once', () => {
  const r = matchCredits([credit('111111', 100), credit('111111', 100)], [receipt('1', 'UTR 111111', 100)]);
  assert.equal(r.entered.length, 1);
  assert.equal(r.notEntered.length, 1);
});

test('Excel has the summary, the UTR report and the four tabs', () => {
  const r = matchCredits([credit('111111', 150000), credit('', 100)], [receipt('1', '600000111111', 150000), receipt('2', 'x', 5)]);
  const book = XLSX.read(workbook(r, { bank: 'SBI', ledger: 'Test Bank' }), { type: 'buffer' });
  assert.deepEqual(book.SheetNames, ['Summary', 'UTR report', 'Not entered', 'To check', 'Entered (cleared)', 'In Tally only']);
  const entered = XLSX.utils.sheet_to_json(book.Sheets['Entered (cleared)'], { header: 1 });
  assert.equal(entered[0][3], 'Branch');
  assert.equal(entered[1][5], 1500);
});

test('UTR after a label: "UTR :97612" matches the statement UTR that ends with it', () => {
  const M = require('../src/match.cjs');
  M.setUtrLabels([]);
  const r = { narration: 'Received from test party UTR :97612', instruments: [] };
  assert.equal(M.hasUtr(r, '097612'), true);
  assert.equal(M.hasUtr(r, '097613'), false);
  assert.equal(M.tallyUtr(r), '97612');
  assert.deepEqual(M.utrHit(r, '097612'), { how: 'label', found: 'UTR :97612', label: 'UTR' });
  // Long numbers after a label, letters before the digits, other spacing.
  assert.equal(M.hasUtr({ narration: 'utr no. SBIN0123456789012' }, '789012'), true);
  assert.equal(M.hasUtr({ narration: 'UTR-123456789012 x' }, '789012'), true);
  assert.equal(M.hasUtr({ narration: 'UTR NUMBER # 4455' }, '114455'), true);
  // A short number with no label is not a UTR (too easy to match by chance).
  assert.equal(M.hasUtr({ narration: 'Bill 97612' }, '097612'), false);
  // Three digits after a label are not enough.
  assert.equal(M.hasUtr({ narration: 'UTR 612' }, '097612'), false);
});

test('UTR labels of your own', () => {
  const M = require('../src/match.cjs');
  const T = require('../src/tally.cjs');
  assert.deepEqual(T.cleanUtrLabels([' txn  id: ', 'UTR', '1234', 'bad;label', 'Ref', 'ref']), ['TXN ID', 'REF']);
  const r = { narration: 'Txn ID-55443 from party' };
  M.setUtrLabels([]);
  assert.equal(M.hasUtr(r, '655443'), false);
  M.setUtrLabels(['Txn ID']);
  assert.equal(M.hasUtr(r, '655443'), true);
  const ex = M.explainUtr('Txn ID-55443', '655443', ['txn id']);
  assert.equal(ex.hit.how, 'label'); assert.equal(ex.tallyUtr, '55443');
  M.setUtrLabels([]);
  const res = M.matchCredits([{ date: '2026-12-10', amount: 100000, utr: '097612', description: 'NEFT/x' }], [{ date: '2026-12-10', amount: 100000, narration: 'UTR :97612', voucher: 'R1', type: 'Receipt' }]);
  assert.equal(res.entered.length, 1);
});

test('the don\'t-import list moves lines not in Tally to Skipped, with the word, and can be changed later', () => {
  const credits = [
    credit('111111', 150000, { row: 1 }),                                                    // entered
    credit('', 300000, { row: 2, description: 'CHQ DEP 004512', ref: '004512' }),            // cheque, would be To check
    credit('333333', 70000, { row: 3, description: 'NEFT CLG 600000333333' }),              // would be Not entered
    credit('444444', 90000, { row: 4 }),                                                     // stays Not entered
    credit('555555', 150000, { row: 5, description: 'CHQ 4512 BUT ENTERED 600000555555' })   // entered: stays cleared
  ];
  const receipts = [receipt('1', 'UPI 600000111111', 150000), receipt('5', 'UTR 555555', 150000)];
  const r = matchCredits(credits, receipts, { skipWords: ['4512', 'clg'] });
  assert.deepEqual(r.skipped.map((c) => [c.row, c.skipWord, c.from]), [[2, '4512', 'toCheck'], [3, 'clg', 'notEntered']]);
  assert.deepEqual(r.notEntered.map((c) => c.row), [4]);
  assert.equal(r.toCheck.length, 0);
  assert.equal(r.entered.length, 2);
  assert.equal(r.tallyOnly.length, 0);
  assert.deepEqual(r.summary.skipped, { count: 2, amount: 370000 });
  assert.equal(r.summary.statement.count, 5);
  assert.equal(r.summary.toImport.count, 1);
  // Taking a word off brings its line back where it was; nothing else changes.
  const again = applySkip(r, ['4512']);
  assert.deepEqual(again.notEntered.map((c) => [c.row, c.status]), [[3, 'import'], [4, 'import']]);
  assert.deepEqual(again.skipped.map((c) => c.row), [2]);
  const none = applySkip(again, []);
  assert.deepEqual(none.toCheck.map((c) => [c.row, c.status]), [[2, 'hold']]);
  assert.equal(none.skipped.length, 0);
  assert.equal(none.toCheck[0].skipWord, undefined);
  // A result saved before the list existed is read as having nothing skipped.
  const old = { ...matchCredits(credits, receipts) }; delete old.skipped;
  assert.equal(applySkip(old, []).totals.skipped.count, 0);
  // The Excel has a Skipped sheet and a summary row.
  const book = XLSX.read(workbook(r, { date: '2026-12-10' }), { type: 'buffer' });
  assert.ok(book.SheetNames.includes('Skipped'));
  const rows = XLSX.utils.sheet_to_json(book.Sheets.Skipped, { header: 1 });
  assert.deepEqual(rows[1].slice(6), ['4512', 'To check']);
  assert.ok(XLSX.utils.sheet_to_json(book.Sheets.Summary, { header: 1 }).some((x) => /don't-import/.test(x[0])));
});

const M = { matchCredits };
test('a line this app posted is cleared by the voucher it posted, even with no UTR (0.18.0)', () => {
  const credit = { date: '2026-12-10', row: 3, utr: '', amount: 30000, description: 'CASH DEPOSIT TEST' };
  const keyOf = () => 'k1';
  const tally = [{ date: '2026-12-10', voucher: 'RCT/0050', amount: 30000, narration: 'CASH DEPOSIT TEST Rs. 300.00', parties: ['Test Suspense'] }];
  const before = M.matchCredits([credit], tally);
  assert.equal(before.toCheck.length, 1);
  const after = M.matchCredits([credit], tally, { posted: { k1: { number: 'RCT/0050' } }, keyOf });
  assert.equal(after.toCheck.length, 0); assert.equal(after.entered.length, 1);
  assert.equal(after.entered[0].postedByApp, true); assert.equal(after.tallyOnly.length, 0);
  // Tally does not show the posted number: the line stays where it was, marked as posted.
  const missing = M.matchCredits([credit], [], { posted: { k1: { number: 'RCT/0050' } }, keyOf });
  assert.equal(missing.toCheck.length, 1); assert.equal(missing.toCheck[0].postedAs, 'RCT/0050');
  // Tally's automatic numbering: matched by amount and a narration starting with the description.
  const auto = M.matchCredits([credit], tally, { posted: { k1: { number: '' } }, keyOf });
  assert.equal(auto.entered.length, 1);
});
