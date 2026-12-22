'use strict';
// Save filters / Load filters (karty, 22 Dec 2026): every search rule ("filter") the app keeps goes into one file, so
// they can all be loaded back with one import, for example on another computer or after a reinstall.
// In the file: each bank account's name and Tally bank ledger (to find or make the same account here) and its five
// rule lists (send to ledger, transaction type, Ref/Cheque no. and branch in the narration, don't import), plus the
// UTR search (its labels, its not-a-UTR words and where it looks, 0.23.0) and the Inter Bank Transfer pairs, which every
// bank account uses. A rule's column mark ("[Ref No.] ", "[Description] ") is part of its text, so it travels as is.
// Never in the file: the Tally computer, port and company, voucher types, serial numbers, default ledgers and types,
// the license, people and passwords, colours, and anything read from a statement or from Tally.
const Tally = require('./tally.cjs');

const KIND = 'bank-receipt-check-filters';
const FORMAT = 1;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
// The rule lists of one bank account, how each is cleaned, how two entries are told apart, and how one reads.
const LISTS = [
  { key: 'LedgerRules', title: 'send to ledger', clean: Tally.cleanLedgerRules, id: (r) => r.match.toUpperCase(), same: (a, b) => Tally.ledgerKey(a.ledger) === Tally.ledgerKey(b.ledger) },
  { key: 'TypeRules', title: 'transaction type', clean: Tally.cleanRules, id: (r) => r.match.toUpperCase(), same: (a, b) => a.type.toUpperCase() === b.type.toUpperCase() },
  { key: 'RefRules', title: 'Ref/Cheque no. in narration', clean: Tally.cleanRefRules, id: (r) => r.toUpperCase(), same: () => true },
  { key: 'BranchRules', title: 'branch in narration', clean: Tally.cleanRefRules, id: (r) => r.toUpperCase(), same: () => true },
  { key: 'SkipWords', title: 'don\'t import', clean: Tally.cleanSkipWords, id: (r) => r.toUpperCase(), same: () => true }
];
const line = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// The file's content, from saved settings. savedAt and app are only for people reading the file.
function build(settings, { savedAt = new Date().toISOString(), app = '' } = {}) {
  const s = Tally.cleanSettings(settings || {});
  return {
    kind: KIND,
    format: FORMAT,
    app: String(app || ''),
    savedAt,
    banks: s.banks.map((b) => ({
      id: b.id,
      name: b.name,
      ledger: s[`${b.id}Ledger`] || '',
      ...Object.fromEntries(LISTS.map((l) => [l.key, s[`${b.id}${l.key}`] || []]))
    })),
    utrLabels: s.utrLabels || [],
    utrIgnore: s.utrIgnore || [],
    utrSearch: s.utrSearch,
    interBankPairs: s.interBankPairs || []
  };
}
// How many rules a file (or a saved settings' file) holds.
function count(file) {
  const banks = (file.banks || []).reduce((t, b) => t + LISTS.reduce((n, l) => n + (b[l.key] || []).length, 0), 0);
  return { banks: (file.banks || []).length, rules: banks, utrLabels: (file.utrLabels || []).length + (file.utrIgnore || []).length, interBankPairs: (file.interBankPairs || []).length };
}

// Reads a file's text. Refuses anything that is not a filters file saved by this app, in plain words.
function read(text) {
  const raw = String(text ?? '');
  if (Buffer.byteLength(raw, 'utf8') > MAX_FILE_BYTES) throw new Error('That file is too big to be a filters file.');
  let data;
  try { data = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch { throw new Error('That file is not a filters file saved by Bank Receipt Check.'); }
  if (!data || typeof data !== 'object' || data.kind !== KIND) throw new Error('That file is not a filters file saved by Bank Receipt Check.');
  if (!Number.isInteger(data.format) || data.format > FORMAT) throw new Error('That filters file was saved by a newer Bank Receipt Check. Update the app on this computer first.');
  const banks = [];
  for (const b of Array.isArray(data.banks) ? data.banks.slice(0, Tally.MAX_BANKS) : []) {
    const name = line(b?.name, 40);
    if (!name) continue;
    banks.push({ id: /^[a-z][a-z0-9]{1,15}$/.test(String(b?.id ?? '')) ? b.id : '', name, ledger: line(b?.ledger, 200), ...Object.fromEntries(LISTS.map((l) => [l.key, l.clean(b?.[l.key])])) });
  }
  return { savedAt: line(data.savedAt, 40), app: line(data.app, 20), banks, utrLabels: Tally.cleanUtrLabels(data.utrLabels), utrIgnore: Tally.cleanUtrLabels(data.utrIgnore, []),
    // Files saved before 0.23.0 have no UTR search ticks: loading them leaves this computer's ticks as they are.
    utrSearch: data.utrSearch && typeof data.utrSearch === 'object' ? Tally.cleanUtrSearch(data.utrSearch) : null,
    interBankPairs: Tally.cleanPairs(data.interBankPairs) };
}

// Joins a file's list into this computer's list: the file's entries first (an entry with the same text takes the
// file's ledger or type), then this computer's other entries, as they were. Counts what changed. The list keeps its
// own limit; entries past it are counted as left out.
function join(list, here, fromFile) {
  const ids = new Map(here.map((r) => [list.id(r), r]));
  const fileIds = new Set(fromFile.map(list.id));
  const merged = list.clean([...fromFile, ...here.filter((r) => !fileIds.has(list.id(r)))]);
  const kept = new Set(merged.map(list.id));
  let added = 0; let changed = 0;
  for (const r of fromFile) {
    if (!kept.has(list.id(r))) continue;
    const before = ids.get(list.id(r));
    if (!before) added += 1; else if (!list.same(before, r)) changed += 1;
  }
  const leftOut = new Set([...fromFile, ...here].map(list.id)).size - merged.length;
  return { merged, added, changed, leftOut };
}

// What loading a file would do to these settings: the settings to save and one line per bank account, without
// saving anything. A bank account in the file is the one here with the same name, else the one with the same Tally
// bank ledger, else one here in the same place that was never set up; failing all three it is added (name and ledger
// from the file), while there is room.
function plan(settings, file) {
  const s = Tally.cleanSettings(settings || {});
  const out = { banks: s.banks.map((b) => ({ ...b })) };
  const taken = new Set(); const report = [];
  for (const fb of file.banks || []) {
    let here = out.banks.find((b) => !taken.has(b.id) && b.name.toUpperCase() === fb.name.toUpperCase());
    if (!here && fb.ledger) here = out.banks.find((b) => !taken.has(b.id) && s[`${b.id}Ledger`] && Tally.ledgerKey(s[`${b.id}Ledger`]) === Tally.ledgerKey(fb.ledger));
    // A bank account here that was never set up (no Tally bank ledger), with the same place as in the file (the first
    // two are 'sbi' and 'other' on every computer), takes the file's name and ledger: a new computer starts with two.
    let filled = false;
    if (!here && fb.id) {
      const blank = out.banks.find((b) => !taken.has(b.id) && b.id === fb.id && !s[`${b.id}Ledger`]);
      if (blank) {
        here = blank; filled = true;
        blank.name = out.banks.some((b) => b !== blank && b.name.toUpperCase() === fb.name.toUpperCase()) ? blank.name : fb.name;
        out[`${blank.id}Ledger`] = fb.ledger;
      }
    }
    let isNew = false;
    if (!here) {
      if (out.banks.length >= Tally.MAX_BANKS) { report.push({ name: fb.name, skipped: `The app keeps at most ${Tally.MAX_BANKS} bank accounts, so this one was left out.` }); continue; }
      here = { id: Tally.newBankId(out.banks), name: fb.name };
      out.banks.push(here); isNew = true;
      out[`${here.id}Ledger`] = fb.ledger;
      out[`${here.id}NarrationAmount`] = true;
    }
    taken.add(here.id);
    const row = { name: fb.name, as: here.name, isNew, filled, added: 0, changed: 0, leftOut: 0, lists: {} };
    for (const l of LISTS) {
      const j = join(l, isNew ? [] : (s[`${here.id}${l.key}`] || []), fb[l.key] || []);
      out[`${here.id}${l.key}`] = j.merged;
      row.added += j.added; row.changed += j.changed; row.leftOut += j.leftOut;
      row.lists[l.key] = j.added + j.changed;
    }
    report.push(row);
  }
  const utr = join({ id: (r) => r, same: () => true, clean: Tally.cleanUtrLabels }, s.utrLabels || [], file.utrLabels || []);
  const pairs = join({ id: (p) => `${Tally.ledgerKey(p.bank)}|${Tally.ledgerKey(p.ledger)}`, same: () => true, clean: Tally.cleanPairs }, s.interBankPairs || [], file.interBankPairs || []);
  const ignore = join({ id: (r) => r, same: () => true, clean: (l) => Tally.cleanUtrLabels(l, []) }, s.utrIgnore || [], file.utrIgnore || []);
  out.utrLabels = utr.merged; out.utrIgnore = ignore.merged; out.interBankPairs = pairs.merged;
  const ticks = file.utrSearch ? Tally.UTR_SEARCH_KEYS.filter((k) => file.utrSearch[k] !== s.utrSearch[k]).length : 0;
  if (file.utrSearch) out.utrSearch = file.utrSearch;
  const total = report.reduce((t, r) => t + (r.added || 0) + (r.changed || 0), 0) + utr.added + ignore.added + pairs.added + ticks;
  return { settings: out, banks: report, utrLabels: { added: utr.added + ignore.added, leftOut: utr.leftOut + ignore.leftOut, ticks }, interBankPairs: { added: pairs.added, leftOut: pairs.leftOut }, total };
}

// A short default name for the saved file: "Bank Receipt Check filters 22-12-2026.json".
function fileName(today) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(today || ''));
  return `Bank Receipt Check filters${m ? ` ${m[3]}-${m[2]}-${m[1]}` : ''}.json`;
}

module.exports = { KIND, FORMAT, LISTS, MAX_FILE_BYTES, build, count, read, plan, join, fileName };
