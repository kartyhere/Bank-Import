'use strict';
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const Tally = require('./tally.cjs');
const { readStatement } = require('./statement.cjs');
const { matchCredits, applySkip, workbook, setUtrSearch, explainUtr } = require('./match.cjs');
const Post = require('./post.cjs');
const Fix = require('./fix.cjs');
const Reco = require('./reco.cjs');
const Filters = require('./filters.cjs');
const { readLines } = require('./statement.cjs');
const { ensureLicensed, licenseInfo, licenseKeyMatches, licenseExtra } = require('./license/gate.cjs');
const { signIn } = require('./login/gate.cjs');
const { createUserStore } = require('./login/users.cjs');

const LICENSE_OPTS = { appId: 'bank-receipt-check', appName: 'Bank Receipt Check', contact: 'Ask Karthik for one.' };
// Sign-in (0.19.0): asked every time the app opens, after the license key, and again after 5 minutes without use.
// A window test can shorten the wait, but never in the packaged app.
const IDLE_MS = (!app.isPackaged && Number(process.env.LOGIN_TEST_IDLE_MS)) || 5 * 60 * 1000;
let users = null;
// A copy of the people is kept beside the license (0.20.1), so deleting users.json alone doesn't reset the sign-in.
const userStore = () => (users = users || createUserStore({
  file: path.join(app.getPath('userData'), 'users.json'),
  backup: { save: (data) => licenseExtra(LICENSE_OPTS, 'people', data), load: () => licenseExtra(LICENSE_OPTS, 'people') },
}));
let currentUser = null;

app.commandLine.appendSwitch('lang', 'en-IN');

const MAX_FILE = 25 * 1024 * 1024;
let win = null;
const Days = require('./days.cjs');
const days = () => Days.store(path.join(app.getPath('userData'), 'days'));

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
// Settings › UTR search (labels, not-a-UTR words, where to look) is handed to the matching each time settings are read or saved.
function loadSettings() {
  let s;
  try { s = Tally.cleanSettings(JSON.parse(fs.readFileSync(settingsFile(), 'utf8'))); } catch { s = Tally.cleanSettings({}); }
  setUtrSearch(s);
  return s;
}
function saveSettings(input) {
  const s = Tally.cleanSettings({ ...loadSettings(), ...(input || {}) });
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
  setUtrSearch(s);
  return s;
}
// Progress to the page: { phase, done, total, label }.
const progress = (phase, done, total, label) => { if (win) win.webContents.send('progress', { phase, done, total, label }); };
// Counts the requests to Tally while checking: ledger list, the date's vouchers (Day Book if needed), then matching.
function countingTally(phase, total) {
  let n = 0;
  progress(phase, 0, total, 'Asking Tally for the ledger list…');
  return async (settings, xml) => {
    const r = await Tally.ask(settings, xml);
    n += 1;
    progress(phase, Math.min(n, total - 1), total, n === 1 ? 'Reading the receipts for the date…' : 'Reading the date\'s vouchers…');
    return r;
  };
}
const ledgerFor = (s, bank) => s[`${bank}Ledger`] || '';
const bankName = (s, bank) => Tally.bankNameOf(s, bank) || 'Bank';
// A bank account the page names must be one of the accounts in Settings.
function bankOf(bank) {
  const b = Days.checkBank(bank);
  if (!Tally.bankIds(loadSettings()).includes(b)) throw new Error('That bank account is not in Settings any more.');
  return b;
}

// Only the main window may call, and only while someone is signed in; errors go back as plain messages.
// Every call counts as use of the app, and a call still running (a check, posting, a file dialog) keeps the app
// from signing out on its own until it ends.
let running = 0;
let lastUse = Date.now();
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!win || event.sender !== win.webContents) throw new Error('Not allowed.');
    if (!currentUser) return { ok: false, error: 'Sign in first.' };
    running += 1; lastUse = Date.now();
    try { return { ok: true, value: await fn(...args) }; } catch (error) { return { ok: false, error: String(error && error.message || error) }; } finally { running -= 1; lastUse = Date.now(); }
  });
}

// Signed in, the people who may sign in here, and signing out (Settings > People, sidebar).
handle('session:who', () => ({ name: currentUser, idleMinutes: Math.max(1, Math.round(IDLE_MS / 60000)) }));
handle('session:active', () => true);
handle('session:signOut', () => { setTimeout(() => lock(null), 0); return true; });
handle('users:list', () => userStore().list().map((u) => ({ ...u, you: u.name.toUpperCase() === String(currentUser).toUpperCase() })));
handle('users:add', (name, password, repeat) => userStore().add(String(name ?? '').slice(0, 60), String(password ?? '').slice(0, 80), String(repeat ?? '').slice(0, 80)));
handle('users:password', (name, password, repeat) => userStore().setPassword(String(name ?? '').slice(0, 60), String(password ?? '').slice(0, 80), String(repeat ?? '').slice(0, 80)));
handle('users:remove', (name) => userStore().remove(String(name ?? '').slice(0, 60), currentUser));

handle('settings:get', () => loadSettings());
handle('settings:save', (input) => saveSettings(input));
// A new bank account, with its name and Tally bank ledger; its other settings are filled in on its own section.
handle('bank:add', (name, ledger) => {
  const s = loadSettings();
  const title = String(name ?? '').replace(/\s+/g, ' ').trim();
  if (!title) throw new Error('Type the name of the bank account.');
  if (s.banks.length >= Tally.MAX_BANKS) throw new Error(`The app keeps at most ${Tally.MAX_BANKS} bank accounts.`);
  if (s.banks.some((b) => b.name.toUpperCase() === title.toUpperCase())) throw new Error(`There is already a bank account called "${title}".`);
  const id = Tally.newBankId(s.banks);
  const saved = saveSettings({ banks: [...s.banks, { id, name: title }], [`${id}Ledger`]: ledger, [`${id}NarrationAmount`]: true });
  return { id, settings: saved };
});
// Takes a bank account and its settings out of the app. Its pages on each date stay on this computer, unused.
handle('bank:remove', (id) => {
  const s = loadSettings();
  if (!s.banks.some((b) => b.id === id)) throw new Error('That bank account is not in Settings.');
  if (s.banks.length <= 1) throw new Error('Keep at least one bank account.');
  return saveSettings({ banks: s.banks.filter((b) => b.id !== id) });
});
// Settings › Save and load filters (karty, 22 Dec 2026): every search rule in one file, and back again. The file holds
// no Tally connection, serial numbers, license, people or passwords (see filters.cjs). Loading shows what would change
// first (filters:open); nothing is saved until filters:apply, which works it out again from the settings saved then.
let pendingFilters = null;
handle('filters:save', async () => {
  const s = loadSettings();
  const data = Filters.build(s, { app: app.getVersion() });
  const n = Filters.count(data);
  if (!n.rules && !n.utrLabels && !n.interBankPairs) throw new Error('There are no filters to save yet.');
  const pick = await dialog.showSaveDialog(win, {
    title: 'Save the filters to a file',
    defaultPath: Filters.fileName(Days.today()),
    filters: [{ name: 'Bank Receipt Check filters', extensions: ['json'] }]
  });
  if (pick.canceled || !pick.filePath) return null;
  fs.writeFileSync(pick.filePath, JSON.stringify(data, null, 2), 'utf8');
  return { saved: path.basename(pick.filePath), ...n };
});
handle('filters:open', async () => {
  pendingFilters = null;
  const pick = await dialog.showOpenDialog(win, {
    title: 'Load filters from a file',
    properties: ['openFile'],
    filters: [{ name: 'Bank Receipt Check filters', extensions: ['json'] }]
  });
  if (pick.canceled || !pick.filePaths.length) return null;
  const file = pick.filePaths[0];
  if (fs.statSync(file).size > Filters.MAX_FILE_BYTES) throw new Error('That file is too big to be a filters file.');
  const data = Filters.read(fs.readFileSync(file, 'utf8'));
  const p = Filters.plan(loadSettings(), data);
  pendingFilters = { data, file: path.basename(file) };
  return { file: pendingFilters.file, savedAt: data.savedAt, banks: p.banks, utrLabels: p.utrLabels, interBankPairs: p.interBankPairs, total: p.total };
});
handle('filters:apply', async () => {
  if (!pendingFilters) throw new Error('Choose the filters file again.');
  const { data, file } = pendingFilters; pendingFilters = null;
  const p = Filters.plan(loadSettings(), data);
  const saved = saveSettings(p.settings);
  return { file, settings: saved, banks: p.banks, utrLabels: p.utrLabels, interBankPairs: p.interBankPairs, total: p.total };
});
handle('filters:cancel', () => { pendingFilters = null; return true; });
// Settings › UTR search: what the search finds in a narration typed in, with the labels, not-a-UTR words and ticks on
// screen (nothing is saved). utr: six digits, or a statement line whose numbers are all tried.
handle('utr:try', (narration, utr, labels, extra) => {
  loadSettings();
  const x = extra && typeof extra === 'object' ? extra : {};
  const opts = { ignore: Tally.cleanUtrLabels(x.ignore, []), ...Tally.cleanUtrSearch(x.search) };
  return { builtIn: [...Tally.BUILT_IN_UTR_LABELS], ...explainUtr(String(narration || '').slice(0, 500), String(utr || '').slice(0, 300), Array.isArray(labels) ? labels : [], opts) };
});
handle('tally:test', async (input) => Tally.testConnection(saveSettings(input)));
handle('tally:ledgers', async (input) => Tally.listLedgers(saveSettings(input)));

handle('app:today', () => Days.today());
handle('day:list', () => days().list());
// The don't-import list is applied again whenever a date is opened, so a word added or removed since the check counts
// at once (no new read of Tally). Posting always matches afresh with the list as it is.
const skipWordsFor = (s, b) => Tally.cleanSkipWords(s[`${b}SkipWords`]);
// Lines waiting to be imported carry their key, so the page can show the ledger picked for them (other bank).
function withSkip(day) {
  const s = loadSettings();
  for (const [b, e] of Object.entries(day.banks || {})) {
    if (!e || !e.result || !Array.isArray(e.result.notEntered)) continue;
    e.result = applySkip(e.result, skipWordsFor(s, b));
    const posted = e.posted || {};
    for (const k of ['notEntered', 'toCheck']) e.result[k] = (e.result[k] || []).map((c) => { const key = Post.creditKey(c); return { ...c, key, postedAs: posted[key] ? (posted[key].number || 'a number from Tally') : c.postedAs }; });
  }
  return day;
}
handle('day:open', (date) => withSkip(days().load(Days.checkDate(date))));
// The ledger for one entry of the second bank, picked in the posting preview (no Tally read; checked again before posting).
handle('day:pickLedger', (date, bank, key, ledger) => { days().setLedger(Days.checkDate(date), bank, key, ledger); return true; });
handle('day:narrationAmount', (date, bank, value) => { days().setNarrationAmount(Days.checkDate(date), bank, value === true ? true : value === false ? false : null); return true; });
handle('day:pickType', (date, bank, key, type) => { days().setType(Days.checkDate(date), bank, key, type, Post.TRANSACTION_TYPES); return true; });

handle('statement:open', async (date, bank) => {
  Days.checkDate(date);
  const pick = await dialog.showOpenDialog(win, {
    title: 'Open the bank statement',
    properties: ['openFile'],
    filters: [{ name: 'Bank statement', extensions: ['xlsx', 'xls', 'csv'] }]
  });
  if (pick.canceled || !pick.filePaths.length) return null;
  const file = pick.filePaths[0];
  if (fs.statSync(file).size > MAX_FILE) throw new Error('That file is larger than 25 MB. Open one day\'s statement.');
  const statement = { fileName: path.basename(file), openedAt: new Date().toISOString(), ...readStatement(fs.readFileSync(file), file, { date }) };
  return days().setStatement(date, bankOf(bank), statement);
});

// The last entry by serial number for the bank's voucher type (any ledger, as Tally's Statistics lists the type):
// read one date at a time, from today back to the latest date with a voucher of that type (up to 31 days back). Needs the voucher type in Settings; a failure here never stops the check.
async function lastFor(s, b, fetched, date) {
  const cfg = Post.importSettings(s, b);
  if (!cfg.voucherType) return { found: false, noType: true };
  try {
    progress('check', 2, 3, 'Looking for the last entry by serial number…');
    return Post.publicLast(await Post.lastEntry(s, cfg.voucherType, date, { tally: Tally.ask, pasted: cfg.lastSerial, today: Days.today() }));
  } catch (err) { return { found: false, error: err.message }; }
}

handle('statement:check', async (date, bank) => checkDay(date, bankOf(bank)));
// One date's check with Tally (one date per request). Also used by the several-days section, one date after another.
async function checkDay(date, b) {
  Days.checkDate(date);
  const day = days().load(date);
  const entry = day.banks[b];
  const s0 = loadSettings();
  if (!entry || !entry.statement) {
    // No statement yet: list the date's receipts already in Tally.
    const ledger = ledgerFor(s0, b);
    if (!ledger) throw new Error(`Set the Tally bank ledger for ${bankName(s0, b)} in Settings first.`);
    const fetched = await Tally.fetchReceipts(s0, ledger, [date], { tally: countingTally('check', 3) });
    const last = await lastFor(s0, b, fetched, date);
    progress('check', 3, 3, 'Done');
    return withSkip(days().setResult(date, b, { ...matchCredits([], fetched.receipts), noStatement: true, lastEntry: last, ledger: fetched.ledger, bank: bankName(s0, b), method: fetched.method, checkedAt: new Date().toISOString() }));
  }
  const credits = entry.statement.credits.filter((c) => c.date === date);
  if (!credits.length) throw new Error('This statement has no credit lines dated on the date you are entering, so there is nothing to check. Open the right statement, or change the date.');
  const s = loadSettings();
  const ledger = ledgerFor(s, b);
  if (!ledger) throw new Error(`Set the Tally bank ledger for ${bankName(s, b)} in Settings first.`);
  const fetched = await Tally.fetchReceipts(s, ledger, [date], { tally: countingTally('check', 3) });
  const last = await lastFor(s, b, fetched, date);
  progress('check', 2, 3, 'Matching the statement with Tally…');
  const result = { ...matchCredits(credits, fetched.receipts, { skipWords: skipWordsFor(s, b), posted: entry.posted || {}, keyOf: Post.creditKey }), lastEntry: last, ledger: fetched.ledger, bank: bankName(s, b), method: fetched.method, checkedAt: new Date().toISOString() };
  const saved = days().setResult(date, b, result);
  progress('check', 3, 3, 'Done');
  return withSkip(saved);
}

handle('result:save', async (date, bank) => {
  Days.checkDate(date);
  const entry = days().load(date).banks[bankOf(bank)];
  if (!entry || !entry.result) throw new Error('Check with Tally first.');
  if (!entry.statement) throw new Error('Upload the statement first; then the check can be saved as Excel.');
  const r = applySkip(entry.result, skipWordsFor(loadSettings(), bankOf(bank)));
  const pick = await dialog.showSaveDialog(win, {
    title: 'Save the check as Excel',
    defaultPath: `Bank receipt check ${r.bank} ${date}.xlsx`,
    filters: [{ name: 'Excel', extensions: ['xlsx'] }]
  });
  if (pick.canceled || !pick.filePath) return null;
  fs.writeFileSync(pick.filePath, workbook(r, { bank: r.bank, ledger: r.ledger, date, otherDates: entry.statement.credits.filter((c) => c.date !== date) }));
  return { saved: path.basename(pick.filePath) };
});

// Posting to Tally. Nothing is posted until the preview has been shown and the Post button pressed. Each step reads
// Tally afresh, so lines entered in Tally meanwhile drop out, and lines posted before are never offered again.
function dayEntry(date, bank) {
  Days.checkDate(date);
  const entry = days().load(date).banks[bankOf(bank)];
  if (!entry || !entry.statement) throw new Error('Open the statement for this date first.');
  return entry;
}
const publicPlan = (p, s) => ({
  date: p.date, company: p.company, voucherType: p.voucherType, bankLedger: p.bankLedger,
  targetLedger: p.targetLedger, interBank: !!p.interBank, perEntry: !!p.perEntry, allInterBank: !!p.allInterBank, ledgers: p.ledgers || [], transactionType: p.transactionType, narrationAmount: p.narrationAmount, narrationAmountDefault: p.narrationAmountDefault, narrationAmountFrom: p.narrationAmountFrom,
  held: p.held, cleared: p.cleared, skipped: p.skipped || 0, postedBefore: p.postedBefore, backupConfirmed: s.backupConfirmed,
  autoNumber: p.autoNumber, numbering: p.numbering, numberClash: (p.numberClash || []).map((c) => ({ voucher: c.voucher, date: c.date })), lastSerial: p.lastSerial, serialFrom: p.serialFrom, serialDate: p.serialDate, lastEntry: p.lastEntry,
  transactionTypes: Post.TRANSACTION_TYPES,
  vouchers: p.vouchers.map((v) => ({ key: v.key, transactionType: v.transactionType, typeRule: v.typeRule, refRule: v.refRule || '', number: v.number, date: v.date, instrumentDate: v.instrumentDate, amount: v.amount, utr: v.utr, narration: v.narration, otherNarration: v.otherNarration || '', hold: !!v.hold, reason: v.reason || '',
    targetLedger: v.targetLedger, ledgerFrom: v.ledgerFrom || 'default', ledgerRule: v.ledgerRule || '', fallbackLedger: v.fallbackLedger || '', fallbackFrom: v.fallbackFrom || 'default', fallbackRule: v.fallbackRule || '',
    billWise: !!v.billWise, lineInterBank: !!v.interBank, ledgerInterBank: !!v.ledgerInterBank, typeFrom: v.typeFrom || 'default', autoType: v.autoType || '', autoFrom: v.autoFrom || 'default', lineMode: Post.transferModeFor(`${v.description || ''} ${v.narration || ''}`), ownType: v.ownType || '', ownTypeRule: v.ownTypeRule || '', ledgerMissing: v.ledgerMissing || '', noType: v.noType || '' }))
});

handle('post:preview', async (date, bank) => {
  const entry = dayEntry(date, bank);
  const s = loadSettings();
  const p = await Post.plan(s, bankOf(bank), date, entry.statement.credits, entry.posted || {}, { today: Days.today(), ledgerPicks: entry.ledgers || {}, typePicks: entry.types || {}, narrationAmount: entry.narrationAmount });
  return publicPlan(p, s);
});

// Only one posting at a time: a second press while one runs would post the same lines again.
let postingNow = false;
handle('post:run', async (...args) => {
  if (postingNow) throw new Error('Posting is already running. Wait for it to finish.');
  postingNow = true;
  try { return await postRun(...args); } finally { postingNow = false; }
});
async function postRun(date, bank, keys, backupConfirmed, expectSerial, expectLedgers, expectTypes, expectAmount) {
  const b = bankOf(bank);
  const entry = dayEntry(date, b);
  if (!Array.isArray(keys) || !keys.length) throw new Error('Tick at least one entry to post.');
  let s = loadSettings();
  if (!s.backupConfirmed) {
    if (backupConfirmed !== true) throw new Error('Confirm that Tally has the backup company open before the first posting.');
    s = saveSettings({ backupConfirmed: true });
  }
  const p = await Post.plan(s, b, date, entry.statement.credits, entry.posted || {}, { today: Days.today(), ledgerPicks: entry.ledgers || {}, typePicks: entry.types || {}, narrationAmount: entry.narrationAmount });
  // Tally reserves no numbers for a preview: the plan above read the voucher type's last number again just now. If it
  // moved since the preview (someone entered a voucher of that type), nothing is posted and the preview comes back with
  // the new numbers to confirm again.
  if (!p.autoNumber && typeof expectSerial === 'string' && expectSerial.trim().toUpperCase() !== String(p.lastSerial || '').trim().toUpperCase()) {
    return { moved: true, was: expectSerial, plan: publicPlan(p, s) };
  }
  const wanted = keys.map(String);
  const gone = wanted.filter((k) => !p.vouchers.some((v) => v.key === k));
  if (gone.length) throw new Error(`${gone.length} of the ticked entries ${gone.length === 1 ? 'is' : 'are'} no longer waiting to be posted (Tally now has ${gone.length === 1 ? 'it' : 'them'}, or ${gone.length === 1 ? 'it was' : 'they were'} posted already). Nothing was posted. Open the preview again.`);
  const chosen = p.vouchers.filter((v) => wanted.includes(v.key));
  const bad = chosen.filter((v) => v.ledgerMissing || v.noType);
  if (bad.length) throw new Error(`${bad.length} ticked entr${bad.length === 1 ? 'y has' : 'ies have'} no ledger Tally knows or no transaction type: ${bad[0].ledgerMissing || bad[0].noType} Nothing was posted.`);
  // The ledger each ticked entry goes to must be the one the preview showed.
  if (expectLedgers && typeof expectLedgers === 'object') {
    const moved = chosen.filter((v) => Tally.ledgerKey(expectLedgers[v.key]) !== Tally.ledgerKey(v.targetLedger));
    if (moved.length) throw new Error(`The ledger of ${moved.length} ticked entr${moved.length === 1 ? 'y' : 'ies'} is not the one shown (${moved[0].targetLedger} now). Nothing was posted. Open the preview again.`);
  }
  // The narrations go in with or without the amount, as the preview showed them.
  if (typeof expectAmount === 'boolean' && expectAmount !== !!p.narrationAmount) {
    throw new Error(`The narrations would go in ${p.narrationAmount ? 'with' : 'without'} the amount, not as shown. Nothing was posted. Open the preview again.`);
  }
  // And the transaction type each ticked entry goes in with must be the one the preview showed (karty, 17 Dec 2026).
  if (expectTypes && typeof expectTypes === 'object') {
    const changed = chosen.filter((v) => String(expectTypes[v.key] || '') !== String(v.transactionType || ''));
    if (changed.length) throw new Error(`The transaction type of ${changed.length} ticked entr${changed.length === 1 ? 'y' : 'ies'} is not the one shown (${changed[0].transactionType || 'none'} now). Nothing was posted. Open the preview again.`);
  }

  const run = await Post.post(s, p, wanted, { onProgress: ({ done, total, posted, ledger, batch, batches }) => progress('post', done, total + 1, done < total ? `${batches > 1 ? `Batch ${batch} of ${batches} (${ledger}) · ` : ''}Posting ${done + 1} of ${total} · ${posted} posted` : `${posted} of ${total} posted · reading back from Tally…`) });
  if (run.done.length) {
    days().addPosted(date, b, run.done);
    if (!p.autoNumber) saveSettings({ [`${b}LastSerial`]: run.done[run.done.length - 1].number });
  }

  // Read back from Tally and check what landed (one date only).
  let readError = ''; let receipts = [];
  try {
    const rs = { ...loadSettings(), company: p.company };
    const fetched = await Tally.fetchReceipts(rs, p.bankLedger, [date]);
    receipts = fetched.receipts;
    const credits = entry.statement.credits.filter((c) => c.date === date);
    let lastAfter = null;
    try { lastAfter = Post.publicLast(await Post.lastEntry(rs, p.voucherType, date, { pasted: Post.importSettings(loadSettings(), b).lastSerial, today: Days.today() })); } catch (e) { lastAfter = { found: false, error: e.message }; }
    days().setResult(date, b, { ...matchCredits(credits, receipts, { skipWords: skipWordsFor(loadSettings(), b), posted: days().load(date).banks[b].posted || {}, keyOf: Post.creditKey }), lastEntry: lastAfter, ledger: fetched.ledger, bank: bankName(s, b), method: fetched.method, checkedAt: new Date().toISOString() });
  } catch (error) { readError = String(error && error.message || error); }
  const landed = Post.landed(run.done, receipts);
  progress('post', wanted.length + 1, wanted.length + 1, `${run.done.length} posted, ${landed.filter((l) => l.landed).length} found in Tally`);
  return {
    posted: run.done.length, failed: run.failed ? { number: run.failed.voucher.number, amount: run.failed.voucher.amount, utr: run.failed.voucher.utr, message: run.failed.message } : null,
    company: p.company, notTried: run.notTried, landed, landedCount: landed.filter((l) => l.landed).length, readError,
    day: withSkip(days().load(date))
  };
}

// ---------- Several days in one statement (0.21.0): src/multi-ipc.cjs ----------
require('./multi-ipc.cjs').register({ handle, dialog, getWin: () => win, days, loadSettings, bankOf, checkDay, withSkip, progress, MAX_FILE, Post, Tally });

// ---------- Bank reconciliation (read only) ----------
// The statement opened for the reconciliation is kept per bank in <userData>/reco/<bank>.json, with the last result.
const recoFile = (bank) => path.join(app.getPath('userData'), 'reco', `${Days.checkBank(bank)}.json`);
function loadReco(bank) { try { return JSON.parse(fs.readFileSync(recoFile(bank), 'utf8')); } catch { return { statement: null, result: null }; } }
function saveReco(bank, data) {
  fs.mkdirSync(path.dirname(recoFile(bank)), { recursive: true });
  fs.writeFileSync(recoFile(bank), JSON.stringify(data));
  return data;
}
// A result saved by an older version has the balance figures in place of the totals check: work the check out again.
handle('reco:get', async (bank) => {
  const data = loadReco(bank);
  if (data.result && data.result.summary && !data.result.totals) data.result = { ...data.result, totals: Reco.totals(data.result.summary) };
  return data;
});
handle('reco:openStatement', async (bank) => {
  const pick = await dialog.showOpenDialog(win, {
    title: 'Open the bank statement for the reconciliation',
    properties: ['openFile'],
    filters: [{ name: 'Bank statement', extensions: ['xlsx', 'xls', 'csv'] }]
  });
  if (pick.canceled || !pick.filePaths.length) return null;
  const file = pick.filePaths[0];
  if (fs.statSync(file).size > MAX_FILE) throw new Error('That file is larger than 25 MB.');
  const statement = { fileName: path.basename(file), openedAt: new Date().toISOString(), ...readLines(fs.readFileSync(file), file) };
  return saveReco(bank, { statement, result: null });
});
handle('reco:run', async (bank, from, to) => {
  const b = bankOf(bank);
  const data = loadReco(b);
  if (!data.statement) throw new Error('Open the bank statement first.');
  const dates = Reco.periodDays(from, to);
  const s = loadSettings();
  const ledger = ledgerFor(s, b);
  if (!ledger) throw new Error(`Set the Tally bank ledger for ${bankName(s, b)} in Settings first.`);
  const total = dates.length + 1;
  progress('reco', 0, total, 'Connecting to Tally…');
  const fetched = await Tally.fetchBankEntries(s, ledger, dates, { onDay: (done, n, day) => progress('reco', done + 1, total, `Reading Tally: date ${done + 1} of ${n} (${day.split('-').reverse().join('/')})`) });
  const lines = data.statement.lines.filter((l) => l.date >= from && l.date <= to);
  const outside = data.statement.lines.length - lines.length;
  const r = Reco.reconcile(lines, fetched.entries, { from, to });
  const result = { ...r, totals: Reco.totals(r.summary), outside, ledger: fetched.ledger, bank: bankName(s, b), method: fetched.method, checkedAt: new Date().toISOString() };
  progress('reco', total, total, `Done: ${r.pairs.length} matched`);
  return saveReco(b, { statement: data.statement, result });
});
// Settings: compare two vouchers field by field (read only, one date).
handle('diag:vouchers', async (day, voucherType) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || ''))) throw new Error('Pick the date of the two vouchers first.');
  return Tally.fetchVoucherDetails(loadSettings(), String(voucherType || '').trim(), day);
});
// Settings: receipts posted before 0.10.3 that Tally keeps out of its bank reconciliation (one date). Reading is read
// only; fixing changes only the ticked vouchers, after the person confirms on screen, one voucher per request.
const publicFix = (p) => ({
  day: p.day, bank: p.bank, company: p.company, voucherType: p.voucherType, bankLedger: p.bankLedger, targetLedger: p.targetLedger,
  targetLedgers: p.anyLedger ? ['any ledger'] : (p.targetLedgers || [p.targetLedger]),
  fixable: p.fixable.map((r) => ({ number: r.number, amount: r.amount, narration: r.narration, transactionType: r.now.transactionType, ledger: r.targetLedger || p.targetLedger })),
  byHand: p.byHand.map((r) => ({ number: r.number, amount: r.amount, narration: r.narration, why: r.why })), right: p.right.length
});
handle('fix:read', async (day, bank) => publicFix(await Fix.plan(loadSettings(), bankOf(bank), String(day || ''))));
handle('fix:run', async (day, bank, numbers, company) => {
  if (!Array.isArray(numbers) || !numbers.length) throw new Error('Tick at least one receipt to fix.');
  const s = loadSettings();
  const p = await Fix.plan(s, bankOf(bank), String(day || ''));
  if (company && Tally.ledgerKey(company) !== Tally.ledgerKey(p.company)) throw new Error(`Tally now has "${p.company}" open, not "${company}". Nothing was changed. Find the receipts again.`);
  const wanted = numbers.map(String);
  const gone = wanted.filter((n) => !p.fixable.some((r) => String(r.number) === n));
  if (gone.length) throw new Error(`${gone.length} of the ticked receipts no longer need fixing or are no longer in Tally on that date. Nothing was changed. Find the receipts again.`);
  const r = await Fix.run(s, p, wanted);
  return { ...r, company: p.company };
});
handle('diag:save', async (text) => {
  const pick = await dialog.showSaveDialog(win, {
    title: 'Save the voucher comparison',
    defaultPath: 'Voucher comparison.txt',
    filters: [{ name: 'Text', extensions: ['txt'] }]
  });
  if (pick.canceled || !pick.filePath) return null;
  fs.writeFileSync(pick.filePath, String(text || ''), 'utf8');
  return pick.filePath;
});
handle('reco:save', async (bank) => {
  const data = loadReco(bank);
  if (!data.result) throw new Error('Reconcile with Tally first.');
  const r = data.result;
  const pick = await dialog.showSaveDialog(win, {
    title: 'Save the reconciliation as Excel',
    defaultPath: `Bank reconciliation ${r.bank} ${r.from} to ${r.to}.xlsx`,
    filters: [{ name: 'Excel', extensions: ['xlsx'] }]
  });
  if (pick.canceled || !pick.filePath) return null;
  fs.writeFileSync(pick.filePath, Reco.recoWorkbook(r, { bank: r.bank, ledger: r.ledger, fileName: data.statement && data.statement.fileName }));
  return { saved: path.basename(pick.filePath) };
});

// The sign-in window. canReset: a forgotten password can be reset with this computer's license key.
// 0.20.1 (karty, 21 Dec 2026: a key can only be seen once, so it can't be typed again): setting sign-in up never asks
// for the license key. The people come back from the copy beside the license if users.json is deleted.
function askToSignIn(notice) {
  return signIn({
    appName: 'Bank Receipt Check',
    store: userStore(),
    notice,
    canReset: () => licenseInfo(LICENSE_OPTS).state === 'ok',
    keyMatches: (key) => licenseKeyMatches(LICENSE_OPTS, key),
  });
}

// Signing out hides the main window (the page keeps its place) and shows the sign-in window. Signing in again shows
// the main window where it was; closing the sign-in window quits the app.
let locking = false;
async function lock(notice) {
  if (locking || !currentUser || !win) return;
  locking = true;
  currentUser = null;
  const asked = askToSignIn(notice);
  if (win && !win.isDestroyed()) win.hide();
  const name = await asked;
  locking = false;
  if (!name) { app.quit(); return; }
  currentUser = name;
  lastUse = Date.now();
  if (win && !win.isDestroyed()) { win.show(); win.focus(); win.webContents.send('session', { name }); } else createWindow();
}

// 5 minutes with no key, click or scroll in the main window and nothing running: sign out on its own.
setInterval(() => {
  if (!currentUser || !win || locking) return;
  if (running > 0) { lastUse = Date.now(); return; }
  if (Date.now() - lastUse >= IDLE_MS) lock(`Signed out after ${Math.round(IDLE_MS / 60000)} minutes without use. Sign in again to carry on where you were.`);
}, Math.min(15 * 1000, Math.ceil(IDLE_MS / 4))).unref();

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 600,
    title: `Bank Receipt Check ${app.getVersion()}`,
    autoHideMenuBar: true,
    backgroundColor: '#121316',
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // Any key in the window counts as use (clicks and scrolling are reported by the page).
  win.webContents.on('before-input-event', () => { lastUse = Date.now(); });
  win.once('ready-to-show', () => { if (currentUser) win.show(); });
  win.on('closed', () => { win = null; });
  win.loadFile(path.join(__dirname, 'index.html'));
}

// License key: asked for once per computer before anything else. Off while src/license/config.json is empty.
// Then the sign-in window, every time the app opens (first time on a computer: set a user name and password).
app.whenReady().then(async () => {
  const allowed = await ensureLicensed(LICENSE_OPTS);
  if (!allowed) { app.quit(); return; }

  // Window tests only, never in the packaged app: skip the sign-in as a made-up user.
  const testUser = !app.isPackaged && process.env.LOGIN_TEST_USER;
  const name = testUser ? String(testUser) : await askToSignIn(null);
  if (!name) { app.quit(); return; }
  currentUser = name;
  lastUse = Date.now();
  createWindow();
});
// While the sign-in window replaces the main window nothing closes, so this only fires when the app is really closed.
app.on('window-all-closed', () => { if (!locking) app.quit(); });
app.on('web-contents-created', (_e, contents) => contents.on('will-attach-webview', (e) => e.preventDefault()));
