'use strict';
// Settings › Fix receipts posted before 0.10.3. Receipts this app posted to a ledger that is itself a bank ledger in
// Tally went in as e-Fund Transfer (or another set type), with payment favouring, transfer mode and bank party blank.
// Tally keeps them out of its own bank reconciliation until each is opened and saved, when it makes the bank line an
// Inter Bank Transfer by NEFT with that ledger as payment favouring and bank party (karty, 14 Dec 2026).
// This finds those receipts on one date and, after the person ticks them and confirms, puts the bank details right in
// place, one voucher per request, keeping the date, number, ledgers, amount, narration and instrument date as Tally has
// them. Nothing else is changed, and hand-entered receipts (which Tally already saved that way) are never offered.
const Tally = require('./tally.cjs');
const Post = require('./post.cjs');

const { kids, val, ledgerKey, tallyToIso } = Tally;
const paiseOf = (text) => Math.round(Math.abs(Number(String(text || '0').replace(/,/g, '')) || 0) * 100);

// One voucher read from Tally: is it a receipt of this setup that still lacks the bank details Tally adds on save?
function inspect(node, v, cfg, vt) {
  if (ledgerKey(v.type) !== ledgerKey(vt)) return null;
  if (v.cancelled || v.optional) return null;
  const lines = [...kids(node, 'ALLLEDGERENTRIES.LIST'), ...kids(node, 'LEDGERENTRIES.LIST')].filter((e) => val(e, 'LEDGERNAME'));
  const bankLines = lines.filter((e) => ledgerKey(val(e, 'LEDGERNAME')) === ledgerKey(cfg.bankLedger));
  // The ledger the receipt went to: the one in Settings, or (second bank) any ledger listed with this bank under Post
  // as Inter Bank Transfer, as each line there can go to its own ledger.
  // With the second bank's own tick on, a receipt to any ledger counts: Tally makes each one an Inter Bank Transfer.
  const targets = cfg.anyLedger ? lines.map((e) => val(e, 'LEDGERNAME')).filter((n) => ledgerKey(n) !== ledgerKey(cfg.bankLedger)) : (cfg.targetLedgers || [cfg.targetLedger]);
  const targetName = targets.find((t) => lines.some((e) => ledgerKey(val(e, 'LEDGERNAME')) === ledgerKey(t)));
  if (!bankLines.length || !targetName) return null;
  const targetLines = lines.filter((e) => ledgerKey(val(e, 'LEDGERNAME')) === ledgerKey(targetName));
  const allocs = bankLines.flatMap((e) => kids(e, 'BANKALLOCATIONS.LIST'));
  const a = allocs[0];
  // A receipt to any ledger counts only when this app posted it (its bank line carries the app's own "brc-" name):
  // receipts entered by hand to a party ledger are left alone (0.18.0, now that every bank has a ledger per line).
  if (cfg.anyLedger && !/^brc-/i.test(a ? val(a, 'NAME') : '')) return null;
  const now = {
    transactionType: a ? val(a, 'TRANSACTIONTYPE') : '', transferMode: a ? val(a, 'TRANSFERMODE') : '',
    favouring: a ? val(a, 'PAYMENTFAVOURING') : '', bankParty: a ? val(a, 'BANKPARTYNAME') : ''
  };
  const done = ledgerKey(now.transactionType) === ledgerKey(Post.INTER_BANK.type)
    && ledgerKey(now.bankParty) === ledgerKey(targetName) && ledgerKey(now.favouring) === ledgerKey(targetName);
  const amount = paiseOf(val(bankLines[0], 'AMOUNT'));
  if (done) return { number: v.number, date: v.date, amount, right: true };
  const base = {
    number: v.number, date: v.date, amount, narration: v.narration, now, targetLedger: targetName,
    transferMode: cfg.perEntry ? Post.transferModeFor(v.narration) : Post.INTER_BANK.mode,
    instrumentDate: (a && tallyToIso(val(a, 'INSTRUMENTDATE'))) || v.date, allocationName: a ? val(a, 'NAME') : ''
  };
  // Only the plain shape this app posts is put right: one bank line, one line to the other ledger, one bank detail,
  // the same amount on both sides. Anything else is listed for re-saving by hand.
  let why = '';
  if (!v.number) why = 'it has no voucher number for Tally to find it by';
  else if (lines.length !== 2 || bankLines.length !== 1 || targetLines.length !== 1) why = 'it has more ledger lines than this app posts';
  else if (allocs.length > 1) why = 'its bank line has more than one set of bank details';
  else if (paiseOf(val(targetLines[0], 'AMOUNT')) !== amount || !amount) why = 'its two amounts differ';
  const bills = kids(targetLines[0], 'BILLALLOCATIONS.LIST');
  // One On Account bill for the whole amount (as this app posts to a ledger kept bill by bill) is kept as it is.
  const onAccount = bills.length === 1 && /^on account$/i.test(val(bills[0], 'BILLTYPE')) && paiseOf(val(bills[0], 'AMOUNT')) === amount;
  if (!why && bills.length && !onAccount) why = 'its ledger line has bill details other than one On Account amount';
  return why ? { ...base, fixable: false, why } : { ...base, billWise: onAccount, fixable: true };
}

// Read only, one date: the receipts on that date that can be put right, and those to re-save by hand.
async function plan(settings, bank, day, { tally = Tally.ask } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || ''))) throw new Error('Pick the date the receipts carry in Tally first.');
  const cfg = Post.importSettings(settings, bank);
  const missing = Post.missingSettings(cfg);
  if (missing.length) throw new Error(`Fill in Settings first: ${missing.join(', ')}.`);
  const { s, company, bankL, targetL, vt, ledgers } = await Post.tallySetup(settings, cfg, { tally });
  const targetLedgers = [];
  const ticked = await Post.postsInterBank(s, bankL, targetL, { tally });
  if (ticked) targetLedgers.push(targetL.name);
  if (cfg.perEntry) {
    // Second bank: every other ledger listed with this bank account, as Tally has it.
    const byKey = new Map((ledgers || []).map((l) => [ledgerKey(l.name), l.name]));
    for (const pr of s.interBankPairs || []) {
      const name = byKey.get(ledgerKey(pr.ledger));
      if (ledgerKey(pr.bank) === ledgerKey(bankL.name) && name && !targetLedgers.some((t) => ledgerKey(t) === ledgerKey(name))) targetLedgers.push(name);
    }
  }
  if (!targetLedgers.length) {
    throw new Error(`"${bankL.name}" with "${targetL.name}" is not in Settings › Post as Inter Bank Transfer, and "${targetL.name}" is not under a bank group in Tally. Tick Post as Inter Bank Transfer under this bank in Settings, or add the pair, first.`);
  }
  const got = await Tally.fetchFullVouchers(s, day, { tally });
  const anyLedger = !!(cfg.perEntry && ticked);
  const setup = { bankLedger: bankL.name, targetLedger: targetL.name, targetLedgers, anyLedger, perEntry: !!cfg.perEntry };
  const found = got.all.filter(({ v }) => !v.date || v.date === day)
    .map(({ v, node }) => inspect(node, { ...v, date: v.date || day }, setup, vt.name)).filter(Boolean);
  return {
    day, bank, company, voucherType: vt.name, bankLedger: bankL.name, targetLedger: targetL.name, targetLedgers, anyLedger, method: got.method,
    fixable: found.filter((r) => !r.right && r.fixable), byHand: found.filter((r) => !r.right && !r.fixable),
    right: found.filter((r) => r.right).map(({ number, amount }) => ({ number, amount }))
  };
}

// The voucher as it should be after Tally's save, built from what Tally has for it now.
function fixedVoucher(p, r) {
  return {
    alter: true, voucherType: p.voucherType, number: r.number, date: r.date, amount: r.amount, narration: r.narration,
    bankLedger: p.bankLedger, targetLedger: r.targetLedger || p.targetLedger, instrumentDate: r.instrumentDate,
    allocationName: r.allocationName || undefined, key: `${r.date}|${r.number}`,
    transactionType: Post.INTER_BANK.type, transferMode: r.transferMode || Post.INTER_BANK.mode, bankParty: r.targetLedger || p.targetLedger,
    billWise: !!r.billWise
  };
}

// Puts right the ticked ones (by voucher number), one per request, then reads the date back to check each one.
async function run(settings, planned, numbers, { tally = Tally.ask, alter = Tally.alterXml, onProgress = () => {} } = {}) {
  const want = new Set((numbers || []).map((n) => String(n)));
  const chosen = planned.fixable.filter((r) => want.has(String(r.number)));
  const s = { ...Tally.cleanSettings(settings), company: planned.company };
  const results = [];
  for (const [i, r] of chosen.entries()) {
    onProgress({ done: i, total: chosen.length });
    let res;
    try { res = await alter(s, Post.importEnvelope([fixedVoucher(planned, r)], planned.company)); }
    catch (e) { results.push({ number: r.number, amount: r.amount, ok: false, message: e.message }); break; }
    if (res.altered !== 1 || res.errors) {
      results.push({ number: r.number, amount: r.amount, ok: false, message: res.messages.join(' ') || `Tally changed ${res.altered} voucher(s)${res.created ? ` and created ${res.created}` : ''} and reported ${res.errors} error(s).` });
      break;
    }
    results.push({ number: r.number, amount: r.amount, ok: true });
  }
  onProgress({ done: chosen.length, total: chosen.length });
  // Read back (one date): each one put right should now carry Tally's own bank details and still have its amount.
  let after = null; let readError = '';
  try { after = await plan(settings, planned.bank, planned.day, { tally }); } catch (e) { readError = e.message; }
  for (const r of results.filter((x) => x.ok)) {
    if (!after) { r.checked = false; continue; }
    r.checked = after.right.some((x) => String(x.number) === String(r.number) && x.amount === r.amount);
  }
  return { results, notTried: chosen.length - results.length, readError, remaining: after ? after.fixable.length + after.byHand.length : null };
}

module.exports = { inspect, plan, fixedVoucher, run };
