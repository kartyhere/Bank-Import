'use strict';
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const Tally = require('./tally.cjs');
const { readStatement } = require('./statement.cjs');
const { matchCredits, workbook } = require('./match.cjs');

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

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 600,
    title: `Bank Receipt Check ${app.getVersion()}`,
    autoHideMenuBar: true,
    backgroundColor: '#F4F7F6',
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
