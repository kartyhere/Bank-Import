'use strict';
// Bank reconciliation: the bank statement's lines (money in and out) set against the bank ledger's entries in Tally
// for a period, matched line by line, with a reconciliation of the two closing balances. Read only: nothing is
// written to Tally. Amounts are in paise; money into the bank is positive, money out negative, on both sides.
const { hasUtr } = require('./match.cjs');

const DAY_MS = 86400000;
const dayGap = (a, b) => Math.round(Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY_MS);
const MATCH_WINDOW_DAYS = 3;

// Every date from..to, both included (at most 31: Tally is read one date at a time).
function periodDays(from, to) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(from)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(to))) throw new Error('Pick the From and To dates.');
  if (to < from) throw new Error('The To date is before the From date.');
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += DAY_MS) {
    out.push(new Date(t).toISOString().slice(0, 10));
    if (out.length > 31) throw new Error('Pick 31 days or fewer. Tally is read one date at a time, so a longer period would take very long.');
  }
  return out;
}

const digits = (v) => String(v || '').replace(/\D/g, '').replace(/^0+/, '');
// A cheque or reference number on the statement that is the instrument number in Tally.
function sameInstrument(line, entry) {
  const refs = [digits(line.ref)].filter((d) => d.length >= 4);
  if (!refs.length) return false;
  return (entry.instruments || []).some((n) => { const d = digits(n); return d.length >= 4 && refs.includes(d); });
}

// Matches statement lines with Tally entries, in this order:
//   1. same direction and amount, and the cheque/reference number is Tally's instrument number
//   2. same direction and amount, and the statement's UTR (last six digits) is in the Tally narration or instrument no.
//   3. same direction and amount, dates at most 3 days apart (nearest date first)
// Each line and each entry is used once.
function reconcile(lines, entries, { from = '', to = '' } = {}) {
  const S = lines.map((l, i) => ({ ...l, id: `S${i + 1}` }));
  const T = entries.map((e, i) => ({ ...e, id: `T${i + 1}` }));
  const usedS = new Set(); const usedT = new Set(); const pairs = [];
  const pair = (s, t, how) => { usedS.add(s.id); usedT.add(t.id); pairs.push({ s: s.id, t: t.id, how, gap: dayGap(s.date, t.date) }); };
  const passes = [
    ['Cheque no.', (s, t) => sameInstrument(s, t)],
    ['UTR', (s, t) => !!s.utr && hasUtr(t, s.utr)],
    ['Amount and date', (s, t) => dayGap(s.date, t.date) <= MATCH_WINDOW_DAYS]
  ];
  for (const [how, test] of passes) {
    for (const s of S) {
      if (usedS.has(s.id)) continue;
      let best = null;
      for (const t of T) {
        if (usedT.has(t.id) || t.amount !== s.amount || !test(s, t)) continue;
        if (!best || dayGap(s.date, t.date) < dayGap(s.date, best.date)) best = t;
      }
      if (best) pair(s, best, how);
    }
  }
  const sum = (list) => list.reduce((t, x) => t + x.amount, 0);
  const sOpen = S.filter((s) => !usedS.has(s.id));
  const tOpen = T.filter((t) => !usedT.has(t.id));
  const pos = (list) => list.filter((x) => x.amount > 0);
  const neg = (list) => list.filter((x) => x.amount < 0);
  const group = (list) => ({ count: list.length, amount: sum(list) });

  // Balances: the statement's own running balance (when it has one), in date order.
  let bankOpening = null; let bankClosing = null;
  const withBal = S.filter((s) => s.balance != null);
  if (withBal.length) {
    const first = S[0]; const last = S[S.length - 1];
    const newestFirst = first.date > last.date;
    const chrono = newestFirst ? [...withBal].reverse() : withBal;
    bankOpening = chrono[0].balance - chrono[0].amount;
    bankClosing = chrono[chrono.length - 1].balance;
  }
  return {
    from, to, statement: S, tally: T, pairs,
    summary: {
      statement: { count: S.length, in: sum(pos(S)), out: sum(neg(S)), net: sum(S), opening: bankOpening, closing: bankClosing },
      tally: { count: T.length, in: sum(pos(T)), out: sum(neg(T)), net: sum(T) },
      matched: { count: pairs.length, amount: sum(S.filter((s) => usedS.has(s.id))) },
      bankInNotTally: group(pos(sOpen)),   // credits in the bank, not entered in Tally (receipts to enter)
      bankOutNotTally: group(neg(sOpen)),  // debits in the bank, not entered in Tally (charges, payments to enter)
      tallyInNotBank: group(pos(tOpen)),   // receipts in Tally, not yet credited by the bank
      tallyOutNotBank: group(neg(tOpen))   // payments in Tally (cheques issued), not yet debited by the bank
    }
  };
}

// The reconciliation statement: from Tally's closing balance to the bank's, through the unmatched items.
// tallyClosing: money in the bank as per Tally (a debit balance, positive). Returns null figures when not known.
function balances(summary, tallyClosing) {
  const sm = summary;
  const unmatched = sm.bankInNotTally.amount + sm.bankOutNotTally.amount - sm.tallyInNotBank.amount - sm.tallyOutNotBank.amount;
  const known = tallyClosing != null && Number.isFinite(tallyClosing);
  const worked = known ? tallyClosing + unmatched : null;
  const bank = sm.statement.closing;
  return {
    tallyClosing: known ? tallyClosing : null,
    tallyOpening: known ? tallyClosing - sm.tally.net : null,
    bankClosing: bank, bankOpening: sm.statement.opening,
    workedBank: worked,
    difference: worked != null && bank != null ? bank - worked : null,
    movementDifference: sm.statement.net - sm.tally.net
  };
}

// ---------- Excel ----------
function recoWorkbook(result, { bank = '', ledger = '', fileName = '' } = {}) {
  const XLSX = require('xlsx');
  const rupees = (p) => (p == null ? '' : (Number(p) || 0) / 100);
  const dmy = (iso) => { const [y, m, d] = String(iso || '').split('-'); return d ? `${d}-${m}-${y}` : ''; };
  const book = XLSX.utils.book_new();
  const add = (name, rows, widths) => {
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    sheet['!cols'] = widths.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(book, sheet, name);
  };
  const sm = result.summary; const b = result.balances;
  const sById = new Map(result.statement.map((s) => [s.id, s]));
  const tById = new Map(result.tally.map((t) => [t.id, t]));
  const pairOfS = new Map(result.pairs.map((p) => [p.s, p]));
  const pairOfT = new Map(result.pairs.map((p) => [p.t, p]));
  const vch = (t) => `${t.type || ''} ${t.voucher || ''}`.trim();
  add('Reconciliation', [
    [`Bank reconciliation${bank ? ` - ${bank}` : ''}`, ''],
    ['Period', `${dmy(result.from)} to ${dmy(result.to)}`],
    ['Tally bank ledger', ledger],
    ['Statement file', fileName],
    [],
    ['', 'Amount'],
    ['Balance as per Tally', rupees(b.tallyClosing)],
    [`Add: credits in the bank, not in Tally (${sm.bankInNotTally.count})`, rupees(sm.bankInNotTally.amount)],
    [`Less: debits in the bank, not in Tally (${sm.bankOutNotTally.count})`, rupees(-sm.bankOutNotTally.amount)],
    [`Less: receipts in Tally, not yet credited by the bank (${sm.tallyInNotBank.count})`, rupees(sm.tallyInNotBank.amount)],
    [`Add: payments in Tally, not yet debited by the bank (${sm.tallyOutNotBank.count})`, rupees(-sm.tallyOutNotBank.amount)],
    ['Balance as per bank (worked out)', rupees(b.workedBank)],
    ['Balance as per the bank statement', rupees(b.bankClosing)],
    ['Difference left', rupees(b.difference)],
    [],
    ['Statement lines', sm.statement.count],
    ['Tally entries', sm.tally.count],
    ['Matched pairs', sm.matched.count]
  ], [62, 18]);
  add('Statement', [['Txn date', 'Description', 'Ref / cheque no.', 'UTR (last 6)', 'Debit', 'Credit', 'Balance', 'Status', 'Matched with'],
    ...result.statement.map((s) => { const p = pairOfS.get(s.id); const t = p && tById.get(p.t); return [dmy(s.date), s.description, s.ref, s.utr, s.amount < 0 ? rupees(-s.amount) : '', s.amount > 0 ? rupees(s.amount) : '', rupees(s.balance), p ? `Matched (${p.how})` : (s.amount > 0 ? 'Credit not in Tally' : 'Debit not in Tally'), t ? `${vch(t)} ${dmy(t.date)}` : '']; })],
  [11, 60, 22, 12, 14, 14, 16, 22, 30]);
  add('Tally', [['Date', 'Voucher no.', 'Voucher type', 'Ledger', 'Dr (in)', 'Cr (out)', 'Instrument no.', 'Bank date in Tally', 'Status', 'Matched with', 'Narration'],
    ...result.tally.map((t) => { const p = pairOfT.get(t.id); const s = p && sById.get(p.s); return [dmy(t.date), t.voucher, t.type, (t.parties || []).join('; '), t.amount > 0 ? rupees(t.amount) : '', t.amount < 0 ? rupees(-t.amount) : '', (t.instruments || []).join(', '), dmy(t.bankersDate), p ? `Matched (${p.how})` : (t.amount > 0 ? 'Receipt not in the bank yet' : 'Payment not in the bank yet'), s ? `Statement ${dmy(s.date)} row ${s.row}` : '', t.narration]; })],
  [11, 14, 14, 30, 14, 14, 16, 14, 26, 24, 60]);
  add('Matched', [['How', 'Statement date', 'Description', 'Amount', 'Tally date', 'Tally voucher', 'Days apart'],
    ...result.pairs.map((p) => { const s = sById.get(p.s); const t = tById.get(p.t); return [p.how, dmy(s.date), s.description, rupees(s.amount), dmy(t.date), vch(t), p.gap]; })],
  [16, 13, 60, 14, 12, 20, 10]);
  book.Props = { Title: `Bank reconciliation${bank ? ` - ${bank}` : ''} ${dmy(result.from)} to ${dmy(result.to)}` };
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
}

module.exports = { reconcile, balances, periodDays, recoWorkbook, MATCH_WINDOW_DAYS };
