'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../src/tally.cjs');
const F = require('../src/fix.cjs');

// Made-up data only.
const settings = { company: 'Test Co (Backup)', sbiLedger: 'Test Bank', sbiVoucherType: 'Bank Receipt', sbiTargetLedger: 'Test Suspense', sbiTransactionType: 'e-Fund Transfer' };
const envelope = (inner) => `<ENVELOPE><BODY><DATA><COLLECTION>${inner}</COLLECTION></DATA></BODY></ENVELOPE>`;
const alloc = (type, extra = '') => `<BANKALLOCATIONS.LIST><DATE>20261212</DATE><INSTRUMENTDATE>20261211</INSTRUMENTDATE><NAME>brc-x</NAME><TRANSACTIONTYPE>${type}</TRANSACTIONTYPE>${extra}<AMOUNT>-40.28</AMOUNT></BANKALLOCATIONS.LIST>`;
const voucher = (num, allocXml, { amountCr = '40.28', extraLine = '', type = 'Bank Receipt' } = {}) => `<VOUCHER VCHTYPE="${type}"><DATE>20261212</DATE><VOUCHERTYPENAME>${type}</VOUCHERTYPENAME><VOUCHERNUMBER>${num}</VOUCHERNUMBER><NARRATION>TEST NARRATION &amp; CO ${num}</NARRATION>`
  + `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Suspense</LEDGERNAME><AMOUNT>${amountCr}</AMOUNT></ALLLEDGERENTRIES.LIST>`
  + `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Bank</LEDGERNAME><AMOUNT>-40.28</AMOUNT>${allocXml}</ALLLEDGERENTRIES.LIST>${extraLine}</VOUCHER>`;
const saved = alloc('Inter Bank Transfer', '<TRANSFERMODE>NEFT</TRANSFERMODE><PAYMENTFAVOURING>Test Suspense</PAYMENTFAVOURING><BANKPARTYNAME>Test Suspense</BANKPARTYNAME>');

function fakeTally(day, { suspenseGroup = 'Holding Banks', moreLedgers = '' } = {}) {
  const sent = [];
  const state = { day };
  const tally = async (_s, xml) => {
    sent.push(xml); T.assertReadOnly(xml);
    if (/BRCCompanyList/.test(xml)) return T.parseXml(envelope('<COMPANY NAME="Test Co (Backup)"></COMPANY>'));
    if (/BRCLedgerList/.test(xml)) return T.parseXml(envelope(`<LEDGER NAME="Test Bank"><PARENT>Bank Accounts</PARENT></LEDGER><LEDGER NAME="Test Suspense"><PARENT>${suspenseGroup}</PARENT></LEDGER>${moreLedgers}`));
    if (/BRCGroupList/.test(xml)) return T.parseXml(envelope('<GROUP NAME="Holding Banks"><PARENT>Bank Accounts</PARENT></GROUP><GROUP NAME="Suspense A/c"><PARENT>Primary</PARENT></GROUP>'));
    if (/BRCVoucherTypes/.test(xml)) return T.parseXml(envelope('<VOUCHERTYPE NAME="Bank Receipt"><PARENT>Receipt</PARENT><NUMBERINGMETHOD>Automatic</NUMBERINGMETHOD></VOUCHERTYPE>'));
    if (/BRCFullVouchers/.test(xml)) return T.parseXml(envelope(state.day()));
    return T.parseXml(envelope(''));
  };
  return { tally, sent, state };
}

test('finds receipts posted as e-Fund Transfer and leaves hand-entered ones alone', async () => {
  const day = () => voucher('R1', alloc('e-Fund Transfer')) + voucher('R2', saved) + voucher('R3', alloc('e-Fund Transfer'), { amountCr: '40.00' })
    + voucher('R4', alloc('e-Fund Transfer'), { type: 'Journal' }) + voucher('', alloc('e-Fund Transfer'));
  const { tally, sent } = fakeTally(day);
  const p = await F.plan(settings, 'sbi', '2026-12-12', { tally });
  assert.deepEqual(p.fixable.map((r) => r.number), ['R1']);
  assert.equal(p.fixable[0].amount, 4028);
  assert.equal(p.fixable[0].narration, 'TEST NARRATION & CO R1');
  assert.equal(p.fixable[0].instrumentDate, '2026-12-11');
  assert.deepEqual(p.byHand.map((r) => [r.number, r.why]), [['R3', 'its two amounts differ'], ['', 'it has no voucher number for Tally to find it by']]);
  assert.deepEqual(p.right, [{ number: 'R2', amount: 4028 }]);
  // Reading is one date at a time and export only.
  for (const x of sent.filter((y) => /SVFROMDATE/.test(y))) assert.equal(/<SVFROMDATE[^>]*>(\d+)/.exec(x)[1], /<SVTODATE[^>]*>(\d+)/.exec(x)[1]);
});

test('the fix changes one voucher in place, found by its number, with Tally\'s own bank details', () => {
  const p = { voucherType: 'Bank Receipt', bankLedger: 'Test Bank', targetLedger: 'Test Suspense', company: 'Test Co (Backup)' };
  const r = { number: 'R1', date: '2026-12-12', amount: 4028, narration: 'TEST & CO', instrumentDate: '2026-12-11', allocationName: 'brc-x' };
  const xml = require('../src/post.cjs').importEnvelope([F.fixedVoucher(p, r)], p.company);
  assert.equal(T.assertAlterOneVoucherOnly(xml), xml);
  assert.throws(() => T.assertCreateVouchersOnly(xml), /Blocked/);
  assert.match(xml, /<VOUCHER DATE="20261212" TAGNAME="Voucher Number" TAGVALUE="R1" VCHTYPE="Bank Receipt" ACTION="Alter"/);
  assert.match(xml, /<VOUCHERNUMBER>R1<\/VOUCHERNUMBER>/);
  assert.match(xml, /<NARRATION>TEST &amp; CO<\/NARRATION>/);
  assert.match(xml, /<LEDGERNAME>Test Suspense<\/LEDGERNAME><ISDEEMEDPOSITIVE>No<\/ISDEEMEDPOSITIVE><ISPARTYLEDGER>Yes<\/ISPARTYLEDGER><AMOUNT>40.28<\/AMOUNT>/);
  assert.match(xml, /<INSTRUMENTDATE>20261211<\/INSTRUMENTDATE><NAME>brc-x<\/NAME><TRANSACTIONTYPE>Inter Bank Transfer<\/TRANSACTIONTYPE><TRANSFERMODE>NEFT<\/TRANSFERMODE><PAYMENTFAVOURING>Test Suspense<\/PAYMENTFAVOURING><BANKPARTYNAME>Test Suspense<\/BANKPARTYNAME>/);
});

test('the alter guard lets through only one existing voucher, found by number', () => {
  const one = '<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC><REQUESTDATA>';
  const end = '</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>';
  const v = (a) => `<TALLYMESSAGE><VOUCHER DATE="20261212" TAGNAME="Voucher Number" TAGVALUE="R1" VCHTYPE="R" ACTION="${a}"></VOUCHER></TALLYMESSAGE>`;
  assert.ok(T.assertAlterOneVoucherOnly(one + v('Alter') + end));
  for (const bad of [one + v('Delete') + end, one + v('Create') + end, one + v('Alter') + v('Alter') + end,
    one + '<TALLYMESSAGE><VOUCHER VCHTYPE="R" ACTION="Alter"></VOUCHER></TALLYMESSAGE>' + end,
    one + v('Alter') + '<TALLYMESSAGE><LEDGER NAME="x"></LEDGER></TALLYMESSAGE>' + end]) {
    assert.throws(() => T.assertAlterOneVoucherOnly(bad), /Blocked/);
  }
});

test('fixing sends only the ticked receipts, one per request, and reads the date back', async () => {
  const fixed = new Set();
  const day = () => ['R1', 'R5'].map((n) => voucher(n, fixed.has(n) ? saved : alloc('e-Fund Transfer'))).join('');
  const { tally } = fakeTally(day);
  const p = await F.plan(settings, 'sbi', '2026-12-12', { tally });
  assert.deepEqual(p.fixable.map((r) => r.number), ['R1', 'R5']);
  const sentAlters = [];
  const alter = async (_s, xml) => { T.assertAlterOneVoucherOnly(xml); sentAlters.push(xml); fixed.add(/TAGVALUE="([^"]+)"/.exec(xml)[1]); return { created: 0, altered: 1, errors: 0, messages: [] }; };
  const r = await F.run(settings, p, ['R5'], { tally, alter });
  assert.equal(sentAlters.length, 1);
  assert.match(sentAlters[0], /TAGVALUE="R5"/);
  assert.deepEqual(r.results, [{ number: 'R5', amount: 4028, ok: true, checked: true }]);
  assert.equal(r.remaining, 1);
});

test('a refused fix stops there and says what Tally said', async () => {
  const day = () => voucher('R1', alloc('e-Fund Transfer')) + voucher('R2', alloc('e-Fund Transfer'));
  const { tally } = fakeTally(day);
  const p = await F.plan(settings, 'sbi', '2026-12-12', { tally });
  const alter = async () => ({ created: 0, altered: 0, errors: 1, messages: ['Voucher not found'] });
  const r = await F.run(settings, p, ['R1', 'R2'], { tally, alter });
  assert.deepEqual(r.results.map((x) => [x.number, x.ok, x.message]), [['R1', false, 'Voucher not found']]);
  assert.equal(r.notTried, 1);
});

test('nothing to fix unless the pair is listed or the ledger is a bank ledger', async () => {
  const { tally } = fakeTally(() => '', { suspenseGroup: 'Suspense A/c' });
  await assert.rejects(F.plan(settings, 'sbi', '2026-12-12', { tally }), /Tick Post as Inter Bank Transfer under this bank in Settings, or add the pair, first/);
  // Listed as a pair in Settings, the same plain ledger is offered for fixing.
  const day = () => voucher('R1', alloc('e-Fund Transfer'));
  const t2 = fakeTally(day, { suspenseGroup: 'Suspense A/c' });
  const p = await F.plan({ ...settings, interBankPairs: [{ bank: 'Test Bank', ledger: 'Test Suspense' }] }, 'sbi', '2026-12-12', { tally: t2.tally });
  assert.deepEqual(p.fixable.map((r) => r.number), ['R1']);
});

test('the second bank fixes receipts to every ledger listed with its bank account, each with its own ledger', async () => {
  const other = { company: 'Test Co (Backup)', otherName: 'Axis Test', otherLedger: 'Test Bank', otherVoucherType: 'Bank Receipt', otherTargetLedger: 'Test Default', otherTransactionType: 'e-Fund Transfer' };
  const toDefault = voucher('A2', alloc('e-Fund Transfer')).replace('<LEDGERNAME>Test Suspense</LEDGERNAME>', '<LEDGERNAME>Test Default</LEDGERNAME>');
  const billed = voucher('A3', alloc('e-Fund Transfer')).replace('<AMOUNT>40.28</AMOUNT></ALLLEDGERENTRIES.LIST>', '<AMOUNT>40.28</AMOUNT><BILLALLOCATIONS.LIST><BILLTYPE>On Account</BILLTYPE><AMOUNT>40.28</AMOUNT></BILLALLOCATIONS.LIST></ALLLEDGERENTRIES.LIST>');
  const day = () => voucher('A1', alloc('e-Fund Transfer')) + toDefault + billed;
  const more = '<LEDGER NAME="Test Default"><PARENT>Suspense A/c</PARENT></LEDGER>';
  // Nothing listed for this bank: refused, nothing read.
  const t0 = fakeTally(day, { suspenseGroup: 'Suspense A/c', moreLedgers: more });
  await assert.rejects(F.plan(other, 'other', '2026-12-12', { tally: t0.tally }), /Tick Post as Inter Bank Transfer under this bank/);
  // A pair for another ledger of this bank: only receipts to that ledger are offered, not those to the default one.
  const t1 = fakeTally(day, { suspenseGroup: 'Suspense A/c', moreLedgers: more });
  const p = await F.plan({ ...other, interBankPairs: [{ bank: 'test bank', ledger: 'test suspense' }, { bank: 'Some Other Bank', ledger: 'Test Default' }] }, 'other', '2026-12-12', { tally: t1.tally });
  assert.deepEqual(p.targetLedgers, ['Test Suspense']);
  // A3's one On Account bill for the whole amount is kept as it is.
  assert.deepEqual(p.fixable.map((r) => [r.number, r.targetLedger, !!r.billWise]), [['A1', 'Test Suspense', false], ['A3', 'Test Suspense', true]]);
  assert.deepEqual(p.byHand, []);
  const xml = require('../src/post.cjs').importEnvelope([F.fixedVoucher(p, p.fixable[0])], p.company);
  assert.match(xml, /<PAYMENTFAVOURING>Test Suspense<\/PAYMENTFAVOURING><BANKPARTYNAME>Test Suspense<\/BANKPARTYNAME>/);
  // The default ledger ticked (its pair listed) as well: both ledgers are covered.
  const t2 = fakeTally(day, { suspenseGroup: 'Suspense A/c', moreLedgers: more });
  const p2 = await F.plan({ ...other, interBankPairs: [{ bank: 'Test Bank', ledger: 'Test Default' }, { bank: 'Test Bank', ledger: 'Test Suspense' }] }, 'other', '2026-12-12', { tally: t2.tally });
  assert.deepEqual(p2.targetLedgers, ['Test Default', 'Test Suspense']);
  assert.deepEqual(p2.fixable.map((r) => [r.number, r.targetLedger]), [['A1', 'Test Suspense'], ['A2', 'Test Default'], ['A3', 'Test Suspense']]);
  assert.equal(p2.anyLedger, true);
});

test('with the second bank ticked, Fix covers receipts to any ledger, keeps one On Account bill, and takes RTGS from the narration', async () => {
  const other = { company: 'Test Co (Backup)', otherName: 'Axis Test', otherLedger: 'Test Bank', otherVoucherType: 'Bank Receipt', otherTargetLedger: 'Test Default', otherTransactionType: 'e-Fund Transfer', interBankPairs: [{ bank: 'Test Bank', ledger: 'Test Default' }] };
  const party = (num, bills) => voucher(num, alloc('e-Fund Transfer')).replace('<LEDGERNAME>Test Suspense</LEDGERNAME><AMOUNT>40.28</AMOUNT>', `<LEDGERNAME>Test Party</LEDGERNAME><AMOUNT>40.28</AMOUNT>${bills}`);
  const onAcct = '<BILLALLOCATIONS.LIST><BILLTYPE>On Account</BILLTYPE><AMOUNT>40.28</AMOUNT></BILLALLOCATIONS.LIST>';
  const day = () => party('B1', onAcct).replace('TEST NARRATION', 'RTGS TEST NARRATION') + party('B2', '') + party('B3', '<BILLALLOCATIONS.LIST><BILLTYPE>Agst Ref</BILLTYPE><AMOUNT>40.28</AMOUNT></BILLALLOCATIONS.LIST>');
  const more = '<LEDGER NAME="Test Default"><PARENT>Suspense A/c</PARENT></LEDGER><LEDGER NAME="Test Party"><PARENT>Sundry Debtors</PARENT></LEDGER>';
  const t = fakeTally(day, { suspenseGroup: 'Suspense A/c', moreLedgers: more });
  const p = await F.plan(other, 'other', '2026-12-12', { tally: t.tally });
  assert.equal(p.anyLedger, true);
  assert.deepEqual(p.fixable.map((r) => [r.number, r.targetLedger, r.transferMode, !!r.billWise]), [['B1', 'Test Party', 'RTGS', true], ['B2', 'Test Party', 'NEFT', false]]);
  assert.deepEqual(p.byHand.map((r) => r.number), ['B3']);
  const xml = require('../src/post.cjs').importEnvelope([F.fixedVoucher(p, p.fixable[0])], p.company);
  assert.equal(T.assertAlterOneVoucherOnly(xml), xml);
  assert.match(xml, /<BILLTYPE>On Account<\/BILLTYPE><AMOUNT>40.28<\/AMOUNT>/);
  assert.match(xml, /<TRANSACTIONTYPE>Inter Bank Transfer<\/TRANSACTIONTYPE><TRANSFERMODE>RTGS<\/TRANSFERMODE><PAYMENTFAVOURING>Test Party<\/PAYMENTFAVOURING><BANKPARTYNAME>Test Party<\/BANKPARTYNAME>/);
});
