'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../src/tally.cjs');

const voucherXml = (no, type, narration, lines, extra = '') => `<VOUCHER VCHTYPE="${type}"><DATE>20261210</DATE><VOUCHERNUMBER>${no}</VOUCHERNUMBER><NARRATION>${narration}</NARRATION>${extra}`
  + lines.map(([ledger, amount, inst]) => `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${ledger}</LEDGERNAME><AMOUNT>${amount}</AMOUNT>${inst ? `<BANKALLOCATIONS.LIST><INSTRUMENTNUMBER>${inst}</INSTRUMENTNUMBER></BANKALLOCATIONS.LIST>` : ''}</ALLLEDGERENTRIES.LIST>`).join('')
  + '</VOUCHER>';
const envelope = (body) => `<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION>${body}</COLLECTION></DATA></BODY></ENVELOPE>`;

test('the check for numbers already taken is read-only, covers the financial year and names each number', () => {
  const xml = T.takenNumbersRequest('2026-12-10', 'Test Co', 'Bank Receipt', ['RCT/0043', 'RCT/0044', 'RCT/0043']);
  assert.equal(T.assertReadOnly(xml), xml);
  assert.match(xml, /<SVFROMDATE TYPE="Date">20260401<\/SVFROMDATE><SVTODATE TYPE="Date">20270331<\/SVTODATE>/);
  assert.match(xml, /\$VoucherNumber = "RCT\/0043" OR \$VoucherNumber = "RCT\/0044"<\/SYSTEM>/);
  assert.deepEqual(T.financialYear('2027-02-01'), { from: '2026-04-01', to: '2027-03-31' });
  assert.deepEqual(T.financialYear('2027-04-01'), { from: '2027-04-01', to: '2028-03-31' });
  assert.throws(() => T.takenNumbersRequest('2026-12-10', '', 'Bank Receipt', []), /Between 1 and 400/);
  assert.throws(() => T.takenNumbersRequest('2026-12-10', '', 'Bank Receipt', ['A"1']));
});

test('every request is read-only', () => {
  for (const xml of [T.companiesRequest(), T.ledgersRequest('Test Co'), T.dayBookRequest('2026-12-10', ''), T.ledgerVouchersRequest('2026-12-10', '', 'Test Bank')]) {
    assert.equal(T.assertReadOnly(xml), xml);
  }
  assert.throws(() => T.assertReadOnly('<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER></ENVELOPE>'), /read-only/);
  assert.throws(() => T.assertReadOnly('<ENVELOPE><HEADER><TALLYREQUEST>Export</TALLYREQUEST></HEADER><BODY><IMPORTDATA/></BODY></ENVELOPE>'), /read-only/);
});

test('reads receipts where the bank ledger is debited', () => {
  const xml = envelope(
    voucherXml('R1', 'Receipt', 'UPI 600000111111', [['Test Bank', '-1500.00', '600000111111'], ['Test Party', '1500.00']])
    + voucherXml('P1', 'Payment', 'paid', [['Test Bank', '500.00'], ['Test Supplier', '-500.00']])
    + voucherXml('R2', 'Receipt', 'cancelled', [['Test Bank', '-10.00'], ['Test Party', '10.00']], '<ISCANCELLED>Yes</ISCANCELLED>')
    + voucherXml('J1', 'Journal', 'other bank', [['Other Bank', '-10.00'], ['Test Party', '10.00']])
  );
  const vouchers = T.readVouchers(T.parseXml(xml));
  const r = T.receiptsFrom(vouchers, 'test bank', '2026-12-10');
  assert.equal(r.length, 1);
  assert.equal(r[0].voucher, 'R1');
  assert.equal(r[0].amount, 150000);
  assert.deepEqual(r[0].instruments, ['600000111111']);
  assert.deepEqual(r[0].parties, ['Test Party']);
});

test('fetchReceipts checks the ledger name first and asks one day at a time', async () => {
  const sent = [];
  const ledgers = T.parseXml(envelope('<LEDGER NAME="Test Bank"><PARENT>Bank Accounts</PARENT></LEDGER><LEDGER NAME="Test Party"><PARENT>Sundry Debtors</PARENT></LEDGER>'));
  const day = T.parseXml(envelope(voucherXml('R1', 'Receipt', 'x', [['Test Bank', '-1.00'], ['Test Party', '1.00']])));
  const tally = async (_s, xml) => { sent.push(xml); return /BRCLedgerList/.test(xml) ? ledgers : day; };
  const r = await T.fetchReceipts({ port: 9007 }, 'TEST  bank', ['2026-12-10'], { tally });
  assert.equal(r.ledger, 'Test Bank');
  assert.equal(r.receipts.length, 1);
  assert.equal(sent.length, 2);
  await assert.rejects(T.fetchReceipts({}, 'Tset Bnak', ['2026-12-10'], { tally }), /no ledger called/);
});

test('import details are kept per bank, as pasted', () => {
  const s = T.cleanSettings({ sbiVoucherType: ' Receipt  SBI ', sbiLastSerial: 'RCT/0042', sbiTargetLedger: 'Test Receipts', otherVoucherType: 'Receipt' });
  assert.equal(s.sbiVoucherType, 'Receipt SBI');
  assert.equal(s.sbiLastSerial, 'RCT/0042');
  assert.equal(s.sbiTargetLedger, 'Test Receipts');
  assert.equal(s.otherVoucherType, 'Receipt');
  assert.equal(s.otherLastSerial, '');
});

test('settings default to port 9007', () => {
  assert.equal(T.cleanSettings({}).port, 9007);
  assert.throws(() => T.cleanSettings({ port: 0 }), /port/);
});

test('bank ledger balance: asked for one date, read only, a debit balance turned positive', () => {
  const xml = T.ledgerBalanceRequest('Test Co', 'Test Bank', '2026-12-11');
  assert.doesNotThrow(() => T.assertReadOnly(xml));
  assert.match(xml, /<SVFROMDATE TYPE="Date">20261211<\/SVFROMDATE><SVTODATE TYPE="Date">20261211<\/SVTODATE>/);
  const env = (b) => `<ENVELOPE><BODY><DATA><COLLECTION>${b}</COLLECTION></DATA></BODY></ENVELOPE>`;
  assert.equal(T.readLedgerBalance(T.parseXml(env('<LEDGER NAME="Test Bank"><CLOSINGBALANCE>-9099.00</CLOSINGBALANCE></LEDGER>')), 'Test Bank'), 909900);
  assert.equal(T.readLedgerBalance(T.parseXml(env('<LEDGER NAME="Test Bank"><CLOSINGBALANCE>250.00</CLOSINGBALANCE></LEDGER>')), 'Test Bank'), -25000);
});

test('bank entries: money in and out of the bank ledger, with the instrument number', () => {
  const xml = '<ENVELOPE><BODY><DATA><COLLECTION>'
    + '<VOUCHER VCHTYPE="Payment"><DATE>20261211</DATE><VOUCHERNUMBER>P1</VOUCHERNUMBER><NARRATION>rent</NARRATION>'
    + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Bank</LEDGERNAME><AMOUNT>5000.00</AMOUNT><BANKALLOCATIONS.LIST><INSTRUMENTNUMBER>123456</INSTRUMENTNUMBER></BANKALLOCATIONS.LIST></ALLLEDGERENTRIES.LIST>'
    + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Rent</LEDGERNAME><AMOUNT>-5000.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>'
    + '<VOUCHER VCHTYPE="Receipt"><DATE>20261211</DATE><VOUCHERNUMBER>R1</VOUCHERNUMBER><NARRATION>x</NARRATION>'
    + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Bank</LEDGERNAME><AMOUNT>-150.00</AMOUNT></ALLLEDGERENTRIES.LIST>'
    + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Party</LEDGERNAME><AMOUNT>150.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>'
    + '</COLLECTION></DATA></BODY></ENVELOPE>';
  const list = T.bankEntriesFrom(T.readVouchers(T.parseXml(xml)), 'test bank', '2026-12-11');
  assert.deepEqual(list.map((e) => [e.voucher, e.amount, e.instruments.join(), e.parties.join()]), [['P1', -500000, '123456', 'Test Rent'], ['R1', 15000, '', 'Test Party']]);
});

test('bank entries say whether Tally will list them in its own bank reconciliation', () => {
  const alloc = (mode) => `<BANKALLOCATIONS.LIST><TRANSACTIONTYPE>e-Fund Transfer</TRANSACTIONTYPE>${mode ? `<PAYMENTMODE>${mode}</PAYMENTMODE>` : ''}<AMOUNT>-1.00</AMOUNT></BANKALLOCATIONS.LIST>`;
  const v = (no, extra) => `<VOUCHER VCHTYPE="Receipt"><DATE>20261210</DATE><VOUCHERNUMBER>${no}</VOUCHERNUMBER><ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Bank</LEDGERNAME><AMOUNT>-1.00</AMOUNT>${extra}</ALLLEDGERENTRIES.LIST><ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Party</LEDGERNAME><AMOUNT>1.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>`;
  const xml = `<ENVELOPE><BODY><DATA><COLLECTION>${v('R1', alloc('Transacted'))}${v('R2', alloc(''))}${v('R3', '')}</COLLECTION></DATA></BODY></ENVELOPE>`;
  const got = T.bankEntriesFrom(T.readVouchers(T.parseXml(xml)), 'Test Bank', '2026-12-10').map((e) => `${e.voucher}:${e.bankDetails}`);
  assert.deepEqual(got, ['R1:transacted', 'R2:no-mode', 'R3:none']);
});

test('a voucher is flattened field by field, ledger lines named by their ledger', () => {
  const xml = '<ENVELOPE><VOUCHER VCHTYPE="Receipt" REMOTEID="x"><DATE>20261210</DATE><VOUCHERNUMBER>R1</VOUCHERNUMBER>'
    + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Bank</LEDGERNAME><AMOUNT>-1.00</AMOUNT><BANKALLOCATIONS.LIST><PAYMENTMODE>Transacted</PAYMENTMODE></BANKALLOCATIONS.LIST></ALLLEDGERENTRIES.LIST>'
    + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Party</LEDGERNAME><AMOUNT>1.00</AMOUNT></ALLLEDGERENTRIES.LIST><HASCASHFLOW>Yes</HASCASHFLOW></VOUCHER></ENVELOPE>';
  const [v] = T.parseXml(xml).children[0].children;
  const f = Object.fromEntries(T.flattenVoucher(v).map((x) => [x.path, x.value]));
  assert.equal(f['@VCHTYPE'], 'Receipt');
  assert.equal(f['ALLLEDGERENTRIES.LIST[Test Bank]/BANKALLOCATIONS.LIST/PAYMENTMODE'], 'Transacted');
  assert.equal(f['ALLLEDGERENTRIES.LIST[Test Party]/AMOUNT'], '1.00');
  assert.equal(f.HASCASHFLOW, 'Yes');
});

test('the voucher comparison reads one date and says what Tally sent', async () => {
  const sent = [];
  const xml = '<ENVELOPE><BODY><DATA><COLLECTION><VOUCHER VCHTYPE="Bank Receipt"><DATE>20261210</DATE><VOUCHERNUMBER>R1</VOUCHERNUMBER>'
    + '<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Bank</LEDGERNAME><AMOUNT>-1.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER></COLLECTION></DATA></BODY></ENVELOPE>';
  const tally = async (_s, req) => { sent.push(req); return T.parseXml(xml); };
  const got = await T.fetchVoucherDetails({ host: '127.0.0.1', port: 9000 }, 'Receipt', '2026-12-10', { tally });
  assert.equal(got.vouchers.length, 0); assert.equal(got.onDay, 1); assert.deepEqual(got.types, ['Bank Receipt']);
  assert.equal(sent.length, 1); assert.match(sent[0], /BRCFullVouchers/); assert.match(sent[0], /BankAllocations\.PaymentMode/);
  assert.match(sent[0], /<SVFROMDATE TYPE="Date">20261210<\/SVFROMDATE><SVTODATE TYPE="Date">20261210<\/SVTODATE>/);
  const all = await T.fetchVoucherDetails({ host: '127.0.0.1', port: 9000 }, '', '2026-12-10', { tally });
  assert.equal(all.vouchers[0].number, 'R1');
});

test('bank groups are found directly or through sub-groups', () => {
  assert.equal(T.isBankGroup('Bank Accounts'), true);
  assert.equal(T.isBankGroup('Bank OD A/c'), true);
  assert.equal(T.isBankGroup('Bank OCC A/c'), true);
  assert.equal(T.isBankGroup('Suspense A/c'), false);
  const groups = [{ name: 'Clearing', parent: 'Current Banks' }, { name: 'Current Banks', parent: 'Bank Accounts' }, { name: 'Loop', parent: 'Loop' }];
  assert.equal(T.isBankGroup('Clearing', groups), true);
  assert.equal(T.isBankGroup('Loop', groups), false);
  T.assertReadOnly(T.groupsRequest('Test Co'));
});

test('ledgers are read with whether they are kept bill by bill', () => {
  const xml = '<ENVELOPE><BODY><DATA><COLLECTION><LEDGER NAME="Test Party"><PARENT>Sundry Debtors</PARENT><ISBILLWISEON>Yes</ISBILLWISEON></LEDGER><LEDGER NAME="Suspense A/c"><PARENT>Suspense A/c</PARENT><ISBILLWISEON>No</ISBILLWISEON></LEDGER></COLLECTION></DATA></BODY></ENVELOPE>';
  assert.deepEqual(T.readLedgers(T.parseXml(xml)).map((l) => [l.name, l.billWise]), [['Suspense A/c', false], ['Test Party', true]]);
  assert.match(T.ledgersRequest('Test Co'), /IsBillWiseOn/);
});

test('a long day checks its numbers 100 at a time', async () => {
  const asked = [];
  const numbers = Array.from({ length: 250 }, (_, i) => `RCT/${1000 + i}`);
  const got = await T.fetchTakenNumbers({ port: 9007 }, 'Bank Receipt', '2026-12-10', numbers, { tally: async (_s, xml) => { asked.push(xml); return T.parseXml(envelope(asked.length === 3 ? '<VOUCHER VCHTYPE="Bank Receipt"><DATE>20261120</DATE><VOUCHERNUMBER>RCT/1240</VOUCHERNUMBER></VOUCHER>' : '')); } });
  assert.equal(asked.length, 3);
  assert.equal((asked[0].match(/\$VoucherNumber =/g) || []).length, 100);
  assert.equal((asked[2].match(/\$VoucherNumber =/g) || []).length, 50);
  assert.deepEqual(got, [{ voucher: 'RCT/1240', date: '2026-11-20' }]);
});
