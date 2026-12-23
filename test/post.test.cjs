'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../src/tally.cjs');
const P = require('../src/post.cjs');

// Made-up data only.
const credit = (over = {}) => ({ row: 25, date: '2026-12-10', description: 'BY TRANSFER-UPI/CR/600000111111/TEST PARTY/TESTBANK', ref: 'TRANSFER', amount: 150000, utr: '111111', utrFrom: 'number', ...over });
const cfg = { bankLedger: 'Test Bank', voucherType: 'Bank Receipt', lastSerial: 'RCT/0042', targetLedger: 'Suspense A/c', transactionType: 'e-Fund Transfer', narrationAmount: true };

test('next serial keeps the prefix and the width', () => {
  assert.equal(P.nextSerial('RCT/0042'), 'RCT/0043');
  assert.equal(P.nextSerial('99'), '100');
  assert.equal(P.nextSerial('BR-009/26-27'.replace('/26-27', '')), 'BR-010');
  assert.equal(P.nextSerial('A12B'), 'A13B');
  assert.equal(P.nextSerial('ABC'), '');
  assert.deepEqual(P.serials('7', 3), ['8', '9', '10']);
});

test('narration is the description, with the amount unless switched off', () => {
  assert.equal(P.narrationFor(credit(), true), 'BY TRANSFER-UPI/CR/600000111111/TEST PARTY/TESTBANK Rs. 1,500.00');
  assert.equal(P.narrationFor(credit(), false), 'BY TRANSFER-UPI/CR/600000111111/TEST PARTY/TESTBANK');
  assert.equal(P.narrationFor(credit({ amount: 12345678 }), true).endsWith('Rs. 1,23,456.78'), true);
});

test('a receipt voucher is built the way it is entered by hand', () => {
  const [v] = P.buildVouchers([credit({ date: '2026-12-09' })], '2026-12-10', cfg);
  assert.equal(v.number, 'RCT/0043');
  const xml = P.importEnvelope([v], 'Test Co (Backup)');
  assert.equal(T.assertCreateVouchersOnly(xml), xml);
  assert.match(xml, /<TALLYREQUEST>Import Data<\/TALLYREQUEST>/);
  assert.match(xml, /<SVCURRENTCOMPANY>Test Co \(Backup\)<\/SVCURRENTCOMPANY>/);
  assert.match(xml, /<VOUCHER VCHTYPE="Bank Receipt" ACTION="Create"/);
  assert.match(xml, /<DATE>20261210<\/DATE>/);
  assert.match(xml, /<VOUCHERNUMBER>RCT\/0043<\/VOUCHERNUMBER>/);
  assert.match(xml, /<LEDGERNAME>Suspense A\/c<\/LEDGERNAME><ISDEEMEDPOSITIVE>No<\/ISDEEMEDPOSITIVE><ISPARTYLEDGER>Yes<\/ISPARTYLEDGER><AMOUNT>1500.00<\/AMOUNT>/);
  assert.match(xml, /<LEDGERNAME>Test Bank<\/LEDGERNAME><ISDEEMEDPOSITIVE>Yes<\/ISDEEMEDPOSITIVE><AMOUNT>-1500.00<\/AMOUNT><BANKALLOCATIONS.LIST>/);
  assert.match(xml, /<INSTRUMENTDATE>20261209<\/INSTRUMENTDATE><NAME>brc-20261210-[0-9a-f]{8}-[0-9a-f]{8}<\/NAME><TRANSACTIONTYPE>e-Fund Transfer<\/TRANSACTIONTYPE><PAYMENTFAVOURING>Suspense A\/c<\/PAYMENTFAVOURING><INSTRUMENTNUMBER><\/INSTRUMENTNUMBER><BANKNAME><\/BANKNAME>/);
  // Without these Tally keeps the receipt out of its own bank reconciliation until it is saved again.
  assert.match(xml, /<STATUS>No<\/STATUS><PAYMENTMODE>Transacted<\/PAYMENTMODE><AMOUNT>-1500.00<\/AMOUNT><\/BANKALLOCATIONS.LIST>/);
  const [a, b] = P.buildVouchers([credit(), credit({ utr: '600000222222', description: 'other' })], '2026-12-10', cfg);
  const names = P.importEnvelope([a, b], '').match(/<NAME>[^<]+<\/NAME>/g);
  assert.equal(names.length, 2); assert.notEqual(names[0], names[1]);
  assert.doesNotMatch(xml, /BASICBUYERNAME|NAMEONRECEIPT/);
  const parsed = T.parseXml(xml);
  assert.equal(T.readVouchers(parsed).length, 1);
  assert.deepEqual(T.readVouchers(parsed)[0].entries.find((e) => e.ledger === 'Test Bank').paymentModes, ['Transacted']);
});

test('text from the statement is escaped', () => {
  const [v] = P.buildVouchers([credit({ description: 'A&B <x> "q"\u0001' })], '2026-12-10', cfg);
  const xml = P.importEnvelope([v], '');
  assert.match(xml, /A&amp;B &lt;x&gt; &quot;q&quot; Rs/);
  assert.equal(T.assertCreateVouchersOnly(xml), xml);
});

test('the write guard lets through only new vouchers', () => {
  const [v] = P.buildVouchers([credit()], '2026-12-10', cfg);
  const good = P.importEnvelope([v], '');
  assert.throws(() => T.assertCreateVouchersOnly(good.replace('ACTION="Create"', 'ACTION="Alter"')), /only new vouchers/);
  assert.throws(() => T.assertCreateVouchersOnly(good.replace('ACTION="Create"', 'ACTION="Delete"')), /only new vouchers/);
  assert.throws(() => T.assertCreateVouchersOnly(good.replace('<TALLYMESSAGE xmlns:UDF="TallyUDF">', '<TALLYMESSAGE><LEDGER NAME="X" ACTION="Create"></LEDGER>')), /./);
  assert.throws(() => T.assertCreateVouchersOnly(T.ledgersRequest('')), /./);
  assert.throws(() => T.assertReadOnly(good), /read-only/);
});

test('reads Tally\'s answer to an import', () => {
  const ok = T.readImportResponse('<RESPONSE><CREATED>1</CREATED><ALTERED>0</ALTERED><DELETED>0</DELETED><LASTVCHID>77</LASTVCHID><ERRORS>0</ERRORS><EXCEPTIONS>0</EXCEPTIONS></RESPONSE>');
  assert.equal(ok.created, 1); assert.equal(ok.errors, 0); assert.equal(ok.lastId, '77');
  const bad = T.readImportResponse('<RESPONSE><LINEERROR>Voucher totals do not match!</LINEERROR><CREATED>0</CREATED><ERRORS>1</ERRORS></RESPONSE>');
  assert.equal(bad.created, 0); assert.equal(bad.errors, 1); assert.deepEqual(bad.messages, ['Voucher totals do not match!']);
});

// A fake Tally: ledgers, voucher types and the day's vouchers.
const envelope = (body) => `<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION>${body}</COLLECTION></DATA></BODY></ENVELOPE>`;
function fakeTally(vouchers = '') {
  const sent = [];
  const tally = async (_s, xml) => {
    sent.push(xml);
    if (/BRCCompanyList/.test(xml)) return T.parseXml(envelope('<COMPANY NAME="Test Co (Backup)"></COMPANY>'));
    if (/BRCLedgerList/.test(xml)) return T.parseXml(envelope('<LEDGER NAME="Test Bank"><PARENT>Bank Accounts</PARENT></LEDGER><LEDGER NAME="Suspense A/c"><PARENT>Suspense A/c</PARENT></LEDGER>'));
    if (/BRCVoucherTypes/.test(xml)) return T.parseXml(envelope('<VOUCHERTYPE NAME="Bank Receipt"><PARENT>Receipt</PARENT></VOUCHERTYPE><VOUCHERTYPE NAME="Journal"><PARENT>Journal</PARENT></VOUCHERTYPE>'));
    return T.parseXml(envelope(vouchers));
  };
  return { tally, sent };
}
const settings = { port: 9007, sbiLedger: 'test bank', sbiVoucherType: 'bank receipt', sbiLastSerial: 'RCT/0042', sbiTargetLedger: 'Suspense A/c', sbiTransactionType: 'e-Fund Transfer' };
const enteredVoucher = '<VOUCHER VCHTYPE="Bank Receipt"><DATE>20261210</DATE><VOUCHERNUMBER>RCT/0040</VOUCHERNUMBER><NARRATION>UPI 600000222222</NARRATION><ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Bank</LEDGERNAME><AMOUNT>-200.00</AMOUNT></ALLLEDGERENTRIES.LIST><ALLLEDGERENTRIES.LIST><LEDGERNAME>Suspense A/c</LEDGERNAME><AMOUNT>200.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>';

test('the plan offers only lines not in Tally, not on hold and not posted before', async () => {
  const credits = [
    credit(),
    credit({ row: 26, description: 'UPI 600000222222', amount: 20000, utr: '222222' }), // already in Tally
    credit({ row: 27, description: 'CASH DEPOSIT', amount: 5000, utr: '' }), // no UTR: to check
    credit({ row: 28, description: 'NEFT 600000333333', amount: 7000, utr: '333333' }), // posted before
    credit({ row: 29, date: '2026-12-11', description: 'NEFT 600000444444', amount: 9000, utr: '444444' }) // other date
  ];
  const posted = { [P.creditKey(credits[3])]: { number: 'RCT/0041' } };
  const { tally } = fakeTally(enteredVoucher);
  const p = await P.plan(settings, 'sbi', '2026-12-10', credits, posted, { tally });
  assert.equal(p.company, 'Test Co (Backup)');
  assert.equal(p.vouchers.length, 2);
  // The serial follows the voucher type's last number in Tally (RCT/0040), not the higher one in Settings.
  assert.equal(p.serialFrom, 'Tally');
  assert.equal(p.vouchers[0].number, 'RCT/0041');
  assert.equal(p.vouchers[0].amount, 150000);
  assert.equal(p.vouchers[0].hold, undefined);
  // The "To check" line is offered too, marked hold (shown unticked).
  assert.equal(p.vouchers[1].hold, true);
  assert.equal(p.vouchers[1].amount, 5000);
  assert.match(p.vouchers[1].reason, /No UTR/);
  assert.equal(p.voucherType, 'Bank Receipt');
  assert.equal(p.bankLedger, 'Test Bank');
  assert.equal(p.cleared, 1); assert.equal(p.held, 1); assert.equal(p.postedBefore, 1);
});

test('the plan stops when Settings or Tally do not match', async () => {
  const { tally } = fakeTally();
  // No transaction type anywhere: the preview still opens, the line says so and is never sent.
  const untyped = await P.plan({ ...settings, sbiTransactionType: '' }, 'sbi', '2026-12-10', [credit()], {}, { tally });
  assert.match(untyped.vouchers[0].noType, /No transaction type/);
  await assert.rejects(P.plan({ ...settings, sbiLastSerial: 'ABC' }, 'sbi', '2026-12-10', [credit()], {}, { tally }), /ends? in digits/);
  await assert.rejects(P.plan({ ...settings, sbiTargetLedger: 'Nope' }, 'sbi', '2026-12-10', [credit()], {}, { tally }), /no ledger called "Nope"/);
  await assert.rejects(P.plan({ ...settings, sbiVoucherType: 'Contra' }, 'sbi', '2026-12-10', [credit()], {}, { tally }), /no voucher type/);
  await assert.rejects(P.plan({ ...settings, sbiVoucherType: 'Journal' }, 'sbi', '2026-12-10', [credit()], {}, { tally }), /not a Receipt type/);
});

test('posting goes one voucher at a time and stops at the first refusal', async () => {
  const credits = [credit(), credit({ row: 26, description: 'NEFT 600000555555', amount: 3000, utr: '555555' }), credit({ row: 27, description: 'NEFT 600000666666', amount: 4000, utr: '666666' })];
  const { tally } = fakeTally();
  const p = await P.plan(settings, 'sbi', '2026-12-10', credits, {}, { tally });
  const bodies = [];
  const send = async (_s, xml) => { bodies.push(xml); return bodies.length === 2 ? { created: 0, errors: 1, messages: ['Test refusal'] } : { created: 1, errors: 0, messages: [] }; };
  const r = await P.post(settings, p, p.vouchers.map((v) => v.key), { send });
  assert.equal(bodies.length, 2);
  assert.equal(r.done.length, 1);
  assert.equal(r.done[0].number, 'RCT/0043');
  assert.equal(r.failed.voucher.number, 'RCT/0044');
  assert.equal(r.failed.message, 'Test refusal');
  assert.equal(r.notTried, 1);
  bodies.forEach((b) => T.assertCreateVouchersOnly(b));
});

test('leaving a line out keeps serial numbers continuous', async () => {
  const credits = [credit(), credit({ row: 26, description: 'NEFT 600000555555', amount: 3000, utr: '555555' })];
  const { tally } = fakeTally();
  const p = await P.plan(settings, 'sbi', '2026-12-10', credits, {}, { tally });
  const r = await P.post(settings, p, [p.vouchers[1].key], { send: async () => ({ created: 1, errors: 0, messages: [] }) });
  assert.equal(r.done.length, 1);
  assert.equal(r.done[0].number, 'RCT/0043');
  assert.equal(r.done[0].amount, 3000);
});

test('the latest serial is the higher of the pasted one and Tally\'s numbers in the same pattern', () => {
  assert.equal(P.latestSerial('RCT/0042', ['RCT/0045', 'RCT/0039', 'X-900']), 'RCT/0045');
  assert.equal(P.latestSerial('RCT/0042', ['RCT/0040']), 'RCT/0042');
  assert.equal(P.latestSerial('', ['17', '19', '18']), '19');
  assert.equal(P.latestSerial('', []), '');
  assert.equal(P.tallyNumbers('Automatic'), true);
  assert.equal(P.tallyNumbers('Automatic (Manual Override)'), false);
  assert.equal(P.tallyNumbers('Manual'), false);
});

test('serial numbers are read from Tally one date at a time', async () => {
  const sent = [];
  const day9 = '<VOUCHER VCHTYPE="Bank Receipt"><DATE>20261209</DATE><VOUCHERNUMBER>RCT/0050</VOUCHERNUMBER><NARRATION>x</NARRATION><ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Bank</LEDGERNAME><AMOUNT>-1.00</AMOUNT></ALLLEDGERENTRIES.LIST><ALLLEDGERENTRIES.LIST><LEDGERNAME>Suspense A/c</LEDGERNAME><AMOUNT>1.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>';
  const tally = async (_s, xml) => {
    sent.push(xml);
    if (/BRCCompanyList/.test(xml)) return T.parseXml(envelope('<COMPANY NAME="Test Co (Backup)"></COMPANY>'));
    if (/BRCLedgerList/.test(xml)) return T.parseXml(envelope('<LEDGER NAME="Test Bank"><PARENT>Bank Accounts</PARENT></LEDGER><LEDGER NAME="Suspense A/c"><PARENT>Suspense A/c</PARENT></LEDGER>'));
    if (/BRCVoucherTypes/.test(xml)) return T.parseXml(envelope('<VOUCHERTYPE NAME="Bank Receipt"><PARENT>Receipt</PARENT><NUMBERINGMETHOD>Manual</NUMBERINGMETHOD></VOUCHERTYPE>'));
    return T.parseXml(envelope(/20261209/.test(xml) ? day9 : ''));
  };
  const p = await P.plan({ ...settings, sbiLastSerial: '' }, 'sbi', '2026-12-10', [credit()], {}, { tally });
  assert.equal(p.serialFrom, 'Tally');
  assert.equal(p.serialDate, '2026-12-09');
  assert.equal(p.vouchers[0].number, 'RCT/0051');
  // Every voucher request names one date only.
  // Never a request for more than one date (0.17.4's year-wide number check crashed Tally, 17 Dec 2026).
  assert.equal(sent.filter((x) => /BRCTakenNumbers/.test(x)).length, 0);
  for (const xml of sent.filter((x) => /SVFROMDATE/.test(x))) {
    const from = /<SVFROMDATE[^>]*>(\d+)</.exec(xml)[1]; const to = /<SVTODATE[^>]*>(\d+)</.exec(xml)[1];
    assert.equal(from, to);
  }
});

test('with automatic numbering no serial is sent', async () => {
  const tally = async (_s, xml) => {
    if (/BRCCompanyList/.test(xml)) return T.parseXml(envelope('<COMPANY NAME="Test Co (Backup)"></COMPANY>'));
    if (/BRCLedgerList/.test(xml)) return T.parseXml(envelope('<LEDGER NAME="Test Bank"><PARENT>Bank Accounts</PARENT></LEDGER><LEDGER NAME="Suspense A/c"><PARENT>Suspense A/c</PARENT></LEDGER>'));
    if (/BRCVoucherTypes/.test(xml)) return T.parseXml(envelope('<VOUCHERTYPE NAME="Bank Receipt"><PARENT>Receipt</PARENT><NUMBERINGMETHOD>Automatic</NUMBERINGMETHOD></VOUCHERTYPE>'));
    return T.parseXml(envelope(''));
  };
  const p = await P.plan({ ...settings, sbiLastSerial: '' }, 'sbi', '2026-12-10', [credit()], {}, { tally });
  assert.equal(p.autoNumber, true);
  assert.equal(p.vouchers[0].number, '');
  assert.doesNotMatch(P.importEnvelope(p.vouchers, ''), /VOUCHERNUMBER/);
});

test('with no serial anywhere, posting asks for one', async () => {
  const { tally } = fakeTally();
  await assert.rejects(P.plan({ ...settings, sbiLastSerial: '' }, 'sbi', '2026-12-10', [credit()], {}, { tally }), /paste the last serial/);
});

test('posting names the company, and stops when it is not clear which one', async () => {
  const withCompanies = (names) => async (_s, xml) => {
    if (/BRCCompanyList/.test(xml)) return T.parseXml(envelope(names.map((n) => `<COMPANY NAME="${n}"></COMPANY>`).join('')));
    return fakeTally().tally(_s, xml);
  };
  await assert.rejects(P.plan(settings, 'sbi', '2026-12-10', [credit()], {}, { tally: withCompanies(['Test Co', 'Test Co (Backup)']) }), /2 companies open/);
  await assert.rejects(P.plan({ ...settings, company: 'Live Co' }, 'sbi', '2026-12-10', [credit()], {}, { tally: withCompanies(['Test Co (Backup)']) }), /not open in Tally/);
  await assert.rejects(P.plan(settings, 'sbi', '2026-12-10', [credit()], {}, { tally: withCompanies([]) }), /no company open/);
  const p = await P.plan({ ...settings, company: 'test co (backup)' }, 'sbi', '2026-12-10', [credit()], {}, { tally: withCompanies(['Test Co', 'Test Co (Backup)']) });
  assert.equal(p.company, 'Test Co (Backup)');
  const bodies = [];
  await P.post(settings, p, [p.vouchers[0].key], { send: async (_s, xml) => { bodies.push(xml); return { created: 1, errors: 0, messages: [] }; } });
  assert.match(bodies[0], /<SVCURRENTCOMPANY>Test Co \(Backup\)<\/SVCURRENTCOMPANY>/);
});

test('read-back finds posted vouchers by number, or by narration when Tally numbered them', () => {
  const done = [{ key: 'a', number: 'RCT/0043', amount: 150000, utr: '111111', narration: 'N1' }, { key: 'b', number: '', amount: 3000, utr: '', narration: 'N2' }, { key: 'c', number: 'RCT/0045', amount: 4000, utr: '', narration: 'N3' }];
  const receipts = [{ voucher: 'RCT/0043', type: 'Bank Receipt', amount: 150000, narration: 'N1' }, { voucher: '88', type: 'Bank Receipt', amount: 3000, narration: 'N2' }];
  const l = P.landed(done, receipts);
  assert.deepEqual(l.map((x) => [x.landed, x.tallyVoucher]), [[true, 'RCT/0043'], [true, '88'], [false, '']]);
});

test('read-back says when Tally kept another transaction type than the one sent', () => {
  const done = [{ key: 'a', number: 'RCT/0043', amount: 150000, narration: 'N1', transactionType: 'Cheque' }, { key: 'b', number: 'RCT/0044', amount: 3000, narration: 'N2', transactionType: 'Cash' }, { key: 'c', number: 'RCT/0045', amount: 4000, narration: 'N3', transactionType: 'Cash' }];
  const voucher = (no, amount, type) => `<VOUCHER VCHTYPE="Bank Receipt"><DATE>20261210</DATE><VOUCHERNUMBER>${no}</VOUCHERNUMBER><NARRATION>N</NARRATION>`
    + `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Bank</LEDGERNAME><AMOUNT>-${amount}</AMOUNT>${type ? `<BANKALLOCATIONS.LIST><TRANSACTIONTYPE>${type}</TRANSACTIONTYPE></BANKALLOCATIONS.LIST>` : ''}</ALLLEDGERENTRIES.LIST>`
    + `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Suspense A/c</LEDGERNAME><AMOUNT>${amount}</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>`;
  const xml = envelope(voucher('RCT/0043', '1500.00', 'e-Fund Transfer') + voucher('RCT/0044', '30.00', 'Cash') + voucher('RCT/0045', '40.00', ''));
  const receipts = T.receiptsFrom(T.readVouchers(T.parseXml(xml)), 'Test Bank', '2026-12-10');
  const l = P.landed(done, receipts);
  assert.deepEqual(l.map((x) => [x.sentTransType, x.tallyTransType, x.typeDiffers]), [['Cheque', 'e-Fund Transfer', true], ['Cash', 'Cash', false], ['Cash', '', false]]);
  assert.match(T.ledgerVouchersRequest('2026-12-10', 'Co', 'Test Bank'), /AllLedgerEntries\.BankAllocations\.TransactionType/);
});

test('transaction type by search: newest matching rule, else the default', () => {
  const rules = T.cleanRules([{ match: ' cheque  deposit ', type: 'Cheque' }, { match: 'UPI', type: 'e-Fund Transfer' }, { match: 'upi', type: 'dup' }, { match: '', type: 'x' }, 'junk']);
  assert.deepEqual(rules, [{ match: 'cheque deposit', type: 'Cheque' }, { match: 'UPI', type: 'e-Fund Transfer' }]);
  assert.deepEqual(T.typeFor(credit({ description: 'CHEQUE   DEPOSIT 000123' }), rules, 'Others'), { type: 'Cheque', rule: 'cheque deposit' });
  assert.deepEqual(T.typeFor(credit({ description: 'NEFT 600000777777' }), rules, 'Others'), { type: 'Others', rule: '' });
  assert.deepEqual(T.typeFor(credit({ description: 'NEFT', ref: 'UPI/1' }), rules, ''), { type: 'e-Fund Transfer', rule: 'UPI' });
});

test('the plan uses each line\'s transaction type and stops when a line has none', async () => {
  const { tally } = fakeTally();
  const credits = [credit(), credit({ row: 26, description: 'CHEQUE DEPOSIT 600000888888', amount: 3000, utr: '888888' })];
  const rules = [{ match: 'CHEQUE DEPOSIT', type: 'Cheque' }];
  const p = await P.plan({ ...settings, sbiTypeRules: rules }, 'sbi', '2026-12-10', credits, {}, { tally });
  assert.deepEqual(p.vouchers.map((v) => v.transactionType), ['e-Fund Transfer', 'Cheque']);
  assert.match(P.importEnvelope([p.vouchers[1]], ''), /<TRANSACTIONTYPE>Cheque<\/TRANSACTIONTYPE>/);
  const q = await P.plan({ ...settings, sbiTransactionType: '', sbiTypeRules: rules }, 'sbi', '2026-12-10', credits, {}, { tally });
  assert.match(q.vouchers[0].noType, /No transaction type/); assert.equal(q.vouchers[1].noType, '');
  const sent = [];
  const r = await P.post(settings, q, q.vouchers.map((v) => v.key), { send: async (_s, xml) => { sent.push(xml); return { created: 1 }; }, wait: async () => {} });
  assert.equal(sent.length, 0); assert.match(r.failed.message, /No transaction type/);
  // A type picked for the line in the preview gives it one.
  const k = await P.plan({ ...settings, sbiTransactionType: '', sbiTypeRules: rules }, 'sbi', '2026-12-10', credits, {}, { tally, typePicks: { [q.vouchers[0].key]: 'Cash' } });
  assert.deepEqual(k.vouchers.map((v) => [v.transactionType, v.typeFrom, v.noType]), [['Cash', 'pick', ''], ['Cheque', 'search', '']]);
});

test('lastEntry: the voucher type\'s last number, any ledger, one date at a time from today back', async () => {
  const P = require('../src/post.cjs');
  const asked = [];
  const v = (date, no, ledger, extra = '') => `<VOUCHER VCHTYPE="Bank Receipt"><DATE>${date}</DATE><VOUCHERNUMBER>${no}</VOUCHERNUMBER><NARRATION>NEFT UTR NO 600000123456</NARRATION>${extra}`
    + `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${ledger}</LEDGERNAME><AMOUNT>-2500.00</AMOUNT></ALLLEDGERENTRIES.LIST><ALLLEDGERENTRIES.LIST><LEDGERNAME>Suspense A/c</LEDGERNAME><AMOUNT>2500.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>`;
  const onDay = {
    20261211: v('20261211', 'RCT/0061', 'Other Bank') + v('20261211', 'RCT/0060', 'Test Bank') + v('20261211', 'X-9', 'Test Bank'),
    20261209: v('20261209', 'RCT/0063', 'Test Bank'),
    20261208: v('20261208', 'RCT/0050', 'Test Bank')
  };
  const tally = async (_s, xml) => {
    assert.match(xml, /<TALLYREQUEST>Export<\/TALLYREQUEST>/);
    const from = /<SVFROMDATE[^>]*>(\d+)</.exec(xml)[1]; const to = /<SVTODATE[^>]*>(\d+)</.exec(xml)[1];
    assert.equal(from, to);
    assert.match(xml, /\$VoucherTypeName = "Bank Receipt"/);
    assert.doesNotMatch(xml, /Test Bank/);
    asked.push(from);
    return T.parseXml(envelope(onDay[from] || ''));
  };
  // Today is 12/12; the date being entered is 09/12, entered after 11/12.
  const le = await P.lastEntry({}, 'Bank Receipt', '2026-12-09', { tally, today: '2026-12-12', pasted: 'RCT/0042' });
  // The last SURE_DAYS dates are all read, one date per request, even after one has receipts.
  assert.equal(P.SURE_DAYS, 5);
  assert.deepEqual(asked, ['20261212', '20261211', '20261210', '20261209', '20261208']);
  assert.equal(le.found, true); assert.equal(le.day, '2026-12-11');
  assert.equal(le.receipt.voucher, 'RCT/0063');
  const pub = P.publicLast(le);
  assert.equal(pub.voucher, 'RCT/0063'); assert.equal(pub.amount, 250000); assert.deepEqual(pub.parties, ['Suspense A/c']);
  assert.equal(pub.otherForms, 1); assert.equal(pub.settingsDiffer, true); assert.equal(pub.utr, '123456');
  // Entering the latest date: the other ledger's voucher of the same type still counts.
  asked.length = 0;
  const top = await P.lastEntry({}, 'Bank Receipt', '2026-12-11', { tally, today: '2026-12-11' });
  // A higher number on an earlier date (entered by hand) counts: the next number follows it.
  assert.equal(asked.length, P.SURE_DAYS); assert.equal(top.day, '2026-12-11'); assert.equal(top.receipt.voucher, 'RCT/0063');
  // None at all: up to LOOK_BACK_DAYS back, one date per request.
  asked.length = 0;
  const none = await P.lastEntry({}, 'Bank Receipt', '2026-10-01', { tally, today: '2026-10-01' });
  assert.equal(none.found, false); assert.equal(asked.length, P.LOOK_BACK_DAYS + 1);
});

test('posting never sends a number Tally already has for the voucher type', async () => {
  const { tally } = fakeTally();
  const p = await P.plan(settings, 'sbi', '2026-12-10', [credit(), credit({ row: 26, description: 'NEFT 600000555555', amount: 3000, utr: '555555' })], {}, { tally });
  p.takenNumbers = ['rct/0044'];
  const bodies = [];
  const r = await P.post(settings, p, p.vouchers.map((v) => v.key), { send: async (_s, xml) => { bodies.push(xml); return { created: 1, errors: 0, messages: [] }; } });
  assert.equal(bodies.length, 1);
  assert.deepEqual(r.done.map((v) => v.number), ['RCT/0043']);
  assert.match(r.failed.message, /already has a "Bank Receipt" voucher numbered RCT\/0044/);
});

test('when the Cr ledger is a bank ledger, lines post as Tally saves them: Inter Bank Transfer by NEFT', async () => {
  const sent = [];
  const tally = async (_s, xml) => {
    sent.push(xml);
    if (/BRCCompanyList/.test(xml)) return T.parseXml(envelope('<COMPANY NAME="Test Co (Backup)"></COMPANY>'));
    if (/BRCLedgerList/.test(xml)) return T.parseXml(envelope('<LEDGER NAME="Test Bank"><PARENT>Bank Accounts</PARENT></LEDGER><LEDGER NAME="Suspense A/c"><PARENT>Holding Banks</PARENT></LEDGER>'));
    if (/BRCGroupList/.test(xml)) return T.parseXml(envelope('<GROUP NAME="Holding Banks"><PARENT>Bank Accounts</PARENT></GROUP><GROUP NAME="Bank Accounts"><PARENT></PARENT></GROUP>'));
    if (/BRCVoucherTypes/.test(xml)) return T.parseXml(envelope('<VOUCHERTYPE NAME="Bank Receipt"><PARENT>Receipt</PARENT><NUMBERINGMETHOD>Automatic</NUMBERINGMETHOD></VOUCHERTYPE>'));
    return T.parseXml(envelope(''));
  };
  const p = await P.plan({ ...settings, sbiLastSerial: '', sbiTransactionType: 'e-Fund Transfer' }, 'sbi', '2026-12-10', [credit()], {}, { tally });
  assert.equal(p.interBank, true);
  assert.equal(p.transactionType, 'Inter Bank Transfer');
  const xml = P.importEnvelope(p.vouchers, '');
  assert.match(xml, /<TRANSACTIONTYPE>Inter Bank Transfer<\/TRANSACTIONTYPE><TRANSFERMODE>NEFT<\/TRANSFERMODE><PAYMENTFAVOURING>Suspense A\/c<\/PAYMENTFAVOURING><BANKPARTYNAME>Suspense A\/c<\/BANKPARTYNAME>/);
  assert.ok(sent.some((x) => /BRCGroupList/.test(x)));
  for (const x of sent) T.assertReadOnly(x);
});

test('when the Cr ledger is not a bank ledger, the set transaction type stays and no transfer mode is sent', async () => {
  const tally = async (_s, xml) => {
    if (/BRCCompanyList/.test(xml)) return T.parseXml(envelope('<COMPANY NAME="Test Co (Backup)"></COMPANY>'));
    if (/BRCLedgerList/.test(xml)) return T.parseXml(envelope('<LEDGER NAME="Test Bank"><PARENT>Bank Accounts</PARENT></LEDGER><LEDGER NAME="Suspense A/c"><PARENT>Suspense A/c</PARENT></LEDGER>'));
    if (/BRCGroupList/.test(xml)) return T.parseXml(envelope('<GROUP NAME="Suspense A/c"><PARENT>Primary</PARENT></GROUP>'));
    if (/BRCVoucherTypes/.test(xml)) return T.parseXml(envelope('<VOUCHERTYPE NAME="Bank Receipt"><PARENT>Receipt</PARENT><NUMBERINGMETHOD>Automatic</NUMBERINGMETHOD></VOUCHERTYPE>'));
    return T.parseXml(envelope(''));
  };
  const p = await P.plan({ ...settings, sbiLastSerial: '', sbiTransactionType: 'e-Fund Transfer' }, 'sbi', '2026-12-10', [credit()], {}, { tally });
  assert.equal(p.interBank, false);
  const xml = P.importEnvelope(p.vouchers, '');
  assert.match(xml, /<TRANSACTIONTYPE>e-Fund Transfer<\/TRANSACTIONTYPE><PAYMENTFAVOURING>/);
  assert.doesNotMatch(xml, /TRANSFERMODE|BANKPARTYNAME/);
});

test('a bank account and ledger pair in Settings posts as Inter Bank Transfer, though the ledger is not a bank ledger', async () => {
  const tally = async (_s, xml) => {
    if (/BRCCompanyList/.test(xml)) return T.parseXml(envelope('<COMPANY NAME="Test Co (Backup)"></COMPANY>'));
    if (/BRCLedgerList/.test(xml)) return T.parseXml(envelope('<LEDGER NAME="Test Bank"><PARENT>Bank Accounts</PARENT></LEDGER><LEDGER NAME="Suspense A/c"><PARENT>Suspense A/c</PARENT></LEDGER>'));
    if (/BRCGroupList/.test(xml)) return T.parseXml(envelope('<GROUP NAME="Suspense A/c"><PARENT>Primary</PARENT></GROUP>'));
    if (/BRCVoucherTypes/.test(xml)) return T.parseXml(envelope('<VOUCHERTYPE NAME="Bank Receipt"><PARENT>Receipt</PARENT><NUMBERINGMETHOD>Automatic</NUMBERINGMETHOD></VOUCHERTYPE>'));
    return T.parseXml(envelope(''));
  };
  const pairs = [{ bank: ' test  bank ', ledger: 'SUSPENSE A/C' }];
  const p = await P.plan({ ...settings, sbiLastSerial: '', interBankPairs: pairs }, 'sbi', '2026-12-10', [credit()], {}, { tally });
  assert.equal(p.interBank, true);
  assert.match(P.importEnvelope(p.vouchers, ''), /<TRANSACTIONTYPE>Inter Bank Transfer<\/TRANSACTIONTYPE><TRANSFERMODE>NEFT<\/TRANSFERMODE><PAYMENTFAVOURING>Suspense A\/c<\/PAYMENTFAVOURING><BANKPARTYNAME>Suspense A\/c<\/BANKPARTYNAME>/);
  // Another bank account with the same ledger is not listed.
  const q = await P.plan({ ...settings, sbiLastSerial: '', interBankPairs: [{ bank: 'Other Bank', ledger: 'Suspense A/c' }] }, 'sbi', '2026-12-10', [credit()], {}, { tally });
  assert.equal(q.interBank, false);
  // A line set to Cash by search stays Cash, with no transfer details (karty, 17 Dec 2026: "To check" lines set to Cash
  // went in as Inter Bank Transfer and had to be deleted by hand). A type picked on the line wins over both.
  const two = [credit(), credit({ row: 26, description: 'BY CASH DEPOSIT 600000444444', amount: 3000, utr: '444444' }), credit({ row: 27, description: 'NEFT 600000555555', amount: 4000, utr: '555555' })];
  const s2 = { ...settings, sbiLastSerial: '', interBankPairs: pairs, sbiTypeRules: [{ match: 'cash deposit', type: 'Cash' }] };
  const c = await P.plan(s2, 'sbi', '2026-12-10', two, {}, { tally, typePicks: { [P.creditKey(two[2])]: 'Cheque', [P.creditKey(two[0])]: 'Not A Type' } });
  assert.deepEqual(c.vouchers.map((v) => [v.transactionType, v.typeFrom, !!v.transferMode, !!v.bankParty, v.ledgerInterBank]),
    [['Inter Bank Transfer', 'interBank', true, true, true], ['Cash', 'search', false, false, true], ['Cheque', 'pick', false, false, true]]);
  const cashXml = P.importEnvelope([c.vouchers[1]], '');
  assert.match(cashXml, /<TRANSACTIONTYPE>Cash<\/TRANSACTIONTYPE>/); assert.doesNotMatch(cashXml, /TRANSFERMODE|BANKPARTYNAME|Inter Bank/);
  // A pick back to Inter Bank Transfer gets the transfer details again.
  const d = await P.plan(s2, 'sbi', '2026-12-10', two, {}, { tally, typePicks: { [P.creditKey(two[1])]: 'Inter Bank Transfer' } });
  assert.deepEqual([d.vouchers[1].transactionType, d.vouchers[1].transferMode, d.vouchers[1].bankParty], ['Inter Bank Transfer', 'NEFT', 'Suspense A/c']);
  assert.deepEqual(P.cleanTypePicks({ [P.creditKey(two[0])]: 'Cash', bad: 'Cash', [P.creditKey(two[1])]: 'Nope' }), { [P.creditKey(two[0])]: 'Cash' });
});

test('pairs are cleaned: both names needed, no repeats, at most 20', () => {
  const got = T.cleanSettings({ interBankPairs: [{ bank: 'A', ledger: 'B' }, { bank: 'a', ledger: 'b ' }, { bank: 'A' }, null, ...Array.from({ length: 30 }, (_, i) => ({ bank: `X${i}`, ledger: 'Y' }))] }).interBankPairs;
  assert.deepEqual(got[0], { bank: 'A', ledger: 'B' });
  assert.equal(got.length, 20);
});

test('the reference or cheque number goes into the narration only for lines found by a search rule', () => {
  assert.equal(P.narrationFor(credit({ ref: 'CHQ 778899' }), true, true), 'BY TRANSFER-UPI/CR/600000111111/TEST PARTY/TESTBANK Ref No. CHQ 778899 Rs. 1,500.00');
  assert.equal(P.narrationFor(credit({ ref: 'CHQ 778899' }), false, true), 'BY TRANSFER-UPI/CR/600000111111/TEST PARTY/TESTBANK Ref No. CHQ 778899');
  // Not twice when the description already carries it, and nothing when the line has no reference.
  assert.equal(P.narrationFor(credit({ ref: '600000111111' }), true, true), 'BY TRANSFER-UPI/CR/600000111111/TEST PARTY/TESTBANK Rs. 1,500.00');
  assert.equal(T.refRuleFor(credit({ ref: '' }), ['TEST PARTY']), '');
  assert.equal(T.refRuleFor(credit({ ref: 'X1' }), ['nope', 'test  party']), 'test  party');
  const vs = P.buildVouchers([credit({ ref: 'CHQ 778899' }), credit({ row: 26, description: 'CASH DEPOSIT', ref: 'CHQ 1' })], '2026-12-10', { ...cfg, refRules: ['TEST PARTY'] });
  assert.match(vs[0].narration, /Ref No\. CHQ 778899 Rs\. 1,500\.00$/);
  assert.equal(vs[0].refRule, 'TEST PARTY');
  assert.equal(vs[1].narration, 'CASH DEPOSIT Rs. 1,500.00');
  assert.deepEqual(T.cleanSettings({ sbiRefRules: ['a', 'NEFT', 'neft', ' cheque  dep '] }).sbiRefRules, ['NEFT', 'cheque dep']);
});

test('the branch goes into the narration only for lines found by a branch search rule', () => {
  assert.equal(P.narrationFor(credit({ description: 'CASH DEPOSIT SELF', branch: '4321' }), true, false, true), 'CASH DEPOSIT SELF Branch 4321 Rs. 1,500.00');
  assert.equal(P.narrationFor(credit({ description: 'CASH DEPOSIT SELF', ref: 'CHQ 1', branch: '4321' }), false, true, true), 'CASH DEPOSIT SELF Ref No. CHQ 1 Branch 4321');
  // Not twice, and nothing when the line has no branch.
  assert.equal(P.narrationFor(credit({ description: 'CASH DEPOSIT BRANCH 4321', branch: '4321' }), false, false, true), 'CASH DEPOSIT BRANCH 4321');
  assert.equal(P.narrationFor(credit({ description: 'CASH DEPOSIT', branch: '' }), false, false, true), 'CASH DEPOSIT');
  assert.equal(T.branchRuleFor(credit({ description: 'CASH DEPOSIT', branch: '' }), ['cash']), '');
  assert.equal(T.branchRuleFor(credit({ description: 'CASH DEPOSIT', branch: '4321' }), ['nope', 'cash  dep']), 'cash  dep');
  const vs = P.buildVouchers([credit({ description: 'CASH DEPOSIT', branch: '4321' }), credit({ row: 26, branch: '4321' })], '2026-12-10', { ...cfg, branchRules: ['CASH'] });
  assert.equal(vs[0].narration, 'CASH DEPOSIT Branch 4321 Rs. 1,500.00');
  assert.equal(vs[0].branchRule, 'CASH');
  assert.equal(vs[1].narration, 'BY TRANSFER-UPI/CR/600000111111/TEST PARTY/TESTBANK Rs. 1,500.00');
  assert.deepEqual(T.cleanSettings({ otherBranchRules: ['x', 'CASH DEP', 'cash dep'] }).otherBranchRules, ['CASH DEP']);
  assert.deepEqual(T.cleanSettings({}).sbiBranchRules, []);
});

test('the don\'t-import list keeps matching lines out of the posting plan', async () => {
  const credits = [
    credit(),
    credit({ row: 26, description: 'CHQ DEP CLG 000004512 TEST BANK', ref: '000004512', amount: 30000, utr: '' }), // cheque: no UTR, would be To check
    credit({ row: 27, description: 'NEFT 600000333333', amount: 7000, utr: '333333' })
  ];
  const { tally } = fakeTally(enteredVoucher);
  const p = await P.plan({ ...settings, sbiSkipWords: ['4512', 'NEFT 6000003'] }, 'sbi', '2026-12-10', credits, {}, { tally });
  assert.deepEqual(p.vouchers.map((v) => v.amount), [150000]);
  assert.equal(p.skipped, 2);
  assert.equal(p.held, 0);
  // Serial numbers stay continuous for what is left.
  assert.equal(p.vouchers[0].number, 'RCT/0041');
});

test('skip words: numbers match whole numbers only, words anywhere, capital letters or not', () => {
  const line = credit({ description: 'CHQ DEP CLG 000004512 / UTR 600000981234', ref: 'Chq 4512' });
  assert.equal(T.skipWordFor(line, ['4512']), '4512');
  assert.equal(T.skipWordFor(line, ['004512']), '004512');
  assert.equal(T.skipWordFor(credit({ description: 'NEFT 600000981234' }), ['981234']), '');
  assert.equal(T.skipWordFor(credit({ description: 'NEFT 600000981234' }), ['600000981234']), '600000981234');
  assert.equal(T.skipWordFor(credit({ description: 'Cheque deposit clearing' }), ['nope', 'CHEQUE  DEPOSIT']), 'CHEQUE  DEPOSIT');
  assert.equal(T.skipWordFor(credit({ description: 'x', ref: 'clg 77' }), ['CLG']), 'CLG');
  assert.equal(T.skipWordFor(line, []), '');
  const cleaned = T.cleanSettings({ sbiSkipWords: ['a', '000', '4512', '4512', ' chq  dep ', ...Array.from({ length: 600 }, (_, i) => `W${i}`)] }).sbiSkipWords;
  assert.deepEqual(cleaned.slice(0, 2), ['4512', 'chq dep']);
  assert.equal(cleaned.length, T.MAX_SKIP_WORDS);
  assert.deepEqual(T.cleanSettings({}).otherSkipWords, []);
});

// ---------- second bank: a ledger per line (karty, 16 Dec 2026) ----------
function ledgerTally() {
  const sent = [];
  const tally = async (_s, xml) => {
    sent.push(xml);
    if (/BRCCompanyList/.test(xml)) return T.parseXml(envelope('<COMPANY NAME="Test Co (Backup)"></COMPANY>'));
    if (/BRCLedgerList/.test(xml)) {
      return T.parseXml(envelope('<LEDGER NAME="Test Bank"><PARENT>Bank Accounts</PARENT></LEDGER><LEDGER NAME="Test Axis"><PARENT>Bank Accounts</PARENT></LEDGER>'
        + '<LEDGER NAME="Suspense A/c"><PARENT>Suspense A/c</PARENT></LEDGER><LEDGER NAME="Test Party"><PARENT>Sundry Debtors</PARENT><ISBILLWISEON>Yes</ISBILLWISEON></LEDGER>'
        + '<LEDGER NAME="Test Income"><PARENT>Indirect Incomes</PARENT><ISBILLWISEON>No</ISBILLWISEON></LEDGER><LEDGER NAME="Test Holding"><PARENT>Holding Banks</PARENT></LEDGER>'));
    }
    if (/BRCGroupList/.test(xml)) return T.parseXml(envelope('<GROUP NAME="Holding Banks"><PARENT>Bank Accounts</PARENT></GROUP><GROUP NAME="Suspense A/c"><PARENT>Primary</PARENT></GROUP>'));
    if (/BRCVoucherTypes/.test(xml)) return T.parseXml(envelope('<VOUCHERTYPE NAME="Bank Receipt"><PARENT>Receipt</PARENT><NUMBERINGMETHOD>Automatic</NUMBERINGMETHOD></VOUCHERTYPE>'));
    return T.parseXml(envelope(''));
  };
  return { tally, sent };
}
const otherSettings = { port: 9007, otherLedger: 'test axis', otherVoucherType: 'bank receipt', otherTargetLedger: 'Suspense A/c', otherTransactionType: 'e-Fund Transfer' };
const lines = () => [
  credit(),
  credit({ row: 26, description: 'NEFT 600000222222 TEST INCOME', amount: 20000, utr: '222222' }),
  credit({ row: 27, description: 'NEFT 600000333333 TEST HOLD', amount: 30000, utr: '333333' })
];

test('ledger rules are cleaned and the first matching one is used', () => {
  const rules = T.cleanLedgerRules([{ match: ' test  income ', ledger: ' Test Income ' }, { match: 'x', ledger: 'A' }, { match: 'TEST INCOME', ledger: 'B' }, { match: 'party', ledger: '' }, null]);
  assert.deepEqual(rules, [{ match: 'test income', ledger: 'Test Income' }]);
  assert.deepEqual(T.ledgerRuleFor(lines()[1], rules), { match: 'test income', ledger: 'Test Income' });
  assert.equal(T.ledgerRuleFor(lines()[0], rules), null);
  assert.deepEqual(T.cleanSettings({ otherLedgerRules: rules }).otherLedgerRules, rules);
});

test('the second bank posts each line to its own ledger: picked, by search, else Settings', async () => {
  const { tally, sent } = ledgerTally();
  const s = { ...otherSettings, otherLedgerRules: [{ match: 'test income', ledger: 'test income' }] };
  const picks = { [P.creditKey(lines()[0])]: 'TEST PARTY' };
  const p = await P.plan(s, 'other', '2026-12-10', lines(), {}, { tally, ledgerPicks: picks });
  assert.equal(p.perEntry, true);
  // Listed in the order they will be posted: the default ledger first, then the search ledger, then the picked one.
  assert.deepEqual(p.vouchers.map((v) => [v.targetLedger, v.ledgerFrom, !!v.billWise, !!v.interBank]), [['Suspense A/c', 'default', false, false], ['Test Income', 'search', false, false], ['Test Party', 'pick', true, false]]);
  assert.deepEqual(p.vouchers.map((v) => v.key), [2, 1, 0].map((i) => P.creditKey(lines()[i])));
  assert.equal(p.vouchers[2].fallbackLedger, 'Suspense A/c');
  // The bank ledger itself is not offered; every other ledger is, with bill-wise and inter-bank marks.
  assert.ok(!p.ledgers.some((l) => l.name === 'Test Axis'));
  assert.deepEqual(p.ledgers.find((l) => l.name === 'Test Party'), { name: 'Test Party', group: 'Sundry Debtors', billWise: true, interBank: false });
  assert.equal(p.ledgers.find((l) => l.name === 'Test Holding').interBank, true);
  const xml = P.importEnvelope(p.vouchers, 'Test Co (Backup)');
  assert.equal(T.assertCreateVouchersOnly(xml), xml);
  // Bill by bill: the whole amount On Account, on the party line only.
  assert.match(xml, /<LEDGERNAME>Test Party<\/LEDGERNAME><ISDEEMEDPOSITIVE>No<\/ISDEEMEDPOSITIVE><ISPARTYLEDGER>Yes<\/ISPARTYLEDGER><AMOUNT>1500\.00<\/AMOUNT><BILLALLOCATIONS\.LIST><BILLTYPE>On Account<\/BILLTYPE><AMOUNT>1500\.00<\/AMOUNT><\/BILLALLOCATIONS\.LIST><\/ALLLEDGERENTRIES\.LIST>/);
  assert.equal((xml.match(/BILLALLOCATIONS\.LIST>/g) || []).length, 2);
  assert.match(xml, /<PARTYLEDGERNAME>Test Income<\/PARTYLEDGERNAME>/);
  for (const x of sent) T.assertReadOnly(x);
});

test('the second bank posts in ledger batches: default ledger first, then each search ledger, one request at a time', async () => {
  const { tally } = ledgerTally();
  const s = { ...otherSettings, otherLedgerRules: [{ match: 'test income', ledger: 'test income' }] };
  const picks = { [P.creditKey(lines()[0])]: 'TEST PARTY' };
  const p = await P.plan(s, 'other', '2026-12-10', lines(), {}, { tally, ledgerPicks: picks });
  const sentLedgers = []; const waits = []; const seen = []; let open = 0;
  const r = await P.post(s, p, p.vouchers.map((v) => v.key), {
    wait: async (ms) => { waits.push(ms); },
    onProgress: (x) => { if (x.ledger) seen.push([x.batch, x.batches, x.ledger]); },
    send: async (_s, xml) => { open += 1; assert.equal(open, 1); sentLedgers.push(xml.match(/<PARTYLEDGERNAME>([^<]*)</)[1]); await Promise.resolve(); open -= 1; return { created: 1, errors: 0, messages: [] }; }
  });
  assert.deepEqual(sentLedgers, ['Suspense A/c', 'Test Income', 'Test Party']);
  assert.deepEqual(seen, [[1, 3, 'Suspense A/c'], [2, 3, 'Test Income'], [3, 3, 'Test Party']]);
  assert.deepEqual(waits, [600, 600]);
  // Serial numbers still run on without a gap in the order they were posted.
  const manual = await P.post(s, { ...p, autoNumber: false, lastSerial: 'AX/7', vouchers: p.vouchers.map((v) => ({ ...v })) }, p.vouchers.map((v) => v.key), { wait: async () => {}, send: async () => ({ created: 1, errors: 0, messages: [] }) });
  assert.deepEqual(manual.done.map((v) => [v.targetLedger, v.number]), [['Suspense A/c', 'AX/8'], ['Test Income', 'AX/9'], ['Test Party', 'AX/10']]);
  assert.equal(r.done.length, 3);
  // Inside one batch the statement order stays; SBI (one ledger) keeps its order.
  const one = P.ledgerBatches([{ key: 'a', targetLedger: 'X', ledgerFrom: 'default' }, { key: 'b', targetLedger: 'x', ledgerFrom: 'default' }], { targetLedger: 'X' });
  assert.deepEqual(one.map((b) => b.vouchers.map((v) => v.key)), [['a', 'b']]);
});

test('with the second bank ticked, every line goes in as Inter Bank Transfer, RTGS when the line says so', async () => {
  const { tally } = ledgerTally();
  const s = { ...otherSettings, interBankPairs: [{ bank: 'TEST AXIS', ledger: 'suspense a/c' }], otherLedgerRules: [{ match: 'test income', ledger: 'test income' }] };
  const ls = lines(); ls[1] = { ...ls[1], description: `RTGS ${ls[1].description}` };
  const picks = { [P.creditKey(ls[0])]: 'TEST PARTY' };
  const p = await P.plan(s, 'other', '2026-12-10', ls, {}, { tally, ledgerPicks: picks });
  assert.equal(p.allInterBank, true);
  const byLine = (i) => p.vouchers.find((v) => v.key === P.creditKey(ls[i]));
  assert.deepEqual([0, 1, 2].map((i) => [byLine(i).targetLedger, byLine(i).transactionType, byLine(i).transferMode, byLine(i).bankParty]),
    [['Test Party', 'Inter Bank Transfer', 'NEFT', 'Test Party'], ['Test Income', 'Inter Bank Transfer', 'RTGS', 'Test Income'], ['Suspense A/c', 'Inter Bank Transfer', 'NEFT', 'Suspense A/c']]);
  assert.ok(p.ledgers.every((l) => l.interBank));
  const xml = P.importEnvelope([byLine(0)], '');
  assert.match(xml, /<BILLTYPE>On Account<\/BILLTYPE>/);
  assert.match(xml, /<TRANSACTIONTYPE>Inter Bank Transfer<\/TRANSACTIONTYPE><TRANSFERMODE>NEFT<\/TRANSFERMODE><PAYMENTFAVOURING>Test Party<\/PAYMENTFAVOURING><BANKPARTYNAME>Test Party<\/BANKPARTYNAME>/);
  assert.equal(P.transferModeFor('NEFT/RTGS TEST'), 'RTGS'); assert.equal(P.transferModeFor('IMPS TEST SPORTS'), 'NEFT'); assert.equal(P.transferModeFor('HDFCRTGSX'), 'NEFT');
  // Without the tick, a line to a plain ledger keeps its own transaction type.
  const q = await P.plan(otherSettings, 'other', '2026-12-10', ls, {}, { tally, ledgerPicks: picks });
  assert.equal(q.allInterBank, false); assert.equal(q.vouchers.find((v) => v.key === P.creditKey(ls[0])).transactionType, 'e-Fund Transfer');
  // With the tick, a type set by search or picked on the line still wins over Inter Bank Transfer.
  const t = await P.plan({ ...s, otherTypeRules: [{ match: 'test income', type: 'Cash' }] }, 'other', '2026-12-10', ls, {}, { tally, ledgerPicks: picks, typePicks: { [P.creditKey(ls[2])]: 'Cheque' } });
  assert.deepEqual([0, 1, 2].map((i) => { const v = t.vouchers.find((x) => x.key === P.creditKey(ls[i])); return [v.transactionType, v.typeFrom, v.transferMode || '']; }),
    [['Inter Bank Transfer', 'interBank', 'NEFT'], ['Cash', 'search', ''], ['Cheque', 'pick', '']]);
});

test('a line picked to a ledger under a bank group posts as Inter Bank Transfer', async () => {
  const { tally } = ledgerTally();
  const picks = { [P.creditKey(lines()[2])]: 'Test Holding' };
  const p = await P.plan(otherSettings, 'other', '2026-12-10', lines(), {}, { tally, ledgerPicks: picks });
  const byLine = (i) => p.vouchers.find((x) => x.key === P.creditKey(lines()[i]));
  const v = byLine(2);
  assert.equal(v.interBank, true); assert.equal(v.transactionType, 'Inter Bank Transfer'); assert.equal(v.ownType, 'e-Fund Transfer');
  assert.equal(byLine(0).transactionType, 'e-Fund Transfer');
  assert.match(P.importEnvelope([v], ''), /<TRANSACTIONTYPE>Inter Bank Transfer<\/TRANSACTIONTYPE><TRANSFERMODE>NEFT<\/TRANSFERMODE><PAYMENTFAVOURING>Test Holding<\/PAYMENTFAVOURING><BANKPARTYNAME>Test Holding<\/BANKPARTYNAME>/);
});

test('a ledger Tally does not have, or the bank ledger itself, is marked and never posted', async () => {
  const { tally } = ledgerTally();
  const picks = { [P.creditKey(lines()[0])]: 'No Such Ledger', [P.creditKey(lines()[1])]: 'Test Axis' };
  const p = await P.plan(otherSettings, 'other', '2026-12-10', lines(), {}, { tally, ledgerPicks: picks });
  const byLine = (i) => p.vouchers.find((v) => v.key === P.creditKey(lines()[i]));
  assert.match(byLine(0).ledgerMissing, /no ledger called "No Such Ledger"/);
  assert.match(byLine(1).ledgerMissing, /bank ledger itself/);
  const posted = [];
  const r = await P.post(otherSettings, p, [byLine(0).key], { send: async (_s, xml) => { posted.push(xml); return { created: 1 }; } });
  assert.equal(posted.length, 0); assert.match(r.failed.message, /No Such Ledger/);
});

test('a line with no transaction type is marked on the second bank instead of stopping the preview', async () => {
  const { tally } = ledgerTally();
  const p = await P.plan({ ...otherSettings, otherTransactionType: '' }, 'other', '2026-12-10', lines(), {}, { tally, ledgerPicks: { [P.creditKey(lines()[2])]: 'Test Holding' } });
  assert.match(p.vouchers[0].noType, /No transaction type/);
  assert.equal(p.vouchers[2].noType, '');
});

test('every bank account has a ledger per line: SBI uses its own picks and ledger rules (0.18.0)', async () => {
  const { tally } = ledgerTally();
  const s = { port: 9007, sbiLedger: 'test bank', sbiVoucherType: 'bank receipt', sbiTargetLedger: 'Suspense A/c', sbiTransactionType: 'e-Fund Transfer', sbiLedgerRules: [{ match: 'test income', ledger: 'Test Income' }], otherLedgerRules: [{ match: 'test', ledger: 'Test Party' }] };
  const p = await P.plan(s, 'sbi', '2026-12-10', lines(), {}, { tally });
  assert.equal(p.perEntry, true);
  assert.ok(p.ledgers.length > 0);
  // The other bank's rules never apply to SBI.
  assert.ok(p.vouchers.every((v) => v.targetLedger !== 'Test Party'));
  assert.deepEqual(p.ledgerRules, [{ match: 'test income', ledger: 'Test Income' }]);
});

test('a bank account added later is planned with its own settings', async () => {
  const { tally } = ledgerTally();
  const s = { port: 9007, banks: [{ id: 'sbi', name: 'SBI' }, { id: 'bank1', name: 'Test New Bank' }], bank1Ledger: 'test bank', bank1VoucherType: 'bank receipt', bank1LastSerial: 'RCT/0042', bank1TargetLedger: 'Suspense A/c', bank1TransactionType: 'Cheque', bank1NarrationAmount: false };
  const p = await P.plan(s, 'bank1', '2026-12-10', lines(), {}, { tally });
  assert.equal(p.bankLedger.toUpperCase(), 'TEST BANK');
  assert.ok(p.vouchers.length > 0);
  assert.ok(p.vouchers.every((v) => !/ Rs\. /.test(v.narration)));
  await assert.rejects(P.plan({ ...s, bank1Ledger: '' }, 'bank1', '2026-12-10', lines(), {}, { tally }), /Fill in Settings first: the Tally bank ledger/);
});

test('amount in narration: the account setting, unless a choice was made for the date', async () => {
  const { tally } = ledgerTally();
  const s = { port: 9007, banks: [{ id: 'sbi', name: 'SBI' }, { id: 'bank1', name: 'Test New Bank' }], bank1Ledger: 'test bank', bank1VoucherType: 'bank receipt', bank1LastSerial: 'RCT/0042', bank1TargetLedger: 'Suspense A/c', bank1TransactionType: 'Cheque', bank1NarrationAmount: true };
  const usual = await P.plan(s, 'bank1', '2026-12-10', lines(), {}, { tally });
  assert.equal(usual.narrationAmount, true); assert.equal(usual.narrationAmountDefault, true); assert.equal(usual.narrationAmountFrom, 'settings');
  assert.ok(usual.vouchers.length > 0);
  assert.ok(usual.vouchers.every((v) => / Rs\. /.test(v.narration) && !/ Rs\. /.test(v.otherNarration)));
  const off = await P.plan(s, 'bank1', '2026-12-10', lines(), {}, { tally, narrationAmount: false });
  assert.equal(off.narrationAmount, false); assert.equal(off.narrationAmountDefault, true); assert.equal(off.narrationAmountFrom, 'date');
  assert.deepEqual(off.vouchers.map((v) => v.narration), usual.vouchers.map((v) => v.otherNarration));
  assert.deepEqual(off.vouchers.map((v) => v.otherNarration), usual.vouchers.map((v) => v.narration));
  // The voucher sent to Tally carries the narration the preview shows.
  assert.ok(off.vouchers.every((v) => P.voucherXml(v).includes(`<NARRATION>${P.xmlEscape(v.narration)}</NARRATION>`)));
  const on = await P.plan({ ...s, bank1NarrationAmount: false }, 'bank1', '2026-12-10', lines(), {}, { tally, narrationAmount: true });
  assert.equal(on.narrationAmountDefault, false); assert.equal(on.narrationAmountFrom, 'date');
  assert.ok(on.vouchers.every((v) => / Rs\. /.test(v.narration)));
  // Anything but true or false follows the account's setting.
  const odd = await P.plan(s, 'bank1', '2026-12-10', lines(), {}, { tally, narrationAmount: 'no' });
  assert.equal(odd.narrationAmount, true); assert.equal(odd.narrationAmountFrom, 'settings');
});

test('settings: bank accounts from older settings, new ids, per-bank amount in narration', () => {
  const old = T.cleanSettings({ otherName: 'Test Axis', narrationAmount: false, sbiLedger: 'A', otherLedger: 'B' });
  assert.deepEqual(old.banks, [{ id: 'sbi', name: 'SBI' }, { id: 'other', name: 'Test Axis' }]);
  assert.equal(old.sbiNarrationAmount, false); assert.equal(old.otherNarrationAmount, false);
  assert.equal(old.sbiLedger, 'A'); assert.equal(old.otherLedger, 'B');
  const two = T.cleanSettings({ banks: [{ id: 'sbi', name: 'SBI' }, { id: 'bank1', name: ' Test  HDFC ' }, { id: 'BAD id', name: 'x' }, { id: 'sbi', name: 'again' }], bank1Ledger: 'H', otherLedger: 'gone' });
  assert.deepEqual(two.banks, [{ id: 'sbi', name: 'SBI' }, { id: 'bank1', name: 'Test HDFC' }]);
  assert.equal(two.bank1Ledger, 'H'); assert.equal(two.bank1NarrationAmount, true);
  assert.equal(two.otherLedger, undefined, 'a removed bank keeps no settings');
  assert.equal(T.newBankId(two.banks), 'bank2');
  assert.equal(T.newBankId([{ id: 'bank2' }]), 'bank1');
});

test('ledger picks are cleaned: a line key and a ledger name only', () => {
  const k = 'a'.repeat(24);
  assert.deepEqual(P.cleanPicks({ [k]: ' Test  Party ', bad: 'X', ['b'.repeat(24)]: '' }), { [k]: 'Test Party' });
});

test('the second bank\'s preview stays quick for a company with thousands of ledgers and groups', async () => {
  const groups = Array.from({ length: 400 }, (_, i) => `<GROUP NAME="Test Area ${i}"><PARENT>${i % 5 ? `Test Area ${i - 1}` : 'Sundry Debtors'}</PARENT></GROUP>`).join('');
  const ledgers = '<LEDGER NAME="Test Axis"><PARENT>Bank Accounts</PARENT></LEDGER><LEDGER NAME="Suspense A/c"><PARENT>Suspense A/c</PARENT></LEDGER>'
    + Array.from({ length: 20000 }, (_, i) => `<LEDGER NAME="Test Party ${i}"><PARENT>Test Area ${i % 400}</PARENT><ISBILLWISEON>Yes</ISBILLWISEON></LEDGER>`).join('');
  const tally = async (_s, xml) => {
    if (/BRCCompanyList/.test(xml)) return T.parseXml(envelope('<COMPANY NAME="Test Co (Backup)"></COMPANY>'));
    if (/BRCLedgerList/.test(xml)) return T.parseXml(envelope(ledgers));
    if (/BRCGroupList/.test(xml)) return T.parseXml(envelope(groups));
    if (/BRCVoucherTypes/.test(xml)) return T.parseXml(envelope('<VOUCHERTYPE NAME="Bank Receipt"><PARENT>Receipt</PARENT><NUMBERINGMETHOD>Automatic</NUMBERINGMETHOD></VOUCHERTYPE>'));
    return T.parseXml(envelope(''));
  };
  const many = Array.from({ length: 80 }, (_, i) => credit({ row: 30 + i, description: `NEFT 6000005${String(i).padStart(5, '0')} TEST NAME ${i}`, utr: String(500000 + i), amount: 1000 + i }));
  const rules = Array.from({ length: 50 }, (_, i) => ({ match: `TEST NAME ${i}`, ledger: `Test Party ${i}` }));
  const t = Date.now();
  const p = await P.plan({ ...otherSettings, otherLedgerRules: rules }, 'other', '2026-12-10', many, {}, { tally });
  const ms = Date.now() - t;
  assert.equal(p.ledgers.length, 20001);
  const v3 = p.vouchers.find((v) => v.key === P.creditKey(many[3]));
  assert.equal(v3.targetLedger, 'Test Party 3'); assert.equal(v3.billWise, true);
  assert.ok(ms < 3000, `plan took ${ms} ms`);
  const check = T.bankGroupChecker([{ name: 'Loop A', parent: 'Loop B' }, { name: 'Loop B', parent: 'Loop A' }, { name: 'Holding', parent: 'bank accounts' }]);
  assert.equal(check('Loop A'), false); assert.equal(check('holding'), true); assert.equal(check(''), false);
});

test('one plan reads the ledger and group lists from Tally once', async () => {
  const { tally, sent } = fakeTally();
  await P.plan({ ...settings, otherLedger: 'test bank', otherVoucherType: 'bank receipt', otherLastSerial: 'RCT/0042', otherTargetLedger: 'Suspense A/c', otherTransactionType: 'e-Fund Transfer' }, 'other', '2026-12-10', [credit()], {}, { tally });
  assert.equal(sent.filter((x) => /<ID>BRCLedgerList<\/ID>/.test(x)).length, 1);
  assert.ok(sent.filter((x) => /<ID>BRCGroupList<\/ID>/.test(x)).length <= 1);
  // A failed read is not kept: the next ask goes to Tally again.
  let n = 0; const once = P.readOnce(async () => { n += 1; if (n === 1) throw new Error('no answer'); return 'ok'; });
  const xml = T.ledgersRequest('');
  await assert.rejects(once({}, xml), /no answer/);
  assert.equal(await once({}, xml), 'ok'); assert.equal(await once({}, xml), 'ok'); assert.equal(n, 2);
});

test('a receipt entered by hand on an earlier date with a higher number is followed, with one-date reads only', async () => {
  const hand = (no, day) => `<VOUCHER VCHTYPE="Bank Receipt"><DATE>${day}</DATE><VOUCHERNUMBER>${no}</VOUCHERNUMBER><NARRATION>x</NARRATION></VOUCHER>`;
  const sent = [];
  const tally = async (_s, xml) => {
    sent.push(xml);
    // 14/12 posted by the app up to RCT/0100; 13/12 entered by hand afterwards as RCT/0101.
    if (/<ID>BRCTypeVouchers/.test(xml) && /20261214</.test(xml)) return T.parseXml(envelope(hand('RCT/0100', '20261214')));
    if (/<ID>BRCTypeVouchers/.test(xml) && /20261213</.test(xml)) return T.parseXml(envelope(hand('RCT/0101', '20261213')));
    return fakeTally().tally(_s, xml);
  };
  const p = await P.plan(settings, 'sbi', '2026-12-15', [credit({ date: '2026-12-15' })], {}, { tally, today: '2026-12-15' });
  assert.equal(p.lastSerial, 'RCT/0101'); assert.equal(p.serialDate, '2026-12-13');
  assert.equal(p.vouchers[0].number, 'RCT/0102');
  for (const xml of sent.filter((x) => /SVFROMDATE/.test(x))) assert.equal(/<SVFROMDATE[^>]*>(\d+)</.exec(xml)[1], /<SVTODATE[^>]*>(\d+)</.exec(xml)[1]);
});
