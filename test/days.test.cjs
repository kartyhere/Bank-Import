'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { store, dateCheck, today } = require('../src/days.cjs');

const c = (date, amount) => ({ date, amount, description: 'TEST', ref: '', utr: '111111' });

test('statement dates against the date being entered', () => {
  assert.deepEqual(dateCheck([c('2026-12-10', 100), c('2026-12-10', 50)], '2026-12-10'), { workingDate: '2026-12-10', ok: true, onDate: 2, onDateAmount: 150, other: [], noneOnDate: false });
  const mixed = dateCheck([c('2026-12-10', 100), c('2026-12-11', 50), c('2026-12-09', 20)], '2026-12-10');
  assert.equal(mixed.ok, false);
  assert.equal(mixed.onDate, 1);
  assert.deepEqual(mixed.other.map((o) => o.date), ['2026-12-09', '2026-12-11']);
  const wrong = dateCheck([c('2026-12-11', 50)], '2026-12-10');
  assert.equal(wrong.noneOnDate, true);
  assert.equal(dateCheck([], '2026-12-10').ok, false);
});

test('one page per date, kept on disk', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brc-days-'));
  const s = store(dir);
  assert.deepEqual(s.load('2026-12-10'), { date: '2026-12-10', banks: {} });
  s.setStatement('2026-12-10', 'sbi', { fileName: 'a.xlsx', credits: [c('2026-12-10', 100), c('2026-12-11', 5)] });
  s.setStatement('2026-12-11', 'other', { fileName: 'b.xlsx', credits: [c('2026-12-11', 100)] });
  s.setResult('2026-12-10', 'sbi', { totals: { notEntered: { count: 1 }, toCheck: { count: 0 } } });
  const list = s.list();
  assert.deepEqual(list.map((d) => d.date), ['2026-12-11', '2026-12-10']);
  assert.equal(list[1].banks.sbi.issue, true);
  assert.equal(list[0].banks.other.issue, false);
  assert.equal(s.load('2026-12-10').banks.sbi.result.totals.notEntered.count, 1);
  // A new upload for the same date and bank replaces the statement and clears the old check.
  s.setStatement('2026-12-10', 'sbi', { fileName: 'c.xlsx', credits: [c('2026-12-10', 1)] });
  assert.equal(s.load('2026-12-10').banks.sbi.result, null);
  assert.throws(() => s.load('../x'), /valid date/);
  // A check before any statement keeps its result on the date's page.
  s.setResult('2026-12-12', 'sbi', { noStatement: true, totals: { tallyOnly: { count: 2 } } });
  assert.equal(s.load('2026-12-12').banks.sbi.statement, null);
  assert.equal(s.list().find((d) => d.date === '2026-12-12').banks.sbi.noStatement, true);
});

test('today is the local date', () => {
  assert.equal(today(new Date(2026, 11, 12, 23, 30)), '2026-12-12');
});

test('a ledger picked for a line is kept for the second bank only, and kept over a new upload', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brc-days-'));
  const s = store(dir);
  const k = 'a'.repeat(24);
  s.setStatement('2026-12-10', 'other', { fileName: 'a.xlsx', credits: [c('2026-12-10', 100)] });
  s.setLedger('2026-12-10', 'other', k, ' Test  Party ');
  assert.deepEqual(s.load('2026-12-10').banks.other.ledgers, { [k]: 'Test Party' });
  s.setStatement('2026-12-10', 'other', { fileName: 'b.xlsx', credits: [c('2026-12-10', 100)] });
  assert.deepEqual(s.load('2026-12-10').banks.other.ledgers, { [k]: 'Test Party' });
  s.setLedger('2026-12-10', 'other', k, '');
  assert.deepEqual(s.load('2026-12-10').banks.other.ledgers, {});
  assert.throws(() => s.setLedger('2026-12-10', 'sbi', k, 'Test Party'));
  assert.throws(() => s.setLedger('2026-12-10', 'other', 'nothex', 'Test Party'));
});

test('amount in narration chosen for one bank on one date is kept, also over a new upload', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brc-days-'));
  const s = store(dir);
  assert.throws(() => s.setNarrationAmount('2026-12-10', 'sbi', false), /Open the statement/);
  s.setStatement('2026-12-10', 'sbi', { fileName: 'a.xlsx', credits: [c('2026-12-10', 100)] });
  s.setStatement('2026-12-10', 'other', { fileName: 'b.xlsx', credits: [c('2026-12-10', 100)] });
  s.setNarrationAmount('2026-12-10', 'sbi', false);
  assert.equal(s.load('2026-12-10').banks.sbi.narrationAmount, false);
  assert.equal('narrationAmount' in s.load('2026-12-10').banks.other, false);
  s.setStatement('2026-12-10', 'sbi', { fileName: 'c.xlsx', credits: [c('2026-12-10', 1)] });
  assert.equal(s.load('2026-12-10').banks.sbi.narrationAmount, false);
  s.setNarrationAmount('2026-12-10', 'sbi', null);
  assert.equal('narrationAmount' in s.load('2026-12-10').banks.sbi, false);
  assert.throws(() => s.setNarrationAmount('2026-12-10', 'sbi', 'no'), /yes or no/);
});
