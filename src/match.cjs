'use strict';
// Matches the statement's credits to the receipts already in Tally's bank ledger, by UTR (last six digits) and amount.

// The six digits are looked for in the voucher's narration and the bank allocation's instrument number: a run of digits
// that is those six digits or ends with them (the full UTR written in Tally).
function utrsIn(text) {
  return (String(text || '').match(/\d{6,}/g) || []);
}
function hasUtr(receipt, utr) {
  if (!utr) return false;
  const texts = [receipt.narration, ...(receipt.instruments || [])];
  return texts.some((t) => utrsIn(t).some((run) => run.endsWith(utr)));
}

const rupees = (p) => (Number(p) || 0) / 100;
const money = (p) => rupees(p).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const vchLabel = (r) => `${r.type || 'Voucher'} ${r.voucher || ''}`.trim();

// Pure: credits + receipts -> the four tabs.
function matchCredits(credits, receipts) {
  const used = new Set();
  const result = { notEntered: [], toCheck: [], entered: [], tallyOnly: [] };
  const sameDay = (c, r) => !r.date || r.date === c.date;
  const free = (i) => !used.has(i);

  // 1. Same UTR and same amount: entered.
  const left = [];
  for (const c of credits) {
    const i = receipts.findIndex((r, k) => free(k) && sameDay(c, r) && r.amount === c.amount && hasUtr(r, c.utr));
    if (i >= 0) { used.add(i); result.entered.push({ ...c, tally: receipts[i] }); } else left.push(c);
  }
  // 2. Same UTR, other amount: to check. No UTR: to check. UTR not in Tally: not entered.
  for (const c of left) {
    if (!c.utr) {
      const hint = receipts.findIndex((r, k) => free(k) && sameDay(c, r) && r.amount === c.amount);
      result.toCheck.push({ ...c, reason: 'No UTR number found in the description', hint: hint >= 0 ? `Tally has ${vchLabel(receipts[hint])} for the same amount` : '' });
      continue;
    }
    const i = receipts.findIndex((r, k) => free(k) && sameDay(c, r) && hasUtr(r, c.utr));
    if (i >= 0) {
      used.add(i);
      const r = receipts[i];
      result.toCheck.push({ ...c, tally: r, reason: `UTR found in Tally (${vchLabel(r)}) but the amount differs: Tally ₹${money(r.amount)}, bank ₹${money(c.amount)}`, hint: '' });
      continue;
    }
    const hint = receipts.findIndex((r, k) => free(k) && sameDay(c, r) && r.amount === c.amount);
    result.notEntered.push({ ...c, hint: hint >= 0 ? `Tally has ${vchLabel(receipts[hint])} for the same amount without this UTR` : '' });
  }
  // 3. Receipts in Tally that no credit took.
  receipts.forEach((r, k) => { if (free(k)) result.tallyOnly.push(r); });

  const sum = (list) => list.reduce((s, x) => s + x.amount, 0);
  result.totals = {
    notEntered: { count: result.notEntered.length, amount: sum(result.notEntered) },
    toCheck: { count: result.toCheck.length, amount: sum(result.toCheck) },
    entered: { count: result.entered.length, amount: sum(result.entered) },
    tallyOnly: { count: result.tallyOnly.length, amount: sum(result.tallyOnly) }
  };
  return result;
}

// ---------- Excel ----------
function workbook(result, { bank = '', ledger = '' } = {}) {
  const XLSX = require('xlsx');
  const dmy = (iso) => { const [y, m, d] = String(iso || '').split('-'); return d ? `${d}-${m}-${y}` : ''; };
  const book = XLSX.utils.book_new();
  const add = (name, head, lines, widths) => {
    const sheet = XLSX.utils.aoa_to_sheet([head, ...lines]);
    sheet['!cols'] = widths.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(book, sheet, name);
  };
  const bankHead = ['Date', 'Description', 'Ref No.', 'UTR (last 6)', 'Credit'];
  const bankCells = (c) => [dmy(c.date), c.description, c.ref, c.utr, rupees(c.amount)];
  const total = (list) => ['Total', `${list.length} line(s)`, '', '', rupees(list.reduce((s, x) => s + x.amount, 0))];

  add('Not entered', [...bankHead, 'Note'], [...result.notEntered.map((c) => [...bankCells(c), c.hint || '']), total(result.notEntered)], [11, 60, 24, 12, 14, 50]);
  add('To check', [...bankHead, 'Why', 'Tally voucher', 'Tally amount', 'Note'],
    [...result.toCheck.map((c) => [...bankCells(c), c.reason, c.tally ? vchLabel(c.tally) : '', c.tally ? rupees(c.tally.amount) : '', c.hint || '']), total(result.toCheck)],
    [11, 60, 24, 12, 14, 50, 18, 14, 40]);
  add('Entered', [...bankHead, 'Tally voucher', 'Tally party', 'Tally narration'],
    [...result.entered.map((c) => [...bankCells(c), vchLabel(c.tally), (c.tally.parties || []).join('; '), c.tally.narration]), total(result.entered)],
    [11, 60, 24, 12, 14, 18, 30, 50]);
  add('In Tally only', ['Date', 'Voucher type', 'Voucher no.', 'Party', 'Amount', 'Narration'],
    [...result.tallyOnly.map((r) => [dmy(r.date), r.type, r.voucher, (r.parties || []).join('; '), rupees(r.amount), r.narration]),
      ['Total', `${result.tallyOnly.length} voucher(s)`, '', '', rupees(result.tallyOnly.reduce((s, x) => s + x.amount, 0)), '']],
    [11, 14, 12, 30, 14, 60]);
  book.Props = { Title: `Bank receipt check${bank ? ` - ${bank}` : ''}${ledger ? ` (${ledger})` : ''}` };
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
}

module.exports = { matchCredits, hasUtr, workbook, money };
