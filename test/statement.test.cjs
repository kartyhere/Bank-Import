'use strict';
// Made-up data only: no real names, accounts, UPI handles or UTRs.
const test = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');
const { readStatement, extractUtr, toIsoDate, toPaise } = require('../src/statement.cjs');

function sbiBook({ headingRow = 20 } = {}) {
  const rows = [];
  for (let i = 1; i < headingRow; i += 1) rows.push(i === 1 ? ['Account Name :', 'TEST DEALER PVT LTD'] : i % 3 ? [`Header line ${i}`, ''] : []);
  rows.push(['Txn Date', 'Value Date', 'Description', 'Ref No./Cheque No.', 'Branch Code', '        Debit', 'Credit', 'Balance']);
  rows.push([46366, 46366, '   BY TRANSFER-UPI/CR/600000123456/TEST PARTY ONE/TESTBANK/test.one/pay--', 'TRANSFER FROM 9999999999999 / ', 1111, ' ', 1500, 100000]);
  rows.push([46366, 46366, 'BY TRANSFER-NEFT*TEST0000001*UTR NO: TESTN52026121000777001*TEST PARTY TWO--', 'TRANSFER FROM 9999999999999 / ', 1111, ' ', '25,000.00', 125000]);
  rows.push([46366, 46366, 'TO TRANSFER-UPI/DR/600000999999/TEST SUPPLIER/x/y--', '', 1111, 5000, ' ', 120000]);
  rows.push([46366, 46366, 'CASH DEPOSIT SELF', '', 1111, ' ', 7000, 127000]);
  rows.push(['', '', '', '', '', '', '', '']);
  rows.push(['**This is a computer generated statement**']);
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Sheet1');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
}

test('finds the heading on row 20 and reads credits only', () => {
  const r = readStatement(sbiBook({ headingRow: 20 }), 'statement.xlsx');
  assert.equal(r.headingRow, 20);
  assert.equal(r.credits.length, 3);
  assert.equal(r.skipped.debit, 1);
  assert.deepEqual(r.days, ['2026-12-10']);
  const [a, b, c] = r.credits;
  assert.equal(a.row, 21);
  assert.equal(a.amount, 150000);
  assert.equal(a.utr, '123456');
  assert.equal(b.amount, 2500000);
  assert.equal(b.utr, '777001');
  assert.equal(b.utrFrom, 'UTR number');
  assert.equal(c.utr, '');
});

test('heading can be on the first row too', () => {
  const r = readStatement(sbiBook({ headingRow: 1 }), 'statement.xlsx');
  assert.equal(r.headingRow, 1);
  assert.equal(r.credits.length, 3);
});

test('a statement with Amount and Dr/Cr columns', () => {
  const sheet = XLSX.utils.aoa_to_sheet([
    ['Date', 'Narration', 'Chq/Ref No', 'Amount', 'Dr/Cr'],
    ['10/12/2026', 'NEFT CR-TEST0000001-TEST PARTY-UTR-000000000000321', '', '1,234.50', 'CR'],
    ['10/12/2026', 'ATM WDL', '', '500', 'DR']
  ]);
  const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, sheet, 'S');
  const r = readStatement(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }), 'other.xlsx');
  assert.equal(r.credits.length, 1);
  assert.equal(r.credits[0].amount, 123450);
  assert.equal(r.credits[0].utr, '000321');
  assert.equal(r.credits[0].date, '2026-12-10');
});

test('no heading row gives a plain message', () => {
  const sheet = XLSX.utils.aoa_to_sheet([['a', 'b'], [1, 2]]);
  const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, sheet, 'S');
  assert.throws(() => readStatement(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' })), /heading row/);
});

test('UTR forms', () => {
  assert.equal(extractUtr('NEFT UTR NO 600000111222 TEST').utr, '111222');
  assert.equal(extractUtr('NEFT UTR No. 600000111223').utr, '111223');
  assert.equal(extractUtr('RTGS UTR:TESTR52026121000111224').utr, '111224');
  assert.equal(extractUtr('IMPS UTR-600000111225/TEST').utr, '111225');
  assert.equal(extractUtr('UPI/CR/600000111226/TEST/9000000000@x').utr, '111226');
  assert.equal(extractUtr('CHQ DEP 12345').utr, '');
  assert.equal(extractUtr('').utr, '');
});

test('dates and amounts', () => {
  assert.equal(toIsoDate(46366), '2026-12-10');
  assert.equal(toIsoDate('10/12/2026'), '2026-12-10');
  assert.equal(toIsoDate('10-Dec-26'), '2026-12-10');
  assert.equal(toIsoDate('10 Dec 2026'), '2026-12-10');
  assert.equal(toIsoDate('31/02/2026'), '');
  assert.equal(toPaise('1,00,000.50'), 10000050);
  assert.equal(toPaise(' '), null);
  assert.equal(toPaise(1500), 150000);
});

// The other bank's statement (same layout BOH's suspense tracker reads): notes above, the table from the S.NO cell on
// row 21, one Amount column with Debit/Credit, opening balance and totals rows with no serial number. Made-up lines.
function snoBook({ heading, drcr = ['C', 'D', 'C'] } = {}) {
  const XLSX = require('xlsx');
  const rows = Array.from({ length: 20 }, (_, i) => [i === 2 ? 'Statement of Account for the period (From : 10/12/2026 To : 10/12/2026 )' : `note ${i + 1}`]);
  rows.push(heading || ['S.NO', 'Transaction Date', 'Value Date', 'Particulars', 'Cheque Number', 'Branch', 'Amount (Rs.)', 'Debit / Credit', 'Balance']);
  rows.push(['', '', '', 'Opening Balance', '', '', '', '', '10,000.00']);
  rows.push([1, '10/12/2026', '10/12/2026', 'NEFT CR 600000111111 TEST ONE', '', 'X', '1,500.00', drcr[0], '11,500.00']);
  rows.push([2, '10/12/2026', '10/12/2026', 'CHQ PAID TEST', '123456', 'X', '200.00', drcr[1], '11,300.00']);
  rows.push([3, '10/12/2026', '10/12/2026', 'BRN CASH DEPOSIT', '', 'X', '300.00', drcr[2], '11,600.00']);
  rows.push(['', '', '', 'Total', '', '', '2,000.00', '', '']);
  rows.push(['', '', '', 'Closing Balance', '', '', '', '', '11,600.00']);
  const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Sheet1');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
}

test('S.NO statement: the table starts at the S.NO row; Amount with Debit/Credit; only numbered rows', () => {
  const { readStatement, readLines } = require('../src/statement.cjs');
  const st = readStatement(snoBook(), 'other.xlsx');
  assert.equal(st.headingRow, 21);
  assert.deepEqual(st.credits.map((c) => [c.date, c.amount, c.utr]), [['2026-12-10', 150000, '111111'], ['2026-12-10', 30000, '']]);
  assert.equal(st.skipped.debit, 1);
  assert.equal(st.skipped.noAmount, 0);
  const all = readLines(snoBook(), 'other.xlsx');
  assert.deepEqual(all.lines.map((l) => [l.amount, l.ref, l.balance]), [[150000, '', 1150000], [-20000, '123456', 1130000], [30000, '', 1160000]]);
});

test('S.NO statement: CR/DR words and "Dr/Cr" heading work too', () => {
  const { readStatement } = require('../src/statement.cjs');
  const heading = ['Sl No.', 'Transaction Date', 'Value Date', 'Particulars', 'Cheque No.', 'Branch', 'Amount', 'Dr/Cr', 'Balance'];
  const st = readStatement(snoBook({ heading, drcr: ['CR', 'DR', 'Credit'] }), 'other.xlsx');
  assert.equal(st.credits.length, 2);
});

test('S.NO statement with a column missing says which', () => {
  const { readStatement } = require('../src/statement.cjs');
  const heading = ['S.NO', 'Transaction Date', 'Value Date', 'Particulars', 'Cheque Number', 'Branch', 'Amount', 'Mode', 'Balance'];
  assert.throws(() => readStatement(snoBook({ heading }), 'other.xlsx'), /S\.NO cell on row 21.*"Debit\/Credit" beside "Amount"/);
});

// Made-up statement in the Axis shape: one sheet per day, numbered opening, total and closing rows,
// numbered empty rows after the closing balance, Indian commas, CR/DR in its own column.
function axisBook() {
  const head = ['S.NO', 'Transaction Date (dd/mm/yyyy)', 'Value Date (dd/mm/yyyy)', 'Particulars', 'Amount(INR)', 'Debit/Credit', 'Balance(INR)', 'Cheque Number', 'Branch Name(SOL)'];
  const day1 = [];
  for (let i = 0; i < 20; i += 1) day1.push([`Note line ${i + 1}`]);
  day1.push(['From : 08/12/2026 To : 08/12/2026']);
  day1.push(head);
  day1.push([1, '', '', 'OPENING BALANCE', '', '', '1,00,000.00', '', '']);
  day1.push([2, '08/12/2026', '08/12/2026', 'NEFT/TESTB000000000001/123456789012/SAMPLE TRADERS', '1,25,000.00', 'CR', '2,25,000.00', '', 'Test Branch']);
  day1.push([3, '08/12/2026', '08/12/2026', 'IFT/CB0000000077/1234567890123456/SAMPLE FOODS', '5,000.00', 'CR', '2,30,000.00', '', 'Test Branch']);
  day1.push([4, '08/12/2026', '08/12/2026', 'BRN/SI/D00000001/SAMPLE RENT', '20,000.00', 'DR', '2,10,000.00', '445566', 'Test Branch']);
  day1.push([5, '', '', 'TRANSACTION TOTAL DR/CR', '20,000.00/1,30,000.00', '', '', '', '']);
  day1.push([6, '', '', 'CLOSING BALANCE', '', '', '2,10,000.00', '', '']);
  day1.push(['Unless the constituent notifies the bank of any discrepancy, the statement is taken as correct 1,00,000.00 CR']);
  const day2 = [head];
  day2.push([1, '', '', 'OPENING BALANCE', '', '', '2,10,000.00', '', '']);
  day2.push([2, '09/12/2026', '09/12/2026', 'RTGS/TESTR22222222222222/SAMPLE MILLS', '50,000.00', 'CR', '2,60,000.00', '', 'Test Branch']);
  day2.push([3, '09/12/2026', '09/12/2026', 'SAK/CASH DEP/SAK000333/TEST', '2,500.00', 'CR', '2,62,500.00', '', 'Test Branch']);
  day2.push([4, '', '', 'TRANSACTION TOTAL DR/CR', '0.00/52,500.00', '', '', '', '']);
  day2.push([5, '', '', 'CLOSING BALANCE', '', '', '2,62,500.00', '', '']);
  for (let n = 6; n < 12; n += 1) day2.push([n, '', '', '', '', '', '', '', '']);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(day1), '08-12-2026');
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(day2), '09-12-2026');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
}

test('Axis shape: the sheet for the working date is used; opening, total and closing rows are left out', () => {
  const st = readStatement(axisBook(), 'axis.xlsx', { date: '2026-12-08' });
  assert.equal(st.sheet, '08-12-2026');
  assert.equal(st.headingRow, 22);
  assert.deepEqual(st.credits.map((c) => [c.date, c.amount, c.utr, c.utrFrom]),
    [['2026-12-08', 12500000, '000001', 'reference'], ['2026-12-08', 500000, '000077', 'reference']]);
  assert.equal(st.skipped.debit, 1);
  assert.equal(st.skipped.noAmount, 0);
  assert.equal(st.sheets.length, 2);
  const next = readStatement(axisBook(), 'axis.xlsx', { date: '2026-12-09' });
  assert.equal(next.sheet, '09-12-2026');
  assert.equal(next.headingRow, 1);
  assert.deepEqual(next.credits.map((c) => [c.amount, c.utr]), [[5000000, '222222'], [250000, '000333']]);
  assert.equal(next.skipped.noAmount, 0);
});

test('Axis shape: the reconciliation joins the sheets in date order', () => {
  const { readLines } = require('../src/statement.cjs');
  const all = readLines(axisBook(), 'axis.xlsx');
  assert.deepEqual(all.lines.map((l) => [l.date, l.amount, l.balance]), [
    ['2026-12-08', 12500000, 22500000], ['2026-12-08', 500000, 23000000], ['2026-12-08', -2000000, 21000000],
    ['2026-12-09', 5000000, 26000000], ['2026-12-09', 250000, 26250000]]);
  assert.equal(all.from, '2026-12-08'); assert.equal(all.to, '2026-12-09');
  assert.deepEqual(all.skipped, { noAmount: 0, noDate: 0 });
});

test('UTR from the reference field after NEFT, RTGS, IFT, SAK', () => {
  assert.equal(extractUtr('NEFT/TESTB000000000001/123456789012/SAMPLE').utr, '000001');
  assert.equal(extractUtr('IFT/CB0000000077/1234567890123456/SAMPLE').utr, '000077');
  assert.equal(extractUtr('RTGS/TESTR22222222222222/SAMPLE').utr, '222222');
  assert.equal(extractUtr('SAK/CASH DEP/SAK000333/TEST').utr, '000333');
  assert.equal(extractUtr('UPI/CR/123456789012/SAMPLE').utr, '789012');
});

test('the branch column is read: SBI "Branch Code", Axis "Branch Name(SOL)", none when the statement has no such column', () => {
  const sbi = readStatement(sbiBook({ headingRow: 20 }), 'statement.xlsx');
  assert.deepEqual(sbi.credits.map((c) => c.branch), ['1111', '1111', '1111']);
  const axis = readStatement(axisBook(), 'axis.xlsx', { date: '2026-12-09' });
  assert.deepEqual(axis.credits.map((c) => c.branch), ['Test Branch', 'Test Branch']);
  const rows = [['Date', 'Narration', 'Chq/Ref No', 'Withdrawal Amt', 'Deposit Amt', 'Closing Balance'], ['10/12/2026', 'CASH DEPOSIT', '', '', '700', '700']];
  const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'S');
  const plain = readStatement(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }), 'plain.xlsx');
  assert.equal(plain.credits[0].branch, '');
  assert.equal(plain.credits[0].amount, 70000);
});
