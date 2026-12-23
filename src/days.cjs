'use strict';
// One page per working date: each date keeps its own statements (one per bank) and its last check with Tally,
// saved as <date>.json in the app's data folder, so a date can be opened again later.
const fs = require('node:fs');
const path = require('node:path');

// Bank account ids (settings.banks): the first two are 'sbi' and 'other'; accounts added later are 'bank1', 'bank2'...
const BANK_ID = /^[a-z][a-z0-9]{1,15}$/;
const isIso = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
function checkDate(date) {
  if (!isIso(date)) throw new Error('Pick a valid date.');
  return date;
}
function checkBank(bank) {
  if (!BANK_ID.test(String(bank || ''))) throw new Error('Pick a bank account.');
  return bank;
}

// Today's date on this computer, as YYYY-MM-DD in local time.
function today(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

// Does the statement belong to the working date? Lines on other dates are an issue: they are listed, and only the
// working date's lines are checked with Tally.
function dateCheck(credits, workingDate) {
  const other = new Map();
  let onDate = 0; let onDateAmount = 0;
  for (const c of credits) {
    if (c.date === workingDate) { onDate += 1; onDateAmount += c.amount; continue; }
    const o = other.get(c.date) || { date: c.date, count: 0, amount: 0 };
    o.count += 1; o.amount += c.amount; other.set(c.date, o);
  }
  const others = [...other.values()].sort((a, b) => a.date.localeCompare(b.date));
  return { workingDate, ok: others.length === 0 && onDate > 0, onDate, onDateAmount, other: others, noneOnDate: onDate === 0 };
}

function store(dir) {
  const file = (date) => path.join(dir, `${checkDate(date)}.json`);
  const blank = (date) => ({ date, banks: {} });
  function load(date) {
    const name = file(date);
    try {
      const day = JSON.parse(fs.readFileSync(name, 'utf8'));
      return day && day.date === date && day.banks ? day : blank(date);
    } catch { return blank(date); }
  }
  function save(day) {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file(day.date)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(day));
    fs.renameSync(tmp, file(day.date));
    return day;
  }
  function list() {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { return []; }
    return names.filter((n) => /^\d{4}-\d{2}-\d{2}\.json$/.test(n)).map((n) => n.slice(0, 10)).filter(isIso).sort().reverse()
      .map((date) => summary(load(date)));
  }
  function summary(day) {
    const banks = {};
    for (const [bank, b] of Object.entries(day.banks)) {
      banks[bank] = {
        fileName: b.statement?.fileName || '', credits: b.statement?.credits?.length || 0,
        issue: b.dateCheck ? !b.dateCheck.ok : false,
        checkedAt: b.result?.checkedAt || '',
        totals: b.result?.totals || null, noStatement: !!b.result?.noStatement,
        posted: Object.keys(b.posted || {}).length
      };
    }
    return { date: day.date, banks };
  }
  function setStatement(date, bank, statement) {
    const day = load(date);
    const old = day.banks[checkBank(bank)];
    // Lines already posted to Tally stay recorded, even if the statement is opened again.
    day.banks[checkBank(bank)] = { statement, dateCheck: dateCheck(statement.credits, date), result: null, posted: old?.posted || {}, ledgers: old?.ledgers || {}, ...(typeof old?.narrationAmount === 'boolean' ? { narrationAmount: old.narrationAmount } : {}) };
    return save(day);
  }
  function setResult(date, bank, result) {
    const day = load(date);
    // A check can run before any statement is uploaded: it then only lists the date's receipts in Tally.
    const b = day.banks[checkBank(bank)] || (day.banks[checkBank(bank)] = { statement: null, dateCheck: null, result: null, posted: {} });
    b.result = result;
    return save(day);
  }
  // Records vouchers posted to Tally, by statement line, so a line is never posted twice.
  function addPosted(date, bank, vouchers) {
    const day = load(date);
    const b = day.banks[checkBank(bank)];
    if (!b) throw new Error('Open the statement for this date first.');
    b.posted = b.posted || {};
    for (const v of vouchers) b.posted[v.key] = { number: v.number, amount: v.amount, utr: v.utr, postedAt: v.postedAt };
    return save(day);
  }
  // The ledger picked for one statement line in the posting preview (any bank); '' goes back to the search rule or
  // Settings. Kept on the date's page, so the preview shows it again until the line is posted.
  function setLedger(date, bank, key, ledger) {
    const bk = checkBank(bank);
    if (!/^[0-9a-f]{24}$/.test(String(key || ''))) throw new Error('Unknown entry.');
    const name = String(ledger ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
    const day = load(date);
    const b = day.banks[bk];
    if (!b) throw new Error('Open the statement for this date first.');
    b.ledgers = b.ledgers || {};
    if (name) b.ledgers[key] = name; else delete b.ledgers[key];
    return save(day);
  }
  // The transaction type picked for one statement line in the posting preview (either bank); '' goes back to the search
  // rule, Inter Bank or Settings. Kept on the date's page, so the preview shows it again until the line is posted.
  function setType(date, bank, key, type, allowed = []) {
    const bk = checkBank(bank);
    if (!/^[0-9a-f]{24}$/.test(String(key || ''))) throw new Error('Unknown entry.');
    const t = String(type ?? '').trim();
    if (t && !allowed.includes(t)) throw new Error('Unknown transaction type.');
    const day = load(date);
    const b = day.banks[bk];
    if (!b) throw new Error('Open the statement for this date first.');
    b.types = b.types || {};
    if (t) b.types[key] = t; else delete b.types[key];
    return save(day);
  }
  // Amount in the narration for this bank on this date only (karty, 23 Dec 2026): true or false wins over the bank's
  // setting; null goes back to the setting. Kept on the date's page, like the ledger and type picks.
  function setNarrationAmount(date, bank, value) {
    const bk = checkBank(bank);
    if (value !== null && typeof value !== 'boolean') throw new Error('Pick yes or no for the amount in the narration.');
    const day = load(date);
    const b = day.banks[bk];
    if (!b) throw new Error('Open the statement for this date first.');
    if (value === null) delete b.narrationAmount; else b.narrationAmount = value;
    return save(day);
  }
  return { load, save, list, summary, setStatement, setResult, addPosted, setLedger, setType, setNarrationAmount };
}

module.exports = { store, dateCheck, today, isIso, checkDate, checkBank, BANK_ID };
