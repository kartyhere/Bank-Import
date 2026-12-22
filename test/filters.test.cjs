'use strict';
// Save filters / Load filters (0.21.0). Made-up names only.
const test = require('node:test');
const assert = require('node:assert');
const Filters = require('../src/filters.cjs');
const Tally = require('../src/tally.cjs');

const here = () => Tally.cleanSettings({
  host: '10.0.0.5', port: 9000, company: 'Test Co', backupConfirmed: true,
  banks: [{ id: 'sbi', name: 'SBI' }, { id: 'other', name: 'Axis Bank' }],
  sbiLedger: 'Test Bank', sbiVoucherType: 'Receipt', sbiLastSerial: 'RCT/0045', sbiTargetLedger: 'Test Suspense',
  sbiLedgerRules: [{ match: 'TEST PARTY', ledger: 'Test Customer' }],
  sbiTypeRules: [{ match: 'CASH DEPOSIT', type: 'Cash' }],
  sbiRefRules: ['NEFT'], sbiBranchRules: ['CASH DEPOSIT'], sbiSkipWords: ['600001', 'CLG'],
  otherLedger: 'Axis Test', otherSkipWords: ['000123'],
  utrLabels: ['TXN ID'], interBankPairs: [{ bank: 'Test Bank', ledger: 'Test Suspense' }]
});

test('the file holds the filters and nothing private or computer-specific', () => {
  const f = Filters.build(here(), { savedAt: '2026-12-22T03:00:00.000Z', app: '0.21.0' });
  assert.equal(f.kind, Filters.KIND);
  assert.equal(f.format, 1);
  assert.deepStrictEqual(f.banks.map((b) => [b.id, b.name, b.ledger]), [['sbi', 'SBI', 'Test Bank'], ['other', 'Axis Bank', 'Axis Test']]);
  assert.deepStrictEqual(f.banks[0].LedgerRules, [{ match: 'TEST PARTY', ledger: 'Test Customer' }]);
  assert.deepStrictEqual(f.banks[0].SkipWords, ['600001', 'CLG']);
  assert.deepStrictEqual(f.utrLabels, ['TXN ID']);
  const text = JSON.stringify(f);
  for (const left of ['10.0.0.5', '9000', 'Test Co', 'RCT/0045', 'Receipt"', 'backupConfirmed', 'host', 'company', 'LastSerial', 'VoucherType', 'password', 'license']) assert.ok(!text.includes(left), `file must not hold ${left}`);
  assert.deepStrictEqual(Filters.count(f), { banks: 2, rules: 7, utrLabels: 1, interBankPairs: 1 });
});

test('a saved file reads back as it was', () => {
  const f = Filters.build(here(), { savedAt: '2026-12-22T03:00:00.000Z' });
  const r = Filters.read(JSON.stringify(f));
  assert.deepStrictEqual(r.banks, f.banks);
  assert.deepStrictEqual(r.utrLabels, f.utrLabels);
  assert.deepStrictEqual(r.interBankPairs, f.interBankPairs);
  assert.equal(r.savedAt, '2026-12-22T03:00:00.000Z');
  assert.deepStrictEqual(Filters.read(`\uFEFF${JSON.stringify(f)}`).banks, f.banks);
});

test('anything else is refused in plain words', () => {
  assert.throws(() => Filters.read('not json'), /not a filters file/);
  assert.throws(() => Filters.read('{"kind":"something else"}'), /not a filters file/);
  assert.throws(() => Filters.read(JSON.stringify({ kind: Filters.KIND, format: 9 })), /newer Bank Receipt Check/);
  assert.throws(() => Filters.read(' '.repeat(Filters.MAX_FILE_BYTES + 1)), /too big/);
  // Bad entries are dropped by the same cleaning as Settings.
  const r = Filters.read(JSON.stringify({ kind: Filters.KIND, format: 1, banks: [{ name: '', SkipWords: ['x'] }, { name: 'SBI', SkipWords: ['0', 'ok word', 5], LedgerRules: [{ match: 'A', ledger: 'L' }] }], utrLabels: ['123', 'REF:'] }));
  assert.deepStrictEqual(r.banks.map((b) => b.name), ['SBI']);
  assert.deepStrictEqual(r.banks[0].SkipWords, ['ok word']);
  assert.deepStrictEqual(r.banks[0].LedgerRules, []);
  assert.deepStrictEqual(r.utrLabels, ['REF']);
});

test('loading on a new computer brings every filter, and adds bank accounts it has not got', () => {
  const file = Filters.read(JSON.stringify(Filters.build({ ...here(), banks: [...here().banks, { id: 'bank1', name: 'HDFC Bank' }], bank1Ledger: 'HDFC Test', bank1TypeRules: [{ match: 'IMPS', type: 'e-Fund Transfer' }] })));
  const fresh = Tally.cleanSettings({});
  const p = Filters.plan(fresh, file);
  const s = Tally.cleanSettings({ ...fresh, ...p.settings });
  // The second bank here was never set up ("Other bank", no ledger): it takes the file's name and ledger. HDFC is added.
  assert.deepStrictEqual(s.banks.map((b) => b.name), ['SBI', 'Axis Bank', 'HDFC Bank']);
  assert.equal(s.otherLedger, 'Axis Test');
  assert.deepStrictEqual(s.otherSkipWords, ['000123']);
  assert.deepStrictEqual(s.bank1TypeRules, [{ match: 'IMPS', type: 'e-Fund Transfer' }]);
  assert.equal(s.bank1Ledger, 'HDFC Test');
  assert.deepStrictEqual(p.banks.map((b) => [b.as, b.filled, b.isNew]), [['SBI', false, false], ['Axis Bank', true, false], ['HDFC Bank', false, true]]);
  assert.deepStrictEqual(s.sbiLedgerRules, [{ match: 'TEST PARTY', ledger: 'Test Customer' }]);
  assert.deepStrictEqual(s.sbiSkipWords, ['600001', 'CLG']);
  assert.deepStrictEqual(s.utrLabels, ['TXN ID']);
  assert.deepStrictEqual(s.interBankPairs, [{ bank: 'Test Bank', ledger: 'Test Suspense' }]);
  assert.equal(s.sbiLedger, '', 'a bank account matched by name keeps its own ledger');
  assert.equal(s.sbiVoucherType, '');
  assert.equal(s.host, '127.0.0.1');
  assert.equal(p.total, 10);
});

test('bank accounts are matched by name, then by Tally bank ledger, else added', () => {
  const file = Filters.read(JSON.stringify(Filters.build(here())));
  const there = Tally.cleanSettings({ banks: [{ id: 'sbi', name: 'sbi' }, { id: 'other', name: 'Second' }], otherLedger: 'axis  test' });
  const p = Filters.plan(there, file);
  assert.deepStrictEqual(p.banks.map((b) => [b.name, b.as, b.isNew]), [['SBI', 'sbi', false], ['Axis Bank', 'Second', false]]);
  assert.deepStrictEqual(p.settings.otherSkipWords, ['000123']);
  assert.equal(p.settings.banks.length, 2);
  // No match: added with the file's name and ledger, amount in the narration on, like Add bank account.
  const other = Tally.cleanSettings({ banks: [{ id: 'sbi', name: 'SBI' }] });
  const q = Filters.plan(other, file);
  const added = q.settings.banks.find((b) => b.name === 'Axis Bank');
  assert.equal(added.id, 'bank1');
  assert.equal(q.settings.bank1Ledger, 'Axis Test');
  assert.equal(q.settings.bank1NarrationAmount, true);
  assert.deepStrictEqual(q.settings.bank1SkipWords, ['000123']);
  assert.equal(q.banks[1].isNew, true);
  // No room for another bank account: left out and said so.
  const full = Tally.cleanSettings({ banks: Array.from({ length: Tally.MAX_BANKS }, (_, i) => ({ id: `bank${i + 1}`, name: `Test ${i + 1}` })) });
  const r = Filters.plan(full, file);
  assert.ok(r.banks.every((b) => /at most/.test(b.skipped)));
});

test('loading joins with the filters already here: file first, nothing lost, same text takes the file\'s value', () => {
  const file = Filters.read(JSON.stringify(Filters.build(here())));
  const mine = Tally.cleanSettings({ ...here(),
    sbiLedgerRules: [{ match: 'test party', ledger: 'Old Ledger' }, { match: 'MY OWN', ledger: 'Mine' }],
    sbiSkipWords: ['CLG', 'KEEP ME'], utrLabels: ['MINE'] });
  const p = Filters.plan(mine, file);
  assert.deepStrictEqual(p.settings.sbiLedgerRules, [{ match: 'TEST PARTY', ledger: 'Test Customer' }, { match: 'MY OWN', ledger: 'Mine' }]);
  assert.deepStrictEqual(p.settings.sbiSkipWords, ['600001', 'CLG', 'KEEP ME']);
  assert.deepStrictEqual(p.settings.utrLabels, ['TXN ID', 'MINE']);
  const sbi = p.banks[0];
  assert.equal(sbi.changed, 1);
  assert.equal(sbi.added, 1, 'only 600001 is new; the other rules were here already');
  // Loading the same file twice changes nothing the second time.
  const again = Filters.plan(Tally.cleanSettings({ ...mine, ...p.settings }), file);
  assert.equal(again.total, 0);
});

test('a full list keeps its limit and counts what was left out', () => {
  const words = Array.from({ length: Tally.MAX_SKIP_WORDS }, (_, i) => `W${i}`);
  const file = Filters.read(JSON.stringify(Filters.build(Tally.cleanSettings({ banks: [{ id: 'sbi', name: 'SBI' }], sbiSkipWords: ['NEW ONE', 'NEW TWO'] }))));
  const p = Filters.plan(Tally.cleanSettings({ banks: [{ id: 'sbi', name: 'SBI' }], sbiSkipWords: words }), file);
  assert.equal(p.settings.sbiSkipWords.length, Tally.MAX_SKIP_WORDS);
  assert.deepStrictEqual(p.settings.sbiSkipWords.slice(0, 2), ['NEW ONE', 'NEW TWO']);
  assert.equal(p.banks[0].leftOut, 2);
});

test('the file name carries the date', () => {
  assert.equal(Filters.fileName('2026-12-22'), 'Bank Receipt Check filters 22-12-2026.json');
  assert.equal(Filters.fileName(''), 'Bank Receipt Check filters.json');
});
