'use strict';
// Posting receipts into Tally, the way they are entered by hand: Vouchers › F6 Receipt › the pasted voucher type,
// next serial number, date = the date being entered, bank ledger (Dr) and the pasted ledger, usually Suspense (Cr),
// amount, bank allocation (transaction type, instrument date = statement date; instrument number and bank name blank),
// narration = statement description, plus the credited amount unless that is switched off. No name on receipt.
const crypto = require('node:crypto');
const Tally = require('./tally.cjs');
const { matchCredits, tallyUtr } = require('./match.cjs');

const TRANSACTION_TYPES = ['e-Fund Transfer', 'Others', 'Cheque', 'Cheque/DD', 'Inter Bank Transfer', 'Same Bank Transfer', 'Electronic Cheque', 'Electronic DD/PO', 'ATM', 'Card', 'Cash'];

const xmlEscape = (v) => String(v == null ? '' : v)
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const rupees = (p) => (Math.round(p) / 100).toFixed(2);
const indian = (p) => (Math.round(p) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const tallyDate = (iso) => iso.replace(/-/g, '');
const shiftDay = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const LOOK_BACK_DAYS = 7;

// A statement line's identity, so a line once posted is never posted again, even if Tally's read-back misses it.
function creditKey(c) {
  return crypto.createHash('sha256').update(JSON.stringify([c.date, c.row, c.utr, c.amount, c.description])).digest('hex').slice(0, 24);
}

// Next serial after the last one used: the last run of digits goes up by one and keeps its width and any prefix or
// suffix ("RCT/0042" -> "RCT/0043", "99" -> "100"). With no digits at all, the next number is left to Tally.
function nextSerial(last) {
  const text = String(last || '').trim();
  const m = /^(.*?)(\d+)(\D*)$/.exec(text);
  if (!m) return '';
  const n = String(BigInt(m[2]) + 1n).padStart(m[2].length, '0');
  return `${m[1]}${n}${m[3]}`;
}
const serialParts = (v) => { const m = /^(.*?)(\d+)(\D*)$/.exec(String(v || '').trim()); return m ? { pattern: `${m[1]}#${m[3]}`.toUpperCase(), n: BigInt(m[2]) } : null; };
// The last serial to follow: the highest of the pasted one and the voucher numbers Tally shows for this voucher type.
// Numbers in another pattern than the pasted one are left aside; with nothing pasted, Tally's highest number is used.
function latestSerial(pasted, tallyNumbers) {
  const base = serialParts(pasted);
  let best = base ? String(pasted).trim() : ''; let bestN = base ? base.n : -1n;
  for (const no of tallyNumbers) {
    const p = serialParts(no);
    if (!p || (base && p.pattern !== base.pattern)) continue;
    if (p.n > bestN) { best = String(no).trim(); bestN = p.n; }
  }
  return best;
}
// "Automatic" numbering: Tally gives the number itself, so none is sent.
const tallyNumbers = (numbering) => /^\s*automatic\s*$/i.test(String(numbering || '')) || /^\s*none\s*$/i.test(String(numbering || ''));
// The last entry by serial number: the voucher of this type in the bank ledger with the highest serial number, on the
// date being entered or, if that day has none, on the latest of the days before it (one date per request to Tally, at
// most LOOK_BACK_DAYS back). Serials in the pasted last serial's pattern are preferred; otherwise any pattern counts.
async function lastEntry(settings, bankLedger, voucherType, date, firstDay, { tally = Tally.ask, pasted = '' } = {}) {
  const ofType = (rs) => rs.filter((r) => r.voucher && Tally.ledgerKey(r.type) === Tally.ledgerKey(voucherType));
  let found = ofType(firstDay || []); let day = date;
  for (let back = 1; !found.length && back <= LOOK_BACK_DAYS; back += 1) {
    day = shiftDay(date, -back);
    found = ofType((await Tally.fetchReceipts(settings, bankLedger, [day], { tally })).receipts);
  }
  const numbers = found.map((r) => r.voucher);
  if (!found.length) return { found: false, numbers, day: '', voucherType, bankLedger, from: shiftDay(date, -LOOK_BACK_DAYS), to: date, pasted: String(pasted || '').trim() };
  const base = serialParts(pasted);
  const pool = base && found.some((r) => (serialParts(r.voucher) || {}).pattern === base.pattern) ? found.filter((r) => (serialParts(r.voucher) || {}).pattern === base.pattern) : found;
  const rank = (r) => { const q = serialParts(r.voucher); return q ? q.n : -1n; };
  const best = pool.reduce((a, r) => (rank(r) > rank(a) ? r : a), pool[0]);
  const top = rank(best);
  return { found: true, numbers, day, voucherType, bankLedger, receipt: best, count: found.length,
    same: pool.filter((r) => rank(r) === top).length, pasted: String(pasted || '').trim() };
}
// What the page shows of it.
function publicLast(last) {
  if (!last) return null;
  const out = { found: last.found, day: last.day, voucherType: last.voucherType, bankLedger: last.bankLedger, from: last.from, to: last.to, pasted: last.pasted || '' };
  if (last.found) {
    const r = last.receipt;
    Object.assign(out, { voucher: r.voucher, date: r.date, amount: r.amount, parties: r.parties || [], narration: r.narration || '',
      utr: tallyUtr(r) || '', instruments: (r.instruments || []).filter(Boolean).slice(0, 3), count: last.count, same: last.same });
    const p = serialParts(last.pasted); const q = serialParts(r.voucher);
    out.settingsAhead = !!(p && q && p.pattern === q.pattern && p.n > q.n);
    out.otherForm = !!(p && (!q || p.pattern !== q.pattern));
  }
  return out;
}
function serials(last, count) {
  const out = []; let cur = last;
  for (let i = 0; i < count; i += 1) { cur = nextSerial(cur); out.push(cur); }
  return out;
}

function narrationFor(credit, withAmount) {
  const text = String(credit.description || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return withAmount ? `${text} Rs. ${indian(credit.amount)}` : text;
}

function importSettings(settings, bank) {
  const p = bank === 'other' ? 'other' : 'sbi';
  return {
    bankLedger: bank === 'other' ? settings.otherLedger : settings.sbiLedger,
    voucherType: settings[`${p}VoucherType`], lastSerial: settings[`${p}LastSerial`],
    targetLedger: settings[`${p}TargetLedger`], transactionType: settings[`${p}TransactionType`],
    typeRules: Tally.cleanRules(settings[`${p}TypeRules`]),
    narrationAmount: settings.narrationAmount !== false
  };
}
function missingSettings(cfg) {
  const out = [];
  if (!cfg.bankLedger) out.push('the Tally bank ledger');
  if (!cfg.voucherType) out.push('the voucher type');
  if (!cfg.targetLedger) out.push('the ledger the entries go to');
  return out;
}

// Pure: the vouchers that would be posted for these credits.
function buildVouchers(credits, date, cfg) {
  const numbers = cfg.autoNumber ? [] : serials(cfg.lastSerial, credits.length);
  return credits.map((c, i) => ({
    key: creditKey(c), date, voucherType: cfg.voucherType, number: numbers[i] || '',
    bankLedger: cfg.bankLedger, targetLedger: cfg.targetLedger, amount: c.amount,
    ...((t) => ({ transactionType: t.type, typeRule: t.rule }))(Tally.typeFor(c, cfg.typeRules, cfg.transactionType)), instrumentDate: c.date, narration: narrationFor(c, cfg.narrationAmount),
    utr: c.utr, description: c.description, row: c.row
  }));
}

function voucherXml(v) {
  const amt = rupees(v.amount);
  const d = tallyDate(v.date);
  return `<VOUCHER VCHTYPE="${xmlEscape(v.voucherType)}" ACTION="Create" OBJVIEW="Accounting Voucher View">`
    + `<DATE>${d}</DATE><EFFECTIVEDATE>${d}</EFFECTIVEDATE>`
    + `<VOUCHERTYPENAME>${xmlEscape(v.voucherType)}</VOUCHERTYPENAME>`
    + (v.number ? `<VOUCHERNUMBER>${xmlEscape(v.number)}</VOUCHERNUMBER>` : '')
    + `<PARTYLEDGERNAME>${xmlEscape(v.targetLedger)}</PARTYLEDGERNAME>`
    + `<NARRATION>${xmlEscape(v.narration)}</NARRATION>`
    + '<PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW><ISINVOICE>No</ISINVOICE>'
    + '<ALLLEDGERENTRIES.LIST>'
    + `<LEDGERNAME>${xmlEscape(v.targetLedger)}</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><ISPARTYLEDGER>Yes</ISPARTYLEDGER><AMOUNT>${amt}</AMOUNT>`
    + '</ALLLEDGERENTRIES.LIST>'
    + '<ALLLEDGERENTRIES.LIST>'
    + `<LEDGERNAME>${xmlEscape(v.bankLedger)}</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-${amt}</AMOUNT>`
    + '<BANKALLOCATIONS.LIST>'
    + `<DATE>${d}</DATE><INSTRUMENTDATE>${tallyDate(v.instrumentDate)}</INSTRUMENTDATE>`
    + `<TRANSACTIONTYPE>${xmlEscape(v.transactionType)}</TRANSACTIONTYPE><INSTRUMENTNUMBER></INSTRUMENTNUMBER><BANKNAME></BANKNAME>`
    + `<AMOUNT>-${amt}</AMOUNT>`
    + '</BANKALLOCATIONS.LIST>'
    + '</ALLLEDGERENTRIES.LIST>'
    + '</VOUCHER>';
}
function importEnvelope(vouchers, company) {
  return '<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>'
    + `<REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES>${company ? `<SVCURRENTCOMPANY>${xmlEscape(company)}</SVCURRENTCOMPANY>` : ''}</STATICVARIABLES></REQUESTDESC>`
    + '<REQUESTDATA>'
    + vouchers.map((v) => `<TALLYMESSAGE xmlns:UDF="TallyUDF">${voucherXml(v)}</TALLYMESSAGE>`).join('')
    + '</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>';
}

// Before anything is posted: read Tally afresh, so only lines still not in Tally (and never posted before) are offered,
// and check that the voucher type and both ledgers exist in Tally exactly as typed.
async function plan(settings, bank, date, statementCredits, postedKeys = {}, { tally = Tally.ask } = {}) {
  const cfg = importSettings(settings, bank);
  const missing = missingSettings(cfg);
  if (missing.length) throw new Error(`Fill in Settings first: ${missing.join(', ')}.`);
  // Which company will receive the vouchers: the one in Settings if it is open, else the only one open in Tally.
  const open = Tally.readCompanies(await tally(Tally.cleanSettings(settings), Tally.companiesRequest()));
  const wantCo = Tally.cleanSettings(settings).company;
  let company = '';
  if (wantCo) {
    company = open.find((c) => Tally.ledgerKey(c) === Tally.ledgerKey(wantCo)) || '';
    if (!company) throw new Error(`The company "${wantCo}" in Settings is not open in Tally${open.length ? ` (open: ${open.join(', ')})` : ''}.`);
  } else if (open.length === 1) company = open[0];
  else if (!open.length) throw new Error('Tally has no company open.');
  else throw new Error(`Tally has ${open.length} companies open (${open.join(', ')}). Pick the one to post into in Settings › Company.`);
  const s = { ...Tally.cleanSettings(settings), company };

  const ledgers = Tally.readLedgers(await tally(s, Tally.ledgersRequest(s.company)));
  const find = (name) => ledgers.find((l) => Tally.ledgerKey(l.name) === Tally.ledgerKey(name));
  const bankL = find(cfg.bankLedger); const targetL = find(cfg.targetLedger);
  if (!bankL) throw new Error(`Tally has no ledger called "${cfg.bankLedger}".`);
  if (!targetL) throw new Error(`Tally has no ledger called "${cfg.targetLedger}" (the ledger the entries go to).`);
  const types = Tally.readVoucherTypes(await tally(s, Tally.voucherTypesRequest(s.company)));
  const vt = types.find((t) => Tally.ledgerKey(t.name) === Tally.ledgerKey(cfg.voucherType));
  if (!vt) throw new Error(`Tally has no voucher type called "${cfg.voucherType}".`);
  if (vt.parent && !/receipt/i.test(vt.parent) && !/receipt/i.test(vt.name)) throw new Error(`The voucher type "${vt.name}" is not a Receipt type in Tally (it is under "${vt.parent}").`);

  // Always one date per request to Tally: a wide range can be hundreds of vouchers.
  const credits = statementCredits.filter((c) => c.date === date);
  const fetched = await Tally.fetchReceipts(s, bankL.name, [date], { tally });
  const fresh = matchCredits(credits, fetched.receipts);
  // "To check" lines are offered too, unticked: posted only if ticked after checking them against the statement.
  const offered = [...fresh.notEntered, ...fresh.toCheck];
  const already = offered.filter((c) => postedKeys[creditKey(c)]);
  const toPost = offered.filter((c) => !postedKeys[creditKey(c)]);

  // Serial numbers: Tally numbers the voucher itself when the voucher type is set to Automatic. Otherwise the next
  // number follows the highest of the pasted last serial and this voucher type's numbers in the bank ledger, read
  // from Tally for the date being entered, or, if there are none that day, for the days before it, one day at a time
  // (at most 7 days back). The last entry by serial number is shown in the preview either way.
  const autoNumber = tallyNumbers(vt.numbering);
  const last = await lastEntry(s, bankL.name, vt.name, date, fetched.receipts, { tally, pasted: cfg.lastSerial });
  let lastSerial = cfg.lastSerial; let serialFrom = 'Settings'; let serialDate = '';
  if (!autoNumber && toPost.length) {
    const found = latestSerial(cfg.lastSerial, last.numbers);
    if (found && found !== String(cfg.lastSerial || '').trim()) { lastSerial = found; serialFrom = 'Tally'; serialDate = last.day; }
    if (!nextSerial(lastSerial)) throw new Error(`Tally has no "${vt.name}" voucher in ${bankL.name} on ${date} or the ${LOOK_BACK_DAYS} days before it to follow, so paste the last serial number used in Settings (it must end in digits).`);
  }
  const untyped = toPost.filter((c) => !Tally.typeFor(c, cfg.typeRules, cfg.transactionType).type).length;
  if (untyped) throw new Error(`${untyped} line(s) have no transaction type. Set a default transaction type in Settings, or set one for those lines with the search on the page.`);
  const vouchers = buildVouchers(toPost, date, { ...cfg, lastSerial, autoNumber, bankLedger: bankL.name, targetLedger: targetL.name, voucherType: vt.name })
    .map((v, i) => (toPost[i].status === 'hold' ? { ...v, hold: true, reason: toPost[i].reason } : v));
  return {
    date, bank, company, voucherType: vt.name, bankLedger: bankL.name, targetLedger: targetL.name,
    transactionType: cfg.transactionType, lastSerial, autoNumber, numbering: vt.numbering || '', serialFrom, serialDate, narrationAmount: cfg.narrationAmount, lastEntry: publicLast(last),
    vouchers, held: fresh.toCheck.filter((c) => !postedKeys[creditKey(c)]).length, cleared: fresh.entered.length, postedBefore: already.length, result: fresh
  };
}

// Posts one voucher per request, in serial order, and stops at the first one Tally refuses, so numbering stays in order.
async function post(settings, planned, keys, { send = Tally.postXml, onProgress = () => {} } = {}) {
  const s = Tally.cleanSettings(settings);
  const chosen = planned.vouchers.filter((v) => keys.includes(v.key));
  // Re-number the chosen ones so serials stay continuous when some lines were left out.
  if (!planned.autoNumber) {
    const numbers = serials(planned.lastSerial, chosen.length);
    chosen.forEach((v, i) => { v.number = numbers[i]; });
  }
  const done = []; let failed = null;
  for (const [i, v] of chosen.entries()) {
    onProgress({ done: i, total: chosen.length, posted: done.length });
    let r;
    try { r = await send(s, importEnvelope([v], planned.company || s.company)); } catch (error) { failed = { voucher: v, message: error.message }; break; }
    if (r.created !== 1 || r.errors) { failed = { voucher: v, message: r.messages.join(' ') || `Tally created ${r.created} voucher(s) and reported ${r.errors} error(s).` }; break; }
    done.push({ ...v, postedAt: new Date().toISOString() });
  }
  onProgress({ done: done.length + (failed ? 1 : 0), total: chosen.length, posted: done.length });
  return { done, failed, notTried: chosen.length - done.length - (failed ? 1 : 0) };
}

// After posting: which posted vouchers Tally now shows on the date (by voucher number, or by amount and narration when
// Tally numbered them itself).
function landed(done, receipts) {
  const used = new Set();
  return done.map((v) => {
    const i = receipts.findIndex((r, j) => !used.has(j) && r.amount === v.amount
      && (v.number ? Tally.ledgerKey(r.voucher) === Tally.ledgerKey(v.number) : Tally.ledgerKey(r.narration) === Tally.ledgerKey(v.narration)));
    if (i >= 0) used.add(i);
    const r = i >= 0 ? receipts[i] : null;
    return { key: v.key, number: v.number, amount: v.amount, utr: v.utr, narration: v.narration, hold: !!v.hold, landed: !!r, tallyVoucher: r ? r.voucher : '', tallyType: r ? r.type : '' };
  });
}

module.exports = { lastEntry, publicLast, landed, TRANSACTION_TYPES, LOOK_BACK_DAYS, creditKey, nextSerial, serials, latestSerial, tallyNumbers, narrationFor, importSettings, missingSettings, buildVouchers, voucherXml, importEnvelope, plan, post };
