'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../src/tally.cjs');

const voucherXml = (no, type, narration, lines, extra = '') => `<VOUCHER VCHTYPE="${type}"><DATE>20261210</DATE><VOUCHERNUMBER>${no}</VOUCHERNUMBER><NARRATION>${narration}</NARRATION>${extra}`
  + lines.map(([ledger, amount, inst]) => `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${ledger}</LEDGERNAME><AMOUNT>${amount}</AMOUNT>${inst ? `<BANKALLOCATIONS.LIST><INSTRUMENTNUMBER>${inst}</INSTRUMENTNUMBER></BANKALLOCATIONS.LIST>` : ''}</ALLLEDGERENTRIES.LIST>`).join('')
  + '</VOUCHER>';
const envelope = (body) => `<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION>${body}</COLLECTION></DATA></BODY></ENVELOPE>`;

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
