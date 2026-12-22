'use strict';
// Several days in one statement file (karty, 22 Dec 2026). Two layouts both work: a workbook with one sheet per day,
// and one sheet whose lines carry different dates (or a mix of both). Every credit keeps its own row's date, and the
// lines are grouped by that date. Each day then goes onto that date's own page, exactly as if that day's statement had
// been uploaded on it, so the check with Tally, the preview and posting stay one date at a time.
const { rowsFromBuffer, findHeading, sheetCredits, HEADING_HELP, headingError } = require('./statement.cjs');

// At most this many dates from one file: a month and a bit. A longer file is more likely the wrong file.
const MAX_DAYS = 62;

const lineId = (c) => [c.date, c.amount, c.description, c.ref, c.branch].join('|');

// Reads every sheet that has a statement table and groups its credit lines by date. A line that is on two sheets
// (some banks repeat the previous day's last lines) is kept once; two equal lines on the same sheet are both kept.
function readDays(buffer, fileName = '') {
  let partial = null; const read = [];
  for (const sheet of rowsFromBuffer(buffer, fileName)) {
    const head = findHeading(sheet.rows);
    if (!head || head.missing) { partial = partial || head; continue; }
    read.push(sheetCredits(sheet, head));
  }
  if (!read.length) throw headingError(partial, `Could not find the heading row. ${HEADING_HELP}`);
  const taken = new Map(); // line id -> how many times earlier sheets had it
  const credits = []; let repeated = 0;
  const skipped = { debit: 0, noAmount: 0, noDate: [] };
  for (const x of read) {
    const here = new Map();
    for (const c of x.credits) {
      const id = lineId(c);
      const n = (here.get(id) || 0) + 1; here.set(id, n);
      if (n <= (taken.get(id) || 0)) { repeated += 1; continue; }
      credits.push({ ...c, sheet: x.sheet });
    }
    for (const [id, n] of here) taken.set(id, Math.max(taken.get(id) || 0, n));
    skipped.debit += x.skipped.debit; skipped.noAmount += x.skipped.noAmount;
    skipped.noDate.push(...x.skipped.noDate.map((d) => ({ ...d, sheet: x.sheet })));
  }
  const byDate = new Map();
  for (const c of credits) {
    const d = byDate.get(c.date) || { date: c.date, count: 0, amount: 0, sheets: [], credits: [] };
    d.count += 1; d.amount += c.amount; d.credits.push(c);
    if (!d.sheets.includes(c.sheet)) d.sheets.push(c.sheet);
    byDate.set(c.date, d);
  }
  const days = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  if (!days.length) throw new Error('The statement has no credit lines with a date, so there is nothing to bring in.');
  if (days.length > MAX_DAYS) throw new Error(`This statement has credit lines on ${days.length} different dates. Open at most ${MAX_DAYS} days at a time.`);
  return {
    fileName,
    sheets: read.filter((x) => x.credits.length).map((x) => ({ name: x.sheet, credits: x.credits.length, days: x.days })),
    days, from: days[0].date, to: days[days.length - 1].date,
    credits: credits.length, amount: credits.reduce((t, c) => t + c.amount, 0), repeated, skipped
  };
}

// The statement saved on one date's page: only that date's lines, so the page's date check is clean.
function dayStatement(file, d, openedAt) {
  return {
    fileName: file.fileName, openedAt,
    sheet: d.sheets.join(', '), headingRow: 0,
    credits: d.credits.map((c) => ({ row: c.row, date: c.date, description: c.description, ref: c.ref, branch: c.branch, amount: c.amount, utr: c.utr, utrFrom: c.utrFrom, sheet: c.sheet })),
    days: [d.date],
    skipped: { debit: 0, noAmount: 0, noDate: [] },
    multiDay: { from: file.from, to: file.to, days: file.days.length, sheets: d.sheets }
  };
}

// When a date's page already had a statement and lines from it were posted, the marks follow the same lines in the
// new statement (same date, amount, description, UTR), so a line posted before is still never offered again even
// though its row number changed. Returns the new posted map.
function carryPosted(oldCredits, posted, newCredits, keyOf) {
  const out = { ...(posted || {}) };
  if (!posted || !oldCredits || !oldCredits.length) return out;
  const sig = (c) => [c.date, c.amount, c.description, c.utr].join('|');
  const free = new Map();
  for (const c of newCredits) { const k = sig(c); if (!free.has(k)) free.set(k, []); free.get(k).push(c); }
  for (const c of oldCredits) {
    const mark = posted[keyOf(c)];
    if (!mark) continue;
    const list = free.get(sig(c));
    const twin = list && list.shift();
    if (twin && !out[keyOf(twin)]) out[keyOf(twin)] = mark;
  }
  return out;
}

// What the section shows for one date before anything is saved: the date's lines from the file, and what its page
// already holds for this bank.
function previewDay(d, existing) {
  const st = existing && existing.statement;
  return {
    date: d.date, count: d.count, amount: d.amount, sheets: d.sheets,
    existing: st ? {
      fileName: st.fileName || '', count: (st.credits || []).filter((c) => c.date === d.date).length,
      posted: Object.keys(existing.posted || {}).length, multiDay: !!st.multiDay,
      same: (st.credits || []).filter((c) => c.date === d.date).length === d.count
        && (st.credits || []).filter((c) => c.date === d.date).reduce((t, c) => t + c.amount, 0) === d.amount
    } : null
  };
}

module.exports = { readDays, dayStatement, carryPosted, previewDay, MAX_DAYS };
