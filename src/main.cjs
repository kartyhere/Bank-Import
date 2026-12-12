'use strict';
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const Tally = require('./tally.cjs');
const { readStatement } = require('./statement.cjs');
const { matchCredits, workbook } = require('./match.cjs');
const Post = require('./post.cjs');

app.commandLine.appendSwitch('lang', 'en-IN');

const MAX_FILE = 25 * 1024 * 1024;
let win = null;
const Days = require('./days.cjs');
const days = () => Days.store(path.join(app.getPath('userData'), 'days'));

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function loadSettings() {
  try { return Tally.cleanSettings(JSON.parse(fs.readFileSync(settingsFile(), 'utf8'))); } catch { return Tally.cleanSettings({}); }
}
function saveSettings(input) {
  const s = Tally.cleanSettings({ ...loadSettings(), ...(input || {}) });
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
  return s;
}
const ledgerFor = (s, bank) => (bank === 'other' ? s.otherLedger : s.sbiLedger);
const bankName = (s, bank) => (bank === 'other' ? s.otherName : 'SBI');

// Only the main window may call; errors go back as plain messages.
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!win || event.sender !== win.webContents) throw new Error('Not allowed.');
    try { return { ok: true, value: await fn(...args) }; } catch (error) { return { ok: false, error: String(error && error.message || error) }; }
  });
}

handle('settings:get', () => loadSettings());
handle('settings:save', (input) => saveSettings(input));
handle('tally:test', async (input) => Tally.testConnection(saveSettings(input)));
handle('tally:ledgers', async (input) => Tally.listLedgers(saveSettings(input)));

handle('app:today', () => Days.today());
handle('day:list', () => days().list());
handle('day:open', (date) => days().load(Days.checkDate(date)));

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
  const statement = { fileName: path.basename(file), openedAt: new Date().toISOString(), ...readStatement(fs.readFileSync(file), file) };
  return days().setStatement(date, Days.checkBank(bank), statement);
});

handle('statement:check', async (date, bank) => {
  Days.checkDate(date);
  const b = Days.checkBank(bank);
  const day = days().load(date);
  const entry = day.banks[b];
  if (!entry || !entry.statement) throw new Error('Open the statement for this date first.');
  const credits = entry.statement.credits.filter((c) => c.date === date);
  if (!credits.length) throw new Error('This statement has no credit lines dated on the date you are entering, so there is nothing to check. Open the right statement, or change the date.');
  const s = loadSettings();
  const ledger = ledgerFor(s, b);
  if (!ledger) throw new Error(`Set the Tally bank ledger for ${bankName(s, b)} in Settings first.`);
  const fetched = await Tally.fetchReceipts(s, ledger, [date]);
  const result = { ...matchCredits(credits, fetched.receipts), ledger: fetched.ledger, bank: bankName(s, b), method: fetched.method, checkedAt: new Date().toISOString() };
  return days().setResult(date, b, result);
});

handle('result:save', async (date, bank) => {
  Days.checkDate(date);
  const entry = days().load(date).banks[Days.checkBank(bank)];
  if (!entry || !entry.result) throw new Error('Check with Tally first.');
  const r = entry.result;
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
  const entry = days().load(date).banks[Days.checkBank(bank)];
  if (!entry || !entry.statement) throw new Error('Open the statement for this date first.');
  return entry;
}
const publicPlan = (p, s) => ({
  date: p.date, company: p.company, voucherType: p.voucherType, bankLedger: p.bankLedger,
  targetLedger: p.targetLedger, transactionType: p.transactionType, narrationAmount: p.narrationAmount,
  held: p.held, cleared: p.cleared, postedBefore: p.postedBefore, backupConfirmed: s.backupConfirmed,
  autoNumber: p.autoNumber, numbering: p.numbering, lastSerial: p.lastSerial, serialFrom: p.serialFrom, serialDate: p.serialDate,
  vouchers: p.vouchers.map((v) => ({ key: v.key, number: v.number, date: v.date, instrumentDate: v.instrumentDate, amount: v.amount, utr: v.utr, narration: v.narration, hold: !!v.hold, reason: v.reason || '' }))
});

handle('post:preview', async (date, bank) => {
  const entry = dayEntry(date, bank);
  const s = loadSettings();
  const p = await Post.plan(s, Days.checkBank(bank), date, entry.statement.credits, entry.posted || {});
  return publicPlan(p, s);
});

handle('post:run', async (date, bank, keys, backupConfirmed) => {
  const b = Days.checkBank(bank);
  const entry = dayEntry(date, b);
  if (!Array.isArray(keys) || !keys.length) throw new Error('Tick at least one entry to post.');
  let s = loadSettings();
  if (!s.backupConfirmed) {
    if (backupConfirmed !== true) throw new Error('Confirm that Tally has the backup company open before the first posting.');
    s = saveSettings({ backupConfirmed: true });
  }
  const p = await Post.plan(s, b, date, entry.statement.credits, entry.posted || {});
  const wanted = keys.map(String);
  const gone = wanted.filter((k) => !p.vouchers.some((v) => v.key === k));
  if (gone.length) throw new Error(`${gone.length} of the ticked entries ${gone.length === 1 ? 'is' : 'are'} no longer waiting to be posted (Tally now has ${gone.length === 1 ? 'it' : 'them'}, or ${gone.length === 1 ? 'it was' : 'they were'} posted already). Nothing was posted. Open the preview again.`);

  const run = await Post.post(s, p, wanted);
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
    days().setResult(date, b, { ...matchCredits(credits, receipts), ledger: fetched.ledger, bank: bankName(s, b), method: fetched.method, checkedAt: new Date().toISOString() });
  } catch (error) { readError = String(error && error.message || error); }
  const landed = Post.landed(run.done, receipts);
  return {
    posted: run.done.length, failed: run.failed ? { number: run.failed.voucher.number, amount: run.failed.voucher.amount, utr: run.failed.voucher.utr, message: run.failed.message } : null,
    company: p.company, notTried: run.notTried, landed, landedCount: landed.filter((l) => l.landed).length, readError,
    day: days().load(date)
  };
});

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 600,
    title: `Bank Receipt Check ${app.getVersion()}`,
    autoHideMenuBar: true,
    backgroundColor: '#0E0F1F',
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
  win.loadFile(path.join(__dirname, 'index.html'));
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
app.on('web-contents-created', (_e, contents) => contents.on('will-attach-webview', (e) => e.preventDefault()));
