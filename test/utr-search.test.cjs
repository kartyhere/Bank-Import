'use strict';
// 0.23.0 (karty, 22 Dec 2026): entries already in Tally with their reference were not matched. The statement's Ref No.
// column and its other numbers are tried too; Tally's Ref. No. and bill names are read; "not a UTR" words; rules that
// look in one statement column. Made-up numbers only.
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/match.cjs');
const T = require('../src/tally.cjs');

const day = '2026-12-10';
const receipt = (voucher, narration, amount, extra = {}) => ({ date: day, voucher, type: 'Receipt', narration, amount, instruments: [], parties: ['Test Party'], ...extra });
const reset = (s = {}) => M.setUtrSearch({ utrLabels: [], utrIgnore: [], ...s });

test('a line whose reference is only in the Ref No. column matches the Tally entry that has it', () => {
  reset();
  // The description's longest number is an account number, so the UTR shown is the wrong six digits.
  const c = { row: 1, date: day, description: 'BY TRANSFER-INB IMPS/P2A/99999999999999/TEST PARTY', ref: 'IMPS 600000412345', amount: 250000, utr: '999999' };
  const r = M.matchCredits([c], [receipt('R7', 'Recd TEST PARTY ref 600000412345', 250000)]);
  assert.equal(r.entered.length, 1);
  assert.equal(r.entered[0].matchedUtr, '412345');
  assert.equal(r.entered[0].matchedFrom, 'Ref No.');
  assert.equal(r.report[0].ok, true);
  assert.equal(r.report[0].tallyUtr, '412345');
  assert.match(r.report[0].result, /Ref No\. column/);
  // Before 0.23.0 (both ticks off) it was missed.
  reset({ utrSearch: { refColumn: false, everyNumber: false } });
  const old = M.matchCredits([c], [receipt('R7', 'Recd TEST PARTY ref 600000412345', 250000)]);
  assert.equal(old.entered.length, 0);
  assert.equal(old.notEntered.length, 1);
  assert.equal(old.report[0].result, 'UTR not found in the statement');
  reset();
});

test('the other numbers of the description are tried when the shown UTR is the wrong one', () => {
  reset();
  const c = { row: 1, date: day, description: 'UPI/CR/600000123456/TEST PARTY/9999999999888', ref: '', amount: 10000, utr: '999888' };
  const r = M.matchCredits([c], [receipt('R1', 'UPI 600000123456', 10000)]);
  assert.equal(r.entered.length, 1);
  assert.equal(r.entered[0].matchedFrom, 'description');
  // Another number needs the same amount: an amount that differs stays where it was.
  const r2 = M.matchCredits([c], [receipt('R1', 'UPI 600000123456', 10500)]);
  assert.equal(r2.entered.length, 0);
});

test('the line\'s own UTR is matched first, so another line\'s number cannot take its receipt', () => {
  reset();
  const a = { row: 1, date: day, description: 'NEFT/600000111111/A 600000222222', ref: '', amount: 5000, utr: '111111' };
  const b = { row: 2, date: day, description: 'NEFT/600000222222/B', ref: '', amount: 5000, utr: '222222' };
  const r = M.matchCredits([a, b], [receipt('R2', 'UTR 600000222222', 5000), receipt('R1', 'UTR 600000111111', 5000)]);
  assert.deepEqual(r.entered.map((c) => [c.row, c.tally.voucher, c.matchedFrom || '']), [[1, 'R1', ''], [2, 'R2', '']]);
});

test('Tally\'s Ref. No., bill names and cheque no. are searched, each can be turned off', () => {
  reset();
  const c = { row: 1, date: day, description: 'NEFT/600000777777/X', ref: '', amount: 100, utr: '777777' };
  assert.equal(M.matchCredits([c], [receipt('R1', 'Recd', 100, { reference: '600000777777' })]).entered.length, 1);
  assert.equal(M.matchCredits([c], [receipt('R1', 'Recd', 100, { bills: ['600000777777'] })]).entered.length, 1);
  assert.equal(M.matchCredits([c], [receipt('R1', 'Recd', 100, { instruments: ['777777'] })]).entered.length, 1);
  assert.deepEqual(M.utrHit(receipt('R1', '', 100, { reference: 'UTR 77777' }), '777777'), { how: 'label', found: 'UTR 77777', label: 'UTR', where: 'Ref. No.' });
  reset({ utrSearch: { reference: false, bills: false, instrument: false } });
  assert.equal(M.matchCredits([c], [receipt('R1', 'Recd', 100, { reference: '600000777777' })]).entered.length, 0);
  assert.equal(M.matchCredits([c], [receipt('R1', 'Recd', 100, { bills: ['600000777777'] })]).entered.length, 0);
  assert.equal(M.matchCredits([c], [receipt('R1', 'Recd', 100, { instruments: ['777777'] })]).entered.length, 0);
  reset();
  // The UTR report reads the same places.
  assert.equal(M.tallyUtr(receipt('R1', 'Recd', 100, { reference: '600000777777' })), '777777');
});

test('a number right after a "not a UTR" word is never taken', () => {
  reset({ utrIgnore: ['mob'] });
  const r = receipt('R1', 'TEST PARTY MOB 9999912345', 100);
  assert.equal(M.hasUtr(r, '912345'), false);
  assert.equal(M.tallyUtr(r), '');
  const c = { row: 1, date: day, description: 'UPI/CR/600000123456/MOB 9999954321', ref: '', amount: 100, utr: '123456' };
  assert.deepEqual(M.statementUtrs(c).map((x) => x.utr), ['123456']);
  reset();
  assert.equal(M.hasUtr(r, '912345'), true);
  assert.deepEqual(M.statementUtrs(c).map((x) => x.utr), ['123456', '954321']);
});

test('the Settings try box tries every number of a pasted statement line', () => {
  reset();
  const ex = M.explainUtr('Received 600000412345', 'BY TRANSFER IMPS 99999999999999 REF 600000412345', [], {});
  assert.deepEqual(ex.tried, ['999999', '412345']);
  assert.equal(ex.utr, '412345');
  assert.equal(ex.hit.how, 'number');
  const ex2 = M.explainUtr('Received MOB 9999912345', '912345', [], { ignore: ['MOB'] });
  assert.equal(ex2.hit, null);
  assert.deepEqual(ex2.ignored, ['MOB 9999912345']);
});

test('UTR search settings: every tick on by default, kept when turned off', () => {
  assert.deepEqual(T.cleanSettings({}).utrSearch, { refColumn: true, everyNumber: true, instrument: true, reference: true, bills: true });
  assert.equal(T.cleanSettings({ utrSearch: { bills: false } }).utrSearch.bills, false);
  assert.deepEqual(T.cleanSettings({ utrIgnore: ['mob', 'UTR', 'a/c'] }).utrIgnore, ['MOB', 'UTR', 'A/C']);
});

test('Tally\'s Ref. No. and bill names are asked for and read', () => {
  const xml = T.ledgerVouchersRequest(day, '', 'Test Bank');
  assert.match(xml, /Reference/); assert.match(xml, /BillAllocations\.Name/);
  T.assertReadOnly(xml);
  const root = T.parseXml(`<ENVELOPE><VOUCHER VCHTYPE="Receipt"><DATE>20261210</DATE><VOUCHERNUMBER>1</VOUCHERNUMBER><NARRATION>x</NARRATION><REFERENCE>UTR 600000777777</REFERENCE>
    <ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Bank</LEDGERNAME><AMOUNT>-100.00</AMOUNT></ALLLEDGERENTRIES.LIST>
    <ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Party</LEDGERNAME><AMOUNT>100.00</AMOUNT><BILLALLOCATIONS.LIST><NAME>600000888888</NAME></BILLALLOCATIONS.LIST></ALLLEDGERENTRIES.LIST></VOUCHER></ENVELOPE>`);
  const [r] = T.receiptsFrom(T.readVouchers(root), 'Test Bank', day);
  assert.equal(r.reference, 'UTR 600000777777');
  assert.deepEqual(r.bills, ['600000888888']);
});

test('rules can look in one statement column', () => {
  const both = { description: 'NEFT TRANSFER-SBIY TEST PARTY', ref: '600000123456' };
  const inRef = { description: 'NEFT TEST PARTY', ref: 'TRANSFER-SBIY 600000123456' };
  assert.equal(T.ruleMatches(both, 'TRANSFER-SBIY'), true);
  assert.equal(T.ruleMatches(inRef, 'TRANSFER-SBIY'), true);
  assert.equal(T.ruleMatches(both, '[Ref No.] TRANSFER-SBIY'), false);
  assert.equal(T.ruleMatches(inRef, '[Ref No.] transfer-sbiy'), true);
  assert.equal(T.ruleMatches(inRef, '[Description] TRANSFER-SBIY'), false);
  assert.equal(T.ruleMatches(both, '[description]   transfer-sbiy'), true);
  // Stored in one form, and the same words in two columns are two rules.
  assert.deepEqual(T.cleanRefRules(['[ref]  abc', '[REF NO.] ABC', 'abc', '[Description] x']), ['[Ref No.] abc', 'abc']);
  assert.deepEqual(T.cleanRules([{ match: '[ref no] NEFT', type: 'e-Fund Transfer' }]), [{ match: '[Ref No.] NEFT', type: 'e-Fund Transfer' }]);
  assert.equal(T.typeFor(inRef, [{ match: '[Ref No.] TRANSFER', type: 'Cash' }], 'e-Fund Transfer').type, 'Cash');
  assert.equal(T.typeFor(both, [{ match: '[Ref No.] TRANSFER', type: 'Cash' }], 'e-Fund Transfer').type, 'e-Fund Transfer');
  assert.equal(T.ledgerRuleFor(inRef, [{ match: '[Description] TRANSFER', ledger: 'X' }]), null);
  assert.equal(T.refRuleFor(inRef, ['[Ref No.] SBIY']), '[Ref No.] SBIY');
  assert.equal(T.branchRuleFor({ ...inRef, branch: '00999' }, ['[Description] SBIY']), '');
  // Don't-import words: a cheque number only in the Ref No. column, whole number, leading zeros ignored.
  assert.equal(T.skipWordFor({ description: 'CHQ 000123 CLEARED', ref: '' }, ['[Ref No.] 123']), '');
  assert.equal(T.skipWordFor({ description: 'CHQ', ref: '000123' }, ['[Ref No.] 123']), '[Ref No.] 123');
  assert.deepEqual(T.cleanSkipWords(['[Ref No.] 0', '[Ref No.] 1', '[Ref No.] 12']), ['[Ref No.] 12']);
});

test('the daily check uses the column rules: a don\'t-import word in the Ref No. column only', () => {
  reset();
  const lines = [
    { row: 1, date: day, description: 'CHQ DEP 600000111111', ref: 'TRANSFER-SBIY', amount: 100, utr: '111111' },
    { row: 2, date: day, description: 'TRANSFER-SBIY NEFT 600000222222', ref: '', amount: 200, utr: '222222' }
  ];
  const r = M.matchCredits(lines, [], { skipWords: ['[Ref No.] TRANSFER-SBIY'] });
  assert.deepEqual(r.skipped.map((c) => c.row), [1]);
  assert.deepEqual(r.notEntered.map((c) => c.row), [2]);
});
