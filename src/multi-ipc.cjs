'use strict';
// The several-days section (karty, 22 Dec 2026). One statement file with several dates (a sheet per day, or many dates
// on one sheet) is split by each line's own date, and every date goes onto its own page. The check with Tally runs one
// date at a time, each finished before the next starts, with the same one-date requests as the daily check, so Tally
// is never asked for a range. Posting stays one date per run, through the daily page's preview and Post button.
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const Days = require('./days.cjs');
const Multi = require('./multiday.cjs');

const PAUSE_MS = 400; // a short rest for Tally between two dates

function register({ handle, dialog, getWin, days, loadSettings, bankOf, checkDay, progress, MAX_FILE, Post, Tally }) {
  // The file opened and not yet put on the date pages, per bank (kept until another file is opened or it is added).
  const staged = new Map();
  // The dates the last several-days file was put on, per bank, so the section comes back after a restart.
  const listFile = (bank) => path.join(app.getPath('userData'), 'multi', `${Days.checkBank(bank)}.json`);
  const loadList = (bank) => { try { return JSON.parse(fs.readFileSync(listFile(bank), 'utf8')); } catch { return null; } };
  function saveList(bank, data) {
    fs.mkdirSync(path.dirname(listFile(bank)), { recursive: true });
    fs.writeFileSync(listFile(bank), JSON.stringify(data));
  }

  // Where each date of the list stands now, read from its page: lines, check, what is left to post.
  function dayState(date, b) {
    const e = days().load(date).banks[b] || null;
    const st = e && e.statement;
    const lines = st ? st.credits.filter((c) => c.date === date) : [];
    const t = e && e.result && !e.result.noStatement ? e.result.totals : null;
    return {
      date, lines: lines.length, amount: lines.reduce((s, c) => s + c.amount, 0), fileName: st ? st.fileName : '',
      fromMulti: !!(st && st.multiDay),
      checkedAt: e && e.result ? e.result.checkedAt || '' : '',
      totals: t ? { entered: t.entered.count, notEntered: t.notEntered.count, notEnteredAmount: t.notEntered.amount, toCheck: t.toCheck.count, tallyOnly: t.tallyOnly.count, skipped: t.skipped ? t.skipped.count : 0 } : null,
      toPost: t ? t.notEntered.count + t.toCheck.count : 0,
      posted: Object.keys((e && e.posted) || {}).length
    };
  }
  function state(b) {
    const list = loadList(b);
    const s = staged.get(b);
    return {
      bank: b,
      list: list ? { fileName: list.fileName, addedAt: list.addedAt, from: list.from, to: list.to, days: list.dates.map((d) => dayState(d, b)) } : null,
      staged: s ? preview(s, b) : null
    };
  }
  function preview(file, b) {
    return {
      fileName: file.fileName, from: file.from, to: file.to, credits: file.credits, amount: file.amount, repeated: file.repeated,
      sheets: file.sheets.map((x) => ({ name: x.name, credits: x.credits, days: x.days.length })),
      skipped: { debit: file.skipped.debit, noDate: file.skipped.noDate.length },
      days: file.days.map((d) => Multi.previewDay(d, days().load(d.date).banks[b]))
    };
  }

  handle('multi:get', (bank) => state(bankOf(bank)));

  handle('multi:open', async (bank) => {
    const b = bankOf(bank);
    const pick = await dialog.showOpenDialog(getWin(), {
      title: 'Open a statement with several days',
      properties: ['openFile'],
      filters: [{ name: 'Bank statement', extensions: ['xlsx', 'xls', 'csv'] }]
    });
    if (pick.canceled || !pick.filePaths.length) return null;
    const file = pick.filePaths[0];
    if (fs.statSync(file).size > MAX_FILE) throw new Error('That file is larger than 25 MB.');
    staged.set(b, { ...Multi.readDays(fs.readFileSync(file), file), fileName: path.basename(file), openedAt: new Date().toISOString() });
    return state(b);
  });

  handle('multi:drop', (bank) => { const b = bankOf(bank); staged.delete(b); return state(b); });

  // Puts the ticked dates' lines on their pages. A page that already has this bank's statement is replaced only when
  // its date is ticked; lines posted from it keep their posted mark (carried by date, amount, description and UTR).
  handle('multi:add', (bank, dates) => {
    const b = bankOf(bank);
    const file = staged.get(b);
    if (!file) throw new Error('Open the statement first.');
    const want = new Set((Array.isArray(dates) ? dates : []).map(String));
    const chosen = file.days.filter((d) => want.has(d.date));
    if (!chosen.length) throw new Error('Tick at least one date to bring in.');
    const store = days();
    for (const d of chosen) {
      const st = Multi.dayStatement(file, d, file.openedAt);
      const old = store.load(d.date).banks[b];
      const posted = Multi.carryPosted(old && old.statement ? old.statement.credits : [], old ? old.posted : {}, st.credits, Post.creditKey);
      store.setStatement(d.date, b, st);
      const day = store.load(d.date);
      day.banks[b].posted = posted;
      store.save(day);
    }
    // The list holds every date of the file whose page now has this bank's statement: the ones brought in, and the
    // ones left as they were because their page already had one.
    const listed = file.days.filter((d) => want.has(d.date) || (store.load(d.date).banks[b] || {}).statement);
    saveList(b, { fileName: file.fileName, addedAt: new Date().toISOString(), from: listed[0].date, to: listed[listed.length - 1].date, dates: listed.map((d) => d.date), added: chosen.map((d) => d.date) });
    staged.delete(b);
    return state(b);
  });

  // The check with Tally, one date after another (never two at once, never a range). Stops at the first date that
  // fails, so a Tally that stopped answering is not asked again and again; the dates done so far keep their result.
  let checking = false;
  handle('multi:check', async (bank, dates) => {
    if (checking) throw new Error('A check is already running. Wait for it to finish.');
    const b = bankOf(bank);
    const list = loadList(b);
    if (!list) throw new Error('Bring the dates in first.');
    const want = new Set((Array.isArray(dates) && dates.length ? dates : list.dates).map(String));
    const todo = list.dates.filter((d) => want.has(d));
    checking = true;
    const done = []; let failed = null;
    try {
      const s = loadSettings();
      if (!s[`${b}Ledger`]) throw new Error(`Set the Tally bank ledger for ${Tally.bankNameOf(s, b) || 'this bank'} in Settings first.`);
      for (let i = 0; i < todo.length; i += 1) {
        const date = todo[i];
        progress('multi', i, todo.length, `Date ${i + 1} of ${todo.length}: checking ${date.split('-').reverse().join('/')} with Tally…`);
        try { await checkDay(date, b); done.push(date); } catch (err) { failed = { date, error: String(err && err.message || err) }; break; }
        if (i < todo.length - 1) await new Promise((r) => setTimeout(r, PAUSE_MS));
      }
      progress('multi', todo.length, todo.length, failed ? `Stopped at ${failed.date.split('-').reverse().join('/')}` : `${done.length} date(s) checked`);
    } finally { checking = false; }
    return { done, failed, left: todo.filter((d) => !done.includes(d) && (!failed || d !== failed.date)), state: state(b) };
  });
}

module.exports = { register };
