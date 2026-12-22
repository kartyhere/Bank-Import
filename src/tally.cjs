'use strict';
// Connection to Tally Prime's XML server, taken from BOH's Tally Journals (src/payment/tally-journal.cjs).
// Reads send only "Export" requests (assertReadOnly). The one way to write is postVouchers(), which goes through
// assertCreateVouchersOnly(): an "Import Data" of new vouchers only. Nothing here can alter or delete anything in Tally.
const http = require('node:http');

const DEFAULTS = Object.freeze({ host: '127.0.0.1', port: 9007, company: '' });
// Bank accounts (karty, 19 Dec 2026: settings per bank account, and new accounts can be added). Each has an id used as
// the prefix of its own settings (`${id}Ledger`, `${id}VoucherType`...), as the key of its page on each date and as the
// name of its reconciliation file. The first two keep the ids they always had: 'sbi' and 'other'.
const LEGACY_BANKS = Object.freeze([{ id: 'sbi', name: 'SBI' }, { id: 'other', name: 'Other bank' }]);
const MAX_BANKS = 12;
const BANK_ID = /^[a-z][a-z0-9]{1,15}$/;
// Settings kept for each bank account: plain text fields, then the lists set by search.
const BANK_TEXT = ['Ledger', 'VoucherType', 'LastSerial', 'TargetLedger', 'TransactionType'];
// Import details, per bank, pasted by the user exactly as they appear in Tally (see post.cjs).
const IMPORT_FIELDS = ['VoucherType', 'LastSerial', 'TargetLedger', 'TransactionType'];
const MAX_BYTES = 80 * 1024 * 1024;
const TIMEOUT_MS = 90000;

// ---------- small helpers ----------
const xmlEscape = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const paise = (v) => Math.round(Number(v || 0) * 100);
const ledgerKey = (v) => String(v || '').replace(/\s+/g, ' ').trim().toUpperCase();

function isoToTally(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) throw new Error('Pick a valid date.');
  return `${m[1]}${m[2]}${m[3]}`;
}
function tallyToIso(value) {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(value || '').trim());
  return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
}

// The bank accounts in order. Settings saved before 0.18.0 have none: SBI and the second bank (with its old name).
function cleanBanks(input = {}) {
  const line = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const list = Array.isArray(input.banks) ? input.banks
    : LEGACY_BANKS.map((b) => ({ ...b, name: b.id === 'other' ? (line(input.otherName, 40) || b.name) : b.name }));
  const out = []; const seen = new Set();
  for (const b of list) {
    const id = String(b?.id ?? '').trim();
    if (!BANK_ID.test(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: line(b?.name, 40) || `Bank ${out.length + 1}` });
    if (out.length >= MAX_BANKS) break;
  }
  return out;
}
// An id for a new bank account that no other has.
function newBankId(banks) {
  const ids = new Set((banks || []).map((b) => b.id));
  for (let n = 1; ; n += 1) if (!ids.has(`bank${n}`)) return `bank${n}`;
}
const bankIds = (s) => (s && Array.isArray(s.banks) ? s.banks.map((b) => b.id) : []);
const bankNameOf = (s, id) => ((s && s.banks) || []).find((b) => b.id === id)?.name || '';

function cleanSettings(input = {}) {
  const host = String(input.host ?? DEFAULTS.host).trim() || DEFAULTS.host;
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(host)) throw new Error('Tally computer name or IP can only have letters, digits, dots and dashes.');
  const port = Number(input.port ?? DEFAULTS.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Tally port must be a whole number from 1 to 65535.');
  const line = (v, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const banks = cleanBanks(input);
  const ids = banks.map((b) => b.id);
  // The amount in the narration was one setting for every bank before 0.18.0: each bank starts from it.
  const allAmount = input.narrationAmount !== false;
  return {
    host, port,
    company: line(input.company),
    banks,
    backupConfirmed: input.backupConfirmed === true,
    ...Object.fromEntries(ids.flatMap((b) => BANK_TEXT.map((f) => [`${b}${f}`, line(input[`${b}${f}`], f === 'Ledger' ? 200 : 100)]))),
    ...Object.fromEntries(ids.map((b) => [`${b}NarrationAmount`, typeof input[`${b}NarrationAmount`] === 'boolean' ? input[`${b}NarrationAmount`] : allAmount])),
    ...Object.fromEntries(ids.map((b) => [`${b}TypeRules`, cleanRules(input[`${b}TypeRules`])])),
    ...Object.fromEntries(ids.map((b) => [`${b}RefRules`, cleanRefRules(input[`${b}RefRules`])])),
    ...Object.fromEntries(ids.map((b) => [`${b}BranchRules`, cleanRefRules(input[`${b}BranchRules`])])),
    ...Object.fromEntries(ids.map((b) => [`${b}SkipWords`, cleanSkipWords(input[`${b}SkipWords`])])),
    // Every bank (karty, 19 Dec 2026; the second bank only from 16 Dec): search texts that send lines to a ledger other
    // than the default.
    ...Object.fromEntries(ids.map((b) => [`${b}LedgerRules`, cleanLedgerRules(input[`${b}LedgerRules`])])),
    utrLabels: cleanUtrLabels(input.utrLabels),
    utrIgnore: cleanUtrLabels(input.utrIgnore, []),
    utrSearch: cleanUtrSearch(input.utrSearch),
    interBankPairs: cleanPairs(input.interBankPairs)
  };
}
// Bank account and ledger pairs, typed by the user in Settings: a receipt from that bank ledger to that ledger is posted
// as Tally saves it, an Inter Bank Transfer by NEFT (karty, 14 Dec 2026: their Suspense is a plain ledger, yet Tally
// makes these receipts Inter Bank Transfers on save and keeps them out of its bank reconciliation until then).
function cleanPairs(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set(); const out = [];
  for (const p of list) {
    const bank = String(p?.bank ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
    const ledger = String(p?.ledger ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
    const key = `${ledgerKey(bank)}|${ledgerKey(ledger)}`;
    if (!bank || !ledger || seen.has(key)) continue;
    seen.add(key); out.push({ bank, ledger });
    if (out.length >= 20) break;
  }
  return out;
}
const pairListed = (pairs, bank, ledger) => (pairs || []).some((p) => ledgerKey(p.bank) === ledgerKey(bank) && ledgerKey(p.ledger) === ledgerKey(ledger));
// Words written just before the UTR in Tally narrations ("UTR :97612", "Ref 123456"), added by the user in Settings.
// Letters, digits, spaces, dots, slashes and dashes; a colon at the end is dropped (any colon is allowed when searching).
const BUILT_IN_UTR_LABELS = Object.freeze(['UTR', 'UTR NO', 'UTR NUMBER', 'REF NO', 'RRN']);
function cleanUtrLabels(list, builtIn = BUILT_IN_UTR_LABELS) {
  if (!Array.isArray(list)) return [];
  const seen = new Set(builtIn); const out = [];
  for (const raw of list) {
    const label = String(raw ?? '').replace(/\s+/g, ' ').replace(/[\s:#=.-]+$/, '').trim().toUpperCase().slice(0, 30);
    if (!label || !/^[A-Z0-9][A-Z0-9 ./-]*$/.test(label) || /^\d+$/.test(label) || seen.has(label)) continue;
    seen.add(label); out.push(label);
    if (out.length >= 20) break;
  }
  return out;
}
// Which statement column a rule looks in (0.23.0, karty 22 Dec 2026: a word meant for the Ref No. column also caught
// descriptions, and the other way round). A rule's text can start with "[Ref No.] " or "[Description] "; with neither it
// looks in both columns, as every rule did before. The mark is part of the text, so the filters file and older settings
// need nothing new, and the same words in two columns are two rules.
const SCOPE_RE = /^\s*\[\s*(ref(?:\s*no\.?)?|reference|desc(?:ription)?|narration)\s*\]\s*/i;
const SCOPE_MARK = { ref: '[Ref No.] ', desc: '[Description] ', any: '' };
function ruleScope(match) {
  const text = String(match ?? '');
  const m = SCOPE_RE.exec(text);
  if (!m) return { where: 'any', text: text.replace(/\s+/g, ' ').trim() };
  return { where: /^ref/i.test(m[1]) ? 'ref' : 'desc', text: text.slice(m[0].length).replace(/\s+/g, ' ').trim() };
}
// The rule's text in its stored form: the column mark (if any) written the same way every time, then the words.
function scopedMatch(match, max = 100) {
  const { where, text } = ruleScope(match);
  return `${SCOPE_MARK[where]}${text.slice(0, max)}`;
}
const scopeText = (credit, where) => (where === 'ref' ? `${credit.ref || ''}` : where === 'desc' ? `${credit.description || ''}` : `${credit.description || ''} ${credit.ref || ''}`).replace(/\s+/g, ' ').toUpperCase();
// Does a rule's text appear in the statement line, in the column the rule names?
function ruleMatches(credit, match) {
  const { where, text } = ruleScope(match);
  const t = text.toUpperCase();
  return !!t && scopeText(credit, where).includes(t);
}
// How the UTR search works (0.23.0, karty 22 Dec 2026: entries already in Tally with their reference were missed).
// In the statement: the Ref No. column is read too, and every reference number of the line is tried, not only the one
// shown as its UTR. In Tally: besides the narration, the bank details' cheque/instrument no., the voucher's own Ref. No.
// and the bill names. All on unless turned off in Settings › UTR search.
const UTR_SEARCH_KEYS = Object.freeze(['refColumn', 'everyNumber', 'instrument', 'reference', 'bills']);
function cleanUtrSearch(input) {
  const o = input && typeof input === 'object' ? input : {};
  return Object.fromEntries(UTR_SEARCH_KEYS.map((k) => [k, o[k] !== false]));
}
// Transaction type by search: [{ match: text found in the statement line, type: Tally transaction type }], newest first.
// Kept per bank so they apply again on later dates.
function cleanRules(rules) {
  if (!Array.isArray(rules)) return [];
  const seen = new Set(); const out = [];
  for (const r of rules) {
    const match = scopedMatch(r?.match);
    const type = String(r?.type ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!ruleScope(match).text || !type || seen.has(match.toUpperCase())) continue;
    seen.add(match.toUpperCase()); out.push({ match, type });
    if (out.length >= 50) break;
  }
  return out;
}
// Ledger by search, the other bank only (karty, 16 Dec 2026: Axis receipts go to the ledger picked per entry, not only
// suspense): [{ match: text found in the statement line, ledger: Tally ledger the receipt is credited to }], newest first,
// kept so they apply again on later dates. A ledger picked on one line in the posting preview comes before these.
function cleanLedgerRules(rules) {
  if (!Array.isArray(rules)) return [];
  const seen = new Set(); const out = [];
  for (const r of rules) {
    const match = scopedMatch(r?.match);
    const ledger = String(r?.ledger ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (ruleScope(match).text.length < 2 || !ledger || seen.has(match.toUpperCase())) continue;
    seen.add(match.toUpperCase()); out.push({ match, ledger });
    if (out.length >= 200) break;
  }
  return out;
}
// The first (newest) ledger rule whose text is in this statement line, or null.
function ledgerRuleFor(credit, rules) {
  return (rules || []).find((r) => ruleMatches(credit, r.match)) || null;
}
// Reference / cheque number in the narration by search: texts found in statement lines, per bank (karty, 14 Dec 2026:
// some descriptions say too little, and the reference column carries the transfer's reference).
function cleanRefRules(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set(); const out = [];
  for (const raw of list) {
    const match = scopedMatch(raw);
    if (ruleScope(match).text.length < 2 || seen.has(match.toUpperCase())) continue;
    seen.add(match.toUpperCase()); out.push(match);
    if (out.length >= 50) break;
  }
  return out;
}
// The search text that puts this line's reference in its narration, or '' when none matches or it has no reference.
function refRuleFor(credit, rules) {
  if (!String(credit.ref || '').trim()) return '';
  return (rules || []).find((m) => ruleMatches(credit, m)) || '';
}
// Branch in the narration by search, the same way (karty, 15 Dec 2026: cash deposits have no UTR, and each branch makes
// one cash deposit a day, so the branch code tells which payment it was). '' when none matches or the line has no branch.
function branchRuleFor(credit, rules) {
  if (!String(credit.branch || '').trim()) return '';
  return (rules || []).find((m) => ruleMatches(credit, m)) || '';
}
// Don't-import list (karty, 15 Dec 2026): cheques taken at the counter are entered in Tally the day they come in, but
// reach the statement 2 or 3 days later when they clear. Statement lines containing one of these words (cheque numbers,
// or the code the bank writes for a cheque) are never imported. Per bank, kept until removed, newest first.
const MAX_SKIP_WORDS = 500;
function cleanSkipWords(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set(); const out = [];
  for (const raw of list) {
    const word = scopedMatch(raw);
    const core = ruleScope(word).text;
    if (core.length < 2 || /^0+$/.test(core) || seen.has(word.toUpperCase())) continue;
    seen.add(word.toUpperCase()); out.push(word);
    if (out.length >= MAX_SKIP_WORDS) break;
  }
  return out;
}
// A word of digits only (a cheque number) matches a whole number in the line, leading zeros ignored, so "123456" finds
// "000123456" but not a UTR such as "981234567". Any other word matches anywhere in the description or the Ref No.
// column, capital letters or not.
function skipWordMatches(text, word) {
  const w = ruleScope(word).text.toUpperCase();
  if (!w) return false;
  if (/^\d+$/.test(w)) {
    const core = w.replace(/^0+/, '');
    return !!core && new RegExp(`(?<![0-9])0*${core}(?![0-9])`).test(text);
  }
  return text.includes(w);
}
// The first (newest) word on the list found in this statement line, or ''.
function skipWordFor(credit, words) {
  return (words || []).find((w) => skipWordMatches(scopeText(credit, ruleScope(w).where), w)) || '';
}
const lineText = (c) => `${c.description || ''} ${c.ref || ''}`.replace(/\s+/g, ' ').toUpperCase();
// A statement line's transaction type: the first (newest) search rule whose text is in the line, else the default.
function typeFor(credit, rules, fallback) {
  const hit = (rules || []).find((r) => ruleMatches(credit, r.match));
  return hit ? { type: hit.type, rule: hit.match } : { type: fallback || '', rule: '' };
}

// ---------- XML ----------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      // Tally writes &#4; and similar control characters as "blank" markers.
      return n >= 32 || n === 9 || n === 10 || n === 13 ? String.fromCodePoint(n) : '';
    }
    return ENTITIES[code.toLowerCase()] ?? all;
  });
}

// Minimal, tolerant XML reader: enough for Tally's envelopes. Returns { name, attrs, children, text }.
function parseXml(source) {
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!(?:[^>]*)>|<\/\s*([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(source))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) { top.text += m[1]; continue; }
    if (m[2] !== undefined) {
      const name = m[2].toUpperCase();
      for (let i = stack.length - 1; i > 0; i -= 1) {
        if (stack[i].name === name) { stack.length = i; break; }
      }
      continue;
    }
    if (m[3] !== undefined) {
      const node = { name: m[3].toUpperCase(), attrs: {}, children: [], text: '' };
      const attrRe = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
      let a;
      while ((a = attrRe.exec(m[4] || ''))) node.attrs[a[1].toUpperCase()] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? '');
      top.children.push(node);
      if (!m[5]) stack.push(node);
      continue;
    }
    if (m[6] !== undefined && stack.length > 1) top.text += decodeEntities(m[6]);
  }
  return root;
}
const kids = (node, name) => (node?.children || []).filter((c) => c.name === name);
const kid = (node, name) => (node?.children || []).find((c) => c.name === name);
const val = (node, name) => (kid(node, name)?.text || '').trim();
function findAll(node, name, out = []) {
  for (const c of node.children) { if (c.name === name) out.push(c); else findAll(c, name, out); }
  return out;
}
const yes = (v) => /^yes$/i.test(String(v || '').trim());

function tallyError(root) {
  const line = findAll(root, 'LINEERROR')[0];
  if (line && line.text.trim()) return line.text.trim();
  const status = val(kid(root, 'ENVELOPE') && kid(kid(root, 'ENVELOPE'), 'HEADER'), 'STATUS');
  if (status === '0') {
    const desc = findAll(root, 'DATA')[0];
    return (desc && desc.text.trim()) || 'Tally refused the request.';
  }
  return '';
}

// ---------- requests (export only) ----------
function staticVars(extra, company) {
  return `<STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>${company ? `<SVCURRENTCOMPANY>${xmlEscape(company)}</SVCURRENTCOMPANY>` : ''}${extra || ''}</STATICVARIABLES>`;
}
function collectionRequest(id, type, fetch, company) {
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>${id}</ID></HEADER>`
    + `<BODY><DESC>${staticVars('', company)}<TDL><TDLMESSAGE><COLLECTION NAME="${id}" ISMODIFY="No"><TYPE>${type}</TYPE><FETCH>${fetch}</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;
}
function voucherTypesRequest(company) { return collectionRequest('BRCVoucherTypes', 'VoucherType', 'Name,Parent,NumberingMethod', company); }
function companiesRequest() { return collectionRequest('BRCCompanyList', 'Company', 'Name', ''); }
function ledgersRequest(company) { return collectionRequest('BRCLedgerList', 'Ledger', 'Name,Parent,IsBillWiseOn', company); }
function groupsRequest(company) { return collectionRequest('BRCGroupList', 'Group', 'Name,Parent', company); }
function dayBookRequest(day, company) {
  const vars = `<SVFROMDATE TYPE="Date">${isoToTally(day)}</SVFROMDATE><SVTODATE TYPE="Date">${isoToTally(day)}</SVTODATE><EXPLODEFLAG>Yes</EXPLODEFLAG>`;
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>Day Book</ID></HEADER>`
    + `<BODY><DESC>${staticVars(vars, company)}</DESC></BODY></ENVELOPE>`;
}
function tdlString(value) {
  const text = String(value || '');
  if (/["\r\n]/.test(text)) throw new Error('A ledger or voucher type name cannot contain double quotes or line breaks.');
  return `"${xmlEscape(text)}"`;
}
// The quick request: Tally itself keeps only that day's vouchers that use the bank ledger, and sends back only the
// fields this app shows. Nothing else from that day leaves Tally.
function ledgerVouchersRequest(day, company, ledger) {
  const vars = `<SVFROMDATE TYPE="Date">${isoToTally(day)}</SVFROMDATE><SVTODATE TYPE="Date">${isoToTally(day)}</SVTODATE>`;
  const fetch = ['Date', 'VoucherNumber', 'VoucherTypeName', 'Narration', 'IsCancelled', 'IsOptional',
    'AllLedgerEntries.LedgerName', 'AllLedgerEntries.Amount',
    'AllLedgerEntries.BankAllocations.InstrumentNumber', 'AllLedgerEntries.BankAllocations.InstrumentDate',
    'AllLedgerEntries.BankAllocations.BankersDate', 'AllLedgerEntries.BankAllocations.TransactionType',
    'Reference', 'AllLedgerEntries.BillAllocations.Name'].join(',');
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>BRCLedgerVouchers</ID></HEADER>`
    + `<BODY><DESC>${staticVars(vars, company)}<TDL><TDLMESSAGE>`
    + `<COLLECTION NAME="BRCLedgerVouchers" ISMODIFY="No"><TYPE>Voucher</TYPE><FETCH>${fetch}</FETCH><FILTER>BRCInDates,BRCHasLedger</FILTER></COLLECTION>`
    + `<SYSTEM TYPE="Formulae" NAME="BRCInDates">$Date &gt;= ##SVFromDate AND $Date &lt;= ##SVToDate</SYSTEM>`
    + `<SYSTEM TYPE="Formulae" NAME="BRCHasLedger">$$FilterCount:AllLedgerEntries:BRCLedgerRow &gt; 0</SYSTEM>`
    + `<SYSTEM TYPE="Formulae" NAME="BRCLedgerRow">$LedgerName = ${tdlString(ledger)}</SYSTEM>`
    + `</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;
}

// The serial numbers of one voucher type on one date, whichever ledgers the vouchers use: the same vouchers Tally's
// Display > Statistics lists under that voucher type. Only the number, date, narration and ledger lines travel.
function typeVouchersRequest(day, company, voucherType) {
  const vars = `<SVFROMDATE TYPE="Date">${isoToTally(day)}</SVFROMDATE><SVTODATE TYPE="Date">${isoToTally(day)}</SVTODATE>`;
  const fetch = ['Date', 'VoucherNumber', 'VoucherTypeName', 'Narration', 'IsCancelled', 'IsOptional',
    'AllLedgerEntries.LedgerName', 'AllLedgerEntries.Amount'].join(',');
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>BRCTypeVouchers</ID></HEADER>`
    + `<BODY><DESC>${staticVars(vars, company)}<TDL><TDLMESSAGE>`
    + `<COLLECTION NAME="BRCTypeVouchers" ISMODIFY="No"><TYPE>Voucher</TYPE><FETCH>${fetch}</FETCH><FILTER>BRCInDates,BRCOfType</FILTER></COLLECTION>`
    + `<SYSTEM TYPE="Formulae" NAME="BRCInDates">$Date &gt;= ##SVFromDate AND $Date &lt;= ##SVToDate</SYSTEM>`
    + `<SYSTEM TYPE="Formulae" NAME="BRCOfType">$VoucherTypeName = ${tdlString(voucherType)}</SYSTEM>`
    + `</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;
}
// One date's vouchers of the voucher type that carry a number. Cancelled ones count: they keep their number in Tally.
// If the quick request fails, the Day Book for that one date is read instead.
// Every field of a voucher as Tally exports it, as "path = value" lines, to compare a voucher that was imported
// with the same voucher after it was opened and saved on Tally's screen. Ledger lines are named by their ledger.
function flattenVoucher(node) {
  const out = [];
  for (const [k, v] of Object.entries(node.attrs || {})) out.push([`@${k}`, v]);
  const walk = (n, prefix) => {
    const count = {};
    for (const c of n.children) {
      count[c.name] = (count[c.name] || 0) + 1;
    }
    const seen = {};
    for (const c of n.children) {
      seen[c.name] = (seen[c.name] || 0) + 1;
      const ledger = val(c, 'LEDGERNAME');
      const label = ledger ? `${c.name}[${ledger}]` : count[c.name] > 1 ? `${c.name}[${seen[c.name]}]` : c.name;
      const path = prefix ? `${prefix}/${label}` : label;
      if (c.children.length) walk(c, path);
      else out.push([path, c.text.trim()]);
    }
  };
  walk(node, '');
  // The same ledger twice in one voucher: number the repeats so no line hides another.
  const used = new Map();
  return out.map(([path, value]) => {
    const n = (used.get(path) || 0) + 1; used.set(path, n);
    return { path: n > 1 ? `${path}#${n}` : path, value };
  });
}
// The fields Tally keeps on a voucher, its ledger lines and their bank details, asked for by name the same way as
// the reads that already work against Tally (the Day Book report did not send vouchers back for karty, 14 Dec 2026).
const FULL_VOUCHER_FETCH = [
  'Date', 'EffectiveDate', 'VoucherTypeName', 'VoucherNumber', 'PartyLedgerName', 'PartyName', 'Narration', 'Reference',
  'PersistedView', 'VchEntryMode', 'VoucherViewName', 'IsInvoice', 'HasCashFlow', 'IsCancelled', 'IsOptional', 'IsDeleted',
  'IsPostDated', 'AsOriginal', 'IsOnHold', 'Guid', 'MasterId', 'AlterId', 'VoucherKey', 'VoucherRetainKey', 'RemoteId',
  'EnteredBy', 'AlteredBy', 'ClassName', 'NumberingStyle', 'VoucherNumberSeries',
  'AllLedgerEntries.LedgerName', 'AllLedgerEntries.Amount', 'AllLedgerEntries.IsDeemedPositive',
  'AllLedgerEntries.IsLastDeemedPositive', 'AllLedgerEntries.IsPartyLedger', 'AllLedgerEntries.LedgerFromItem',
  'AllLedgerEntries.RemoveZeroEntries', 'AllLedgerEntries.IsCapVatTaxAltered', 'AllLedgerEntries.IsCapVatNotClaimed',
  'AllLedgerEntries.GstClass', 'AllLedgerEntries.Narration',
  ...['Date', 'InstrumentDate', 'Name', 'TransactionType', 'TransferMode', 'PaymentFavouring', 'InstrumentNumber',
    'UniqueReferenceNumber', 'BankersDate', 'Status', 'PaymentMode', 'BankPartyName', 'BankName', 'BankBranchName',
    'IsConnectedPayment', 'IsSplit', 'IsContractUsed', 'IsAcceptedWithWarning', 'IsTransForced', 'ChequePrinted',
    'ChequeCrossComment', 'Narration', 'Amount'].map((f) => `AllLedgerEntries.BankAllocations.${f}`)
].join(',');
function fullVouchersRequest(day, company) {
  const vars = `<SVFROMDATE TYPE="Date">${isoToTally(day)}</SVFROMDATE><SVTODATE TYPE="Date">${isoToTally(day)}</SVTODATE>`;
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>BRCFullVouchers</ID></HEADER>`
    + `<BODY><DESC>${staticVars(vars, company)}<TDL><TDLMESSAGE>`
    + `<COLLECTION NAME="BRCFullVouchers" ISMODIFY="No"><TYPE>Voucher</TYPE><FETCH>${FULL_VOUCHER_FETCH}</FETCH><FILTER>BRCInDates</FILTER></COLLECTION>`
    + `<SYSTEM TYPE="Formulae" NAME="BRCInDates">$Date &gt;= ##SVFromDate AND $Date &lt;= ##SVToDate</SYSTEM>`
    + `</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;
}
// Read only, one date: every voucher of that date with its fields, then those of one type (or all). The collection
// above is asked first; if Tally refuses it or sends nothing, the Day Book for that date. Says what came back.
async function fetchFullVouchers(settings, day, { tally = ask } = {}) {
  const s = cleanSettings(settings);
  isoToTally(day);
  let root = null; let method = 'collection'; let firstError = '';
  try { root = await tally(s, fullVouchersRequest(day, s.company)); } catch (e) { firstError = e.message; }
  if (!root || !findAll(root, 'VOUCHER').length) {
    try { const book = await tally(s, dayBookRequest(day, s.company)); if (!root || findAll(book, 'VOUCHER').length) { root = book; method = 'daybook'; } }
    catch (e) { if (!root) throw new Error(firstError || e.message); }
  }
  const all = findAll(root, 'VOUCHER').map((node) => {
    const [v] = readVouchers({ name: '#root', attrs: {}, children: [node], text: '' });
    return { v, node };
  });
  return { all, method, firstError };
}
async function fetchVoucherDetails(settings, voucherType, day, options = {}) {
  const { all, method, firstError } = await fetchFullVouchers(settings, day, options);
  const onDay = all.filter(({ v }) => !v.date || v.date === day);
  const types = [...new Set(onDay.map(({ v }) => v.type).filter(Boolean))].sort();
  const vouchers = onDay.filter(({ v }) => !voucherType || ledgerKey(v.type) === ledgerKey(voucherType))
    .map(({ v, node }) => ({
      number: v.number, date: v.date || day, type: v.type, cancelled: v.cancelled,
      amount: v.entries.filter((e) => e.side === 'Dr').reduce((t, e) => t + e.amount, 0),
      parties: [...new Set(v.entries.filter((e) => e.side === 'Cr').map((e) => e.ledger))],
      fields: flattenVoucher(node)
    }));
  return { vouchers, onDay: onDay.length, types, method, firstError };
}
async function fetchTypeVouchers(settings, voucherType, day, { tally = ask } = {}) {
  const s = cleanSettings(settings);
  isoToTally(day);
  let vouchers;
  try { vouchers = readVouchers(await tally(s, typeVouchersRequest(day, s.company, voucherType))); }
  catch (e) { vouchers = readVouchers(await tally(s, dayBookRequest(day, s.company))); }
  return vouchers.filter((v) => v.number && (!v.date || v.date === day) && ledgerKey(v.type) === ledgerKey(voucherType)).map((v) => ({
    voucher: v.number, date: v.date || day, type: v.type, narration: v.narration, cancelled: v.cancelled,
    amount: v.entries.filter((e) => e.side === 'Dr').reduce((t, e) => t + e.amount, 0),
    parties: [...new Set(v.entries.filter((e) => e.side === 'Cr').map((e) => e.ledger))], instruments: []
  }));
}

// The bank ledger's closing balance on a date (read only: one ledger, one figure).
// The ledger's closing balance on one date (from and to are the same date: never a range).
function ledgerBalanceRequest(company, ledger, asOf) {
  const vars = `<SVFROMDATE TYPE="Date">${isoToTally(asOf)}</SVFROMDATE><SVTODATE TYPE="Date">${isoToTally(asOf)}</SVTODATE>`;
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>BRCLedgerBalance</ID></HEADER>`
    + `<BODY><DESC>${staticVars(vars, company)}<TDL><TDLMESSAGE>`
    + `<COLLECTION NAME="BRCLedgerBalance" ISMODIFY="No"><TYPE>Ledger</TYPE><FETCH>Name,ClosingBalance</FETCH><FILTER>BRCThisLedger</FILTER></COLLECTION>`
    + `<SYSTEM TYPE="Formulae" NAME="BRCThisLedger">$Name = ${tdlString(ledger)}</SYSTEM>`
    + `</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;
}
// Tally shows a debit balance as a negative figure; money in the bank is a debit balance, so it is turned positive.
function readLedgerBalance(root, ledger) {
  const node = findAll(root, 'LEDGER').find((n) => ledgerKey(nameOf(n)) === ledgerKey(ledger)) || findAll(root, 'LEDGER')[0];
  if (!node) return null;
  const raw = val(node, 'CLOSINGBALANCE');
  if (!raw) return 0;
  return -paise(String(raw).replace(/[^0-9.\-]/g, ''));
}

function assertReadOnly(xml) {
  const req = /<TALLYREQUEST>\s*([^<]*?)\s*<\/TALLYREQUEST>/i.exec(xml);
  if (!req || !/^export( data)?$/i.test(req[1])) throw new Error('Blocked: only read-only requests can be sent to Tally.');
  if (/<\s*(IMPORTDATA|TALLYMESSAGE|ACTION)\b|ACTION\s*=|ISMODIFY\s*=\s*"yes"/i.test(xml)) throw new Error('Blocked: only read-only requests can be sent to Tally.');
  return xml;
}

// The only write allowed: create new vouchers. No Alter, Delete or Cancel, no masters (ledgers, groups, voucher types).
function assertCreateVouchersOnly(xml) {
  const req = /<TALLYREQUEST>\s*([^<]*?)\s*<\/TALLYREQUEST>/i.exec(xml);
  const blocked = 'Blocked: only new vouchers can be sent to Tally.';
  if (!req || !/^import data$/i.test(req[1])) throw new Error(blocked);
  if (!/<REPORTNAME>\s*Vouchers\s*<\/REPORTNAME>/i.test(xml)) throw new Error(blocked);
  const actions = [...xml.matchAll(/\bACTION\s*=\s*"([^"]*)"/gi)].map((m) => m[1].toLowerCase());
  if (!actions.length || actions.some((a) => a !== 'create')) throw new Error(blocked);
  const tags = new Set([...xml.matchAll(/<\s*([A-Z][A-Z0-9.]*)[\s>\/]/gi)].map((m) => m[1].toUpperCase()));
  for (const t of ['LEDGER', 'GROUP', 'VOUCHERTYPE', 'COMPANY', 'STOCKITEM', 'COSTCENTRE', 'CURRENCY', 'UNIT']) if (tags.has(t)) throw new Error(blocked);
  if ((xml.match(/<VOUCHER\b/gi) || []).length !== actions.length) throw new Error(blocked);
  return xml;
}

// The one other write: one existing voucher's bank details put right in place (Settings › Fix receipts). Only
// "Alter" of a voucher found by its voucher number, one voucher per request, nothing else.
function assertAlterOneVoucherOnly(xml) {
  const req = /<TALLYREQUEST>\s*([^<]*?)\s*<\/TALLYREQUEST>/i.exec(xml);
  const blocked = 'Blocked: only one existing voucher can be put right per request.';
  if (!req || !/^import data$/i.test(req[1])) throw new Error(blocked);
  if (!/<REPORTNAME>\s*Vouchers\s*<\/REPORTNAME>/i.test(xml)) throw new Error(blocked);
  const actions = [...xml.matchAll(/\bACTION\s*=\s*"([^"]*)"/gi)].map((m) => m[1].toLowerCase());
  if (actions.length !== 1 || actions[0] !== 'alter') throw new Error(blocked);
  if ((xml.match(/<VOUCHER\b/gi) || []).length !== 1) throw new Error(blocked);
  if (!/<VOUCHER\s+DATE="\d{8}"\s+TAGNAME="Voucher Number"\s+TAGVALUE="[^"]+"/.test(xml)) throw new Error(blocked);
  const tags = new Set([...xml.matchAll(/<\s*([A-Z][A-Z0-9.]*)[\s>\/]/gi)].map((m) => m[1].toUpperCase()));
  for (const t of ['LEDGER', 'GROUP', 'VOUCHERTYPE', 'COMPANY', 'STOCKITEM', 'COSTCENTRE', 'CURRENCY', 'UNIT']) if (tags.has(t)) throw new Error(blocked);
  return xml;
}
async function alterXml(settings, xml) {
  return readImportResponse(await send(settings, xml, { guard: assertAlterOneVoucherOnly }));
}

function decodeBody(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.subarray(2).toString('utf16le');
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.from(buffer.subarray(2)); swapped.swap16(); return swapped.toString('utf16le');
  }
  // UTF-16 without a BOM: every other byte is zero for ASCII text.
  if (buffer.length >= 4 && buffer[1] === 0 && buffer[3] === 0) return buffer.toString('utf16le');
  return buffer.toString('utf8').replace(/^﻿/, '');
}

function send(settings, xml, { timeout = TIMEOUT_MS, guard = assertReadOnly } = {}) {
  const { host, port } = cleanSettings(settings);
  const body = Buffer.from(guard(xml), 'utf8');
  return new Promise((resolve, reject) => {
    const where = `${host}:${port}`;
    const req = http.request({ host, port, method: 'POST', path: '/', headers: { 'Content-Type': 'text/xml; charset=utf-8', 'Content-Length': body.length } }, (res) => {
      const chunks = []; let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > MAX_BYTES) { req.destroy(new Error('Tally sent more data than expected.')); return; }
        chunks.push(c);
      });
      res.on('end', () => resolve(decodeBody(Buffer.concat(chunks))));
      res.on('error', reject);
    });
    req.setTimeout(timeout, () => req.destroy(Object.assign(new Error(`Tally at ${where} did not answer in ${Math.round(timeout / 1000)} seconds.`), { code: 'TIMEOUT' })));
    req.on('error', (error) => {
      if (error.code === 'ECONNREFUSED') reject(new Error(`Tally is not answering at ${where}. Open Tally Prime with the company loaded, and check F1 Help > Settings > Connectivity: client/server set to "Both" or "Server" on port ${port}.`));
      else if (error.code === 'ENOTFOUND' || error.code === 'EAI_AGAIN') reject(new Error(`Could not find the computer "${host}". Check the Tally computer name or IP.`));
      else reject(error.code === 'TIMEOUT' ? error : new Error(`Could not reach Tally at ${where}: ${error.message}`));
    });
    req.end(body);
  });
}

// Tally's answer to an import: <RESPONSE><CREATED>1</CREATED><ERRORS>0</ERRORS><LASTVCHID>..</LASTVCHID>...
function readImportResponse(text) {
  const root = parseXml(text);
  const resp = findAll(root, 'RESPONSE')[0] || findAll(root, 'IMPORTRESULT')[0] || root;
  const num = (name) => { const n = findAll(resp, name)[0]; return n ? Number(n.text.trim()) || 0 : 0; };
  const errors = findAll(root, 'LINEERROR').map((n) => n.text.trim()).filter(Boolean);
  return { created: num('CREATED'), altered: num('ALTERED'), deleted: num('DELETED'), errors: num('ERRORS') || errors.length, exceptions: num('EXCEPTIONS'), lastId: (findAll(resp, 'LASTVCHID')[0]?.text || '').trim(), messages: errors };
}
async function postXml(settings, xml) {
  return readImportResponse(await send(settings, xml, { guard: assertCreateVouchersOnly }));
}

async function ask(settings, xml, options) {
  const root = parseXml(await send(settings, xml, options));
  const error = tallyError(root);
  if (error) throw new Error(`Tally says: ${error}`);
  return root;
}

// ---------- reading answers ----------
const nameOf = (node) => (node.attrs.NAME || val(node, 'NAME') || kid(node, 'NAME.LIST') && val(kid(node, 'NAME.LIST'), 'NAME') || '').trim();

function readCompanies(root) {
  return [...new Set(findAll(root, 'COMPANY').map(nameOf).filter(Boolean))];
}
function readVoucherTypes(root) {
  const seen = new Map();
  for (const node of findAll(root, 'VOUCHERTYPE')) {
    const name = nameOf(node);
    if (name && !seen.has(ledgerKey(name))) seen.set(ledgerKey(name), { name, parent: val(node, 'PARENT'), numbering: val(node, 'NUMBERINGMETHOD') });
  }
  return [...seen.values()];
}
function readLedgers(root) {
  const seen = new Map();
  for (const node of findAll(root, 'LEDGER')) {
    const name = nameOf(node);
    if (name && !seen.has(ledgerKey(name))) seen.set(ledgerKey(name), { name, group: val(node, 'PARENT'), billWise: yes(val(node, 'ISBILLWISEON')) });
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function readGroups(root) {
  return findAll(root, 'GROUP').map((node) => ({ name: nameOf(node), parent: val(node, 'PARENT') })).filter((g) => g.name);
}
// Tally's own bank groups. A ledger under one of them (directly or through sub-groups) is a bank ledger in Tally.
const BANK_GROUP = /^bank\s*(accounts?|o\.?d\.?(\s*a\/?c\.?|\s*accounts?)?|o\.?c\.?c\.?(\s*a\/?c\.?|\s*accounts?)?)$/i;
// bankGroupChecker indexes the groups once and remembers each answer: the second bank asks it for every ledger in the
// company, and a search through the group list for each ledger froze the app on a large company (karty, 16 Dec 2026).
function bankGroupChecker(groups = []) {
  const parentOf = new Map();
  for (const g of groups || []) if (g && g.name) parentOf.set(ledgerKey(g.name), String(g.parent || '').trim());
  const known = new Map();
  return (group) => {
    const start = ledgerKey(group);
    if (known.has(start)) return known.get(start);
    let name = String(group || '').trim(); let answer = false;
    for (let i = 0; name && i < 30; i += 1) {
      if (BANK_GROUP.test(name)) { answer = true; break; }
      const k = ledgerKey(name);
      if (known.has(k)) { answer = known.get(k); break; }
      const parent = parentOf.get(k);
      if (!parent || /^primary$/i.test(parent)) break;
      name = parent;
    }
    known.set(start, answer);
    return answer;
  };
}
function isBankGroup(group, groups = []) { return bankGroupChecker(groups)(group); }

// Tally amounts: negative = Debit, positive = Credit.
const side = (p) => (p < 0 ? 'Dr' : 'Cr');

function readVouchers(root) {
  return findAll(root, 'VOUCHER').map((v) => {
    const entries = [...kids(v, 'ALLLEDGERENTRIES.LIST'), ...kids(v, 'LEDGERENTRIES.LIST')].map((e) => {
      const amount = paise(val(e, 'AMOUNT'));
      const allocs = kids(e, 'BANKALLOCATIONS.LIST');
      const instruments = allocs.map((b) => val(b, 'INSTRUMENTNUMBER')).filter(Boolean);
      const instrumentDates = allocs.map((b) => tallyToIso(val(b, 'INSTRUMENTDATE'))).filter(Boolean);
      const bankersDates = allocs.map((b) => tallyToIso(val(b, 'BANKERSDATE'))).filter(Boolean);
      // Tally's own bank reconciliation lists a bank line only when its bank details say it was
      // transacted. A voucher saved on Tally's screen gets PAYMENTMODE "Transacted"; one imported
      // without it does not show there until it is opened and saved again.
      const paymentModes = allocs.map((b) => val(b, 'PAYMENTMODE')).filter(Boolean);
      const transactionTypes = allocs.map((b) => val(b, 'TRANSACTIONTYPE')).filter(Boolean);
      const bills = kids(e, 'BILLALLOCATIONS.LIST').map((b) => val(b, 'NAME')).filter(Boolean);
      return { ledger: val(e, 'LEDGERNAME'), amount: Math.abs(amount), side: side(amount), instruments, instrumentDates, bankersDates, allocations: allocs.length, paymentModes, transactionTypes, bills };
    }).filter((e) => e.ledger);
    return {
      date: tallyToIso(val(v, 'DATE')),
      number: val(v, 'VOUCHERNUMBER'),
      type: v.attrs.VCHTYPE || val(v, 'VOUCHERTYPENAME'),
      narration: val(v, 'NARRATION'),
      reference: val(v, 'REFERENCE'),
      cancelled: yes(val(v, 'ISCANCELLED')) || yes(val(v, 'ISDELETED')),
      optional: yes(val(v, 'ISOPTIONAL')),
      entries
    };
  });
}

function suggestLedgers(target, names) {
  const words = (s) => new Set(ledgerKey(s).split(/[^A-Z0-9]+/).filter(Boolean));
  const t = words(target);
  if (!t.size) return [];
  return [...new Set(names)].map((n) => {
    const w = words(n); let common = 0;
    for (const x of t) if (w.has(x)) common += 1;
    return { n, s: common / Math.max(t.size, w.size) };
  }).filter((x) => x.s >= 0.3).sort((a, b) => b.s - a.s).slice(0, 5).map((x) => x.n);
}

// ---------- operations ----------
async function testConnection(settings) {
  const s = cleanSettings(settings);
  const root = await ask(s, companiesRequest(), { timeout: 15000 });
  return { companies: readCompanies(root) };
}
async function listLedgers(settings) {
  const s = cleanSettings(settings);
  return { ledgers: readLedgers(await ask(s, ledgersRequest(s.company))) };
}

// One day's receipts in the bank ledger: every voucher of that day, not cancelled or optional, in which the bank
// ledger is debited (money in). Whatever the voucher type (Receipt, Journal, Contra), it counts.
function receiptsFrom(vouchers, ledger, day) {
  const target = ledgerKey(ledger);
  const out = [];
  for (const v of vouchers) {
    if (v.date && v.date !== day) continue;
    if (v.cancelled || v.optional) continue;
    const own = v.entries.filter((e) => ledgerKey(e.ledger) === target);
    if (!own.length) continue;
    const net = own.reduce((s, e) => s + (e.side === 'Dr' ? e.amount : -e.amount), 0);
    if (net <= 0) continue;
    const others = v.entries.filter((e) => ledgerKey(e.ledger) !== target).map((e) => e.ledger);
    out.push({
      date: v.date || day, voucher: v.number, type: v.type, narration: v.narration, amount: net,
      instruments: own.flatMap((e) => e.instruments || []), parties: [...new Set(others)],
      // Where else the UTR may be typed (Settings › UTR search): the voucher's Ref. No. and the bill names.
      reference: v.reference || '', bills: [...new Set(v.entries.flatMap((e) => e.bills || []))],
      // The transaction type Tally keeps on the bank line, to check after posting that it is the one sent.
      transactionType: [...new Set(own.flatMap((e) => e.transactionTypes || []))].join(', ')
    });
  }
  return out;
}

// Every voucher of that day that uses the bank ledger, with the bank's side as a signed amount: money in (the bank
// ledger debited) positive, money out (credited) negative. For the bank reconciliation.
function bankEntriesFrom(vouchers, ledger, day) {
  const target = ledgerKey(ledger);
  const out = [];
  for (const v of vouchers) {
    if (v.date && v.date !== day) continue;
    if (v.cancelled || v.optional) continue;
    const own = v.entries.filter((e) => ledgerKey(e.ledger) === target);
    if (!own.length) continue;
    const net = own.reduce((t, e) => t + (e.side === 'Dr' ? e.amount : -e.amount), 0);
    if (!net) continue;
    const others = v.entries.filter((e) => ledgerKey(e.ledger) !== target).map((e) => e.ledger);
    out.push({
      date: v.date || day, voucher: v.number, type: v.type, narration: v.narration, amount: net,
      instruments: own.flatMap((e) => e.instruments || []), instrumentDates: own.flatMap((e) => e.instrumentDates || []),
      bankersDate: own.flatMap((e) => e.bankersDates || [])[0] || '', parties: [...new Set(others)],
      bankDetails: !own.some((e) => e.allocations) ? 'none' : own.some((e) => (e.paymentModes || []).length) ? 'transacted' : 'no-mode'
    });
  }
  return out;
}

async function fetchReceipts(settings, ledger, days, options = {}) {
  return fetchLedgerDays(settings, ledger, days, receiptsFrom, options, 'receipts');
}
// The bank ledger's entries, money in and out, one date per request to Tally (never a range in one request).
async function fetchBankEntries(settings, ledger, days, options = {}) {
  const r = await fetchLedgerDays(settings, ledger, days, bankEntriesFrom, options, 'entries');
  return { ledger: r.ledger, entries: r.entries, method: r.method, quickError: r.quickError };
}

async function fetchLedgerDays(settings, ledger, days, pick, { tally = ask, onDay } = {}, key = 'receipts') {
  const s = cleanSettings(settings);
  if (!ledger) throw new Error('Set the Tally bank ledger for this bank in Settings first.');
  if (!days.length) throw new Error('The statement has no credit dates to check.');
  if (days.length > 31) throw new Error('The statement covers more than 31 days. Open one day (or a few days) at a time.');
  days.forEach(isoToTally);

  // 1. Is the ledger there? Only names travel, so a typo never costs a voucher pull.
  const ledgers = readLedgers(await tally(s, ledgersRequest(s.company)));
  const exact = ledgers.find((l) => ledgerKey(l.name) === ledgerKey(ledger));
  if (!exact) {
    const close = suggestLedgers(ledger, ledgers.map((l) => l.name));
    throw new Error(`Tally has no ledger called "${ledger}".${close.length ? ` Close names: ${close.join(', ')}.` : ' Press "Load ledger names" in Settings to pick it from the list.'}`);
  }

  // 2. Ask Tally for this ledger's vouchers, one day at a time. Only if that fails or finds nothing, check the Day Book.
  const receipts = []; const methods = new Set(); let quickError = '';
  let done = 0;
  for (const day of days) {
    if (onDay) onDay(done, days.length, day);
    done += 1;
    let vouchers = []; let err = '';
    try { vouchers = readVouchers(await tally(s, ledgerVouchersRequest(day, s.company, exact.name))); } catch (e) { err = e.message; quickError = err; }
    let found = pick(vouchers, exact.name, day);
    let method = 'quick';
    if (err || !vouchers.length) {
      const byDay = readVouchers(await tally(s, dayBookRequest(day, s.company)));
      const fromBook = pick(byDay, exact.name, day);
      if (err || fromBook.length) { found = fromBook; method = 'daybook'; }
    }
    methods.add(method);
    receipts.push(...found);
  }
  return { ledger: exact.name, [key]: receipts, method: [...methods].join(', '), quickError };
}

module.exports = {
  BUILT_IN_UTR_LABELS, cleanUtrLabels, cleanUtrSearch, UTR_SEARCH_KEYS, ruleScope, scopedMatch, ruleMatches,
  DEFAULTS, IMPORT_FIELDS, BANK_TEXT, LEGACY_BANKS, MAX_BANKS, cleanBanks, newBankId, bankIds, bankNameOf, cleanSettings, cleanPairs, pairListed, cleanRefRules, refRuleFor, branchRuleFor, cleanSkipWords, skipWordFor, skipWordMatches, MAX_SKIP_WORDS, cleanRules, cleanLedgerRules, ledgerRuleFor, typeFor, lineText, parseXml, readVouchers, readLedgers, readCompanies, receiptsFrom,
  companiesRequest, ledgersRequest, groupsRequest, readGroups, isBankGroup, bankGroupChecker, voucherTypesRequest, readVoucherTypes, assertCreateVouchersOnly, assertAlterOneVoucherOnly, alterXml, readImportResponse, postXml, dayBookRequest, ledgerVouchersRequest, assertReadOnly, decodeBody,
  typeVouchersRequest, fetchTypeVouchers, flattenVoucher, fetchFullVouchers, fetchVoucherDetails, kids, val, testConnection, listLedgers, fetchReceipts, fetchBankEntries, bankEntriesFrom, ledgerBalanceRequest, readLedgerBalance, ask, send, isoToTally, tallyToIso, ledgerKey, suggestLedgers
};
