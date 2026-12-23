'use strict';
// Posting receipts into Tally, the way they are entered by hand: Vouchers › F6 Receipt › the pasted voucher type,
// next serial number, date = the date being entered, bank ledger (Dr) and the pasted ledger, usually Suspense (Cr),
// amount, bank allocation (transaction type, instrument date = statement date; instrument number and bank name blank),
// narration = statement description, plus the credited amount unless that is switched off. No name on receipt.
const crypto = require('node:crypto');
const Tally = require('./tally.cjs');
const { matchCredits, tallyUtr } = require('./match.cjs');

const TRANSACTION_TYPES = ['e-Fund Transfer', 'Others', 'Cheque', 'Cheque/DD', 'Inter Bank Transfer', 'Same Bank Transfer', 'Electronic Cheque', 'Electronic DD/PO', 'ATM', 'Card', 'Cash'];

// What Tally fills in on save when both ledgers of the receipt are bank ledgers.
const INTER_BANK = { type: 'Inter Bank Transfer', mode: 'NEFT' };
// The transfer mode Tally shows for an Inter Bank Transfer: RTGS when the statement line says so, else NEFT (karty,
// 16 Dec 2026).
const transferModeFor = (text) => (/(^|[^A-Z])RTGS([^A-Z]|$)/i.test(String(text || '')) ? 'RTGS' : 'NEFT');

const xmlEscape = (v) => String(v == null ? '' : v)
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const rupees = (p) => (Math.round(p) / 100).toFixed(2);
const indian = (p) => (Math.round(p) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const tallyDate = (iso) => iso.replace(/-/g, '');
const shiftDay = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const LOOK_BACK_DAYS = 31;
// The last number is the highest among every receipt of the type on the last SURE_DAYS dates (one date per request),
// not only on the latest date: 0.17.4 asked Tally for the whole financial year at once instead, and Tally crashed on it
// (karty, 17 Dec 2026).
const SURE_DAYS = 5;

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
// The last entry by serial number, taken from the voucher type (as Tally's Display > Statistics lists it), not from
// the bank ledger: every voucher of that type counts, whichever ledgers it uses. Tally is read one date per request:
// from today (or the date being entered, if later) back, day by day, to the latest date that has a voucher of the type
// (at most LOOK_BACK_DAYS back), and the date being entered too, in case it was entered after a later date.
// The highest number in the form most of the latest date's vouchers share is the last one.
async function lastEntry(settings, voucherType, date, { tally = Tally.ask, pasted = '', today = '' } = {}) {
  const start = today && today > date ? today : date;
  const read = []; const found = []; let day = '';
  for (let back = 0; back <= LOOK_BACK_DAYS; back += 1) {
    const d = shiftDay(start, -back);
    read.push(d);
    const got = await Tally.fetchTypeVouchers(settings, voucherType, d, { tally });
    if (got.length) { found.push(...got); if (!day) day = d; }
    // Keep reading the last few dates even after one has receipts: a receipt entered by hand on an earlier date can
    // carry a higher number (karty, 16 Dec 2026). Then stop at the first date with receipts.
    if (day && back >= SURE_DAYS - 1) break;
  }
  if (day && date < day && !read.includes(date)) { read.push(date); found.push(...(await Tally.fetchTypeVouchers(settings, voucherType, date, { tally }))); }
  const base = { voucherType, from: shiftDay(start, -LOOK_BACK_DAYS), to: start, pasted: String(pasted || '').trim(), numbers: found.map((r) => r.voucher), daysRead: read.length };
  if (!found.length) return { found: false, day: '', ...base };
  const counts = new Map();
  for (const r of found.filter((x) => x.date === day)) { const q = serialParts(r.voucher); if (q) counts.set(q.pattern, (counts.get(q.pattern) || 0) + 1); }
  const pattern = [...counts.entries()].sort((x, y) => y[1] - x[1])[0];
  const pool = pattern ? found.filter((r) => (serialParts(r.voucher) || {}).pattern === pattern[0]) : found;
  const rank = (r) => { const q = serialParts(r.voucher); return q ? q.n : -1n; };
  const best = pool.reduce((x, r) => (rank(r) > rank(x) ? r : x), pool[0]);
  const top = rank(best);
  return { found: true, day, ...base, receipt: best, count: found.length, same: pool.filter((r) => rank(r) === top).length,
    otherForms: found.length - pool.length };
}
// What the page shows of it.
function publicLast(last) {
  if (!last) return null;
  const out = { found: last.found, day: last.day, voucherType: last.voucherType, from: last.from, to: last.to, pasted: last.pasted || '' };
  if (last.found) {
    const r = last.receipt;
    Object.assign(out, { voucher: r.voucher, date: r.date, amount: r.amount, parties: r.parties || [], narration: r.narration || '',
      utr: tallyUtr(r) || '', cancelled: !!r.cancelled, count: last.count, same: last.same, otherForms: last.otherForms || 0 });
    out.settingsDiffer = !!(out.pasted && out.pasted.toUpperCase() !== String(r.voucher).trim().toUpperCase());
  }
  return out;
}
function serials(last, count) {
  const out = []; let cur = last;
  for (let i = 0; i < count; i += 1) { cur = nextSerial(cur); out.push(cur); }
  return out;
}

// The statement description, then the reference / cheque number when a search rule asks for it (and the description
// does not already carry it), then the amount unless switched off.
function narrationFor(credit, withAmount, withRef = false, withBranch = false) {
  const clean = (v) => String(v || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  let text = clean(credit.description);
  const ref = clean(credit.ref);
  if (withRef && ref && !text.toUpperCase().includes(ref.toUpperCase())) text = `${text} Ref No. ${ref}`.trim();
  const branch = clean(credit.branch);
  if (withBranch && branch && !text.toUpperCase().includes(`BRANCH ${branch.toUpperCase()}`)) text = `${text} Branch ${branch}`.trim();
  return withAmount ? `${text} Rs. ${indian(credit.amount)}` : text;
}

function importSettings(settings, bank) {
  const p = String(bank || '');
  return {
    bankLedger: settings[`${p}Ledger`], voucherType: settings[`${p}VoucherType`], lastSerial: settings[`${p}LastSerial`],
    targetLedger: settings[`${p}TargetLedger`], transactionType: settings[`${p}TransactionType`],
    typeRules: Tally.cleanRules(settings[`${p}TypeRules`]),
    refRules: Tally.cleanRefRules(settings[`${p}RefRules`]),
    branchRules: Tally.cleanRefRules(settings[`${p}BranchRules`]),
    skipWords: Tally.cleanSkipWords(settings[`${p}SkipWords`]),
    // Every bank's receipts can go to a ledger picked per entry or by search (karty, 16 Dec 2026 for the second bank,
    // 19 Dec 2026 for every bank account); any other line goes to the default ledger in Settings.
    perEntry: true,
    ledgerRules: Tally.cleanLedgerRules(settings[`${p}LedgerRules`]),
    narrationAmount: settings[`${p}NarrationAmount`] !== false && !(settings[`${p}NarrationAmount`] === undefined && settings.narrationAmount === false)
  };
}
function missingSettings(cfg) {
  const out = [];
  if (!cfg.bankLedger) out.push('the Tally bank ledger');
  if (!cfg.voucherType) out.push('the voucher type');
  if (!cfg.targetLedger) out.push('the ledger the entries go to');
  return out;
}

// Ledgers picked per entry in the posting preview (other bank only): { [statement line key]: ledger name }.
// The transaction type picked for one line in the posting preview: kept only when it is one of Tally's types.
function cleanTypePicks(picks) {
  const out = {};
  if (!picks || typeof picks !== 'object') return out;
  for (const [k, v] of Object.entries(picks)) if (/^[0-9a-f]{24}$/.test(k) && TRANSACTION_TYPES.includes(v)) out[k] = v;
  return out;
}
function cleanPicks(picks) {
  const out = {};
  if (!picks || typeof picks !== 'object') return out;
  for (const [k, v] of Object.entries(picks)) {
    const ledger = String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (/^[0-9a-f]{24}$/.test(k) && ledger) out[k] = ledger;
  }
  return out;
}
// The ledger a line is credited to: picked on the line, else the newest search rule that finds it, else Settings.
// Without per-entry ledgers (SBI), always Settings.
function ledgerFor(c, key, cfg) {
  const fallback = (() => {
    if (!cfg.perEntry) return { ledger: cfg.targetLedger, from: 'default', rule: '' };
    const r = Tally.ledgerRuleFor(c, cfg.ledgerRules);
    return r ? { ledger: r.ledger, from: 'search', rule: r.match } : { ledger: cfg.targetLedger, from: 'default', rule: '' };
  })();
  const pick = cfg.perEntry && cfg.picks ? cfg.picks[key] : '';
  const now = pick ? { ledger: pick, from: 'pick', rule: '' } : fallback;
  return { targetLedger: now.ledger, ledgerFrom: now.from, ledgerRule: now.rule, fallbackLedger: fallback.ledger, fallbackFrom: fallback.from, fallbackRule: fallback.rule };
}

// Pure: the vouchers that would be posted for these credits.
function buildVouchers(credits, date, cfg) {
  const numbers = cfg.autoNumber ? [] : serials(cfg.lastSerial, credits.length);
  return credits.map((c, i) => ({
    key: creditKey(c), date, voucherType: cfg.voucherType, number: numbers[i] || '',
    bankLedger: cfg.bankLedger, amount: c.amount, ...ledgerFor(c, creditKey(c), cfg),
    ...((t) => ({ transactionType: t.type, typeRule: t.rule, ownType: t.type, ownTypeRule: t.rule }))(Tally.typeFor(c, cfg.typeRules, cfg.transactionType)), instrumentDate: c.date, narration: narrationFor(c, cfg.narrationAmount, !!Tally.refRuleFor(c, cfg.refRules), !!Tally.branchRuleFor(c, cfg.branchRules)),
    otherNarration: narrationFor(c, !cfg.narrationAmount, !!Tally.refRuleFor(c, cfg.refRules), !!Tally.branchRuleFor(c, cfg.branchRules)), refRule: Tally.refRuleFor(c, cfg.refRules),
    branchRule: Tally.branchRuleFor(c, cfg.branchRules),
    utr: c.utr, description: c.description, row: c.row
  }));
}

// A name for the bank line that no other line has: the date, the statement line and a random part.
function allocationName(v) {
  const hash = require('node:crypto').createHash('sha1').update(String(v.key || '')).digest('hex').slice(0, 8);
  return `brc-${tallyDate(v.date)}-${hash}-${require('node:crypto').randomUUID().slice(0, 8)}`;
}
function voucherXml(v) {
  const amt = rupees(v.amount);
  const d = tallyDate(v.date);
  // An existing voucher is changed in place: Tally finds it by its date, voucher type and number.
  const open = v.alter
    ? `<VOUCHER DATE="${d}" TAGNAME="Voucher Number" TAGVALUE="${xmlEscape(v.number)}" VCHTYPE="${xmlEscape(v.voucherType)}" ACTION="Alter" OBJVIEW="Accounting Voucher View">`
    : `<VOUCHER VCHTYPE="${xmlEscape(v.voucherType)}" ACTION="Create" OBJVIEW="Accounting Voucher View">`;
  return open
    + `<DATE>${d}</DATE><EFFECTIVEDATE>${d}</EFFECTIVEDATE>`
    + `<VOUCHERTYPENAME>${xmlEscape(v.voucherType)}</VOUCHERTYPENAME>`
    + (v.number ? `<VOUCHERNUMBER>${xmlEscape(v.number)}</VOUCHERNUMBER>` : '')
    + `<PARTYLEDGERNAME>${xmlEscape(v.targetLedger)}</PARTYLEDGERNAME>`
    + `<NARRATION>${xmlEscape(v.narration)}</NARRATION>`
    + '<PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW><ISINVOICE>No</ISINVOICE>'
    + '<ALLLEDGERENTRIES.LIST>'
    + `<LEDGERNAME>${xmlEscape(v.targetLedger)}</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><ISPARTYLEDGER>Yes</ISPARTYLEDGER><AMOUNT>${amt}</AMOUNT>`
    // A ledger kept bill by bill in Tally gets the whole amount On Account (karty, 16 Dec 2026), as Tally asks on screen.
    + (v.billWise ? `<BILLALLOCATIONS.LIST><BILLTYPE>On Account</BILLTYPE><AMOUNT>${amt}</AMOUNT></BILLALLOCATIONS.LIST>` : '')
    + '</ALLLEDGERENTRIES.LIST>'
    + '<ALLLEDGERENTRIES.LIST>'
    + `<LEDGERNAME>${xmlEscape(v.bankLedger)}</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-${amt}</AMOUNT>`
    // The bank details as Tally fills them when a voucher is saved on its screen. When the other ledger is a bank
    // ledger too, Tally makes the line an Inter Bank Transfer by NEFT with that ledger as payment favouring and bank
    // party (see plan); without those the line stays out of Tally's bank reconciliation until it is saved again.
    + '<BANKALLOCATIONS.LIST>'
    + `<DATE>${d}</DATE><INSTRUMENTDATE>${tallyDate(v.instrumentDate)}</INSTRUMENTDATE>`
    + `<NAME>${xmlEscape(v.allocationName || allocationName(v))}</NAME>`
    + `<TRANSACTIONTYPE>${xmlEscape(v.transactionType)}</TRANSACTIONTYPE>`
    + (v.transferMode ? `<TRANSFERMODE>${xmlEscape(v.transferMode)}</TRANSFERMODE>` : '')
    + `<PAYMENTFAVOURING>${xmlEscape(v.targetLedger)}</PAYMENTFAVOURING>`
    + (v.bankParty ? `<BANKPARTYNAME>${xmlEscape(v.bankParty)}</BANKPARTYNAME>` : '')
    + '<INSTRUMENTNUMBER></INSTRUMENTNUMBER><BANKNAME></BANKNAME>'
    + '<STATUS>No</STATUS><PAYMENTMODE>Transacted</PAYMENTMODE>'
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

// Which company will receive the vouchers: the one in Settings if it is open, else the only one open in Tally. Then the
// two ledgers and the voucher type, checked against Tally exactly as typed (read only).
async function tallySetup(settings, cfg, { tally = Tally.ask } = {}) {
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
  return { s, company, bankL, targetL, vt, ledgers };
}
// Are receipts from this bank ledger to this ledger posted as Tally saves them (Inter Bank Transfer by NEFT)? When the
// pair is listed in Settings, or the ledger is under one of Tally's bank groups. Read only.
async function postsInterBank(s, bankL, targetL, { tally = Tally.ask } = {}) {
  if (Tally.pairListed(s.interBankPairs, bankL.name, targetL.name)) return true;
  return isBankLedger(s, targetL, { tally });
}
// Is this ledger under one of Tally's bank groups (directly or through sub-groups)? Read only.
async function isBankLedger(s, ledger, { tally = Tally.ask } = {}) {
  if (!ledger || !ledger.group) return false;
  if (Tally.isBankGroup(ledger.group)) return true;
  try { return Tally.isBankGroup(ledger.group, Tally.readGroups(await tally(s, Tally.groupsRequest(s.company)))); } catch { return false; }
}

// Before anything is posted: read Tally afresh, so only lines still not in Tally (and never posted before) are offered,
// and check that the voucher type and both ledgers exist in Tally exactly as typed.
// Within one plan, the ledger and group lists are read from Tally once: the same request again gets the first answer.
// A company with thousands of ledgers made each preview ask for the whole list two or three times (16 Dec 2026).
function readOnce(tally) {
  const kept = new Map();
  return (s, xml, ...rest) => {
    if (!/<ID>BRC(LedgerList|GroupList)<\/ID>/.test(xml)) return tally(s, xml, ...rest);
    if (!kept.has(xml)) kept.set(xml, Promise.resolve(tally(s, xml, ...rest)).catch((e) => { kept.delete(xml); throw e; }));
    return kept.get(xml);
  };
}
async function plan(settings, bank, date, statementCredits, postedKeys = {}, { tally = Tally.ask, today = '', ledgerPicks = {}, typePicks = {}, narrationAmount } = {}) {
  tally = readOnce(tally);
  const cfg = importSettings(settings, bank);
  // The amount in the narration: the bank account's own setting, unless a choice was made for this date in the posting
  // preview (karty, 23 Dec 2026: some accounts on some days don't need the amount).
  const amountDefault = cfg.narrationAmount;
  const amountForDay = typeof narrationAmount === 'boolean' ? narrationAmount : null;
  cfg.narrationAmount = amountForDay === null ? amountDefault : amountForDay;
  cfg.picks = cfg.perEntry ? cleanPicks(ledgerPicks) : {};
  const typePick = cleanTypePicks(typePicks);
  const missing = missingSettings(cfg);
  if (missing.length) throw new Error(`Fill in Settings first: ${missing.join(', ')}.`);
  const { s, company, bankL, targetL, vt, ledgers } = await tallySetup(settings, cfg, { tally });

  // Always one date per request to Tally: a wide range can be hundreds of vouchers.
  const credits = statementCredits.filter((c) => c.date === date);
  const fetched = await Tally.fetchReceipts(s, bankL.name, [date], { tally });
  const fresh = matchCredits(credits, fetched.receipts, { skipWords: cfg.skipWords });
  // "To check" lines are offered too, unticked: posted only if ticked after checking them against the statement.
  const offered = [...fresh.notEntered, ...fresh.toCheck];
  const already = offered.filter((c) => postedKeys[creditKey(c)]);
  const toPost = offered.filter((c) => !postedKeys[creditKey(c)]);

  // Serial numbers come from the voucher type, not the bank ledger. Tally numbers the voucher itself when the voucher
  // type is set to Automatic. Otherwise the next number follows the last number of this voucher type in Tally (see
  // lastEntry: one date per request). Only when Tally has none of that type to follow is the last serial in Settings used.
  const autoNumber = tallyNumbers(vt.numbering);
  const last = await lastEntry(s, vt.name, date, { tally, pasted: cfg.lastSerial, today });
  let lastSerial = cfg.lastSerial; let serialFrom = 'Settings'; let serialDate = '';
  if (last.found && nextSerial(last.receipt.voucher)) { lastSerial = last.receipt.voucher; serialFrom = 'Tally'; serialDate = last.receipt.date || last.day; }
  if (!autoNumber && toPost.length && !nextSerial(lastSerial)) {
    throw new Error(`Tally has no "${vt.name}" voucher with a number from ${shiftDay(last.to, -LOOK_BACK_DAYS)} to ${last.to} to follow, so paste the last serial number used in Settings (it must end in digits).`);
  }
  const takenNumbers = []; const numberClash = [];
  // Tally turns the line into an Inter Bank Transfer by NEFT, with the ledger the entries go to as payment favouring and
  // bank party, when the voucher is saved on its screen. Posted any other way, the line stays out of Tally's bank
  // reconciliation until it is opened and saved again (Tally's own before and after of one such voucher, karty, 14 Dec
  // 2026). Their Suspense is a plain ledger, so the pair is listed in Settings; a ledger under a bank group counts too.
  const interBank = await postsInterBank(s, bankL, targetL, { tally });
  // A line with no transaction type shows as such in the preview, where one can be picked for it; it is never sent.
  // Per-entry ledgers (other bank): every ledger Tally has, whether it is kept bill by bill, and whether receipts from
  // this bank to it post as Inter Bank Transfer (pair listed in Settings, or under a bank group). One read of the groups.
  let choices = [];
  let everyLine = false;
  if (cfg.perEntry) {
    let groups = [];
    try { groups = Tally.readGroups(await tally(s, Tally.groupsRequest(s.company))); } catch { groups = []; }
    // One pass over the ledgers, with the groups indexed once: a large company has thousands of ledgers.
    const inBankGroup = Tally.bankGroupChecker(groups);
    const bankKey = Tally.ledgerKey(bankL.name);
    const paired = new Set((s.interBankPairs || []).filter((x) => Tally.ledgerKey(x.bank) === bankKey).map((x) => Tally.ledgerKey(x.ledger)));
    // With the second bank's own tick (its bank ledger → default ledger pair), every line goes in as Inter Bank
    // Transfer, whatever its ledger: that is what Tally makes of each one when it is saved (karty, 16 Dec 2026).
    everyLine = paired.has(Tally.ledgerKey(targetL.name)) || inBankGroup(targetL.group);
    choices = ledgers.filter((l) => Tally.ledgerKey(l.name) !== bankKey)
      .map((l) => ({ name: l.name, group: l.group || '', billWise: !!l.billWise, interBank: everyLine || paired.has(Tally.ledgerKey(l.name)) || inBankGroup(l.group) }));
  }
  const choiceByKey = new Map(choices.map((l) => [Tally.ledgerKey(l.name), l]));
  const choice = (name) => choiceByKey.get(Tally.ledgerKey(name));
  const withLedger = (v) => {
    if (!cfg.perEntry) return { ...v, targetLedger: targetL.name, interBank };
    const l = choice(v.targetLedger);
    if (!l) return { ...v, interBank: false, ledgerMissing: Tally.ledgerKey(v.targetLedger) === Tally.ledgerKey(bankL.name) ? 'That is the bank ledger itself; pick the ledger the receipt is credited to.' : `Tally has no ledger called "${v.targetLedger}".` };
    return { ...v, targetLedger: l.name, billWise: l.billWise, interBank: l.interBank };
  };
  const built = buildVouchers(toPost, date, { ...cfg, lastSerial, autoNumber, bankLedger: bankL.name, targetLedger: targetL.name, voucherType: vt.name })
    .map((v, i) => (toPost[i].status === 'hold' ? { ...v, hold: true, reason: toPost[i].reason } : v))
    .map(withLedger);
  // The preview lists the lines in the order they will be posted (ledger batches), with the numbers they will get.
  let ordered = built;
  if (cfg.perEntry) {
    ordered = ledgerBatches(built, { ledgerRules: cfg.ledgerRules, targetLedger: targetL.name }).flatMap((g) => g.vouchers);
    if (!autoNumber) { const numbers = serials(lastSerial, ordered.length); ordered = ordered.map((v, i) => ({ ...v, number: numbers[i] })); }
  }
  // Which transaction type each line goes in with. The person's own choice wins: a type picked for the line in the
  // preview, then a type set by search on the page; only then Inter Bank Transfer for a line going to a bank account (or
  // with the bank's Inter Bank tick), then the default in Settings. Lines set to Cash by search went in as Inter Bank
  // Transfer and had to be deleted in Tally by hand (karty, 17 Dec 2026).
  const vouchers = ordered.map((v) => {
    const auto = v.typeRule ? v.ownType : v.interBank ? INTER_BANK.type : v.ownType;
    const autoFrom = v.typeRule ? 'search' : v.interBank ? 'interBank' : 'default';
    const pick = typePick[v.key];
    const type = pick || auto;
    const ib = type === INTER_BANK.type;
    const out = { ...v, transactionType: type, typeFrom: pick ? 'pick' : autoFrom, typeRule: !pick && autoFrom === 'search' ? v.typeRule : false,
      autoType: auto, autoFrom, ledgerInterBank: !!v.interBank, interBank: ib, transferMode: undefined, bankParty: undefined, noType: '' };
    if (ib) Object.assign(out, { transferMode: cfg.perEntry ? transferModeFor(`${v.description || ''} ${v.narration || ''}`) : INTER_BANK.mode, bankParty: v.targetLedger });
    if (!type) out.noType = 'No transaction type: pick one for this line, set a default for this bank in Settings, or set one with the search on the page.';
    return out;
  });
  return {
    date, bank, company, voucherType: vt.name, bankLedger: bankL.name, targetLedger: targetL.name, ledgerRules: cfg.ledgerRules, interBank, perEntry: cfg.perEntry, allInterBank: everyLine, ledgers: choices,
    transactionType: interBank ? INTER_BANK.type : cfg.transactionType, lastSerial, autoNumber, numbering: vt.numbering || '', serialFrom, serialDate, takenNumbers, numberClash, lookBack: LOOK_BACK_DAYS, narrationAmount: cfg.narrationAmount, narrationAmountDefault: amountDefault, narrationAmountFrom: amountForDay === null ? 'settings' : 'date', lastEntry: publicLast(last),
    vouchers, held: fresh.toCheck.filter((c) => !postedKeys[creditKey(c)]).length, cleared: fresh.entered.length, skipped: fresh.skipped.length, postedBefore: already.length, result: fresh
  };
}

// Pure: the chosen vouchers in ledger batches, as karty asked (16 Dec 2026): first every line that goes to the default
// ledger, then one batch per search rule's ledger in the order of the rules, then any other picked ledger in the order it
// first appears. Lines keep their statement order inside a batch.
function ledgerBatches(vouchers, settings = {}) {
  const rules = Array.isArray(settings.ledgerRules) ? settings.ledgerRules : [];
  const order = new Map(); const add = (name) => { const k = Tally.ledgerKey(name); if (k && !order.has(k)) order.set(k, order.size); };
  add(settings.targetLedger);
  for (const v of vouchers) if (v.ledgerFrom === 'default') add(v.targetLedger);
  for (const r of rules) add(r && r.ledger);
  for (const v of vouchers) add(v.targetLedger);
  const groups = new Map();
  for (const v of vouchers) { const k = Tally.ledgerKey(v.targetLedger); if (!groups.has(k)) groups.set(k, { ledger: v.targetLedger, vouchers: [] }); groups.get(k).vouchers.push(v); }
  return [...groups.entries()].sort((a, b) => (order.get(a[0]) ?? 1e9) - (order.get(b[0]) ?? 1e9)).map(([, g]) => g);
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const GAP_MS = 150; // between two vouchers, so Tally is never asked twice at once and has a moment between saves
const BATCH_GAP_MS = 600; // between two ledger batches

// Posts one voucher per request, one after another, in ledger batches, and stops at the first one Tally refuses, so
// numbering stays in order.
async function post(settings, planned, keys, { send = Tally.postXml, onProgress = () => {}, wait = pause } = {}) {
  const s = Tally.cleanSettings(settings);
  const batches = ledgerBatches(planned.vouchers.filter((v) => keys.includes(v.key)), { ledgerRules: planned.ledgerRules || [], targetLedger: planned.targetLedger });
  const chosen = batches.flatMap((b, i) => b.vouchers.map((v) => Object.assign(v, { batch: i + 1, batches: batches.length })));
  // Re-number the chosen ones so serials stay continuous when some lines were left out.
  if (!planned.autoNumber) {
    const numbers = serials(planned.lastSerial, chosen.length);
    chosen.forEach((v, i) => { v.number = numbers[i]; });
  }
  const done = []; let failed = null;
  // A line whose ledger Tally does not have, or with no transaction type, is never sent.
  const bad = chosen.find((v) => v.ledgerMissing || v.noType);
  if (bad) return { done, failed: { voucher: bad, message: bad.ledgerMissing || bad.noType }, notTried: chosen.length - 1 };
  // Never a number Tally already has for this voucher type (as read for the plan, just before posting).
  const taken = new Set((planned.takenNumbers || []).map((n) => String(n).trim().toUpperCase()));
  for (const [i, v] of chosen.entries()) {
    if (i > 0) await wait(chosen[i - 1].batch !== v.batch ? BATCH_GAP_MS : GAP_MS);
    onProgress({ done: i, total: chosen.length, posted: done.length, ledger: v.targetLedger, batch: v.batch, batches: batches.length });
    if (v.number && taken.has(String(v.number).trim().toUpperCase())) { failed = { voucher: v, message: `Tally already has a "${planned.voucherType}" voucher numbered ${v.number}, so it was not posted.` }; break; }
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
    // The type sent, and the type Tally kept on the bank line (empty when this Tally does not send it back).
    const kept = r ? r.transactionType || '' : '';
    return { key: v.key, number: v.number, amount: v.amount, utr: v.utr, narration: v.narration, hold: !!v.hold, landed: !!r, tallyVoucher: r ? r.voucher : '', tallyType: r ? r.type : '',
      sentTransType: v.transactionType || '', tallyTransType: kept, typeDiffers: !!(r && kept && v.transactionType && kept.toUpperCase() !== String(v.transactionType).toUpperCase()) };
  });
}

module.exports = { readOnce, cleanTypePicks, INTER_BANK, transferModeFor, ledgerBatches, cleanPicks, ledgerFor, tallySetup, isBankLedger, postsInterBank, rupees, indian, xmlEscape, lastEntry, publicLast, landed, TRANSACTION_TYPES, LOOK_BACK_DAYS, SURE_DAYS, creditKey, nextSerial, serials, latestSerial, tallyNumbers, narrationFor, importSettings, missingSettings, buildVouchers, voucherXml, importEnvelope, plan, post };
