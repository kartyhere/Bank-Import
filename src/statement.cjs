'use strict';
// Reads a bank statement (Excel or CSV): finds the heading row wherever it is, then reads the credit lines below it.
// Debits are left out: payments are entered in Tally by hand.
const XLSX = require('xlsx');

const HEAD_SCAN_ROWS = 80;
const norm = (v) => String(v == null ? '' : v).replace(/ /g, ' ').replace(/[.:]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

// Heading words, compared after norm(). Order inside a list = preference.
const HEADS = {
  date: ['txn date', 'transaction date', 'tran date', 'date', 'value date', 'post date', 'posting date'],
  description: ['description', 'narration', 'particulars', 'transaction remarks', 'remarks', 'transaction details', 'details'],
  ref: ['ref no/cheque no', 'ref no / cheque no', 'chq/ref no', 'chq / ref no', 'cheque no', 'chq no', 'ref no', 'reference no', 'reference', 'utr no', 'utr'],
  credit: ['credit', 'credit amount', 'credit amt', 'cr amount', 'deposit', 'deposits', 'deposit amt', 'deposit amount', 'credits'],
  debit: ['debit', 'debit amount', 'debit amt', 'dr amount', 'withdrawal', 'withdrawals', 'withdrawal amt', 'withdrawal amount', 'debits'],
  amount: ['amount', 'transaction amount', 'txn amount', 'amount (inr)', 'amount(inr)'],
  drcr: ['dr/cr', 'cr/dr', 'dr / cr', 'cr / dr', 'type', 'transaction type', 'debit/credit'],
  balance: ['balance', 'closing balance', 'running balance', 'balance (inr)', 'balance(inr)', 'balance amount', 'available balance', 'bal'],
  // SBI: "Branch Code" between Ref No. and Debit; Axis: "Branch Name(SOL)" after Cheque Number (karty, 15 Dec 2026: a cash
  // deposit has no UTR, and a branch makes one cash deposit a day, so the branch tells which payment it was).
  branch: ['branch code', 'branch name', 'branch', 'br code', 'branch id', 'sol id', 'sol']
};

// Some banks put words after the name ("Amount (Rs.)", "Cheque Number", "Balance Amount"): when no cell has the exact
// name, a cell that starts with one of these is taken (the same way BOH's suspense tracker reads the S.NO statement).
const PREFIX = {
  date: ['transaction date', 'txn date', 'tran date'],
  description: ['particulars', 'description', 'narration', 'transaction remarks', 'remarks'],
  ref: ['cheque', 'chq', 'ref no', 'reference', 'utr'],
  credit: ['credit amount', 'deposit'],
  debit: ['debit amount', 'withdrawal'],
  amount: ['amount', 'transaction amount', 'txn amount'],
  balance: ['balance', 'closing balance', 'running balance'],
  branch: ['branch']
};
const DRCR_RE = /^(debit|dr) ?\/ ?(credit|cr)\b|^(credit|cr) ?\/ ?(debit|dr)\b/;
// The serial-number column that starts the table in some banks' statements: "S.NO", "S No", "Sl No", "Sr No".
const SNO_RE = /^(s|sl|sr) ?no$/;
const cellName = (v) => norm(v).replace(/\s*\([^)]*\)\s*$/, '').trim();

function findColumns(row) {
  const cells = row.map(cellName);
  const taken = new Set();
  const pick = (key) => {
    for (const n of HEADS[key]) { const i = cells.indexOf(n); if (i >= 0 && !taken.has(i)) return i; }
    for (const n of PREFIX[key] || []) { const i = cells.findIndex((c, j) => !taken.has(j) && c.startsWith(n)); if (i >= 0) return i; }
    return -1;
  };
  const cols = { sno: cells.findIndex((c) => SNO_RE.test(c)) };
  let i = cells.findIndex((c) => DRCR_RE.test(c));
  if (i < 0) i = pick('drcr');
  cols.drcr = i; if (i >= 0) taken.add(i);
  for (const key of ['date', 'description', 'ref', 'credit', 'debit', 'amount', 'balance', 'branch']) {
    cols[key] = pick(key);
    if (cols[key] >= 0) taken.add(cols[key]);
  }
  return cols;
}
const usable = (c) => c.date >= 0 && c.description >= 0 && (c.credit >= 0 || (c.amount >= 0 && c.drcr >= 0));
const HEAD_SNO_ROWS = 400;

// The heading row: the first row with an S.NO cell when the statement has one (that is where its table starts), else
// the first row in the first 80 that names the columns needed.
function findHeading(rows, ok = usable) {
  let sno = null;
  for (let r = 0; r < Math.min(rows.length, HEAD_SNO_ROWS); r += 1) {
    const row = rows[r] || [];
    if (!row.some((c) => SNO_RE.test(cellName(c)))) continue;
    const cols = findColumns(row);
    if (ok(cols)) return { row: r, cols };
    sno = { row: r, cols, missing: missingNames(cols, ok) };
    break;
  }
  for (let r = 0; r < Math.min(rows.length, HEAD_SCAN_ROWS); r += 1) {
    const cols = findColumns(rows[r] || []);
    if (ok(cols)) return { row: r, cols };
  }
  return sno; // an S.NO row that lacks a needed column: reported as such
}
function missingNames(c, ok) {
  const out = [];
  if (c.date < 0) out.push('date (e.g. "Transaction Date")');
  if (c.description < 0) out.push('description (e.g. "Particulars")');
  if (!ok({ ...c, date: 0, description: 0 })) out.push(c.amount >= 0 ? '"Debit/Credit" beside "Amount"' : 'amount (e.g. "Credit", or "Amount" with "Debit/Credit")');
  return out;
}
// For the reconciliation both sides are needed: a credit or a debit column, or one amount column with Dr/Cr.
const usableBoth = (c) => c.date >= 0 && c.description >= 0 && (c.credit >= 0 || c.debit >= 0 || (c.amount >= 0 && c.drcr >= 0));
// Under an S.NO heading only numbered rows are entries (opening/closing balance, totals and notes have no number).
const BALANCE_ROW = /^\W*(opening|closing)\s+balance\b|^\W*balance\s+(b\/?f|c\/?f|brought forward|carried forward)\b|^\W*(b\/f|c\/f)\b/i;
const TOTAL_ROW = /^\W*(transaction\s+)?totals?\b/i;
function tableEnds(row, cols) {
  return cols.sno >= 0 && /^\W*closing\s+balance\b/i.test(String(row[cols.description] ?? '').trim());
}
function notAnEntry(row, cols) {
  if (TOTAL_ROW.test(String(row[cols.description] ?? '').trim())) return true;
  if (cols.sno >= 0 && !/^\d+$/.test(String(row[cols.sno] ?? '').trim())) return true;
  return BALANCE_ROW.test(String(row[cols.description] ?? '').trim());
}
function headingError(head, what) {
  if (head && head.missing) return new Error(`The statement's table starts at the S.NO cell on row ${head.row + 1}, but its heading has no ${head.missing.join(', no ')} column.`);
  return new Error(what);
}

// ---------- values ----------
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');
function isoDate(y, m, d) {
  if (y < 100) y += 2000;
  const t = Date.UTC(y, m - 1, d);
  const dt = new Date(t);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return '';
  return `${y}-${pad(m)}-${pad(d)}`;
}
// Dates arrive as Excel serial numbers (SBI), JS dates, or text in Indian day-month-year order.
function toIsoDate(value) {
  if (value == null || value === '') return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) return isoDate(value.getFullYear(), value.getMonth() + 1, value.getDate());
  if (typeof value === 'number' || /^\d{5}(\.\d+)?$/.test(String(value).trim())) {
    const serial = Math.floor(Number(value));
    if (serial < 20000 || serial > 80000) return '';
    const dt = new Date(Date.UTC(1899, 11, 30) + serial * 86400000);
    return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
  }
  const s = String(value).trim();
  let m = /^(\d{1,2})[\/\-. ](\d{1,2})[\/\-. ](\d{2,4})\b/.exec(s);
  if (m) return isoDate(Number(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{1,2})[\/\-. ]*([A-Za-z]{3,4})[A-Za-z]*[\/\-. ,]*(\d{2,4})\b/.exec(s);
  if (m && MONTHS[m[2].toLowerCase()]) return isoDate(Number(m[3]), MONTHS[m[2].toLowerCase()], Number(m[1]));
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return isoDate(Number(m[1]), Number(m[2]), Number(m[3]));
  return '';
}

// Amount in paise, or null when the cell has no amount.
function toPaise(value) {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value * 100) : null;
  const s = String(value).replace(/[₹,\s]/g, '').replace(/(cr|dr|inr|rs\.?)$/i, '').replace(/^(inr|rs\.?)/i, '');
  if (!s || s === '-') return null;
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

// ---------- UTR ----------
// The six digits used to match: the last six digits of the number after "UTR NO" (also "UTR No.", "UTR:", "UTR-");
// else the last six digits of the longest run of digits in the description; else none (the line goes to "To check").
const UTR_RE = /\bUTR\s*(?:NO|NUMBER|NUM)?\s*[.:#\-]*\s*([A-Z0-9]*\d[A-Z0-9]*)/i;
function extractUtr(description) {
  const text = String(description || '');
  const m = UTR_RE.exec(text);
  if (m) {
    const digits = m[1].replace(/\D/g, '');
    if (digits.length >= 6) return { utr: digits.slice(-6), from: 'UTR number' };
  }
  // NEFT/<ref>/..., RTGS/<ref>/..., IFT/<ref>/..., SAK/CASH DEP/<ref>/...: the first field with 6 or more digits
  // after the type is the transfer's own reference (later fields can be the sender's account number).
  const ref = referenceUtr(text);
  if (ref) return { utr: ref, from: 'reference' };
  const runs = text.match(/\d+/g) || [];
  let best = '';
  for (const r of runs) if (r.length > best.length) best = r;
  if (best.length >= 6) return { utr: best.slice(-6), from: 'longest number' };
  return { utr: '', from: '' };
}

const REF_FIRST_RE = /^\s*(NEFT|RTGS|IMPS|IFT|SAK|BRN|UPI)\s*\//i;
function referenceUtr(text) {
  const t = String(text || '');
  if (!REF_FIRST_RE.test(t)) return '';
  for (const field of t.replace(REF_FIRST_RE, '').split('/')) {
    const digits = field.replace(/\D/g, '');
    if (digits.length >= 6) return digits.slice(-6);
  }
  return '';
}

// ---------- reading ----------
function rowsFromBuffer(buffer, fileName = '') {
  const book = XLSX.read(buffer, { type: 'buffer', cellDates: false, raw: /\.csv$/i.test(fileName) });
  return book.SheetNames.map((name) => ({ name, rows: XLSX.utils.sheet_to_json(book.Sheets[name], { header: 1, raw: true, defval: '', blankrows: true }) }));
}

const HEADING_HELP = 'The statement needs columns for the date, the description and the amounts (for example "Txn Date", "Description", "Debit", "Credit"), or a table that starts at an S.NO cell with "Transaction Date", "Particulars", "Amount" and "Debit/Credit".';

// One sheet's credit lines. Under an S.NO heading the table ends at CLOSING BALANCE (numbered empty rows can follow).
function sheetCredits(sheet, head) {
  const { cols } = head;
  const credits = []; const skipped = { debit: 0, noAmount: 0, noDate: [] };
  let blankRun = 0;
  for (let r = head.row + 1; r < sheet.rows.length; r += 1) {
    const row = sheet.rows[r] || [];
    if (!row.some((c) => String(c).trim() !== '')) { blankRun += 1; if (blankRun >= 5 && credits.length) break; continue; }
    blankRun = 0;
    if (tableEnds(row, cols)) break;
    if (notAnEntry(row, cols)) continue;
    let credit = null;
    if (cols.credit >= 0) credit = toPaise(row[cols.credit]);
    else {
      const amt = toPaise(row[cols.amount]);
      const kind = norm(row[cols.drcr]);
      credit = amt != null && /^(cr|c|credit|deposit)/.test(kind) ? Math.abs(amt) : null;
    }
    if (!credit || credit <= 0) {
      const debit = cols.debit >= 0 ? toPaise(row[cols.debit]) : null;
      const drcrDebit = cols.credit < 0 && cols.drcr >= 0 && /^(dr|d|debit|withdraw)/.test(norm(row[cols.drcr]));
      if ((debit && debit > 0) || drcrDebit) skipped.debit += 1; else skipped.noAmount += 1;
      continue;
    }
    const date = toIsoDate(row[cols.date]);
    const description = String(row[cols.description] ?? '').replace(/\s+/g, ' ').trim();
    if (!date) { skipped.noDate.push({ row: r + 1, description }); continue; }
    const ref = cols.ref >= 0 ? String(row[cols.ref] ?? '').replace(/\s+/g, ' ').trim() : '';
    const branch = cols.branch >= 0 ? String(row[cols.branch] ?? '').replace(/\s+/g, ' ').trim() : '';
    const { utr, from } = extractUtr(description);
    credits.push({ row: r + 1, date, description, ref, branch, amount: credit, utr, utrFrom: from });
  }
  const days = [...new Set(credits.map((c) => c.date))].sort();
  return { sheet: sheet.name, headingRow: head.row + 1, credits, days, skipped };
}

// The day's credits. A file can hold one sheet per day (Axis): the sheet with the most credits on `date` is used,
// else the first sheet that can be read. `sheets` lists every readable sheet with its dates.
function readStatement(buffer, fileName = '', { date = '' } = {}) {
  let partial = null; const read = [];
  for (const sheet of rowsFromBuffer(buffer, fileName)) {
    const head = findHeading(sheet.rows);
    if (!head || head.missing) { partial = partial || head; continue; }
    read.push(sheetCredits(sheet, head));
  }
  if (!read.length) throw headingError(partial, `Could not find the heading row. ${HEADING_HELP}`);
  const onDate = (x) => x.credits.filter((c) => c.date === date).length;
  let best = read.find((x) => x.credits.length) || read[0];
  for (const x of read) if (onDate(x) > onDate(best)) best = x;
  return { ...best, sheets: read.map((x) => ({ name: x.sheet, days: x.days, credits: x.credits.length })) };
}

// A balance cell: "12,345.67", "12,345.67 Cr", or "1,200.00 Dr" (overdrawn, so negative).
function toBalance(value) {
  if (value == null || value === '') return null;
  const dr = typeof value === 'string' && /dr\s*$/i.test(value.trim());
  const p = toPaise(value);
  return p == null ? null : (dr ? -Math.abs(p) : p);
}

// Every line of the statement, money in and money out, for the bank reconciliation. Amounts in paise: credit is
// money into the bank (positive), debit money out (negative). Lines are kept in the file's order.
function sheetLines(sheet, head) {
  const { cols } = head;
  const lines = []; const skipped = { noAmount: 0, noDate: 0 };
  let blankRun = 0;
  for (let r = head.row + 1; r < sheet.rows.length; r += 1) {
    const row = sheet.rows[r] || [];
    if (!row.some((c) => String(c).trim() !== '')) { blankRun += 1; if (blankRun >= 5 && lines.length) break; continue; }
    blankRun = 0;
    if (tableEnds(row, cols)) break;
    if (notAnEntry(row, cols)) continue;
    let credit = cols.credit >= 0 ? toPaise(row[cols.credit]) : null;
    let debit = cols.debit >= 0 ? toPaise(row[cols.debit]) : null;
    if (cols.credit < 0 && cols.debit < 0) {
      const amt = toPaise(row[cols.amount]); const kind = norm(row[cols.drcr]);
      if (amt != null && /^(cr|c|credit|deposit)/.test(kind)) credit = Math.abs(amt);
      else if (amt != null && /^(dr|d|debit|withdraw)/.test(kind)) debit = Math.abs(amt);
    }
    const amount = (credit && credit > 0 ? credit : 0) - (debit && debit > 0 ? debit : 0);
    if (!amount) { skipped.noAmount += 1; continue; }
    const date = toIsoDate(row[cols.date]);
    if (!date) { skipped.noDate += 1; continue; }
    const description = String(row[cols.description] ?? '').replace(/\s+/g, ' ').trim();
    const ref = cols.ref >= 0 ? String(row[cols.ref] ?? '').replace(/\s+/g, ' ').trim() : '';
    const balance = cols.balance >= 0 ? toBalance(row[cols.balance]) : null;
    lines.push({ row: r + 1, date, description, ref, amount, utr: extractUtr(`${description} ${ref}`).utr, balance });
  }
  return { sheet: sheet.name, headingRow: head.row + 1, lines, hasBalance: cols.balance >= 0, skipped };
}

// Every line of the statement, for the reconciliation. With one sheet per day (Axis), the sheets are joined in date
// order (each sheet keeps its own order) and a line that is on two sheets is kept once.
function readLines(buffer, fileName = '') {
  let partial = null; const read = [];
  for (const sheet of rowsFromBuffer(buffer, fileName)) {
    const head = findHeading(sheet.rows, usableBoth);
    if (!head || head.missing) { partial = partial || head; continue; }
    const x = sheetLines(sheet, head);
    if (x.lines.length) read.push(x);
  }
  if (!read.length) throw headingError(partial, `Could not find the statement lines. ${HEADING_HELP}`);
  const first = (x) => x.lines.map((l) => l.date).sort()[0];
  const sheets = read.length > 1 ? [...read].sort((a, b) => first(a).localeCompare(first(b))) : read;
  const seen = new Set(); const lines = [];
  for (const x of sheets) {
    for (const l of x.lines) {
      const key = `${l.date}|${l.amount}|${l.description}|${l.ref}|${l.balance}`;
      if (sheets.length > 1 && seen.has(key)) continue;
      seen.add(key); lines.push(sheets.length > 1 ? { ...l, sheet: x.sheet } : l);
    }
  }
  const dates = lines.map((l) => l.date).sort();
  return {
    sheet: sheets.map((x) => x.sheet).join(', '), headingRow: sheets[0].headingRow, lines,
    from: dates[0], to: dates[dates.length - 1], hasBalance: sheets.every((x) => x.hasBalance),
    skipped: { noAmount: sheets.reduce((t, x) => t + x.skipped.noAmount, 0), noDate: sheets.reduce((t, x) => t + x.skipped.noDate, 0) },
    sheets: sheets.map((x) => ({ name: x.sheet, lines: x.lines.length }))
  };
}

// rowsFromBuffer, usable and sheetCredits are also used by multiday.cjs (several days in one file, 0.21.0).
module.exports = { rowsFromBuffer, usable, sheetCredits, HEADING_HELP, headingError, referenceUtr, readLines, toBalance, readStatement, findHeading, findColumns, extractUtr, toIsoDate, toPaise };
