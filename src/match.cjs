'use strict';
// Matches the statement's credits to the receipts already in Tally's bank ledger, by UTR (last six digits) and amount.

const { BUILT_IN_UTR_LABELS, cleanUtrLabels, skipWordFor } = require('./tally.cjs');

// How the statement's UTR (its last six digits) is looked for in a Tally receipt, in the narration and the bank
// allocation's instrument number. Two ways, shown in Settings:
// 1. A number written after a label: "UTR :97612", "UTR NO. 123456789012", "Ref-SBIN0012345678" (built-in labels plus
//    the user's). A number of 6 digits or more matches when it ends with the six; a shorter one (4 or 5 digits) matches
//    when the six end with it, because people often type only the last few digits.
// 2. Any run of 6 or more digits that ends with the six (the full UTR written in Tally).
let userLabels = [];
function setUtrLabels(list) { userLabels = cleanUtrLabels(list); }
const utrLabels = () => [...BUILT_IN_UTR_LABELS, ...userLabels];
const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
function labelledIn(text, labels = utrLabels()) {
  const t = String(text || ''); const out = [];
  // Longer labels first, so "UTR NO" is taken before "UTR".
  for (const label of [...labels].sort((a, b) => b.length - a.length)) {
    const re = new RegExp(`(?:^|[^A-Z0-9])${escapeRe(label).replace(/ /g, '\\s*')}\\s*[:.#=\\-]*\\s*([A-Z]{0,6}\\d{4,})`, 'gi');
    for (const m of t.matchAll(re)) {
      const digits = m[1].replace(/\D/g, '');
      if (!out.some((x) => x.digits === digits)) out.push({ label, digits, text: m[0].replace(/^[^A-Z0-9]/i, '') });
    }
  }
  return out;
}
function utrsIn(text) {
  return (String(text || '').match(/\d{6,}/g) || []);
}
const labelMatches = (digits, utr) => (digits.length >= 6 ? digits.endsWith(utr) : utr.endsWith(digits));
// How a receipt carries the UTR, or null: { how: 'label' | 'number', found, label }.
function utrHit(receipt, utr, labels = utrLabels()) {
  if (!utr) return null;
  const texts = [receipt.narration, ...(receipt.instruments || [])];
  for (const t of texts) for (const x of labelledIn(t, labels)) if (labelMatches(x.digits, utr)) return { how: 'label', found: x.text, label: x.label };
  for (const t of texts) for (const run of utrsIn(t)) if (run.endsWith(utr)) return { how: 'number', found: run };
  return null;
}
function hasUtr(receipt, utr) { return !!utrHit(receipt, utr); }
// For the Settings page: what the search finds in a narration, and whether it matches a statement UTR.
function explainUtr(narration, utr, labels) {
  const list = labels ? [...BUILT_IN_UTR_LABELS, ...cleanUtrLabels(labels)] : utrLabels();
  const six = String(utr || '').replace(/\D/g, '').slice(-6);
  const r = { narration };
  return {
    labelled: labelledIn(narration, list).map((x) => ({ label: x.label, text: x.text, digits: x.digits })),
    numbers: utrsIn(narration),
    tallyUtr: tallyUtr(r, list),
    utr: six,
    hit: six ? utrHit(r, six, list) : null
  };
}

const rupees = (p) => (Number(p) || 0) / 100;
const money = (p) => rupees(p).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const vchLabel = (r) => `${r.type || 'Voucher'} ${r.voucher || ''}`.trim();

const sum = (list) => list.reduce((s, x) => s + x.amount, 0);
// The don't-import list (Settings, per bank): lines not in Tally on the date ("Not entered" and "To check") that contain
// one of the words go to "Skipped" with the word, and are never posted. Cleared lines stay cleared, so the receipts they
// matched are not reported as "In Tally only". Works on a saved result too: skipped lines go back first, so adding or
// removing a word takes effect without asking Tally again.
function applySkip(result, skipWords = []) {
  const back = (from) => (result.skipped || []).filter((c) => c.from === from).map(({ from: _f, skipWord: _w, ...c }) => ({ ...c, status: from === 'toCheck' ? 'hold' : 'import' }));
  const byRow = (a, b) => (a.row || 0) - (b.row || 0);
  const out = { ...result, skipped: [] };
  for (const from of ['notEntered', 'toCheck']) {
    const keep = [];
    for (const c of [...(result[from] || []), ...back(from)].sort(byRow)) {
      const word = skipWordFor(c, skipWords);
      if (word) out.skipped.push({ ...c, status: 'skip', from, skipWord: word }); else keep.push(c);
    }
    out[from] = keep;
  }
  out.skipped.sort(byRow);
  out.totals = Object.fromEntries(['notEntered', 'toCheck', 'entered', 'tallyOnly', 'skipped'].map((k) => [k, { count: (out[k] || []).length, amount: sum(out[k] || []) }]));
  const prev = result.summary || {};
  out.summary = {
    statement: prev.statement || { count: 0, amount: 0 },
    tally: prev.tally || { count: 0, amount: 0 },
    cleared: out.totals.entered,
    toImport: out.totals.notEntered,
    hold: out.totals.toCheck,
    skipped: out.totals.skipped,
    tallyOnly: out.totals.tallyOnly,
    tallyNoUtr: (out.report || []).filter((x) => !x.tallyUtr).length
  };
  return out;
}

// Pure: credits + receipts -> the four tabs (and Skipped, from the don't-import list).
// posted: statement lines this app posted ({ [line key]: { number } }, keyOf gives a line's key). A line with no UTR, or
// one held as To check, can never match by UTR, so after posting it stayed under To check and looked as if it still had
// to be entered (karty, 19 Dec 2026). Such a line is cleared when Tally has a receipt that day with the number the app
// gave it (or, with Tally's automatic numbering, the same amount and a narration starting with the line's description).
function matchCredits(credits, receipts, { skipWords = [], posted = null, keyOf = null } = {}) {
  const used = new Set();
  const result = { notEntered: [], toCheck: [], entered: [], tallyOnly: [] };
  const sameDay = (c, r) => !r.date || r.date === c.date;
  const free = (i) => !used.has(i);

  // 1. Same UTR and same amount: entered.
  const left = [];
  for (const c of credits) {
    const i = receipts.findIndex((r, k) => free(k) && sameDay(c, r) && r.amount === c.amount && hasUtr(r, c.utr));
    if (i >= 0) { used.add(i); result.entered.push({ ...c, tally: receipts[i], status: 'cleared' }); } else left.push(c);
  }
  // 1b. Lines this app posted: cleared by the voucher it posted.
  const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim().toUpperCase();
  const rest = [];
  for (const c of left) {
    const p = posted && keyOf ? posted[keyOf(c)] : null;
    let i = -1;
    if (p && norm(p.number)) i = receipts.findIndex((r, k) => free(k) && sameDay(c, r) && r.amount === c.amount && norm(r.voucher) === norm(p.number));
    else if (p && norm(c.description)) i = receipts.findIndex((r, k) => free(k) && sameDay(c, r) && r.amount === c.amount && norm(r.narration).startsWith(norm(c.description)));
    if (i >= 0) { used.add(i); result.entered.push({ ...c, tally: receipts[i], status: 'cleared', postedByApp: true }); } else rest.push(p ? { ...c, postedAs: p.number || 'a number from Tally' } : c);
  }
  left.length = 0; left.push(...rest);
  // 2. Same UTR, other amount: to check. No UTR: to check. UTR not in Tally: not entered.
  for (const c of left) {
    if (!c.utr) {
      const hint = receipts.findIndex((r, k) => free(k) && sameDay(c, r) && r.amount === c.amount);
      result.toCheck.push({ ...c, status: 'hold', reason: 'No UTR number found in the description', hint: hint >= 0 ? `Tally has ${vchLabel(receipts[hint])} for the same amount` : '' });
      continue;
    }
    const i = receipts.findIndex((r, k) => free(k) && sameDay(c, r) && hasUtr(r, c.utr));
    if (i >= 0) {
      used.add(i);
      const r = receipts[i];
      result.toCheck.push({ ...c, status: 'hold', tally: r, reason: `UTR found in Tally (${vchLabel(r)}) but the amount differs: Tally ₹${money(r.amount)}, bank ₹${money(c.amount)}`, hint: '' });
      continue;
    }
    const hint = receipts.findIndex((r, k) => free(k) && sameDay(c, r) && r.amount === c.amount);
    result.notEntered.push({ ...c, status: 'import', hint: hint >= 0 ? `Tally has ${vchLabel(receipts[hint])} for the same amount without this UTR` : '' });
  }
  // 3. Receipts in Tally that no credit took.
  receipts.forEach((r, k) => { if (free(k)) result.tallyOnly.push(r); });

  result.report = utrReport(result, receipts);
  result.summary = { statement: { count: credits.length, amount: sum(credits) }, tally: { count: receipts.length, amount: sum(receipts) } };
  return applySkip(result, skipWords);
}

// The UTR found in a Tally receipt, for the report: a labelled number first (last six digits, or all of a shorter one),
// else the reference field, else the last six digits of the longest number, or '' when it has none.
function tallyUtr(receipt, labels = utrLabels()) {
  for (const t of [receipt.narration, ...(receipt.instruments || [])]) {
    const x = labelledIn(t, labels)[0];
    if (x) return x.digits.length >= 6 ? x.digits.slice(-6) : x.digits;
  }
  const ref = require('./statement.cjs').referenceUtr(receipt.narration);
  if (ref) return ref;
  let best = '';
  for (const t of [receipt.narration, ...(receipt.instruments || [])]) {
    for (const run of utrsIn(t)) if (run.length > best.length) best = run;
  }
  return best ? best.slice(-6) : '';
}

// Every Tally receipt of the date, set against the statement: UTR, Tally amount, statement amount and the result.
function utrReport(result, receipts) {
  const byReceipt = new Map();
  for (const c of result.entered) byReceipt.set(c.tally, { credit: c, result: 'Matches the statement', ok: true });
  for (const c of result.toCheck) if (c.tally) byReceipt.set(c.tally, { credit: c, result: 'Amount differs from the statement', ok: false });
  return receipts.map((r) => {
    const hit = byReceipt.get(r);
    const utr = hit ? hit.credit.utr : tallyUtr(r);
    const statementAmount = hit ? hit.credit.amount : null;
    return {
      date: r.date, voucher: r.voucher, type: r.type, parties: r.parties || [], narration: r.narration,
      tallyUtr: utr, tallyAmount: r.amount, statementAmount,
      difference: statementAmount == null ? null : statementAmount - r.amount,
      ok: hit ? hit.ok : false,
      result: hit ? hit.result : utr ? 'UTR not found in the statement' : 'No UTR number in the Tally narration'
    };
  });
}

// ---------- Excel ----------
function workbook(result, { bank = '', ledger = '', date = '', otherDates = [] } = {}) {
  const XLSX = require('xlsx');
  const dmy = (iso) => { const [y, m, d] = String(iso || '').split('-'); return d ? `${d}-${m}-${y}` : ''; };
  const book = XLSX.utils.book_new();
  const add = (name, head, lines, widths) => {
    const sheet = XLSX.utils.aoa_to_sheet([head, ...lines]);
    sheet['!cols'] = widths.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(book, sheet, name);
  };
  const bankHead = ['Date', 'Description', 'Ref No.', 'Branch', 'UTR (last 6)', 'Credit'];
  const bankCells = (c) => [dmy(c.date), c.description, c.ref, c.branch || '', c.utr, rupees(c.amount)];
  const total = (list) => ['Total', `${list.length} line(s)`, '', '', '', rupees(list.reduce((s, x) => s + x.amount, 0))];

  if (result.summary) {
    const sm = result.summary;
    add('Summary', ['', 'Entries', 'Amount'], [
      [`Credit entries in the statement${date ? ` dated ${dmy(date)}` : ''}`, sm.statement.count, rupees(sm.statement.amount)],
      [`Receipts in Tally${ledger ? ` (${ledger})` : ''}`, sm.tally.count, rupees(sm.tally.amount)],
      ['Already in Tally: cleared, not to be imported', sm.cleared.count, rupees(sm.cleared.amount)],
      ['Not in Tally yet: to import', sm.toImport.count, rupees(sm.toImport.amount)],
      ['To check before import', sm.hold.count, rupees(sm.hold.amount)],
      ...(sm.skipped ? [['Skipped by the don\'t-import list (not imported)', sm.skipped.count, rupees(sm.skipped.amount)]] : []),
      ['In Tally, not in the statement', sm.tallyOnly.count, rupees(sm.tallyOnly.amount)],
      ['Tally receipts with no UTR in the narration', sm.tallyNoUtr, '']
    ], [48, 10, 16]);
    add('UTR report', ['Tally voucher', 'Party', 'UTR (last 6)', 'Tally amount', 'Statement amount', 'Difference', 'Result', 'Narration'],
      result.report.map((x) => [vchLabel(x), x.parties.join('; '), x.tallyUtr, rupees(x.tallyAmount), x.statementAmount == null ? '' : rupees(x.statementAmount), x.difference == null ? '' : rupees(x.difference), x.result, x.narration]),
      [18, 30, 12, 14, 16, 12, 34, 50]);
  }
  add('Not entered', [...bankHead, 'Note'], [...result.notEntered.map((c) => [...bankCells(c), c.hint || '']), total(result.notEntered)], [11, 60, 24, 16, 12, 14, 50]);
  add('To check', [...bankHead, 'Why', 'Tally voucher', 'Tally amount', 'Note'],
    [...result.toCheck.map((c) => [...bankCells(c), c.reason, c.tally ? vchLabel(c.tally) : '', c.tally ? rupees(c.tally.amount) : '', c.hint || '']), total(result.toCheck)],
    [11, 60, 24, 16, 12, 14, 50, 18, 14, 40]);
  if ((result.skipped || []).length) {
    add('Skipped', [...bankHead, 'Word on the list', 'Would have been'],
      [...result.skipped.map((c) => [...bankCells(c), c.skipWord, c.from === 'toCheck' ? 'To check' : 'Not entered']), total(result.skipped)],
      [11, 60, 24, 16, 12, 14, 20, 16]);
  }
  add('Entered (cleared)', [...bankHead, 'Tally voucher', 'Tally party', 'Tally narration'],
    [...result.entered.map((c) => [...bankCells(c), vchLabel(c.tally), (c.tally.parties || []).join('; '), c.tally.narration]), total(result.entered)],
    [11, 60, 24, 16, 12, 14, 18, 30, 50]);
  add('In Tally only', ['Date', 'Voucher type', 'Voucher no.', 'Party', 'Amount', 'Narration'],
    [...result.tallyOnly.map((r) => [dmy(r.date), r.type, r.voucher, (r.parties || []).join('; '), rupees(r.amount), r.narration]),
      ['Total', `${result.tallyOnly.length} voucher(s)`, '', '', rupees(result.tallyOnly.reduce((s, x) => s + x.amount, 0)), '']],
    [11, 14, 12, 30, 14, 60]);
  if (otherDates.length) {
    add('Other dates', ['Txn date', 'Description', 'Ref No.', 'Branch', 'UTR (last 6)', 'Credit', 'Issue'],
      [...otherDates.map((c) => [...bankCells(c), `Statement line is not dated ${dmy(date)}, the date being entered; not checked with Tally`]), total(otherDates)],
      [11, 60, 24, 16, 12, 14, 60]);
  }
  book.Props = { Title: `Bank receipt check${bank ? ` - ${bank}` : ''}${date ? ` ${dmy(date)}` : ''}${ledger ? ` (${ledger})` : ''}` };
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
}

module.exports = { matchCredits, applySkip, hasUtr, utrHit, tallyUtr, labelledIn, explainUtr, setUtrLabels, workbook, money };
