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
let statement = null; // { fileName, bank, ...readStatement() }
let lastResult = null;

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

function summary() {
  if (!statement) return null;
  return { fileName: statement.fileName, bank: statement.bank, sheet: statement.sheet, headingRow: statement.headingRow, days: statement.days, credits: statement.credits, skipped: statement.skipped };
}

handle('settings:get', () => loadSettings());
handle('settings:save', (input) => saveSettings(input));
handle('tally:test', async (input) => Tally.testConnection(saveSettings(input)));
handle('tally:ledgers', async (input) => Tally.listLedgers(saveSettings(input)));

handle('statement:open', async (bank) => {
  const pick = await dialog.showOpenDialog(win, {
    title: 'Open the bank statement',
    properties: ['openFile'],
    filters: [{ name: 'Bank statement', extensions: ['xlsx', 'xls', 'csv'] }]
  });
  if (pick.canceled || !pick.filePaths.length) return null;
  const file = pick.filePaths[0];
  const size = fs.statSync(file).size;
  if (size > MAX_FILE) throw new Error('That file is larger than 25 MB. Open one day\'s statement.');
  statement = { fileName: path.basename(file), bank: bank === 'other' ? 'other' : 'sbi', ...readStatement(fs.readFileSync(file), file) };
  lastResult = null;
  return summary();
});

handle('statement:check', async () => {
  if (!statement) throw new Error('Open a statement first.');
  const s = loadSettings();
  const ledger = ledgerFor(s, statement.bank);
  if (!ledger) throw new Error(`Set the Tally bank ledger for ${bankName(s, statement.bank)} in Settings first.`);
  const fetched = await Tally.fetchReceipts(s, ledger, statement.days);
  const result = matchCredits(statement.credits, fetched.receipts);
  lastResult = { ...result, ledger: fetched.ledger, bank: bankName(s, statement.bank), method: fetched.method, days: statement.days, fileName: statement.fileName };
  return lastResult;
});

handle('result:save', async () => {
  if (!lastResult) throw new Error('Check with Tally first.');
  const day = lastResult.days.length === 1 ? lastResult.days[0] : `${lastResult.days[0]}-to-${lastResult.days[lastResult.days.length - 1]}`;
  const pick = await dialog.showSaveDialog(win, {
    title: 'Save the check as Excel',
    defaultPath: `Bank receipt check ${lastResult.bank} ${day}.xlsx`,
    filters: [{ name: 'Excel', extensions: ['xlsx'] }]
  });
  if (pick.canceled || !pick.filePath) return null;
  fs.writeFileSync(pick.filePath, workbook(lastResult, { bank: lastResult.bank, ledger: lastResult.ledger }));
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
