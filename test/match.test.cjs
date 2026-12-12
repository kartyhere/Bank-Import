'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');
const { matchCredits, workbook } = require('../src/match.cjs');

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
  assert.equal(entered[1][4], 1500);
});
