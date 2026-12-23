'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const api = window.brc;

  // ---------- colours: theme.js applies the saved choice before the page shows ----------
  // The top bar button switches light and dark (before 0.18.0 the choice was Day or Night). Settings › Colours picks
  // Graphite (default), Black, Blue and green, or Custom (karty, 21 Dec 2026); Custom's light or dark follows its
  // background, so the button is off there.
  const Theme = window.BRCTheme;
  function showThemeButton(t) {
    const b = $('themeToggle');
    const custom = t.palette === 'custom';
    $('themeIcon').textContent = t.mode === 'dark' ? '☀' : '☾';
    b.disabled = custom;
    b.title = custom ? 'Custom colours: light or dark follows your background (Settings › Colours)' : 'Switch theme';
    b.setAttribute('aria-label', custom ? b.title : t.mode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
  }
  window.addEventListener('brc-theme', (e) => { showThemeButton(e.detail); if (typeof showLook === 'function') showLook(); });
  showThemeButton(Theme.current());
  $('themeToggle').addEventListener('click', () => { const t = Theme.current(); if (t.palette !== 'custom') Theme.apply({ ...t, mode: t.mode === 'dark' ? 'light' : 'dark' }, true); });
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rupeeFormat = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = (p) => `₹${rupeeFormat.format((Number(p) || 0) / 100)}`;
  // Long lists are drawn 200 rows at a time: the next rows are added as the table is scrolled near its end. Drawing
  // thousands of rows at once held the page for a moment after every change (16 Dec 2026).
  const PAGE_ROWS = 200;
  function fillTable(box, head, rows, empty) {
    box.innerHTML = `<table>${head}<tbody>${rows.slice(0, PAGE_ROWS).join('') || empty}</tbody></table>`;
    box.moreRows = rows.slice(PAGE_ROWS);
    moreRows(box);
  }
  function moreRows(box) {
    const body = box.querySelector('tbody');
    // A hidden table has no height: leave the rest for when it is shown and scrolled.
    while (body && box.clientHeight > 0 && box.moreRows && box.moreRows.length && box.scrollTop + box.clientHeight > box.scrollHeight - 600) {
      body.insertAdjacentHTML('beforeend', box.moreRows.splice(0, PAGE_ROWS).join(''));
    }
  }
  const dmy = (iso) => { const [y, m, d] = String(iso || '').split('-'); return d ? `${d}/${m}/${y}` : ''; };
  const weekday = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short' });
  const longDate = (iso) => `${weekday(iso)} ${dmy(iso)}`;
  const shiftDay = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const vch = (r) => `${r.type || 'Voucher'} ${r.voucher || ''}`.trim();

  let settings = null; let today = ''; let working = ''; let day = null; let tab = 'report';
  let reco = { statement: null, result: null };
  // Each bank account has its own section in the sidebar (karty, 16 Dec 2026; any number of accounts from 19 Dec 2026):
  // the page shows the bank picked there.
  let currentBank = 'sbi';
  const banks = () => (settings && settings.banks) || [];
  const bankById = (id) => banks().find((b) => b.id === id) || null;
  const bank = () => currentBank;
  const entry = () => (day && day.banks[bank()]) || null;

  function say(text, kind = '') { const el = $('message'); el.textContent = text || ''; el.className = `message ${kind}`; }
  function sayIn(id, text, kind = '') { const el = $(id); el.textContent = text || ''; el.className = `message ${kind}`; }
  async function busy(fn) {
    $('busy').hidden = false;
    const buttons = [...document.querySelectorAll('button')];
    const was = buttons.map((b) => b.disabled);
    buttons.forEach((b) => { b.disabled = true; });
    try { return await fn(); } finally {
      $('busy').hidden = true;
      buttons.forEach((b, i) => { b.disabled = was[i]; });
      refreshButtons();
    }
  }
  function refreshButtons() {
    const e = entry();
    $('openStatement').disabled = !working;
    $('check').disabled = !working || !!(e && e.statement && (!e.dateCheck || e.dateCheck.onDate === 0));
    $('goSort').disabled = !(e && e.statement);
    $('save').disabled = !e || !e.result || !e.statement;
    const toPost = e && e.result && e.result.totals ? e.result.totals.notEntered.count + e.result.totals.toCheck.count : 0;
    $('postTally').disabled = !e || !e.result || !toPost;
    $('recoRun').disabled = !reco.statement;
    $('recoSave').disabled = !reco.result;
    showSteps(e, toPost);
  }
  // The steps strip: what is done, which step is next, and what waits. A new person follows the numbers.
  function showSteps(e, toPost) {
    const st = !!(e && e.statement); const checked = !!(e && e.result && !e.result.noStatement);
    const posted = !!(e && e.posted && Object.keys(e.posted).length);
    const state = {
      1: st ? ['done', 'Done'] : ['next', 'Start here'],
      2: checked ? ['done', 'Done'] : st ? ['next', 'Next'] : ['wait', 'After step 1'],
      3: checked ? (toPost ? ['open', 'Optional'] : ['done', 'Nothing to sort']) : ['wait', 'After step 2'],
      4: checked ? (toPost ? ['next', `${toPost} to post`] : posted ? ['done', 'All posted'] : ['done', 'Nothing to post']) : ['wait', 'After step 2'],
      5: checked ? ['open', 'Optional'] : ['wait', 'After step 2']
    };
    document.querySelectorAll('.step').forEach((el) => {
      const [kind, text] = state[el.dataset.step];
      el.dataset.state = kind;
      el.querySelector('.step-state').textContent = text;
    });
  }

  // ---------- the date being entered ----------
  let dateOpener = null; let mustPick = true;
  function askDate(first = false) {
    mustPick = first;
    dateOpener = first ? null : document.activeElement;
    $('dateToday').textContent = `Today on this computer is ${longDate(today)}.`;
    $('dateInput').value = working || today;
    $('dateCancel').hidden = first;
    sayIn('dateMessage', '');
    $('dateDialog').showModal();
    $('dateInput').focus();
  }
  $('dateDialog').addEventListener('cancel', (e) => { if (mustPick) e.preventDefault(); });
  $('dateDialog').addEventListener('close', () => { if (dateOpener && dateOpener.focus) dateOpener.focus(); });
  $('dateCancel').addEventListener('click', () => $('dateDialog').close());
  $('useToday').addEventListener('click', () => { $('dateInput').value = today; });
  $('dateInput').addEventListener('input', () => {
    const v = $('dateInput').value;
    sayIn('dateMessage', v && v > today ? 'That date is after today. Check it before you go on.' : '', 'bad');
  });
  $('dateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = $('dateInput').value;
    if (!v) { sayIn('dateMessage', 'Pick a date.', 'bad'); return; }
    mustPick = false;
    $('dateDialog').close();
    await openDate(v);
  });
  $('changeDate').addEventListener('click', () => askDate(false));
  $('prevDay').addEventListener('click', () => working && openDate(shiftDay(working, -1)));
  $('nextDay').addEventListener('click', () => working && openDate(shiftDay(working, 1)));

  async function openDate(date) {
    working = date;
    $('workingDate').textContent = longDate(date);
    $('todayNote').textContent = date === today ? '(today)' : `Today: ${dmy(today)}`;
    day = await api.openDay(date);
    settings = await api.getSettings();
    say('');
    showNav();
    showPage();
  }

  // The sidebar shows the sections, not a list of dates: dates are moved with Change date and the arrows.
  function showNav() {
    const d = working ? longDate(working) : '';
    if (!bankById(currentBank) && banks().length) currentBank = banks()[0].id;
    const onDaily = !$('dailyView').hidden;
    $('bankNav').innerHTML = banks().map((b, i) => {
      const on = onDaily && b.id === currentBank;
      const ready = settings[`${b.id}Ledger`] && settings[`${b.id}VoucherType`] && settings[`${b.id}TargetLedger`];
      return `<button class="nav-button${on ? ' current' : ''}" type="button" id="nav-${esc(b.id)}" data-bank="${esc(b.id)}"${on ? ' aria-current="page"' : ''}><span class="nav-no" aria-hidden="true">${i + 1}</span><span class="nav-text">${esc(b.name)}<small>${ready ? esc(d) : 'Settings to fill in'}</small></span>${ready ? '' : '<span class="badge warn" title="Some settings are missing">!</span>'}</button>`;
    }).join('');
    $('addBankNav').hidden = banks().length >= 12;
    const opts = banks().map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
    for (const id of ['recoBank', 'fixBank', 'multiBank']) { const sel = $(id); const was = sel.value; sel.innerHTML = opts; if (bankById(was)) sel.value = was; }
  }
  $('bankNav').addEventListener('click', (e) => { const b = e.target.closest('[data-bank]'); if (b) showView('daily', b.dataset.bank); });

  // ---------- the page for the date ----------
  // The last entry in Tally by serial number for the bank's voucher type, with its details.
  function lastEntryHtml(le) {
    if (!le) return '';
    const head = (t) => `<h3><i class="pip" aria-hidden="true"></i>Last entry by serial number${t ? ` <span class="hint">${esc(t)}</span>` : ''}</h3>`;
    if (le.noType) return `${head('')}<p class="hint">Set the voucher type for ${esc(bankLabel())} in Settings to see the last entry by serial number.</p>`;
    if (le.error) return `${head('')}<p class="warn">Could not read it from Tally: ${esc(le.error)}</p>`;
    if (!le.found) return `${head(`Voucher type ${le.voucherType}`)}<p class="warn">Tally has no "${esc(le.voucherType)}" voucher from ${esc(dmy(le.from))} to ${esc(dmy(le.to))}.${le.pasted ? ` Numbering follows the last serial in Settings, ${esc(le.pasted)}.` : ' Paste the last serial number used in Settings.'}</p>`;
    const f = (label, value, cls = '') => `<div class="le-f ${cls}"><span>${esc(label)}</span><b>${value}</b></div>`;
    const notes = [];
    notes.push(`The highest "${esc(le.voucherType)}" number Tally has on ${esc(dmy(le.day))}, the latest date with one${le.day !== working ? ', and on the date being entered' : ''}, whichever ledger the voucher uses. The next serial number follows it.`);
    if (le.cancelled) notes.push('It is a cancelled voucher; its number still counts.');
    if (le.same > 1) notes.push(`<span class="warn">${le.same} vouchers have this same number in Tally.</span>`);
    if (le.otherForms) notes.push(`<span class="warn">${le.otherForms} voucher(s) of this type have numbers in another form and were left aside.</span>`);
    if (le.settingsDiffer) notes.push(`<span class="hint">Settings has ${esc(le.pasted)} as the last serial; numbering follows Tally.</span>`);
    return `${head(`Voucher type ${le.voucherType}`)}<div class="le-grid">`
      + f('Serial no.', esc(le.voucher), 'big')
      + f('Date', esc(dmy(le.date)))
      + f('Amount', esc(money(le.amount)))
      + f('Cr ledger', esc((le.parties || []).join('; ') || '–'))
      + f('UTR (last 6)', le.utr ? esc(le.utr) : '<span class="warn">none</span>')
      + f('Narration', esc(le.narration || '–'), 'wide')
      + `</div><p class="hint">${notes.join(' ')}</p>`;
  }
  function showLastEntry(id, le) {
    const el = $(id);
    el.hidden = !le;
    el.innerHTML = lastEntryHtml(le);
  }
  function showPage() {
    const e = entry();
    $('bankTitle').textContent = bankLabel();
    showSetupNote();
    $('issue').hidden = true; $('tabs').hidden = true; $('fileInfo').textContent = ''; $('summary').innerHTML = '';
    showLastEntry('lastEntry', e && e.result ? e.result.lastEntry : null);
    $('filterBar').hidden = !(e && e.statement);
    if (!e || !e.statement) {
      if (e && e.result) showTallyOnly(e.result);
      else $('table').innerHTML = `<div class="empty empty-panel"><strong>No ${esc(bankLabel())} statement for ${esc(longDate(working))} yet.</strong><span>Start with step 01, Upload statement. Or press step 02, Check with Tally, to see the receipts already in Tally for this date.</span></div>`;
      refreshButtons();
      return;
    }
    showSearch();
    const st = e.statement;
    $('fileInfo').textContent = `${st.fileName} · ${st.multiDay ? `several-days file (${dmy(st.multiDay.from)} to ${dmy(st.multiDay.to)}), sheet ${st.sheet}` : `sheet "${st.sheet}"${st.sheets && st.sheets.length > 1 ? ` (1 of ${st.sheets.length} sheets, picked for this date)` : ''}, table starts on row ${st.headingRow}`} · ${st.credits.length} credit line(s), ${money(st.credits.reduce((s, c) => s + c.amount, 0))}${st.skipped.debit ? ` · ${st.skipped.debit} debit line(s) left out` : ''}`;
    showIssue(e.dateCheck);
    showSummary(e);
    if (e.result) {
      if (!e.result.report) e.result.report = [];
      for (const k of Object.keys(e.result.totals)) document.querySelector(`[data-count="${k}"]`).textContent = e.result.totals[k].count;
      document.querySelector('[data-count="report"]').textContent = e.result.report.filter((x) => !x.ok).length || '✓';
      const off = st.credits.filter((c) => c.date !== working).length;
      document.querySelector('[data-count="otherDates"]').textContent = off;
      $('otherDatesTab').hidden = !off;
      if (tab === 'otherDates' && !off) tab = 'report';
      const skippedN = (e.result.skipped || []).length;
      $('skippedTab').hidden = !skippedN;
      if (tab === 'skipped' && !skippedN) tab = 'report';
      $('tabs').hidden = false;
      showTab();
    } else showCredits(st.credits);
    refreshButtons();
  }
  // Before any statement: the date's receipts already in Tally.
  function showTallyOnly(r) {
    const list = r.tallyOnly || [];
    const total = list.reduce((t, x) => t + x.amount, 0);
    $('summary').innerHTML = `<div class="card c-purple"><span><i class="pip" aria-hidden="true"></i>Receipts already in Tally on ${esc(dmy(working))}</span><strong>${list.length}</strong><small>${esc(money(total))} · ${esc(r.ledger)}</small></div>`
      + '<div class="card c-grey muted"><span><i class="pip" aria-hidden="true"></i>Next</span><strong>–</strong><small>Upload the statement to check these against it.</small></div>';
    const rows = list.map((x) => `<tr><td>${esc(vch(x))}</td><td>${esc((x.parties || []).join('; '))}</td><td class="num">${money(x.amount)}</td><td class="desc">${esc(x.narration)}</td></tr>`).join('');
    $('table').innerHTML = `<table><thead><tr><th>Tally voucher</th><th>Party</th><th class="num">Amount</th><th>Narration</th></tr></thead><tbody>${rows || '<tr><td colspan="4" class="empty">Tally has no receipts in this ledger on this date.</td></tr>'}</tbody></table>`;
  }

  // ---------- search the statement; transaction type by search ----------
  let search = '';
  const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim().toUpperCase();
  // Which column a rule looks in (0.23.0, karty 22 Dec 2026), the same as ruleScope in tally.cjs: a rule's text can start
  // with "[Ref No.] " or "[Description] "; with neither it looks in both columns.
  const SCOPE_RE = /^\s*\[\s*(ref(?:\s*no\.?)?|reference|desc(?:ription)?|narration)\s*\]\s*/i;
  const MARK = { ref: '[Ref No.] ', desc: '[Description] ', any: '' };
  function ruleScope(m) {
    const t = String(m || ''); const x = SCOPE_RE.exec(t);
    return x ? { where: /^ref/i.test(x[1]) ? 'ref' : 'desc', text: t.slice(x[0].length).trim() } : { where: 'any', text: t.trim() };
  }
  const colText = (c, where) => norm(where === 'ref' ? c.ref : where === 'desc' ? c.description : `${c.description || ''} ${c.ref || ''}`);
  const ruleHit = (c, m) => { const r = ruleScope(m); return !!norm(r.text) && colText(c, r.where).includes(norm(r.text)); };
  const COLUMN = { ref: 'the Ref No. column', desc: 'the description', any: 'the description or Ref No.' };
  // How a rule reads in a chip: the column (when it has one), then its words in quotes.
  const ruleLabel = (m) => { const r = ruleScope(m); return `${r.where === 'any' ? '' : `<small class="scope">${r.where === 'ref' ? 'Ref No.' : 'Description'}</small> `}"${esc(r.text)}"`; };
  const searchIn = () => ($('searchIn') ? $('searchIn').value : 'any');
  // The rule text for what is searched now: the column mark, then the words.
  const searchRule = () => `${MARK[searchIn()] || ''}${search.replace(/\s+/g, ' ').trim()}`;
  const matches = (c) => !search || colText(c, searchIn()).includes(norm(search));
  const rulesOf = () => (settings && settings[`${bank()}TypeRules`]) || [];
  const defaultType = () => (settings && settings[`${bank()}TransactionType`]) || '';
  function typeOf(c) {
    const r = rulesOf().find((x) => ruleHit(c, x.match));
    return r ? { type: r.type, rule: r.match } : { type: defaultType(), rule: '' };
  }
  // Reference / cheque number in the narration for lines found by search (kept per bank, used on every date).
  const refRulesOf = () => (settings && settings[`${bank()}RefRules`]) || [];
  const refOn = (c) => !!String(c.ref || '').trim() && refRulesOf().some((m) => ruleHit(c, m));
  // Branch in the narration for lines found by search (karty, 15 Dec 2026: a cash deposit has no UTR, and each branch
  // makes one cash deposit a day, so the branch code tells which payment it was). Kept per bank, used on every date.
  const branchRulesOf = () => (settings && settings[`${bank()}BranchRules`]) || [];
  const branchOn = (c) => !!String(c.branch || '').trim() && branchRulesOf().some((m) => ruleHit(c, m));
  const branchCell = (c) => `<td>${c.branch ? esc(c.branch) : '–'}${branchOn(c) ? ' <span class="flag" title="Added to the narration when posted">in narration</span>' : ''}</td>`;
  // Don't-import list (per bank, kept in Settings): words found in a line keep it from being imported.
  const skipWordsOf = () => (settings && settings[`${bank()}SkipWords`]) || [];
  function skipHit(c, words = skipWordsOf()) {
    return words.find((w) => {
      const sc = ruleScope(w); const text = colText(c, sc.where); const x = norm(sc.text);
      if (/^\d+$/.test(x)) { const core = x.replace(/^0+/, ''); return !!core && new RegExp(`(?<![0-9])0*${core}(?![0-9])`).test(text); }
      return text.includes(x);
    }) || '';
  }
  async function saveSkipWords(list, text) {
    settings = await api.saveSettings({ [`${bank()}SkipWords`]: list });
    if (working) day = await api.openDay(working);
    if (text) say(text, 'ok');
    showPage();
  }
  const refCell = (c) => `<td>${esc(c.ref)}${refOn(c) ? ' <span class="flag" title="Added to the narration when posted">in narration</span>' : ''}</td>`;
  const typeCell = (c) => { const t = typeOf(c); return `<td class="ttype ${t.rule ? 'by-rule' : t.type ? '' : 'none'}" title="${t.rule ? `Set by search: ${esc(t.rule)}` : 'Default from Settings'}">${t.type ? esc(t.type) : 'none set'}</td>`; };
  // Ledger each line goes to, second bank only (karty, 16 Dec 2026): picked on the line when posting (that date only),
  // else set by search (used on every date), else the ledger in Settings. SBI posts everything to its one ledger.
  const perEntry = () => true;
  const ledgerRulesOf = () => (settings && settings[`${bank()}LedgerRules`]) || [];
  const defaultLedger = () => (settings && settings[`${bank()}TargetLedger`]) || '';
  function ledgerOf(c) {
    const e = entry(); const pick = e && e.ledgers && c.key ? e.ledgers[c.key] : '';
    if (pick) return { ledger: pick, from: 'pick', rule: '' };
    const r = ledgerRulesOf().find((x) => ruleHit(c, x.match));
    return r ? { ledger: r.ledger, from: 'search', rule: r.match } : { ledger: defaultLedger(), from: 'default', rule: '' };
  }
  const ledgerCell = (c) => { const l = ledgerOf(c); return `<td class="lcell ${l.from === 'default' ? '' : 'by-rule'}" title="${l.from === 'pick' ? 'Picked for this line when posting' : l.from === 'search' ? `Set by search: ${esc(l.rule)}` : 'Default from Settings'}">${l.ledger ? esc(l.ledger) : '<span class="warn">none set</span>'}${l.from === 'pick' ? ' <small>picked</small>' : ''}</td>`; };
  const highlight = (text) => {
    const t = String(text || ''); const q = search.trim();
    if (!q || searchIn() === 'ref') return esc(t);
    const i = norm(t).indexOf(norm(q));
    return i < 0 || t !== t.replace(/\s+/g, ' ').trim() ? esc(t) : `${esc(t.slice(0, i))}<mark>${esc(t.slice(i, i + q.length))}</mark>${esc(t.slice(i + q.length))}`;
  };
  // How many of the date's lines a rule catches, so a word that catches every line stands out (karty, 19 Dec 2026: a
  // keyword found in every line put the Ref No. in every narration).
  function hitText(match, lines, need = () => true) {
    const n = lines.filter((c) => need(c) && ruleHit(c, match)).length;
    const all = lines.length > 2 && n === lines.length;
    return ` <small class="hits${all ? ' all' : n ? '' : ' none'}" title="Lines on this date this rule catches">${all ? `every line (${n})` : `${n} line${n === 1 ? '' : 's'}`}</small>`;
  }
  function showSearch() {
    const e = entry();
    if (!e || !e.statement) return;
    const lines = e.statement.credits.filter((c) => c.date === working);
    const n = lines.filter(matches).length;
    $('searchCount').textContent = search.trim() ? `${n} of ${lines.length} line(s) on ${dmy(working)} match` : `${lines.length} line(s) on ${dmy(working)}`;
    $('applyType').disabled = !(search.trim().length >= 2 && n && $('searchType').value.trim());
    const withRef = lines.filter(matches).filter((c) => String(c.ref || '').trim()).length;
    $('applyRef').disabled = !(search.trim().length >= 2 && withRef && !refRulesOf().some((m) => norm(m) === norm(searchRule())));
    $('applyRef').title = search.trim().length >= 2 ? `${withRef} matching line(s) on ${dmy(working)} have a reference or cheque number` : 'Search the statement first';
    const withBranch = lines.filter(matches).filter((c) => String(c.branch || '').trim()).length;
    $('applyBranch').disabled = !(search.trim().length >= 2 && withBranch && !branchRulesOf().some((m) => norm(m) === norm(searchRule())));
    $('applyBranch').title = search.trim().length >= 2 ? `${withBranch} matching line(s) on ${dmy(working)} have a branch in the statement` : 'Search the statement first';
    const onList = skipWordsOf().some((w) => norm(w) === norm(searchRule()));
    $('applySkip').disabled = !(search.trim().length >= 2 && !onList);
    $('applySkip').title = onList ? 'Already on the don\'t-import list' : search.trim().length >= 2 ? `Lines with "${search.trim()}" in ${COLUMN[searchIn()]} will not be imported, on this date and later ones` : 'Search the statement first';
    const hitWords = [...new Set(lines.map((c) => skipHit(c)).filter(Boolean))];
    const others = skipWordsOf().length - hitWords.length;
    $('skipRules').innerHTML = skipWordsOf().length
      ? `<span>Not imported, from the don't-import list:</span>${hitWords.map((w) => `<span class="rule">${ruleLabel(w)}<button type="button" data-remove-skip="${esc(w)}" aria-label="Take ${esc(w)} off the don't-import list">×</button></span>`).join('')}${hitWords.length ? '' : '<span>no line on this date.</span>'}${others > 0 ? `<span>${others} more on the list (Settings).</span>` : ''}`
      : '';
    $('refRules').innerHTML = refRulesOf().length
      ? `<span>Ref/Cheque no. added to the narration for lines with (used on every date):</span>${refRulesOf().map((m, i) => `<span class="rule">${ruleLabel(m)}${hitText(m, lines, (c) => String(c.ref || '').trim())}<button type="button" data-remove-ref="${i}" aria-label="Stop adding the reference for ${esc(m)}">×</button></span>`).join('')}`
      : '';
    $('branchRules').innerHTML = branchRulesOf().length
      ? `<span>Branch added to the narration for lines with (used on every date):</span>${branchRulesOf().map((m, i) => `<span class="rule">${ruleLabel(m)}${hitText(m, lines, (c) => String(c.branch || '').trim())}<button type="button" data-remove-branch="${i}" aria-label="Stop adding the branch for ${esc(m)}">×</button></span>`).join('')}`
      : '';
    // Step 3's boxes light up once the search finds lines, so it is clear what to fill in next.
    const live = search.trim().length >= 2 && n > 0;
    $('sortActions').classList.toggle('live', live);
    $('filterBar').classList.toggle('searching', search.trim().length > 0);
    $('sortHint').textContent = !search.trim()
      ? 'Type at least 2 letters. The table below shows only the lines that match, and the boxes under B light up.'
      : search.trim().length < 2 ? 'Type one more letter.'
        : n ? `${n} line(s) match. Now fill in a box under B and press its button: the rule is kept for ${bankLabel()} and used on every date.`
          : 'No line on this date matches. Try fewer letters, or part of another word.';
    const ruleN = ledgerRulesOf().length + rulesOf().length + refRulesOf().length + branchRulesOf().length + skipWordsOf().length;
    $('rulesCount').textContent = ruleN ? String(ruleN) : '0';
    const tooWide = document.querySelectorAll('#rulesBox .hits.all').length;
    if (tooWide) $('rulesBox').open = true;
    $('rulesBox').classList.toggle('wide-rule', !!tooWide);
    if (tooWide) $('rulesCount').textContent = `${ruleN} · ${tooWide} catch${tooWide === 1 ? 'es' : ''} every line`;
    $('applyLedger').disabled = !(perEntry() && search.trim().length >= 2 && n && $('searchLedger').value.trim());
    $('applyLedger').title = search.trim().length >= 2 ? `The ${n} matching line(s) go to this ledger when posted, on this date and later ones, unless a line is picked otherwise in the posting preview` : 'Search the statement first';
    $('ledgerRules').innerHTML = perEntry() && ledgerRulesOf().length
      ? `<span>Ledger set by search (newest first, used on every date):</span>${ledgerRulesOf().map((r, i) => `<span class="rule">${ruleLabel(r.match)} → <b>${esc(r.ledger)}</b>${hitText(r.match, lines)}<button type="button" data-remove-ledger="${i}" aria-label="Remove the ledger rule for ${esc(r.match)}">×</button></span>`).join('')}<span>Other lines: ${defaultLedger() ? esc(defaultLedger()) : '<span class="warn">no ledger set in Settings</span>'}</span>`
      : '';
    $('rules').innerHTML = rulesOf().length
      ? `<span>Set by search (newest first, used on every date):</span>${rulesOf().map((r, i) => `<span class="rule">${ruleLabel(r.match)} → <b>${esc(r.type)}</b>${hitText(r.match, lines)}<button type="button" data-remove="${i}" aria-label="Remove the rule for ${esc(r.match)}">×</button></span>`).join('')}<span>Other lines: ${defaultType() ? esc(defaultType()) : '<span class="warn">no default set</span>'}</span>`
      : '';
  }
  $('table').addEventListener('scroll', () => moreRows($('table')), { passive: true });
  // The mouse wheel anywhere on the page scrolls the page (0.23.1, karty 22 Dec 2026: over the top bar and the space
  // around the entries table nothing scrolled, and the table kept the wheel, so getting back up to Post to Tally meant
  // finding the page's scrollbar). Over a table, scrolling down first brings the whole table into view, then scrolls
  // the table; at the table's top or bottom the page carries on. The table still scrolls by itself (fast path).
  function pageWheel(area, pageOf, tables) {
    const can = (el, down) => (down ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0);
    area.addEventListener('wheel', (e) => {
      if (!e.deltaY || e.ctrlKey || e.defaultPrevented) return;
      const page = pageOf(); if (!page) return;
      const down = e.deltaY > 0;
      if (!can(page, down)) return;
      if (page.contains(e.target)) {
        const table = e.target.closest(tables);
        if (!table) return; // the page scrolls by itself here
        const hidden = down && table.getBoundingClientRect().bottom > page.getBoundingClientRect().bottom + 1;
        if (!hidden && can(table, down)) return;
      }
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * 18 : e.deltaMode === 2 ? e.deltaY * page.clientHeight : e.deltaY;
      page.scrollBy({ top: dy });
    }, { passive: false });
  }
  pageWheel(document.querySelector('.main'), () => [...document.querySelectorAll('.main > .view')].find((v) => !v.hidden), '#table, #multiTable');
  pageWheel($('postDialog'), () => $('postBody'), '#postTable');
  const searchChanged = () => { search = $('search').value; showSearch(); const e = entry(); if (e && e.result) showTab(); else if (e && e.statement) showCredits(e.statement.credits); };
  $('searchIn').addEventListener('change', searchChanged);
  $('search').addEventListener('input', () => { search = $('search').value; showSearch(); const e = entry(); if (e && e.result) showTab(); else if (e && e.statement) showCredits(e.statement.credits); });
  $('searchType').addEventListener('input', showSearch);
  $('searchLedger').addEventListener('input', showSearch);
  $('applyLedger').addEventListener('click', () => busy(async () => {
    const match = searchRule(); const ledger = $('searchLedger').value.replace(/\s+/g, ' ').trim();
    if (!perEntry() || search.trim().length < 2 || !ledger) return;
    const rules = [{ match, ledger }, ...ledgerRulesOf().filter((r) => norm(r.match) !== norm(match))];
    try {
      settings = await api.saveSettings({ [`${bank()}LedgerRules`]: rules });
      $('searchLedger').value = '';
      say(`Lines with "${search.trim()}" in ${COLUMN[searchIn()]} will be posted to ${ledger}. The posting preview checks that Tally has this ledger.`, 'ok');
      showPage();
    } catch (err) { say(err.message, 'bad'); }
  }).then(showSearch));
  $('ledgerRules').addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-remove-ledger]');
    if (!b) return;
    const rules = ledgerRulesOf().filter((_, i) => i !== Number(b.dataset.removeLedger));
    busy(async () => { try { settings = await api.saveSettings({ [`${bank()}LedgerRules`]: rules }); showPage(); } catch (err) { say(err.message, 'bad'); } }).then(showSearch);
  });
  $('applyType').addEventListener('click', () => busy(async () => {
    const match = searchRule(); const type = $('searchType').value.replace(/\s+/g, ' ').trim();
    if (search.trim().length < 2 || !type) return;
    const rules = [{ match, type }, ...rulesOf().filter((r) => norm(r.match) !== norm(match))];
    try {
      settings = await api.saveSettings({ [`${bank()}TypeRules`]: rules });
      say(`Lines with "${search.trim()}" in ${COLUMN[searchIn()]} will be posted with transaction type ${type}.`, 'ok');
      showPage();
    } catch (err) { say(err.message, 'bad'); }
  }));
  $('applyRef').addEventListener('click', () => busy(async () => {
    const match = searchRule();
    if (search.trim().length < 2) return;
    const list = [match, ...refRulesOf().filter((m) => norm(m) !== norm(match))];
    try {
      settings = await api.saveSettings({ [`${bank()}RefRules`]: list });
      say(`Lines with "${search.trim()}" in ${COLUMN[searchIn()]} will have their Ref/Cheque no. added to the narration, before the amount.`, 'ok');
      showPage();
    } catch (err) { say(err.message, 'bad'); }
  }).then(showSearch));
  $('applyBranch').addEventListener('click', () => busy(async () => {
    const match = searchRule();
    if (search.trim().length < 2) return;
    const list = [match, ...branchRulesOf().filter((m) => norm(m) !== norm(match))];
    try {
      settings = await api.saveSettings({ [`${bank()}BranchRules`]: list });
      say(`Lines with "${search.trim()}" in ${COLUMN[searchIn()]} will have their branch added to the narration, before the amount.`, 'ok');
      showPage();
    } catch (err) { say(err.message, 'bad'); }
  }).then(showSearch));
  $('branchRules').addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-remove-branch]');
    if (!b) return;
    const list = branchRulesOf().filter((_, i) => i !== Number(b.dataset.removeBranch));
    busy(async () => { try { settings = await api.saveSettings({ [`${bank()}BranchRules`]: list }); showPage(); } catch (err) { say(err.message, 'bad'); } }).then(showSearch);
  });
  $('applySkip').addEventListener('click', () => busy(async () => {
    const word = searchRule();
    if (search.trim().length < 2) return;
    const list = [word, ...skipWordsOf().filter((w) => norm(w) !== norm(word))];
    try { await saveSkipWords(list, `Lines with "${search.trim()}" in ${COLUMN[searchIn()]} will not be imported. They are listed under "Skipped (not imported)".`); } catch (err) { say(err.message, 'bad'); }
  }).then(showSearch));
  $('skipRules').addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-remove-skip]');
    if (!b) return;
    const word = b.dataset.removeSkip;
    const list = skipWordsOf().filter((w) => w !== word);
    busy(async () => { try { await saveSkipWords(list, `"${word}" is off the don't-import list.`); } catch (err) { say(err.message, 'bad'); } }).then(showSearch);
  });
  $('refRules').addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-remove-ref]');
    if (!b) return;
    const list = refRulesOf().filter((_, i) => i !== Number(b.dataset.removeRef));
    busy(async () => { try { settings = await api.saveSettings({ [`${bank()}RefRules`]: list }); showPage(); } catch (err) { say(err.message, 'bad'); } }).then(showSearch);
  });
  $('rules').addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-remove]');
    if (!b) return;
    const rules = rulesOf().filter((_, i) => i !== Number(b.dataset.remove));
    busy(async () => { try { settings = await api.saveSettings({ [`${bank()}TypeRules`]: rules }); showPage(); } catch (err) { say(err.message, 'bad'); } });
  });

  function showSummary(e) {
    const onDate = e.statement.credits.filter((c) => c.date === working);
    const card = (tone, label, n, amount, kind = '', note = '') => `<div class="card ${tone} ${kind}"><span><i class="pip" aria-hidden="true"></i>${esc(label)}</span><strong>${esc(String(n))}</strong><small>${amount == null ? '' : esc(money(amount))}${note ? ` · ${esc(note)}` : ''}</small></div>`;
    let html = card('c-blue', `Credit entries in the statement on ${dmy(working)}`, onDate.length, onDate.reduce((s, c) => s + c.amount, 0));
    if (e.result && e.result.summary) {
      const sm = e.result.summary;
      html += card('c-purple', `Receipts in Tally on ${dmy(working)}`, sm.tally.count, sm.tally.amount, '', e.result.ledger);
      html += card('c-green', 'Already in Tally (cleared, will not be imported)', sm.cleared.count, sm.cleared.amount, 'ok');
      html += card('c-amber', 'Not in Tally yet (to import)', sm.toImport.count, sm.toImport.amount, sm.toImport.count ? 'attn' : '');
      html += card('c-red', 'To check before import', sm.hold.count, sm.hold.amount, sm.hold.count ? 'bad' : '');
      if (sm.skipped && sm.skipped.count) html += card('c-grey', 'Skipped by the don\'t-import list (not imported)', sm.skipped.count, sm.skipped.amount);
      html += card('c-cyan', 'In Tally, not in the statement', sm.tallyOnly.count, sm.tallyOnly.amount, sm.tallyOnly.count ? 'bad' : '', sm.tallyNoUtr ? `${sm.tallyNoUtr} with no UTR in the narration` : '');
    } else {
      html += '<div class="card c-grey muted"><span><i class="pip" aria-hidden="true"></i>Next</span><strong>–</strong><small>Check with Tally to see which entries are already entered.</small></div>';
    }
    $('summary').innerHTML = html;
  }
  const bankLabel = () => (bankById(bank()) || { name: 'Bank' }).name;
  // What a bank account still needs in Settings before it can be checked or posted.
  function missingFor(id) {
    const s = settings || {}; const out = [];
    if (!s[`${id}Ledger`]) out.push('Tally bank ledger');
    if (!s[`${id}VoucherType`]) out.push('voucher type');
    if (!s[`${id}TargetLedger`]) out.push('default ledger');
    return out;
  }
  function showSetupNote() {
    const miss = missingFor(bank());
    $('setupNote').hidden = !miss.length;
    $('setupNote').innerHTML = miss.length ? `<strong>${esc(bankLabel())} needs its settings first.</strong> Missing: ${esc(miss.join(', '))}. <button type="button" class="link" id="setupOpen">Open its settings</button>` : '';
  }
  $('setupNote').addEventListener('click', (e) => { if (e.target.closest('#setupOpen')) openSettings(bank()); });

  function showIssue(dc) {
    if (!dc || dc.ok) { $('issue').hidden = true; return; }
    const others = dc.other.map((o) => `${dmy(o.date)} (${o.count} line${o.count === 1 ? '' : 's'}, ${money(o.amount)})`).join(', ');
    $('issue').innerHTML = dc.noneOnDate
      ? `<strong>Date issue:</strong> this statement has no credit lines dated ${esc(dmy(dc.workingDate))}, the date you are entering. Its credit lines are dated ${esc(others)}. Upload the right statement, or change the date.`
      : `<strong>Date issue:</strong> ${esc(String(dc.other.reduce((s, o) => s + o.count, 0)))} credit line(s) are not dated ${esc(dmy(dc.workingDate))}: ${esc(others)}. Only the ${esc(String(dc.onDate))} line(s) dated ${esc(dmy(dc.workingDate))} are checked with Tally; the others are in "Other dates" after the check and are not checked.`;
    $('issue').hidden = false;
  }

  function showCredits(credits) {
    const rows = credits.filter(matches).map((c) => `<tr class="${c.date !== working ? 'offdate' : ''}"><td>${dmy(c.date)}${c.date !== working ? ' <span class="flag">other date</span>' : ''}</td><td class="desc">${highlight(c.description)}</td>${refCell(c)}${branchCell(c)}<td>${c.utr ? esc(c.utr) : '<span class="warn">none</span>'}</td><td class="num">${money(c.amount)}</td>${typeCell(c)}${perEntry() ? ledgerCell(c) : ''}</tr>`);
    fillTable($('table'), `<thead><tr><th>Txn date</th><th>Description</th><th>Ref No.</th><th>Branch</th><th>UTR (last 6)</th><th class="num">Credit</th><th>Transaction type</th>${perEntry() ? '<th>Cr ledger</th>' : ''}</tr></thead>`, rows, `<tr><td colspan="${perEntry() ? 8 : 7}" class="empty">${search.trim() ? 'No line matches the search.' : 'No credit lines in this statement.'}</td></tr>`);
  }


  // ---------- settings: Tally, then one section per bank account (karty, 19 Dec 2026) ----------
  // Each bank section is made from the template, with ids `${id}Ledger`, `${id}VoucherType`... Its rule lists are kept
  // here until Save, like every other change in Settings.
  const BANK_FIELDS = ['Ledger', 'VoucherType', 'LastSerial', 'TargetLedger', 'TransactionType'];
  const RULE_KINDS = [
    { key: 'LedgerRules', title: 'Send to ledger', value: 'Ledger', list: 'allLedgerList', ph: 'Exactly as in Tally' },
    { key: 'TypeRules', title: 'Set transaction type', value: 'Transaction type', list: 'transactionTypes', ph: 'For example Cash' },
    { key: 'RefRules', title: 'Add Ref/Cheque no. to the narration' },
    { key: 'BranchRules', title: 'Add branch to the narration' },
    { key: 'SkipWords', title: 'Don\'t import' }
  ];
  let ruleEdit = {}; let setBanks = []; let setPanel = 'tally';
  const clean = (v) => String(v || '').replace(/\s+/g, ' ').trim();
  const bankSet = (id) => document.querySelector(`#bankSets [data-bank-set="${CSS.escape(id)}"]`);
  function buildBankSets(list) {
    const box = $('bankSets'); box.innerHTML = '';
    for (const b of list) {
      const node = $('bankSetTemplate').content.firstElementChild.cloneNode(true);
      node.dataset.panel = `bank:${b.id}`; node.dataset.bankSet = b.id; node.id = `${b.id}Settings`;
      node.querySelector('.bank-set-head').textContent = b.name;
      node.querySelector('.bank-set-head').id = `${b.id}SetHead`;
      node.setAttribute('aria-labelledby', `${b.id}SetHead`);
      node.querySelectorAll('[data-f]').forEach((inp) => { inp.id = `${b.id}${inp.dataset.f}`; });
      box.appendChild(node);
    }
  }
  function showSetNav() {
    const item = (panel, no, label, small = '', cls = '') => `<button type="button" class="nav-button ${cls}${panel === setPanel ? ' current' : ''}" data-set-panel="${esc(panel)}"${panel === setPanel ? ' aria-current="true"' : ''}><span class="nav-no" aria-hidden="true">${esc(no)}</span><span class="nav-text">${esc(label)}${small ? `<small>${esc(small)}</small>` : ''}</span></button>`;
    $('setNav').innerHTML = `<p class="eyebrow">Connection</p>${item('tally', 'T', 'Tally', 'Computer, port, company')}`
      + `<p class="eyebrow">Bank accounts</p>${setBanks.map((b, i) => { const nameBox = $(`${b.id}Name`); return item(`bank:${b.id}`, String(i + 1), (nameBox && clean(nameBox.value)) || b.name, 'Its own settings and rules'); }).join('')}`
      + (setBanks.length < 12 ? item('addBank', '+', 'Add bank account', '', 'add') : '')
      + `<p class="eyebrow">Every bank account</p>${item('pairs', 'I', 'Inter Bank Transfer')}${item('utr', 'U', 'UTR search')}${item('filters', 'S', 'Save and load filters', 'Every rule in one file')}`
      + `<p class="eyebrow">Tools</p>${item('diag', 'C', 'Compare two vouchers')}${item('fix', 'F', 'Fix receipts posted earlier')}`
      + `<p class="eyebrow">This computer</p>${item('people', 'P', 'People', 'Who can sign in')}${item('look', 'C', 'Colours', 'Light, dark and your own')}`;
  }
  function showPanel(panel) {
    setPanel = panel;
    if (panel === 'people') showPeople();
    if (panel === 'look') showLook();
    document.querySelectorAll('#settings .set-panel').forEach((p) => { p.hidden = p.dataset.panel !== panel; });
    showSetNav();
    const shown = document.querySelector(`#settings .set-panel[data-panel="${CSS.escape(panel)}"]`);
    if (shown) shown.scrollTop = 0;
  }
  $('setNav').addEventListener('click', (e) => {
    const b = e.target.closest('[data-set-panel]'); if (!b) return;
    if (b.dataset.setPanel === 'addBank') { askNewBank(); return; }
    showPanel(b.dataset.setPanel);
  });
  function fill(s) {
    settings = s;
    ['host', 'port', 'company'].forEach((f) => { $(f).value = s[f] ?? ''; });
    setBanks = (s.banks || []).map((b) => ({ ...b }));
    buildBankSets(setBanks);
    ruleEdit = {};
    for (const b of setBanks) {
      $(`${b.id}Name`).value = b.name;
      BANK_FIELDS.forEach((f) => { $(`${b.id}${f}`).value = s[`${b.id}${f}`] ?? ''; });
      $(`${b.id}NarrationAmount`).checked = s[`${b.id}NarrationAmount`] !== false;
      ruleEdit[b.id] = Object.fromEntries(RULE_KINDS.map((k) => [k.key, [...(s[`${b.id}${k.key}`] || [])]]));
      showRuleValue(b.id); showRuleLists(b.id);
    }
    utrLabels = [...(s.utrLabels || [])]; utrIgnore = [...(s.utrIgnore || [])];
    UTR_TICKS.forEach(([id, k]) => { $(id).checked = !s.utrSearch || s.utrSearch[k] !== false; });
    ibPairs = [...(s.interBankPairs || [])]; showPairs();
    showUtrLabels();
    if (setPanel.startsWith('bank:') && !setBanks.some((b) => `bank:${b.id}` === setPanel)) setPanel = 'tally';
    showPanel(setPanel);
  }
  const formValues = () => {
    const out = { host: $('host').value, port: Number($('port').value), company: $('company').value, utrLabels, utrIgnore, utrSearch: utrTicks(), interBankPairs: ibPairs };
    out.banks = setBanks.map((b) => ({ id: b.id, name: clean($(`${b.id}Name`).value) || b.name }));
    for (const b of setBanks) {
      BANK_FIELDS.forEach((f) => { out[`${b.id}${f}`] = $(`${b.id}${f}`).value; });
      out[`${b.id}NarrationAmount`] = $(`${b.id}NarrationAmount`).checked;
      for (const k of RULE_KINDS) out[`${b.id}${k.key}`] = ruleEdit[b.id][k.key];
    }
    return out;
  };
  // The rule form: "Send to ledger" and "Set transaction type" need a value; the others only the text.
  function showRuleValue(id) {
    const node = bankSet(id); if (!node) return;
    const k = RULE_KINDS.find((x) => x.key === node.querySelector('[data-r="kind"]').value);
    const label = node.querySelector('[data-r-value]'); const inp = label.querySelector('input');
    label.hidden = !k.value;
    if (k.value) { label.firstChild.textContent = k.value; inp.setAttribute('list', k.list); inp.placeholder = k.ph; }
    node.querySelector('[data-r="match"]').placeholder = k.key === 'SkipWords' ? 'Cheque numbers or words, separated by commas' : 'For example: a payer\'s name, NEFT or CASH DEPOSIT';
  }
  function showRuleLists(id) {
    const node = bankSet(id); if (!node) return;
    const lists = ruleEdit[id];
    node.querySelector('.rule-lists').innerHTML = RULE_KINDS.map((k) => {
      const items = lists[k.key] || [];
      const chip = (r, i) => {
        const text = typeof r === 'string' ? ruleLabel(r) : `${ruleLabel(r.match)} → <b>${esc(r.ledger || r.type)}</b>`;
        return `<span class="rule">${text}<button type="button" data-drop-rule="${k.key}" data-i="${i}" aria-label="Remove this rule">×</button></span>`;
      };
      return `<div class="rule-list"><p class="eyebrow">${esc(k.title)} <span class="count">${items.length}</span></p><div class="rules">${items.length ? items.map(chip).join('') : '<span class="hint">None yet.</span>'}</div></div>`;
    }).join('');
  }
  function addRule(id) {
    const node = bankSet(id);
    const kind = node.querySelector('[data-r="kind"]').value;
    const where = node.querySelector('[data-r="in"]').value;
    const words = clean(node.querySelector('[data-r="match"]').value);
    const match = `${MARK[where] || ''}${words}`;
    const value = clean(node.querySelector('[data-r="value"]').value);
    const lists = ruleEdit[id]; const list = lists[kind];
    const k = RULE_KINDS.find((x) => x.key === kind);
    if (words.length < 2) { sayIn('settingsMessage', 'Type the text in the statement line (at least 2 letters).', 'bad'); return; }
    if (k.value && !value) { sayIn('settingsMessage', `Type the ${k.value.toLowerCase()} for this rule.`, 'bad'); return; }
    if (kind === 'SkipWords') {
      let parts = words.split(/[,;]/).map((w) => w.trim()).filter(Boolean).flatMap((w) => (/^\d+( \d+)+$/.test(w) ? w.split(' ') : [w]));
      const bad = parts.filter((w) => w.length < 2 || /^0+$/.test(w));
      parts = parts.filter((w) => !bad.includes(w)).map((w) => `${MARK[where] || ''}${w}`).filter((w) => !list.some((x) => norm(x) === norm(w)));
      const seen = new Set(); parts = parts.filter((w) => !seen.has(norm(w)) && seen.add(norm(w)));
      if (!parts.length) { sayIn('settingsMessage', bad.length ? 'A word needs at least 2 characters, and a number cannot be only zeros.' : 'Already on the list.', 'bad'); return; }
      lists[kind] = [...parts.reverse(), ...list];
    } else if (kind === 'LedgerRules') lists[kind] = [{ match, ledger: value }, ...list.filter((r) => norm(r.match) !== norm(match))];
    else if (kind === 'TypeRules') lists[kind] = [{ match, type: value }, ...list.filter((r) => norm(r.match) !== norm(match))];
    else lists[kind] = [match, ...list.filter((m) => norm(m) !== norm(match))];
    node.querySelector('[data-r="match"]').value = ''; node.querySelector('[data-r="value"]').value = '';
    showRuleLists(id);
    sayIn('settingsMessage', 'Rule added. Press Save to keep it.', 'ok');
  }
  $('bankSets').addEventListener('click', (e) => {
    const node = e.target.closest('[data-bank-set]'); if (!node) return;
    const id = node.dataset.bankSet;
    if (e.target.closest('[data-r="add"]')) addRule(id);
    const drop = e.target.closest('[data-drop-rule]');
    if (drop) { ruleEdit[id][drop.dataset.dropRule] = ruleEdit[id][drop.dataset.dropRule].filter((_, i) => i !== Number(drop.dataset.i)); showRuleLists(id); sayIn('settingsMessage', 'Rule removed. Press Save to keep the change.'); }
    if (e.target.closest('[data-remove-bank]')) askRemoveBank(id);
  });
  $('bankSets').addEventListener('change', (e) => {
    const node = e.target.closest('[data-bank-set]'); if (!node) return;
    const id = node.dataset.bankSet;
    if (e.target.matches('[data-r="kind"]')) showRuleValue(id);
    if (e.target.matches('[data-f="InterBank"]')) {
      const x = ibOf(id);
      if (!x.bank || !x.ledger) { e.target.checked = false; return; }
      if (e.target.checked && !ibHas(x)) ibPairs.push(x);
      if (!e.target.checked) ibPairs = ibPairs.filter((p) => !(ibKey(p.bank) === ibKey(x.bank) && ibKey(p.ledger) === ibKey(x.ledger)));
      showPairs(); sayIn('settingsMessage', 'Press Save to keep the change.');
    }
  });
  $('bankSets').addEventListener('input', (e) => {
    const node = e.target.closest('[data-bank-set]'); if (!node) return;
    const id = node.dataset.bankSet;
    if (e.target.matches('[data-f="Ledger"], [data-f="TargetLedger"]')) showIbTicks();
    if (e.target.matches('[data-f="Name"]')) { node.querySelector('.bank-set-head').textContent = clean(e.target.value) || 'Bank account'; showSetNav(); }
  });
  $('bankSets').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('[data-r="match"], [data-r="value"]')) { e.preventDefault(); addRule(e.target.closest('[data-bank-set]').dataset.bankSet); }
  });
  // Settings › Colours: shows at once and is kept on this computer (not part of Save).
  const swatch = (c) => `<i style-color="${esc(c)}"></i>`;
  function paletteSeeds(key, mode) {
    if (key === 'graphite') return mode === 'light' ? ['#e4e3df', '#101014', '#1659c4'] : ['#121316', '#f2f1ee', '#74aaff'];
    if (key === 'custom') { const c = Theme.current().custom; return [c.bg, c.primary, c.highlight]; }
    const p = Theme.PALETTES[key][mode] || Theme.PALETTES[key].dark; return [p.bg, p.primary, p.highlight];
  }
  function showLook() {
    if (!$('paletteList')) return;
    const t = Theme.current();
    $('paletteList').innerHTML = Object.entries(Theme.PALETTES).map(([key, p]) => `<button type="button" class="nav-button palette${t.palette === key ? ' current' : ''}" role="radio" aria-checked="${t.palette === key}" data-palette="${esc(key)}"><span class="swatches">${paletteSeeds(key, t.mode).map(swatch).join('')}</span><span class="nav-text">${esc(p.name)}<small>${esc(p.note)}</small></span></button>`).join('');
    // Swatch colours go through the CSSOM (the page's CSP allows no inline style attributes).
    $('paletteList').querySelectorAll('i[style-color]').forEach((i) => { i.style.background = i.getAttribute('style-color'); });
    const custom = t.palette === 'custom';
    $('modeDark').setAttribute('aria-pressed', String(t.mode === 'dark'));
    $('modeLight').setAttribute('aria-pressed', String(t.mode === 'light'));
    $('modeDark').hidden = custom; $('modeLight').hidden = custom;
    $('modeNote').textContent = custom ? `Custom colours are ${t.mode}, from the background you picked.` : '';
    $('customBox').hidden = !custom;
    for (const [id, k] of [['customBg', 'bg'], ['customPrimary', 'primary'], ['customHighlight', 'highlight']]) {
      if (document.activeElement !== $(id)) $(id).value = t.custom[k];
      $(`${id}Hex`).textContent = t.custom[k];
    }
  }
  $('paletteList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-palette]'); if (!b) return;
    Theme.apply({ ...Theme.current(), palette: b.dataset.palette }, true);
    const again = $('paletteList').querySelector(`[data-palette="${CSS.escape(b.dataset.palette)}"]`); if (again) again.focus();
  });
  $('modeDark').addEventListener('click', () => Theme.apply({ ...Theme.current(), mode: 'dark' }, true));
  $('modeLight').addEventListener('click', () => Theme.apply({ ...Theme.current(), mode: 'light' }, true));
  for (const [id, k] of [['customBg', 'bg'], ['customPrimary', 'primary'], ['customHighlight', 'highlight']]) {
    $(id).addEventListener('input', () => { const t = Theme.current(); Theme.apply({ ...t, custom: { ...t.custom, [k]: $(id).value } }, true); });
  }
  $('customReset').addEventListener('click', () => Theme.apply({ ...Theme.current(), custom: { ...Theme.CUSTOM_DEFAULT } }, true));

  // UTR search labels: the built-in ones (fixed) and the user's own, saved with Save.
  let utrLabels = []; let utrIgnore = [];
  // Settings › UTR search ticks (0.23.0): ids on the page and keys in settings.utrSearch, all on by default.
  const UTR_TICKS = [['utrEveryNumber', 'everyNumber'], ['utrRefColumn', 'refColumn'], ['utrInstrument', 'instrument'], ['utrReference', 'reference'], ['utrBills', 'bills']];
  const utrTicks = () => Object.fromEntries(UTR_TICKS.map(([id, k]) => [k, $(id).checked]));
  // Post as Inter Bank Transfer: bank account and ledger pairs, saved with Save.
  let ibPairs = [];
  const ibKey = (v) => String(v || '').replace(/\s+/g, ' ').trim().toUpperCase();
  // Each bank's own tick in Settings is the pair "its bank ledger → its default ledger" in the list.
  const ibOf = (b) => ({ bank: clean($(`${b}Ledger`).value), ledger: clean($(`${b}TargetLedger`).value) });
  const ibHas = (x) => ibPairs.some((p) => ibKey(p.bank) === ibKey(x.bank) && ibKey(p.ledger) === ibKey(x.ledger));
  function showIbTicks() {
    for (const b of setBanks) { const x = ibOf(b.id); const box = $(`${b.id}InterBank`); box.checked = !!(x.bank && x.ledger && ibHas(x)); box.disabled = !(x.bank && x.ledger); }
  }
  function showPairs() {
    showIbTicks();
    $('interBankPairs').innerHTML = ibPairs.length
      ? ibPairs.map((p, i) => `<span class="rule">${esc(p.bank)} → ${esc(p.ledger)}<button type="button" data-remove-pair="${i}" aria-label="Remove ${esc(p.bank)} to ${esc(p.ledger)}">×</button></span>`).join('')
      : '<span>None yet.</span>';
  }
  function addPair() {
    const bk = clean($('ibBank').value); const ledger = clean($('ibLedger').value);
    if (!bk || !ledger) { sayIn('settingsMessage', 'Type both the bank account and the ledger.', 'bad'); return; }
    if (ibPairs.some((p) => ibKey(p.bank) === ibKey(bk) && ibKey(p.ledger) === ibKey(ledger))) { sayIn('settingsMessage', 'That pair is already listed.', 'bad'); return; }
    ibPairs.push({ bank: bk, ledger }); $('ibBank').value = ''; $('ibLedger').value = '';
    showPairs(); sayIn('settingsMessage', 'Added. Press Save to keep it.');
  }
  $('ibAdd').addEventListener('click', addPair);
  $('ibLedger').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addPair(); } });
  $('interBankPairs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-remove-pair]'); if (!b) return;
    ibPairs = ibPairs.filter((_, i) => i !== Number(b.dataset.removePair)); showPairs(); sayIn('settingsMessage', 'Removed. Press Save to keep the change.');
  });

  // ---------- add or remove a bank account ----------
  let addFrom = null;
  function askNewBank() {
    addFrom = document.activeElement;
    $('newBankName').value = ''; $('newBankLedger').value = ''; sayIn('addBankMessage', '');
    $('addBankDialog').showModal(); $('newBankName').focus();
  }
  $('addBankNav').addEventListener('click', askNewBank);
  $('addBankCancel').addEventListener('click', () => $('addBankDialog').close());
  $('addBankDialog').addEventListener('close', () => { if (addFrom && addFrom.focus && document.contains(addFrom)) addFrom.focus(); });
  $('addBankForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = clean($('newBankName').value);
    if (!name) { sayIn('addBankMessage', 'Type the name of the bank account.', 'bad'); return; }
    try {
      // Changes already made in Settings are kept first, so adding an account does not lose them.
      if ($('settings').open) settings = await api.saveSettings(formValues());
      const r = await api.addBank(name, clean($('newBankLedger').value));
      $('addBankDialog').close();
      settings = r.settings; showNav();
      setPanel = `bank:${r.id}`;
      if ($('settings').open) fill(settings); else openSettings(r.id);
      sayIn('settingsMessage', `${name} added. Fill in its voucher type and default ledger, then press Save.`, 'ok');
      const vt = $(`${r.id}VoucherType`); if (vt) vt.focus();
    } catch (err) { sayIn('addBankMessage', err.message, 'bad'); }
  });
  let removing = '';
  function askRemoveBank(id) {
    const b = setBanks.find((x) => x.id === id); if (!b) return;
    if (setBanks.length <= 1) { sayIn('settingsMessage', 'Keep at least one bank account.', 'bad'); return; }
    removing = id;
    const n = RULE_KINDS.reduce((t, k) => t + (ruleEdit[id][k.key] || []).length, 0);
    $('removeBankTitle').textContent = `Remove ${clean($(`${id}Name`).value) || b.name}?`;
    $('removeBankText').textContent = `Its settings and its ${n} rule(s) go. Its statements and checks saved for each date stay on this computer, and nothing changes in Tally. Your other changes in Settings are saved at the same time.`;
    $('removeBankDialog').showModal(); $('removeBankCancel').focus();
  }
  $('removeBankCancel').addEventListener('click', () => $('removeBankDialog').close());
  $('removeBankForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = removing; $('removeBankDialog').close();
    if (!id) return;
    try {
      const name = clean($(`${id}Name`).value);
      const wasShown = currentBank === id;
      await api.saveSettings(formValues());
      const s = await api.removeBank(id);
      setPanel = 'tally'; fill(s);
      if (wasShown && s.banks.length) { currentBank = ''; showView($('dailyView').hidden ? 'reco' : 'daily', s.banks[0].id); } else showNav();
      sayIn('settingsMessage', `${name || 'The bank account'} was removed.`, 'ok');
    } catch (err) { sayIn('settingsMessage', err.message, 'bad'); }
  });
  const BUILT_IN_LABELS = ['UTR', 'UTR NO', 'UTR NUMBER', 'REF NO', 'RRN'];
  function showUtrLabels() {
    $('utrLabels').innerHTML = '<span>The number after it is a UTR:</span>'
      + BUILT_IN_LABELS.map((l) => `<span class="rule built-in" title="Built in">${esc(l)}</span>`).join('')
      + utrLabels.map((l, i) => `<span class="rule">${esc(l)}<button type="button" data-remove-label="${i}" aria-label="Remove the label ${esc(l)}">×</button></span>`).join('')
      + (utrLabels.length ? '' : '<span>No words of your own yet.</span>');
    $('utrIgnore').innerHTML = '<span>The number after it is not a UTR:</span>'
      + utrIgnore.map((l, i) => `<span class="rule">${esc(l)}<button type="button" data-remove-ignore="${i}" aria-label="Remove the word ${esc(l)}">×</button></span>`).join('')
      + (utrIgnore.length ? '' : '<span>None yet. Add MOB or A/C here if a phone or account number is taken as a UTR.</span>');
  }
  function addUtrLabel() {
    const label = $('utrLabelNew').value.replace(/\s+/g, ' ').replace(/[\s:#=.-]+$/, '').trim().toUpperCase();
    const ignore = $('utrRuleKind').value === 'ignore';
    if (!label) { sayIn('settingsMessage', 'Type the word first.', 'bad'); return; }
    if (!/^[A-Z0-9][A-Z0-9 ./-]*$/.test(label) || /^\d+$/.test(label)) { sayIn('settingsMessage', 'A word can have letters, digits, spaces, dots, slashes and dashes, and must not be only digits.', 'bad'); return; }
    if (BUILT_IN_LABELS.includes(label) || utrLabels.includes(label) || utrIgnore.includes(label)) { sayIn('settingsMessage', `"${label}" already has a rule.`, 'bad'); return; }
    if ((ignore ? utrIgnore : utrLabels).length >= 20) { sayIn('settingsMessage', 'That list is full (20 words). Remove one first.', 'bad'); return; }
    if (ignore) utrIgnore.push(label); else utrLabels.push(label);
    $('utrLabelNew').value = '';
    showUtrLabels();
    sayIn('settingsMessage', ignore ? `A number right after "${label}" is no longer taken as a UTR. Press Save to keep it.` : `A number after "${label}" now counts as a UTR. Press Save to keep it.`, 'ok');
  }
  $('utrLabelAdd').addEventListener('click', addUtrLabel);
  $('utrLabelNew').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addUtrLabel(); } });
  $('utrLabels').addEventListener('click', (e) => {
    const b = e.target.closest('[data-remove-label]');
    if (!b) return;
    utrLabels = utrLabels.filter((_, i) => i !== Number(b.dataset.removeLabel));
    showUtrLabels();
    sayIn('settingsMessage', 'Rule removed. Press Save to keep the change.', 'ok');
  });
  $('utrIgnore').addEventListener('click', (e) => {
    const b = e.target.closest('[data-remove-ignore]');
    if (!b) return;
    utrIgnore = utrIgnore.filter((_, i) => i !== Number(b.dataset.removeIgnore));
    showUtrLabels();
    sayIn('settingsMessage', 'Rule removed. Press Save to keep the change.', 'ok');
  });
  async function tryUtr() {
    const text = $('utrTryText').value;
    if (!text.trim()) { $('utrTryResult').textContent = 'Type or paste a narration from Tally first.'; return; }
    try {
      const r = await api.utrTry(text, $('utrTryUtr').value, utrLabels, { ignore: utrIgnore, search: utrTicks() });
      const parts = [];
      if (r.labelled.length) parts.push(`After a label: ${r.labelled.map((x) => `"${x.text}" gives ${x.digits}`).join('; ')}.`);
      else parts.push('No number after a label.');
      parts.push(r.numbers.length ? `Numbers of 6 digits or more: ${r.numbers.join(', ')}.` : 'No number of 6 digits or more.');
      if (r.ignored.length) parts.push(`Not taken, by your rules: ${r.ignored.map((x) => `"${x}"`).join(', ')}.`);
      parts.push(r.tallyUtr ? `The UTR report shows ${r.tallyUtr} for it.` : 'The UTR report would say it has no UTR.');
      if (r.tried.length > 1) parts.push(`From the statement line it tries ${r.tried.join(', ')}.`);
      if (r.utr) parts.push(r.hit ? `It matches the ${r.hit.from === 'UTR' ? 'statement UTR' : `number from the statement's ${r.hit.from}`} ${r.utr} (${r.hit.how === 'label' ? `after the label ${r.hit.label}` : 'as a long number'}).` : `It does not match ${r.tried.length > 1 ? 'any of these' : `the statement UTR ${r.utr}`}.`);
      $('utrTryResult').textContent = parts.join(' ');
    } catch (err) { $('utrTryResult').textContent = err.message; }
  }
  $('utrTryRun').addEventListener('click', tryUtr);
  // Compare two vouchers field by field (read only).
  let diagList = []; let diagText = '';
  // Fields that differ from one voucher to the next anyway (ids, number, amounts, names, dates, times).
  const ROUTINE = /(^|\/)(@REMOTEID|@VCHKEY|@VCHTYPE|@ACTION|@OBJVIEW|GUID|MASTERID|ALTERID|VOUCHERKEY|VOUCHERRETAINKEY|REMOTEID|VOUCHERNUMBER|NARRATION|AMOUNT|DATE|EFFECTIVEDATE|INSTRUMENTDATE|NAME|UNIQUEREFERENCENUMBER|ENTEREDBY|ALTEREDBY|ALTEREDON|UPDATEDDATETIME|ALTERTIME|PAYMENTFAVOURING|BANKPARTYNAME|PARTYNAME|BASICBUYERNAME)(#\d+)?$/;
  const vchLabel = (v) => `${v.number || '(no number)'} · ${money(v.amount)}${v.parties.length ? ` · ${v.parties.join(', ')}` : ''}${v.cancelled ? ' · cancelled' : ''}`;
  $('diagRead').addEventListener('click', async () => {
    $('diagMessage').textContent = 'Reading Tally…'; $('diagResult').hidden = true; $('diagSave').disabled = true;
    try {
      const got = await api.diagVouchers($('diagDate').value, $('diagType').value);
      diagList = got.vouchers;
      const how = got.method === 'daybook' ? ' (read from the Day Book)' : '';
      if (!diagList.length) {
        $('diagPick').hidden = true;
        $('diagMessage').textContent = !got.onDay
          ? `Tally sent no vouchers at all for ${dmy($('diagDate').value)}${how}. Pick the date the vouchers carry in Tally (the statement's date), which can differ from the day they were posted.${got.firstError ? ` Tally said: ${got.firstError}` : ''}`
          : `Tally has ${got.onDay} voucher(s) on ${dmy($('diagDate').value)}, but none of type "${$('diagType').value}". Types on that date: ${got.types.join(', ') || 'none named'}. Clear the voucher type, or type one of these, and read again.`;
        return;
      }
      const opts = diagList.map((v, i) => `<option value="${i}">${esc(vchLabel(v))}</option>`).join('');
      $('diagA').innerHTML = opts; $('diagB').innerHTML = opts;
      if (diagList.length > 1) $('diagB').value = '1';
      $('diagPick').hidden = false;
      $('diagMessage').textContent = `${diagList.length} voucher(s) read${how}. Pick the two and press Compare.`;
    } catch (err) { $('diagPick').hidden = true; $('diagMessage').textContent = err.message; }
  });
  $('diagCompare').addEventListener('click', () => {
    const a = diagList[Number($('diagA').value)]; const b = diagList[Number($('diagB').value)];
    if (!a || !b) return;
    if (a === b) { $('diagMessage').textContent = 'Pick two different vouchers.'; return; }
    const ma = new Map(a.fields.map((f) => [f.path, f.value])); const mb = new Map(b.fields.map((f) => [f.path, f.value]));
    const paths = [...new Set([...ma.keys(), ...mb.keys()])];
    const rows = paths.filter((p) => ma.get(p) !== mb.get(p)).map((p) => ({ p, a: ma.has(p) ? ma.get(p) : null, b: mb.has(p) ? mb.get(p) : null, routine: ma.has(p) && mb.has(p) && ROUTINE.test(p) }));
    const key = rows.filter((r) => !r.routine); const routine = rows.filter((r) => r.routine);
    const cell = (v) => (v === null ? '<span class="hint">not there</span>' : v === '' ? '<span class="hint">(blank)</span>' : esc(v));
    const tr = (r, cls) => `<tr class="${cls}"><td class="path">${esc(r.p)}</td><td>${cell(r.a)}</td><td>${cell(r.b)}</td></tr>`;
    $('diagResult').innerHTML = `<table><colgroup><col style="width:46%"><col><col></colgroup><thead><tr><th>Field</th><th>${esc(a.number || 'First')} (posted by the app)</th><th>${esc(b.number || 'Second')} (saved again)</th></tr></thead><tbody>`
      + `<tr class="group"><td colspan="3">Differences that are likely the cause (${key.length})</td></tr>`
      + (key.length ? key.map((r) => tr(r, 'key')).join('') : '<tr><td colspan="3" class="hint">None: only numbers, amounts, names, dates and ids differ.</td></tr>')
      + `<tr class="group"><td colspan="3">Differences expected between any two vouchers (${routine.length})</td></tr>`
      + routine.map((r) => tr(r, '')).join('') + '</tbody></table>';
    $('diagResult').hidden = false;
    const line = (r) => `${r.p}\n    posted by the app: ${r.a === null ? '(not there)' : r.a}\n    saved again:       ${r.b === null ? '(not there)' : r.b}`;
    diagText = [`Voucher comparison, Bank Receipt Check, read from Tally on ${$('diagDate').value}`,
      `Posted by the app: ${vchLabel(a)}`, `Saved again in Tally: ${vchLabel(b)}`, '',
      `Differences that are likely the cause (${key.length}):`, ...key.map(line), '',
      `Differences expected between any two vouchers (${routine.length}):`, ...routine.map(line), '',
      'All fields, posted by the app:', ...a.fields.map((f) => `${f.path} = ${f.value}`), '',
      'All fields, saved again:', ...b.fields.map((f) => `${f.path} = ${f.value}`), ''].join('\n');
    $('diagSave').disabled = false;
    $('diagMessage').textContent = key.length ? `${key.length} difference(s) besides numbers, amounts, names and ids. Save as text to send it on.` : 'Only numbers, amounts, names, dates and ids differ.';
  });
  $('diagSave').addEventListener('click', async () => {
    try { const file = await api.diagSave(diagText); if (file) $('diagMessage').textContent = `Saved to ${file}.`; } catch (err) { $('diagMessage').textContent = err.message; }
  });
  const options = (listId, names) => { $(listId).innerHTML = names.map((n) => `<option value="${esc(n)}"></option>`).join(''); };
  let opener = null;
  // Settings › Fix receipts posted before 0.10.3: read one date, tick, confirm, then Tally changes only those.
  let fixPlan = null;
  const fixTicked = () => [...document.querySelectorAll('#fixList input[type=checkbox]:checked')].map((b) => b.dataset.number);
  const fixHide = () => { $('fixConfirm').hidden = true; };
  $('fixRead').addEventListener('click', async () => {
    fixPlan = null; fixHide(); $('fixList').hidden = true; $('fixActions').hidden = true;
    $('fixMessage').textContent = 'Reading Tally…';
    try {
      const p = await api.fixRead($('fixDate').value, $('fixBank').value);
      fixPlan = p;
      const rows = p.fixable.map((r) => `<tr><td><input type="checkbox" checked data-number="${esc(r.number)}" aria-label="Fix receipt ${esc(r.number)}"></td><td>${esc(r.number)}</td><td class="num">${money(r.amount)}</td><td>${esc(r.ledger || p.targetLedger)}</td><td>${esc(r.transactionType || 'none')}</td><td class="desc">${esc(r.narration)}</td></tr>`).join('');
      const hand = p.byHand.map((r) => `<tr><td></td><td>${esc(r.number || 'no number')}</td><td class="num">${money(r.amount)}</td><td></td><td colspan="2" class="desc">Re-save by hand in Tally: ${esc(r.why)}. ${esc(r.narration)}</td></tr>`).join('');
      if (rows || hand) {
        $('fixList').innerHTML = `<table><thead><tr><th></th><th>Voucher</th><th class="num">Amount</th><th>Cr ledger</th><th>Transaction type now</th><th>Narration</th></tr></thead><tbody>${rows}${hand}</tbody></table>`;
        $('fixList').hidden = false;
      }
      $('fixActions').hidden = !p.fixable.length;
      const right = p.right ? ` ${p.right} receipt(s) on that date already have Tally's bank details.` : '';
      $('fixMessage').textContent = p.fixable.length || p.byHand.length
        ? `${p.fixable.length} "${p.voucherType}" receipt(s) to fix in ${p.company} on ${dmy(p.day)}${p.byHand.length ? `, and ${p.byHand.length} to re-save by hand` : ''}.${right}`
        : `No "${p.voucherType}" receipt from ${p.bankLedger} to ${(p.targetLedgers || [p.targetLedger]).join(', ')} on ${dmy(p.day)} needs fixing.${right}`;
    } catch (err) { $('fixMessage').textContent = err.message; }
  });
  $('fixAll').addEventListener('click', () => { document.querySelectorAll('#fixList input[type=checkbox]').forEach((b) => { b.checked = true; }); fixHide(); });
  $('fixNone').addEventListener('click', () => { document.querySelectorAll('#fixList input[type=checkbox]').forEach((b) => { b.checked = false; }); fixHide(); });
  $('fixList').addEventListener('change', fixHide);
  $('fixRun').addEventListener('click', () => {
    const numbers = fixTicked();
    if (!fixPlan || !numbers.length) { $('fixMessage').textContent = 'Tick at least one receipt to fix.'; return; }
    const total = fixPlan.fixable.filter((r) => numbers.includes(String(r.number))).reduce((t, r) => t + r.amount, 0);
    $('fixConfirmText').textContent = `This changes ${numbers.length} voucher(s), ${money(total)} in all, in the Tally company ${fixPlan.company}: the bank details of each become Inter Bank Transfer by RTGS where its narration says RTGS, else NEFT, with its Cr ledger as payment favouring and bank party. Nothing else on them changes. Fix them?`;
    $('fixConfirm').hidden = false; $('fixYes').focus();
  });
  $('fixNo').addEventListener('click', () => { fixHide(); $('fixMessage').textContent = 'Nothing was changed.'; });
  $('fixYes').addEventListener('click', async () => {
    const numbers = fixTicked(); fixHide();
    if (!fixPlan || !numbers.length) return;
    $('fixYes').disabled = true; $('fixMessage').textContent = `Fixing ${numbers.length} receipt(s) in Tally…`;
    try {
      const r = await api.fixRun(fixPlan.day, $('fixBank').value, numbers, fixPlan.company);
      const ok = r.results.filter((x) => x.ok); const bad = r.results.find((x) => !x.ok);
      const unchecked = ok.filter((x) => !x.checked).map((x) => x.number);
      $('fixMessage').textContent = `${ok.length} of ${numbers.length} fixed in ${r.company}.`
        + (unchecked.length ? ` Reading back, ${unchecked.join(', ')} did not show the new bank details yet: open ${unchecked.length === 1 ? 'it' : 'them'} in Tally to check.` : ok.length ? ' Read back from Tally: each now has the new bank details.' : '')
        + (bad ? ` ${bad.number} was not fixed: ${bad.message}` : '') + (r.notTried ? ` ${r.notTried} not tried.` : '')
        + (r.readError ? ` Could not read back: ${r.readError}` : '');
      $('fixList').hidden = true; $('fixActions').hidden = true; fixPlan = null;
    } catch (err) { $('fixMessage').textContent = err.message; }
    finally { $('fixYes').disabled = false; }
  });

  function openSettings(panel) {
    opener = document.activeElement; sayIn('settingsMessage', '');
    if (panel) setPanel = panel === 'tally' || panel.includes(':') || ['pairs', 'utr', 'filters', 'diag', 'fix', 'people', 'look'].includes(panel) ? panel : `bank:${panel}`;
    fill(settings);
    hideFiltersConfirm(); sayIn('filtersMessage', '');
    if (setPanel === 'people') showPeople();
    if (!$('diagType').value) $('diagType').value = (settings && settings[`${bank()}VoucherType`]) || '';
    if (bankById(bank())) $('fixBank').value = bank();
    if (!$('fixDate').value && $('diagDate').value) $('fixDate').value = $('diagDate').value;
    $('settings').showModal();
    const first = document.querySelector(`#settings .set-panel[data-panel="${CSS.escape(setPanel)}"] input`);
    (first || $('host')).focus();
  }
  $('openSettings').addEventListener('click', () => openSettings(bankById(bank()) && missingFor(bank()).length ? bank() : setPanel));
  $('settingsX').addEventListener('click', () => $('settings').close());
  $('settings').addEventListener('close', () => { if (opener && opener.focus) opener.focus(); });
  $('closeSettings').addEventListener('click', () => $('settings').close());
  $('settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { fill(await api.saveSettings(formValues())); $('settings').close(); say('Settings saved.', 'ok'); showNav(); if (working) { day = await api.openDay(working); showPage(); } else showSetupNote(); } catch (err) { sayIn('settingsMessage', err.message, 'bad'); }
  });
  // ---------- Settings › Save and load filters (karty, 22 Dec 2026) ----------
  // One file with every rule by search, the UTR labels and the Inter Bank Transfer pairs. Loading shows what would change
  // and saves only on "Load these filters". Changes already made in Settings are saved first, like adding a bank account.
  const howMany = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  function filtersBankLine(b) {
    if (b.skipped) return `${b.name}: ${b.skipped}`;
    const parts = [];
    if (b.added) parts.push(howMany(b.added, 'new rule', 'new rules'));
    if (b.changed) parts.push(`${howMany(b.changed, 'rule', 'rules')} with a new ledger or type`);
    if (b.leftOut) parts.push(`${howMany(b.leftOut, 'rule', 'rules')} left out because the list is full`);
    const where = b.isNew ? `${b.name} (added as a new bank account)` : b.filled ? `${b.name} (set up in the bank account that had no Tally ledger yet)` : (b.as.toUpperCase() === b.name.toUpperCase() ? b.name : `${b.name} (goes to ${b.as} here)`);
    return `${where}: ${parts.length ? parts.join(', ') : 'nothing new'}`;
  }
  function filtersLines(r) {
    const lines = (r.banks || []).map(filtersBankLine);
    const utrBits = [r.utrLabels.added ? howMany(r.utrLabels.added, 'new rule', 'new rules') : '', r.utrLabels.ticks ? howMany(r.utrLabels.ticks, 'tick changed', 'ticks changed') : ''].filter(Boolean);
    lines.push(`UTR search: ${utrBits.length ? utrBits.join(', ') : 'nothing new'}${r.utrLabels.leftOut ? `, ${r.utrLabels.leftOut} left out because the list is full` : ''}`);
    lines.push(`Inter Bank Transfer pairs: ${r.interBankPairs.added ? howMany(r.interBankPairs.added, 'new pair', 'new pairs') : 'nothing new'}${r.interBankPairs.leftOut ? `, ${r.interBankPairs.leftOut} left out because the list is full` : ''}`);
    return lines;
  }
  function hideFiltersConfirm() { $('filtersConfirm').hidden = true; $('filtersConfirmList').innerHTML = ''; }
  async function keepSettingsFirst() { if ($('settings').open) fill(await api.saveSettings(formValues())); }
  $('filtersSave').addEventListener('click', () => busy(async () => {
    hideFiltersConfirm(); sayIn('filtersMessage', '');
    try {
      await keepSettingsFirst();
      const r = await api.saveFilters();
      if (!r) return;
      sayIn('filtersMessage', `Saved ${howMany(r.rules, 'rule', 'rules')} for ${howMany(r.banks, 'bank account', 'bank accounts')}, ${howMany(r.utrLabels, 'UTR search rule', 'UTR search rules')} and ${howMany(r.interBankPairs, 'Inter Bank Transfer pair', 'Inter Bank Transfer pairs')} to ${r.saved}.`, 'ok');
    } catch (err) { sayIn('filtersMessage', err.message, 'bad'); }
  }));
  $('filtersOpen').addEventListener('click', () => busy(async () => {
    hideFiltersConfirm(); sayIn('filtersMessage', '');
    try {
      await keepSettingsFirst();
      const r = await api.openFilters();
      if (!r) return;
      if (!r.total) { await api.cancelFilters(); sayIn('filtersMessage', `${r.file} has nothing that isn't here already. Nothing changed.`, 'ok'); return; }
      $('filtersConfirmHead').textContent = `${r.file}${r.savedAt ? `, saved ${dmy(r.savedAt.slice(0, 10))}` : ''}, would add or change ${howMany(r.total, 'filter', 'filters')}:`;
      $('filtersConfirmList').innerHTML = filtersLines(r).map((l) => `<li>${esc(l)}</li>`).join('');
      $('filtersConfirm').hidden = false;
      $('filtersYes').focus();
    } catch (err) { sayIn('filtersMessage', err.message, 'bad'); }
  }));
  $('filtersNo').addEventListener('click', () => { hideFiltersConfirm(); api.cancelFilters().catch(() => {}); sayIn('filtersMessage', 'Nothing was loaded.'); $('filtersOpen').focus(); });
  $('filtersYes').addEventListener('click', () => busy(async () => {
    try {
      const r = await api.applyFilters();
      hideFiltersConfirm();
      fill(r.settings); showNav();
      if (working) { day = await api.openDay(working); showPage(); } else showSetupNote();
      sayIn('filtersMessage', `Loaded ${howMany(r.total, 'filter', 'filters')} from ${r.file}. They are saved and used from now on.`, 'ok');
      $('filtersOpen').focus();
    } catch (err) { hideFiltersConfirm(); sayIn('filtersMessage', err.message, 'bad'); }
  }));
  $('rulesFile').addEventListener('click', () => openSettings('filters'));
  $('testTally').addEventListener('click', () => busy(async () => {
    sayIn('settingsMessage', 'Asking Tally…');
    try {
      const r = await api.testTally(formValues());
      options('companyList', r.companies);
      sayIn('settingsMessage', r.companies.length ? `Tally answered. Open companies: ${r.companies.join(', ')}.` : 'Tally answered, but no company is open.', r.companies.length ? 'ok' : 'bad');
    } catch (err) { sayIn('settingsMessage', err.message, 'bad'); }
  }));
  $('loadLedgers').addEventListener('click', () => busy(async () => {
    sayIn('settingsMessage', 'Loading ledger names…');
    try {
      const r = await api.loadLedgers(formValues());
      const banks = r.ledgers.filter((l) => /bank/i.test(l.group));
      const list = (banks.length ? banks : r.ledgers).map((l) => l.name);
      options('ledgerList', list);
      options('allLedgerList', r.ledgers.map((l) => l.name));
      sayIn('settingsMessage', `${list.length} ${banks.length ? 'bank ledgers' : 'ledgers'} loaded. Pick them in the ledger boxes.`, 'ok');
    } catch (err) { sayIn('settingsMessage', err.message, 'bad'); }
  }));

  // ---------- upload, check, save ----------
  $('openStatement').addEventListener('click', () => busy(async () => {
    try {
      const r = await api.openStatement(working, bank());
      if (!r) return;
      day = r;
      const dc = entry().dateCheck;
      say(dc.ok ? `Statement uploaded. All ${dc.onDate} credit line(s) are dated ${dmy(working)}.` : 'Statement uploaded, with a date issue. See above.', dc.ok ? 'ok' : 'bad');
      showNav();
      showPage();
    } catch (err) { say(err.message, 'bad'); }
  }));

  $('check').addEventListener('click', () => busy(async () => {
    say('Reading the receipts in Tally…');
    setProgress('checkProgress', { done: 0, total: 3, label: 'Connecting to Tally…' });
    const hide = () => setTimeout(() => { $('checkProgress').hidden = true; }, 1500);
    try {
      day = await api.check(working, bank());
      const r = entry().result; const t = r.totals;
      if (r.noStatement) {
        say(`Tally has ${t.tallyOnly.count} receipt(s) in "${r.ledger}" on ${dmy(working)}. Upload the statement to check them against it.`, 'ok');
        showNav(); showPage(); hide(); return;
      }
      say(`Checked against "${r.ledger}" for ${dmy(working)}: ${t.entered.count} already in Tally (cleared), ${t.notEntered.count} to import, ${t.toCheck.count} to check, ${t.tallyOnly.count} in Tally only${t.skipped && t.skipped.count ? `, ${t.skipped.count} skipped by the don't-import list` : ''}.`, t.toCheck.count || t.tallyOnly.count ? 'bad' : 'ok');
      tab = 'report';
      showNav();
      showPage();
      hide();
    } catch (err) { $('checkProgress').hidden = true; say(err.message, 'bad'); }
  }));
  $('save').addEventListener('click', () => busy(async () => {
    try { const r = await api.save(working, bank()); if (r) say(`Saved ${r.saved}.`, 'ok'); } catch (err) { say(err.message, 'bad'); }
  }));

  // ---------- post to Tally: preview first, nothing goes until Post is pressed ----------
  let plan = null; let postOpener = null;
  // While a posting runs nothing on the dialog can start another one (a second Post could post the same lines twice).
  let posting = false;
  let ledgerListKey = '';
  // Ledger picks are saved one after another; posting waits for the last one.
  let pickChain = Promise.resolve();
  const badVoucher = (v) => !!(v && (v.ledgerMissing || v.noType));
  const voucherOf = (key) => (plan ? plan.vouchers.find((v) => v.key === key) : null);
  // Transaction type of a line: a type picked on the line wins, then one set by search on the page, then Inter Bank
  // Transfer for a line going to a bank account (or with the bank's Inter Bank tick), then the default in Settings.
  const IB = 'Inter Bank Transfer';
  const NO_TYPE = 'No transaction type: pick one for this line, set a default for this bank in Settings, or set one with the search on the page.';
  function applyType(v, pick) {
    const type = pick || v.autoType || '';
    Object.assign(v, { transactionType: type, typeFrom: pick ? 'pick' : v.autoFrom, typeRule: !pick && v.autoFrom === 'search' ? v.ownTypeRule : '',
      lineInterBank: type === IB, noType: type ? '' : NO_TYPE });
  }
  function typeNote(v) {
    const from = v.typeFrom === 'pick' ? 'Picked for this line' : v.typeFrom === 'search' ? `By search: ${esc(v.ownTypeRule || '')}` : v.typeFrom === 'interBank' ? 'Inter Bank: the ledger is a bank account or ticked in Settings' : 'Default from Settings';
    const parts = [from];
    if (v.lineInterBank) parts.push(`by ${esc(plan && plan.perEntry ? v.lineMode || 'NEFT' : 'NEFT')}`);
    if (v.ledgerInterBank && !v.lineInterBank && v.transactionType) parts.push('<span class="warn">not Inter Bank, so Tally\'s bank reconciliation may list it only after it is opened and saved in Tally</span>');
    if (v.noType) parts.push('<span class="warn">pick a type to post this line</span>');
    return parts.join(' · ');
  }
  function typeTd(v) {
    const types = (plan && plan.transactionTypes) || [];
    const pick = v.typeFrom === 'pick' ? v.transactionType : '';
    const opts = [`<option value="">Auto: ${esc(v.autoType || 'none set')}</option>`, ...types.map((t) => `<option value="${esc(t)}" ${t === pick ? 'selected' : ''}>${esc(t)}</option>`)].join('');
    return `<td class="ttype ${v.typeFrom === 'pick' ? 'picked' : v.typeRule ? 'by-rule' : v.transactionType ? '' : 'none'}" data-type-key="${esc(v.key)}" data-type="${esc(v.transactionType || '')}"><select class="type-pick" data-type-pick="${esc(v.key)}" aria-label="Transaction type for the ${esc(money(v.amount))} entry">${opts}</select><small class="type-note">${typeNote(v)}</small></td>`;
  }
  function showType(v) {
    const td = document.querySelector(`#postTable [data-type-key="${CSS.escape(v.key)}"]`);
    if (!td) return;
    td.dataset.type = v.transactionType || '';
    td.classList.toggle('picked', v.typeFrom === 'pick'); td.classList.toggle('by-rule', v.typeFrom !== 'pick' && !!v.typeRule); td.classList.toggle('none', !v.transactionType);
    const sel = td.querySelector('select');
    if (sel) { sel.options[0].textContent = `Auto: ${v.autoType || 'none set'}`; sel.value = v.typeFrom === 'pick' ? v.transactionType : ''; }
    td.querySelector('.type-note').innerHTML = typeNote(v);
    const note = document.querySelector(`#postTable [data-note-key="${CSS.escape(v.key)}"]`);
    if (note) note.innerHTML = ledgerNote(v);
  }
  // Ticks follow a line becoming postable or not.
  function reTick(v, wasBad) {
    const box = document.querySelector(`#postTable input[data-key="${CSS.escape(v.key)}"]`);
    if (!box) return;
    const isBad = badVoucher(v);
    box.disabled = isBad;
    if (isBad) box.checked = false; else if (wasBad && !v.hold) box.checked = true;
  }
  // A type picked on a line (or Auto) is kept for that line on this date, one save after another.
  function pickType(v, type) {
    if (!v || posting) return;
    const wasBad = badVoucher(v);
    applyType(v, type);
    showType(v); reTick(v, wasBad);
    const key = v.key; const date = working; const b = bank();
    pickChain = pickChain.then(() => api.pickType(date, b, key, type || '')).then(() => {
      const e = day && day.banks[b];
      if (e) { e.types = e.types || {}; if (type) e.types[key] = type; else delete e.types[key]; }
    }).catch((err) => sayIn('postMessage', `The transaction type for that line was not kept: ${err.message}`, 'bad'));
  }
  function ledgerNote(v) {
    if (v.ledgerMissing) return `<span class="warn">${esc(v.ledgerMissing)}</span>`;
    const parts = [v.ledgerFrom === 'pick' ? 'Picked for this line' : v.ledgerFrom === 'search' ? `By search: ${esc(v.ledgerRule)}` : 'Default from Settings'];
    if (v.billWise) parts.push('<span class="ledger-on-acct" title="This ledger keeps bills; the receipt goes On Account">On Account</span>');
    if (v.ledgerInterBank) parts.push('bank account');
    return parts.join(' · ');
  }
  function lockTable(on) {
    document.querySelectorAll('#postTable select, #postTypeAll, #postTypeApply, #postAmount').forEach((x) => { x.disabled = on; });
    document.querySelectorAll('#postTable input').forEach((i) => {
      const key = i.dataset.key || i.dataset.ledgerKey;
      i.disabled = on || (!!i.dataset.key && badVoucher(voucherOf(key)));
    });
  }
  const ticked = () => [...document.querySelectorAll('#postTable input[data-key]:checked')].map((i) => i.dataset.key);
  // Serial numbers follow the ticked entries only, in table order (as the posting does), so they close up when a line
  // is unticked. Unticked lines show a dash.
  function nextSerialText(last) {
    const m = /^(.*?)(\d+)(\D*)$/.exec(String(last || '').trim());
    return m ? `${m[1]}${String(BigInt(m[2]) + 1n).padStart(m[2].length, '0')}${m[3]}` : '';
  }
  function liveNumbers() {
    const out = new Map(); if (!plan) return out;
    let cur = plan.lastSerial;
    for (const box of document.querySelectorAll('#postTable input[data-key]')) {
      if (!box.checked) continue;
      cur = plan.autoNumber ? '' : nextSerialText(cur);
      out.set(box.dataset.key, cur);
    }
    return out;
  }
  function postCount() {
    const n = ticked().length;
    if (plan && plan.vouchers.length) {
      const nums = liveNumbers();
      for (const box of document.querySelectorAll('#postTable input[data-key]')) {
        const cell = box.closest('tr').children[1];
        const no = nums.get(box.dataset.key);
        cell.classList.toggle('off', !box.checked);
        cell.innerHTML = !box.checked ? '<span class="hint">–</span>' : no ? esc(no) : '<span class="hint">by Tally</span>';
      }
      const chosen = plan.vouchers.filter((v) => nums.has(v.key));
      const holds = plan.vouchers.filter((v) => v.hold).length;
      $('postTotals').textContent = `${chosen.length} of ${plan.vouchers.length} ticked · ${money(chosen.reduce((t, v) => t + v.amount, 0))}${holds ? ` · Select all leaves the ${holds} "To check" line(s) unticked: tick each after checking it` : ''}`;
    }
    $('postSelect').hidden = !plan || !plan.vouchers.length;
    $('postRun').textContent = n ? `Post ${n} voucher${n === 1 ? '' : 's'} to Tally` : 'Post';
    $('postRun').disabled = posting || !plan || !n || (!plan.backupConfirmed && !$('backupConfirmed').checked);
  }
  // The posting preview's top line.
  function setupHtml(p) {
    const ready = p.vouchers.filter((v) => !v.hold).length; const holds = p.vouchers.length - ready;
    return p.perEntry
      ? `<strong>Posting into Tally company: ${esc(p.company)}</strong><br>Voucher type: ${esc(p.voucherType)} · Dr ${esc(p.bankLedger)} · Cr the ledger on each line (default ${esc(p.targetLedger)}; change it in the Cr ledger box) · Ledgers kept bill by bill get the receipt On Account · Transaction type: as picked on the line, else as set by search, else ${p.allInterBank ? 'Inter Bank Transfer (RTGS when the statement line says RTGS, else NEFT) with its Cr ledger as bank party' : `Inter Bank Transfer for a line going to a bank account, else ${p.transactionType ? esc(p.transactionType) : 'none set'}`} · Amount in narration: ${p.narrationAmount ? 'yes' : 'no'}${p.narrationAmountFrom === 'date' ? ' (for this date)' : ''} · ${ready} ready${holds ? `, ${holds} to check (unticked)` : ''}`
      : `<strong>Posting into Tally company: ${esc(p.company)}</strong><br>Voucher type: ${esc(p.voucherType)} · Dr ${esc(p.bankLedger)} · Cr ${esc(p.targetLedger)} · Transaction type: as picked on the line, else as set by search, else ${p.interBank ? 'Inter Bank Transfer by NEFT' : p.transactionType ? esc(p.transactionType) : 'none set'} · Amount in narration: ${p.narrationAmount ? 'yes' : 'no'}${p.narrationAmountFrom === 'date' ? ' (for this date)' : ''} · ${ready} ready${holds ? `, ${holds} to check (unticked)` : ''}`;
  }
  // Amount in the narration for this bank on this date only (karty, 23 Dec 2026): the box starts from the account's
  // setting; a change is kept for this date and goes back to following Settings when it matches them again.
  function showAmount() {
    if (!plan) return;
    $('postAmount').checked = !!plan.narrationAmount;
    $('postAmountNote').textContent = plan.narrationAmountFrom === 'date'
      ? `For this date only. This account's setting is ${plan.narrationAmountDefault ? 'with' : 'without'} the amount.`
      : 'As set for this account in Settings.';
  }
  $('postAmount').addEventListener('change', () => {
    if (!plan || posting) { showAmount(); return; }
    const on = $('postAmount').checked;
    if (on === !!plan.narrationAmount) return;
    plan.narrationAmount = on;
    for (const v of plan.vouchers) {
      const t = v.narration; v.narration = v.otherNarration || v.narration; v.otherNarration = t;
      const el = document.querySelector(`#postTable [data-narr-key="${CSS.escape(v.key)}"]`);
      if (el) el.textContent = v.narration;
    }
    const value = on === !!plan.narrationAmountDefault ? null : on;
    plan.narrationAmountFrom = value === null ? 'settings' : 'date';
    $('postSetup').innerHTML = setupHtml(plan);
    showAmount();
    const date = working; const b = bank();
    pickChain = pickChain.then(() => api.setNarrationAmount(date, b, value)).then(() => {
      const e = day && day.banks[b];
      if (e) { if (value === null) delete e.narrationAmount; else e.narrationAmount = value; }
    }).catch((err) => sayIn('postMessage', `The amount choice for this date was not kept: ${err.message}`, 'bad'));
  });
  function showPlan(p) {
    plan = p;
    $('postTitle').textContent = `Post receipts to Tally for ${dmy(p.date)}`;
    // The ledger list is filled only when it changed: refilling a list of thousands of ledgers makes every box that uses it update.
    if (p.perEntry) { const names = p.ledgers.map((l) => l.name); const key = names.join('\n'); if (key !== ledgerListKey) { ledgerListKey = key; options('postLedgerList', names); } }
    $('postSetup').innerHTML = setupHtml(p);
    showAmount();
    showLastEntry('postLast', p.lastEntry);
    $('postTypeAll').innerHTML = ['<option value="-">Transaction type…</option>', '<option value="">Auto</option>', ...(p.transactionTypes || []).map((t) => `<option value="${esc(t)}">${esc(t)}</option>`)].join('');
    $('backupBox').hidden = !!p.backupConfirmed;
    $('postProgress').hidden = true;
    $('backupConfirmed').checked = false;
    const ledgerTd = (v) => (p.perEntry ? `<td class="ledger-cell"><input class="ledger-pick ${v.ledgerMissing ? 'bad' : ''}" data-ledger-key="${esc(v.key)}" list="postLedgerList" value="${esc(v.targetLedger)}" autocomplete="off" spellcheck="false" aria-label="Cr ledger for the ${esc(money(v.amount))} entry"><small class="ledger-note" data-note-key="${esc(v.key)}">${ledgerNote(v)}</small></td>` : '');
    const rows = p.vouchers.map((v) => `<tr class="${v.hold ? 'offdate' : ''}"><td><input type="checkbox" ${v.hold || badVoucher(v) ? '' : 'checked'} ${badVoucher(v) ? 'disabled' : ''} data-key="${esc(v.key)}" aria-label="Post the ${esc(money(v.amount))} entry"></td><td>${v.number ? esc(v.number) : '<span class="hint">by Tally</span>'}</td><td>${dmy(v.date)}</td><td class="num">${money(v.amount)}</td>${ledgerTd(v)}<td>${v.utr ? esc(v.utr) : '<span class="warn">none</span>'}</td><td>${dmy(v.instrumentDate)}</td>${typeTd(v)}<td class="desc"><span data-narr-key="${esc(v.key)}">${esc(v.narration)}</span>${v.hold ? `<br><span class="flag">To check</span> ${esc(v.reason)}. Tick only after checking it against the statement.` : ''}</td></tr>`).join('');
    $('postTable').innerHTML = `<table><thead><tr><th></th><th>Serial no.</th><th>Date</th><th class="num">Amount</th>${p.perEntry ? '<th>Cr ledger</th>' : ''}<th>UTR</th><th>Instrument date</th><th>Transaction type</th><th>Narration</th></tr></thead><tbody>${rows || `<tr><td colspan="${p.perEntry ? 9 : 8}" class="empty">Nothing left to post: every line is already in Tally or was posted before.</td></tr>`}</tbody></table>`;
    const notes = [];
    if (p.cleared) notes.push(`${p.cleared} already in Tally (cleared) and left out`);
    if (p.held) notes.push(`${p.held} "To check" line(s) listed unticked; tick one only after you have checked it`);
    if (p.skipped) notes.push(`${p.skipped} on the don't-import list and left out`);
    if (p.postedBefore) notes.push(`${p.postedBefore} posted from this app before and left out`);
    const bad = p.vouchers.filter(badVoucher).length;
    if (bad) notes.push(`${bad} line(s) can't be ticked until the Cr ledger or transaction type is fixed`);
    notes.push('Each line\'s transaction type can be changed in its box, or for all ticked lines with Set for ticked; what you pick there wins over search and Inter Bank');
    const serialNote = p.autoNumber
      ? `Tally numbers "${p.voucherType}" vouchers itself (${p.numbering || 'automatic'}), so no serial number is sent; the numbers Tally gives show after posting.`
      : p.serialFrom === 'Tally'
        ? `Serial numbers follow ${p.lastSerial}, the last "${p.voucherType}" voucher number in Tally (dated ${dmy(p.serialDate)}), taken from the voucher type, not the bank ledger.`
        : `Serial numbers follow ${p.lastSerial}, the last serial in Settings: Tally has no "${p.voucherType}" voucher with a number in the last ${p.lookBack || 31} days.`;
    const clashes = p.numberClash || [];
    const clashNote = !p.autoNumber && clashes.length
      ? ` Tally already has ${clashes.length === 1 ? 'number' : 'numbers'} ${clashes.slice(0, 6).map((c) => `${c.voucher}${c.date ? ` (dated ${dmy(c.date)})` : ''}`).join(', ')}${clashes.length > 6 ? ` and ${clashes.length - 6} more` : ''}, entered on another date, so the serial numbers here start after ${p.lastSerial} to keep clear of them.`
      : '';
    $('postNotes').textContent = `${notes.length ? `${notes.join('; ')}. ` : ''}${serialNote}${clashNote} Serial numbers close up if you untick a line. Each voucher is posted one at a time; posting stops at the first one Tally refuses.${p.perEntry ? ' Lines go ledger by ledger: the default ledger first, then each search ledger, then lines picked to another ledger, and the serial numbers follow that order.' : ''}`;
    sayIn('postMessage', '');
    postCount();
  }
  // A ledger typed on a line: one Tally has (any case) is used and kept for this line on this date; an empty box goes back
  // to the ledger by search or Settings; a name Tally doesn't have leaves the line unticked and is not kept.
  function pickLedger(inp) {
    const v = voucherOf(inp.dataset.ledgerKey);
    if (!v || posting) return;
    const typed = inp.value.replace(/\s+/g, ' ').trim();
    const name = typed || v.fallbackLedger;
    const same = (a, b) => String(a || '').replace(/\s+/g, ' ').trim().toUpperCase() === String(b || '').replace(/\s+/g, ' ').trim().toUpperCase();
    const l = plan.ledgers.find((x) => same(x.name, name));
    const box = document.querySelector(`#postTable input[data-key="${CSS.escape(v.key)}"]`);
    const wasBad = badVoucher(v);
    if (!l) {
      v.ledgerMissing = same(name, plan.bankLedger) ? 'That is the bank ledger itself; pick the ledger the receipt is credited to.' : `Tally has no ledger called "${name}".`;
    } else {
      const picked = !!typed && !same(l.name, v.fallbackLedger);
      Object.assign(v, {
        targetLedger: l.name, billWise: l.billWise, ledgerInterBank: !!l.interBank, ledgerMissing: '',
        ledgerFrom: picked ? 'pick' : v.fallbackFrom, ledgerRule: picked ? '' : v.fallbackRule,
        autoType: v.ownTypeRule ? v.ownType : l.interBank ? IB : v.ownType, autoFrom: v.ownTypeRule ? 'search' : l.interBank ? 'interBank' : 'default'
      });
      applyType(v, v.typeFrom === 'pick' ? v.transactionType : '');
      inp.value = l.name;
      const keep = picked ? l.name : '';
      const key = v.key; const date = working; const b = bank();
      pickChain = pickChain.then(() => api.pickLedger(date, b, key, keep)).then(() => {
        const e = day && day.banks[b];
        if (e) { e.ledgers = e.ledgers || {}; if (keep) e.ledgers[key] = keep; else delete e.ledgers[key]; }
      }).catch((err) => sayIn('postMessage', `The ledger for that line was not kept: ${err.message}`, 'bad'));
    }
    inp.classList.toggle('bad', !!v.ledgerMissing);
    const note = document.querySelector(`#postTable [data-note-key="${CSS.escape(v.key)}"]`);
    if (note) note.innerHTML = ledgerNote(v);
    showType(v);
    if (box) reTick(v, wasBad);
    postCount();
  }
  $('postTable').addEventListener('change', (ev) => {
    const inp = ev.target.closest('input[data-ledger-key]');
    const sel = ev.target.closest('select[data-type-pick]');
    if (inp) pickLedger(inp); else if (sel) { pickType(voucherOf(sel.dataset.typePick), sel.value); postCount(); } else postCount();
  });
  // One transaction type for every ticked line at once ("Auto" goes back to search, Inter Bank or Settings).
  $('postTypeApply').addEventListener('click', () => {
    if (!plan || posting) return;
    const sel = $('postTypeAll');
    if (sel.value === '-') { sayIn('postMessage', 'Pick a transaction type first, then press Set for ticked.', 'bad'); return; }
    const keys = ticked();
    if (!keys.length) { sayIn('postMessage', 'Tick the lines first, then set their transaction type.', 'bad'); return; }
    for (const k of keys) pickType(voucherOf(k), sel.value);
    sayIn('postMessage', `${keys.length} ticked line(s) set to ${sel.value || 'Auto'}.`, 'ok');
    postCount();
  });
  // Select all ticks every ready line; "To check" lines stay as they are, to be ticked one by one after checking.
  $('postSelectAll').addEventListener('click', () => {
    if (!plan) return;
    const hold = new Set(plan.vouchers.filter((v) => v.hold).map((v) => v.key));
    document.querySelectorAll('#postTable input[data-key]').forEach((b) => { if (!hold.has(b.dataset.key) && !b.disabled) b.checked = true; });
    postCount();
  });
  $('postSelectNone').addEventListener('click', () => {
    if (posting) return;
    document.querySelectorAll('#postTable input[data-key]').forEach((b) => { b.checked = false; });
    postCount();
  });
  $('backupConfirmed').addEventListener('change', postCount);
  $('postClose').addEventListener('click', () => $('postDialog').close());
  $('postDialog').addEventListener('close', () => {
    plan = null;
    // 0.19.4: let go of the preview once it's closed. Its table (a row and boxes per line) and the list of every
    // ledger name for the Cr ledger boxes stayed in the page after posting and slowed typing and drawing.
    if (!posting) { $('postTable').innerHTML = ''; $('postLedgerList').innerHTML = ''; ledgerListKey = ''; }
    if (working && day) showPage();
    if (postOpener && postOpener.focus) postOpener.focus();
  });
  $('postTally').addEventListener('click', async () => {
    const p = await busy(async () => {
      say('Reading Tally again before posting…');
      try { const r = await api.previewPost(working, bank()); say(''); return r; } catch (err) { say(err.message, 'bad'); return null; }
    });
    if (!p) return;
    postOpener = $('postTally');
    showPlan(p);
    $('postDialog').showModal();
    // The middle of the pop-up scrolls on its own (0.19.3): start at its top, with the cursor on the first thing to do.
    $('postBody').scrollTop = 0;
    (!$('backupBox').hidden ? $('backupConfirmed') : !$('postRun').disabled ? $('postRun') : $('postClose')).focus();
  });
  // Before posting: a short summary to confirm.
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  $('postForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const keys = ticked();
    if (!plan || !keys.length) return;
    if (!plan.backupConfirmed && !$('backupConfirmed').checked) return;
    const chosen = plan.vouchers.filter((v) => keys.includes(v.key));
    if (chosen.some(badVoucher)) return;
    const total = chosen.reduce((t, v) => t + v.amount, 0);
    const byLedger = new Map();
    for (const v of chosen) { const l = byLedger.get(v.targetLedger) || { n: 0, amount: 0, billWise: v.billWise }; l.n += 1; l.amount += v.amount; byLedger.set(v.targetLedger, l); }
    const byType = new Map();
    for (const v of chosen) { const t = byType.get(v.transactionType) || { n: 0, amount: 0 }; t.n += 1; t.amount += v.amount; byType.set(v.transactionType, t); }
    const holds = chosen.filter((v) => v.hold).length;
    const card = (tone, label, value, small) => `<div class="card ${tone}"><span><i class="pip" aria-hidden="true"></i>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(small)}</small></div>`;
    const nums = liveNumbers();
    const first = nums.get(chosen[0].key); const last = nums.get(chosen[chosen.length - 1].key);
    $('confirmTitle').textContent = `Post ${plural(chosen.length, 'entry', 'entries')} into Tally?`;
    $('confirmBody').innerHTML = `<div class="confirm-grid">${card('c-blue', 'Entries', String(chosen.length), `${dmy(plan.date)} · ${plan.voucherType}`)}${card('c-green', 'Total amount', money(total), plan.autoNumber ? 'Serial numbers by Tally' : `Serial ${first}${chosen.length > 1 ? ` to ${last}` : ''}`)}${card('c-purple', 'Tally company', plan.company, `${plural(byType.size, 'transaction type', 'transaction types')}`)}</div>`
      + `<table class="confirm-list"><thead><tr><th>Goes to</th><th class="num">Entries</th><th class="num">Amount</th></tr></thead><tbody>`
      + `<tr><td>Dr ${esc(plan.bankLedger)} (bank)</td><td class="num">${chosen.length}</td><td class="num">${money(total)}</td></tr>`
      + [...byLedger.entries()].map(([l, x]) => `<tr><td>Cr ${esc(l)}${x.billWise ? ' (On Account)' : ''}</td><td class="num">${x.n}</td><td class="num">${money(x.amount)}</td></tr>`).join('')
      + `</tbody></table><table class="confirm-list"><thead><tr><th>Bank allocation: transaction type</th><th class="num">Entries</th><th class="num">Amount</th></tr></thead><tbody>`
      + [...byType.entries()].map(([t, x]) => `<tr><td>${esc(t)}</td><td class="num">${x.n}</td><td class="num">${money(x.amount)}</td></tr>`).join('')
      + '</tbody></table>'
      + (plan.lastEntry && plan.lastEntry.found ? `<p class="hint">Last entry in Tally by serial number: ${esc(plan.lastEntry.voucher)}, ${esc(dmy(plan.lastEntry.date))}, ${esc(money(plan.lastEntry.amount))}.</p>` : '')
      + `<p class="hint">Narrations go in ${plan.narrationAmount ? 'with' : 'without'} the credited amount${plan.narrationAmountFrom === 'date' ? ' (chosen for this date)' : ''}.</p>`
      + (holds ? `<p class="confirm-warn">${plural(holds, '"To check" line is', '"To check" lines are')} ticked and will be posted too.</p>` : '')
      + ((n) => (n ? `<p class="confirm-warn">${plural(n, 'line goes', 'lines go')} to a bank account with a type other than Inter Bank Transfer: Tally's bank reconciliation may list ${n === 1 ? 'it' : 'them'} only after ${n === 1 ? 'it is' : 'they are'} opened and saved in Tally.</p>` : ''))(chosen.filter((v) => v.ledgerInterBank && !v.lineInterBank).length);
    $('confirmYes').textContent = `Yes, post ${plural(chosen.length, 'entry', 'entries')}`;
    $('confirmDialog').showModal();
    $('confirmBack').focus();
  });
  $('confirmBack').addEventListener('click', () => $('confirmDialog').close());
  $('confirmForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('confirmDialog').close();
    const keys = ticked();
    if (!plan || !keys.length || posting) return;
    posting = true; lockTable(true);
    $('postSelectAll').disabled = true; $('postSelectNone').disabled = true; $('backupConfirmed').disabled = true; $('postTypeAll').disabled = true; $('postTypeApply').disabled = true; $('postAmount').disabled = true;
    await pickChain;
    const expectLedgers = Object.fromEntries(plan.vouchers.filter((v) => keys.includes(v.key)).map((v) => [v.key, v.targetLedger]));
    const expectTypes = Object.fromEntries(plan.vouchers.filter((v) => keys.includes(v.key)).map((v) => [v.key, v.transactionType || '']));
    const ledgerByKey = new Map(plan.vouchers.map((v) => [v.key, v]));
    const perEntryPlan = !!plan.perEntry;
    setProgress('postProgress', { done: 0, total: keys.length + 1, label: `Posting 1 of ${keys.length} · 0 posted` });
    $('postRun').disabled = true;
    sayIn('postMessage', `Posting ${keys.length} voucher(s) to Tally…`);
    try {
      const r = await api.post(working, bank(), keys, $('backupConfirmed').checked, plan.autoNumber ? null : String(plan.lastSerial || ''), expectLedgers, expectTypes, !!plan.narrationAmount);
      if (r.moved) {
        posting = false; showPlan(r.plan);
        sayIn('postMessage', `Nothing was posted. The last "${r.plan.voucherType}" number in Tally changed from ${r.was} to ${r.plan.lastSerial} since the preview, so the serial numbers below are new. Check them and press Post again.`, 'bad');
        return;
      }
      day = r.day;
      settings = await api.getSettings();
      const crCell = (l) => { const v = ledgerByKey.get(l.key); return perEntryPlan ? `<td>${v ? esc(v.targetLedger) : '–'}${v && v.billWise ? ' <small>On Account</small>' : ''}</td>` : ''; };
      const rows = r.landed.map((l) => `<tr><td>${esc(l.number || l.tallyVoucher || '–')}</td><td class="num">${money(l.amount)}</td>${crCell(l)}<td>${l.utr ? esc(l.utr) : '–'}</td><td>${esc(l.sentTransType || '–')}${l.typeDiffers ? `<br><span class="notlanded">Tally kept ${esc(l.tallyTransType)}</span>` : ''}</td><td class="desc">${esc(l.narration)}</td><td>${l.landed ? `<span class="landed">In Tally${l.tallyVoucher ? ` as ${esc(l.tallyType)} ${esc(l.tallyVoucher)}` : ''}</span>` : '<span class="notlanded">Not found in Tally on read-back</span>'}</td></tr>`).join('');
      $('postTitle').textContent = `Posted to Tally for ${dmy(working)}`;
      $('postTable').innerHTML = `<table><thead><tr><th>Serial no.</th><th class="num">Amount</th>${perEntryPlan ? '<th>Cr ledger</th>' : ''}<th>UTR</th><th>Transaction type</th><th>Narration</th><th>Read back from Tally</th></tr></thead><tbody>${rows || `<tr><td colspan="${perEntryPlan ? 7 : 6}" class="empty">Nothing was posted.</td></tr>`}</tbody></table>`;
      const parts = [`Posted ${r.posted} into "${r.company}"; ${r.landedCount} found in Tally on read-back.`];
      if (r.failed) parts.push(`Tally refused serial ${r.failed.number} (${money(r.failed.amount)}): ${r.failed.message}${r.notTried ? ` ${r.notTried} after it were not tried.` : ''}`);
      if (r.readError) parts.push(`Could not read back from Tally: ${r.readError}`);
      const differs = r.landed.filter((l) => l.typeDiffers);
      if (differs.length) parts.push(`${differs.length} went in with a different transaction type in Tally than the one sent (for example ${differs[0].number || differs[0].tallyVoucher}: sent ${differs[0].sentTransType}, Tally kept ${differs[0].tallyTransType}).`);
      sayIn('postMessage', parts.join(' '), r.failed || r.readError || differs.length || r.landedCount < r.posted ? 'bad' : 'ok');
      $('postNotes').textContent = plan.autoNumber ? 'Tally numbered these vouchers itself.' : `The last serial number in Settings is now ${settings[`${bank()}LastSerial`]}.`;
      $('backupBox').hidden = true;
      $('postRun').textContent = 'Post'; $('postRun').disabled = true;
      plan = { ...plan, vouchers: [] }; $('postSelect').hidden = true;
      tab = 'entered';
      showNav();
      showPage();
    } catch (err) { sayIn('postMessage', err.message, 'bad'); } finally {
      posting = false; lockTable(false);
      $('postSelectAll').disabled = false; $('postSelectNone').disabled = false; $('backupConfirmed').disabled = false;
      postCount();
    }
  });

  const tabs = [...document.querySelectorAll('[role="tab"]')];
  tabs.forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; showTab(); }));
  $('tabs').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = tabs.findIndex((b) => b.dataset.tab === tab);
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    tab = next.dataset.tab; showTab(); next.focus();
  });

  function showTab() {
    const result = entry().result;
    const working_ = working;
    if (tab === 'otherDates') result.otherDates = entry().statement.credits.filter((c) => c.date !== working_);
    tabs.forEach((b) => { const on = b.dataset.tab === tab; b.setAttribute('aria-selected', on ? 'true' : 'false'); b.tabIndex = on ? 0 : -1; });
    const list = tab === 'report' || tab === 'tallyOnly' ? result[tab] : result[tab].filter(matches);
    const postedFlag = (c) => (c.postedAs ? ` <span class="flag posted" title="This app posted this line; Tally did not show the voucher on the last check">Posted as ${esc(c.postedAs)}</span>` : c.postedByApp ? ' <span class="flag posted ok">Posted from this app</span>' : '');
    const bankCells = (c) => `<td>${dmy(c.date)}</td><td class="desc">${highlight(c.description)}${postedFlag(c)}</td>${refCell(c)}${branchCell(c)}<td>${c.utr ? esc(c.utr) : '<span class="warn">none</span>'}</td><td class="num">${money(c.amount)}</td>`;
    const bankHead = '<th>Date</th><th>Description</th><th>Ref No.</th><th>Branch</th><th>UTR</th><th class="num">Credit</th>';
    const ledgerHead = perEntry() ? '<th>Cr ledger</th>' : '';
    let head; let body;
    if (tab === 'report') {
      head = '<th>Tally voucher</th><th>Party</th><th>UTR</th><th class="num">Tally amount</th><th class="num">Statement amount</th><th class="num">Difference</th><th>Result</th>';
      body = list.map((x) => `<tr class="${x.ok ? '' : 'bad-row'}"><td>${esc(vch(x))}</td><td>${esc(x.parties.join('; '))}</td><td>${x.tallyUtr ? esc(x.tallyUtr) : '<span class="warn">none</span>'}</td><td class="num">${money(x.tallyAmount)}</td><td class="num">${x.statementAmount == null ? '–' : money(x.statementAmount)}</td><td class="num">${x.difference == null ? '–' : money(x.difference)}</td><td class="result">${esc(x.result)}</td></tr>`);
    } else if (tab === 'notEntered') { head = `${bankHead}<th>Transaction type</th>${ledgerHead}<th>Note</th>`; body = list.map((c) => `<tr>${bankCells(c)}${typeCell(c)}${perEntry() ? ledgerCell(c) : ''}<td>${esc(c.hint)}</td></tr>`); }
    else if (tab === 'toCheck') { head = `${bankHead}<th>Transaction type</th>${ledgerHead}<th>Why</th><th>Note</th>`; body = list.map((c) => `<tr>${bankCells(c)}${typeCell(c)}${perEntry() ? ledgerCell(c) : ''}<td>${esc(c.reason)}</td><td>${esc(c.hint)}</td></tr>`); }
    else if (tab === 'skipped') { head = `${bankHead}<th>Word on the list</th><th>Would have been</th>`; body = list.map((c) => `<tr>${bankCells(c)}<td>${esc(c.skipWord)}</td><td>${c.from === 'toCheck' ? 'To check' : 'Not entered (to import)'}</td></tr>`); }
    else if (tab === 'otherDates') { head = `${bankHead}<th>Issue</th>`; body = list.map((c) => `<tr class="offdate">${bankCells(c)}<td>Not dated ${esc(dmy(working))}; not checked with Tally</td></tr>`); }
    else if (tab === 'entered') { head = `${bankHead}<th>Tally voucher</th><th>Party</th><th>Import</th>`; body = list.map((c) => `<tr>${bankCells(c)}<td>${esc(vch(c.tally))}</td><td>${esc((c.tally.parties || []).join('; '))}</td><td><span class="cleared">Cleared, not imported</span></td></tr>`); }
    else { head = '<th>Date</th><th>Voucher</th><th>Party</th><th class="num">Amount</th><th>Narration</th>'; body = list.map((r) => `<tr><td>${dmy(r.date)}</td><td>${esc(vch(r))}</td><td>${esc((r.parties || []).join('; '))}</td><td class="num">${money(r.amount)}</td><td class="desc">${esc(r.narration)}</td></tr>`); }
    const cols = (head.match(/<th/g) || []).length;
    fillTable($('table'), `<thead><tr>${head}</tr></thead>`, body, `<tr><td colspan="${cols}" class="empty">Nothing here.</td></tr>`);
  }

  // ---------- sections: Daily check and Bank reconciliation ----------
  function showView(v, b = currentBank) {
    $('dailyView').hidden = v !== 'daily';
    $('recoView').hidden = v !== 'reco';
    $('multiView').hidden = v !== 'multi';
    $('workingBar').hidden = v !== 'daily';
    $('viewEyebrow').textContent = v === 'reco' ? 'Report · read only' : v === 'multi' ? 'Import' : 'Daily check';
    if (v === 'daily' && b !== currentBank) {
      currentBank = b; search = ''; tab = 'report';
      $('search').value = ''; $('searchLedger').value = ''; $('searchType').value = '';
      say('');
    }
    if (v === 'daily') { $('bankTitle').textContent = bankLabel(); if (working) showPage(); else showSetupNote(); }
    else $('bankTitle').textContent = v === 'multi' ? 'Several days' : 'Bank reconciliation';
    showNav();
    $('navMulti').classList.toggle('current', v === 'multi');
    if (v === 'multi') $('navMulti').setAttribute('aria-current', 'page'); else $('navMulti').removeAttribute('aria-current');
    $('navReco').classList.toggle('current', v === 'reco');
    if (v === 'reco') { $('navReco').setAttribute('aria-current', 'page'); if (bankById(currentBank)) $('recoBank').value = currentBank; } else $('navReco').removeAttribute('aria-current');
    if (v === 'reco') openReco();
    window.dispatchEvent(new CustomEvent('brc-view', { detail: { view: v, bank: currentBank } }));
  }
  // The several-days section (multi.js) opens a date's page and its posting preview through this hook.
  window.BRCPage = {
    banks: () => banks().map((b) => ({ id: b.id, name: b.name })),
    bank: () => currentBank,
    show: (v) => showView(v),
    openDay: async (date, b) => { if (bankById(b)) currentBank = b; await openDate(date); showView('daily', b); },
    previewPost: () => { if (!$('postTally').disabled) { $('postTally').click(); return true; } return false; },
    busy: (fn) => busy(fn)
  };
  $('navReco').addEventListener('click', () => showView('reco'));
  // Step 03 takes the eye to the search and its boxes.
  $('goSort').addEventListener('click', () => { $('filterBar').scrollIntoView({ block: 'start' }); $('search').focus({ preventScroll: true }); });

  // ---------- bank reconciliation (read only toward Tally) ----------
  const rbank = () => $('recoBank').value;
  const recoBankLabel = () => (bankById(rbank()) || { name: 'Bank' }).name;
  let periodKey = ''; let picked = '';
  // A new statement (or another bank) resets the period: the statement's own dates, at most 31 days, else the last result's.
  function setPeriod() {
    const st = reco.statement; const r = reco.result;
    const key = `${rbank()}|${st ? st.openedAt : ''}`;
    if (key === periodKey) return;
    periodKey = key;
    let from = working || today; let to = from;
    if (r) { from = r.from; to = r.to; } else if (st && st.from && st.to) { from = st.from; to = st.to < shiftDay(st.from, 30) ? st.to : shiftDay(st.from, 30); }
    $('recoFrom').value = from; $('recoTo').value = to;
  }
  async function openReco() {
    try { reco = await api.recoGet(rbank()); } catch (err) { reco = { statement: null, result: null }; sayIn('recoMessage', err.message, 'bad'); }
    picked = '';
    setPeriod();
    showReco();
  }
  $('recoBank').addEventListener('change', () => { sayIn('recoMessage', ''); openReco(); });

  const amountText = (p) => (Math.abs(p) / 100).toFixed(2);
  function amountMatches(p, q) {
    const t = String(q || '').replace(/[₹,\s]/g, '');
    if (!t) return true;
    const a = amountText(p);
    return a.startsWith(t) || a === Number(t).toFixed(2);
  }
  const has = (text, q) => !q.trim() || norm(text).includes(norm(q));
  const dirOk = (amount, dir) => !dir || (dir === 'in' ? amount > 0 : amount < 0);
  const statusOk = (paired, st) => !st || (st === 'matched' ? paired : !paired);

  function pairMaps() {
    const r = reco.result;
    const s = new Map(); const t = new Map();
    if (r) r.pairs.forEach((p) => { s.set(p.s, p); t.set(p.t, p); });
    return { s, t };
  }
  const HOW = { UTR: 'UTR', 'Cheque no.': 'cheque no.', 'Amount and date': 'amount and date' };
  function statementRows(maps) {
    const r = reco.result;
    const lines = r ? r.statement : (reco.statement ? reco.statement.lines.filter((l) => l.date >= $('recoFrom').value && l.date <= $('recoTo').value) : []);
    const f = { text: $('fsText').value, ref: $('fsRef').value, amt: $('fsAmount').value, dir: $('fsDir').value, st: $('fsStatus').value };
    const shown = lines.filter((l) => has(l.description, f.text) && has(`${l.ref || ''} ${l.utr || ''}`, f.ref) && amountMatches(l.amount, f.amt) && dirOk(l.amount, f.dir) && (!r || statusOk(maps.s.has(l.id), f.st)));
    const rows = shown.map((l) => {
      const p = r && maps.s.get(l.id);
      const status = !r ? '<span class="pill">Not checked</span>'
        : p ? `<span class="pill ok" title="Matched by ${esc(HOW[p.how] || p.how)}${p.gap ? `, ${p.gap} day(s) apart` : ''}">Matched</span>`
          : '<span class="pill attn">Not in Tally</span>';
      const cls = !r ? '' : p ? 'is-matched' : 'is-open';
      const attrs = r ? ` data-id="${esc(l.id)}"${p ? ` data-pair="${esc(p.t)}" tabindex="0"` : ''}` : '';
      return `<tr class="${cls} ${picked && (picked === l.id || (p && picked === p.t)) ? 'is-picked' : ''}"${attrs}><td>${dmy(l.date)}</td><td class="clip" title="${esc(l.description)}">${esc(l.description)}</td><td class="clip" title="${esc(l.ref)}${l.utr ? ` · UTR …${esc(l.utr)}` : ''}">${esc(l.ref || '')}${l.utr ? `<small>UTR …${esc(l.utr)}</small>` : ''}</td><td class="num">${l.amount < 0 ? money(-l.amount) : ''}</td><td class="num">${l.amount > 0 ? money(l.amount) : ''}</td><td>${status}</td></tr>`;
    }).join('');
    $('recoSCount').textContent = `${shown.length === lines.length ? '' : `${shown.length} of `}${lines.length} line(s)`;
    $('recoSTable').innerHTML = `<table><colgroup><col class="w-date"><col><col class="w-ref"><col class="w-amt"><col class="w-amt"><col class="w-st"></colgroup><thead><tr><th>Date</th><th>Description</th><th>Ref / UTR</th><th class="num">Debit</th><th class="num">Credit</th><th>Status</th></tr></thead><tbody>${rows || `<tr><td colspan="6" class="empty">${lines.length ? 'No line matches the filters.' : 'No statement lines in this period.'}</td></tr>`}</tbody></table>`;
  }
  function tallyRows(maps) {
    const r = reco.result;
    if (!r) {
      $('recoTCount').textContent = '';
      $('recoTTable').innerHTML = `<p class="empty">Press "Reconcile with Tally" to read the ${esc(recoBankLabel())} bank ledger, one date at a time.</p>`;
      return;
    }
    const f = { vch: $('ftVch').value, name: $('ftName').value, amt: $('ftAmount').value, text: $('ftText').value, dir: $('ftDir').value, st: $('ftStatus').value };
    const gap = brsGap(r);
    const shown = r.tally.filter((t) => has(t.voucher, f.vch) && has(`${(t.parties || []).join(' ')} ${t.type || ''}`, f.name) && amountMatches(t.amount, f.amt) && has(`${t.narration || ''} ${(t.instruments || []).join(' ')}`, f.text) && dirOk(t.amount, f.dir) && statusOk(maps.t.has(t.id), f.st));
    const rows = shown.map((t) => {
      const p = maps.t.get(t.id);
      const status = p ? `<span class="pill ok" title="Matched by ${esc(HOW[p.how] || p.how)}${p.gap ? `, ${p.gap} day(s) apart` : ''}">Matched</span>` : '<span class="pill bad">Not in bank</span>';
      const inst = [(t.instruments || []).length ? `Instrument no. ${t.instruments.join(', ')}` : '', (t.instrumentDates || []).filter(Boolean).length ? `instrument date ${t.instrumentDates.filter(Boolean).map(dmy).join(', ')}` : '', t.bankersDate ? `bank date ${dmy(t.bankersDate)}` : ''].filter(Boolean).join(' · ');
      const party = (t.parties || []).join('; ');
      const out = gap.has(t.id);
      return `<tr class="${p ? 'is-matched' : 'is-open'} ${picked && (picked === t.id || (p && picked === p.s)) ? 'is-picked' : ''}" data-id="${esc(t.id)}"${p ? ` data-pair="${esc(p.s)}" tabindex="0"` : ''}><td>${dmy(t.date)}</td><td class="clip" title="${esc(t.type)} ${esc(t.voucher)}${out ? '\nNot in Tally\'s own bank reconciliation yet: its bank details have no payment mode. Open it in Tally and save it once.' : ''}"><b>${esc(t.voucher || '–')}</b><small${out ? ' class="brs-gap"' : ''}>${out ? 'Not in Tally BRS' : esc(t.type || '')}</small></td><td class="clip" title="${esc([party, t.narration, inst].filter(Boolean).join('\n'))}">${esc(party || '–')}<small>${esc(t.narration || '')}${inst ? ` · ${esc(inst)}` : ''}</small></td><td class="num">${t.amount > 0 ? money(t.amount) : ''}</td><td class="num">${t.amount < 0 ? money(-t.amount) : ''}</td><td>${status}</td></tr>`;
    }).join('');
    $('recoTCount').textContent = `${shown.length === r.tally.length ? '' : `${shown.length} of `}${r.tally.length} entr${r.tally.length === 1 ? 'y' : 'ies'} · ${r.ledger}`;
    $('recoTTable').innerHTML = `<table><colgroup><col class="w-date"><col class="w-vch"><col><col class="w-amt"><col class="w-amt"><col class="w-st"></colgroup><thead><tr><th>Date</th><th>Vch no.</th><th>Ledger and narration</th><th class="num">Dr (in)</th><th class="num">Cr (out)</th><th>Status</th></tr></thead><tbody>${rows || `<tr><td colspan="6" class="empty">${r.tally.length ? 'No entry matches the filters.' : 'Tally has no entries in this ledger in the period.'}</td></tr>`}</tbody></table>`;
  }
  // Entries whose bank details have no payment mode, when others in the period have one: Tally's
  // own bank reconciliation leaves these out until they are opened and saved in Tally.
  function brsGap(r) {
    const list = r.tally || [];
    if (!list.some((t) => t.bankDetails === 'transacted')) return new Set();
    return new Set(list.filter((t) => t.bankDetails === 'no-mode').map((t) => t.id));
  }
  function recoSummary() {
    const r = reco.result; const el = $('recoSummary');
    if (!r) { el.hidden = true; el.innerHTML = ''; return; }
    const sm = r.summary; const t = r.totals;
    const card = (tone, label, value, small, kind = '') => `<div class="card ${tone} ${kind}"><span><i class="pip" aria-hidden="true"></i>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(small)}</small></div>`;
    const byHow = (h) => r.pairs.filter((p) => p.how === h).length;
    const signed = (p) => `${p < 0 ? '− ' : ''}${money(Math.abs(p))}`;
    let html = '<div class="reco-cards">'
      + card(t.allRowsIn ? 'c-green' : 'c-red', 'Statement rows in Tally', `${t.rows.inTally} of ${t.rows.total}`, t.allRowsIn ? 'Every row is entered' : `${t.rows.missing} row(s) not in Tally`, t.allRowsIn ? 'ok' : 'bad')
      + card(t.totalsMatch ? 'c-green' : 'c-red', 'Totals', t.totalsMatch ? 'Match' : `Differ by ${signed(t.net.difference)}`, t.totalsMatch ? 'Money in and out are the same in both' : [t.in.difference ? `in ${signed(t.in.difference)}` : '', t.out.difference ? `out ${signed(t.out.difference)}` : ''].filter(Boolean).join(' · '), t.totalsMatch ? 'ok' : 'bad')
      + card('c-blue', 'Statement total', signed(t.net.statement), `${sm.statement.count} row(s) · in ${money(t.in.statement)} · out ${money(t.out.statement)}`)
      + card('c-purple', 'Tally total, same dates', signed(t.net.tally), `${sm.tally.count} entr${sm.tally.count === 1 ? 'y' : 'ies'} · Dr ${money(t.in.tally)} · Cr ${money(t.out.tally)}`)
      + '</div>';
    const line = (label, a, b, d, cls = '') => `<tr class="${cls}"><td>${esc(label)}</td><td class="num">${a}</td><td class="num">${b}</td><td class="num">${d}</td></tr>`;
    const dev = (label, n, amount, show) => `<tr><td>${esc(label)} <span class="hint">(${n})</span>${n ? ` <button type="button" class="link" data-show="${show}">Show</button>` : ''}</td><td></td><td></td><td class="num">${n ? signed(amount) : '–'}</td></tr>`;
    const diffCls = (v) => (v === 0 ? 'ok' : 'bad');
    html += `<table class="reco-statement"><caption>Check for ${esc(dmy(r.from))} to ${esc(dmy(r.to))} · ${esc(r.ledger)}</caption>`
      + '<thead><tr><th></th><th class="num">Statement</th><th class="num">Tally</th><th class="num">Difference</th></tr></thead><tbody>'
      + line('Money in (credits, Dr)', money(t.in.statement), money(t.in.tally), signed(t.in.difference))
      + line('Money out (debits, Cr)', money(t.out.statement), money(t.out.tally), signed(t.out.difference))
      + line('Net total', signed(t.net.statement), signed(t.net.tally), signed(t.net.difference), `total ${diffCls(t.net.difference)}`)
      + `<tr class="sub"><td colspan="4">The difference is made up of</td></tr>`
      + dev('Credits in the bank, not in Tally', sm.bankInNotTally.count, sm.bankInNotTally.amount, 'bankIn')
      + dev('Debits in the bank, not in Tally', sm.bankOutNotTally.count, sm.bankOutNotTally.amount, 'bankOut')
      + dev('Receipts in Tally, not in the bank', sm.tallyInNotBank.count, -sm.tallyInNotBank.amount, 'tallyIn')
      + dev('Payments in Tally, not in the bank', sm.tallyOutNotBank.count, -sm.tallyOutNotBank.amount, 'tallyOut')
      + '</tbody></table>';
    const notes = [];
    if (t.ok) notes.push('<span class="ok-text">Every statement row is in Tally and the totals match.</span>');
    if (r.outside) notes.push(`${r.outside} statement line(s) outside ${dmy(r.from)} to ${dmy(r.to)} were left out.`);
    const gapN = brsGap(r).size;
    if (gapN) notes.push(`<span class="warn">${gapN} Tally entr${gapN === 1 ? 'y is' : 'ies are'} marked "Not in Tally BRS": the bank details have no payment mode, so Tally's own bank reconciliation leaves ${gapN === 1 ? 'it' : 'them'} out. Open ${gapN === 1 ? 'it' : 'each one'} in Tally and save once (Enter through to the end); receipts posted from 0.9.8 on are not affected.</span>`);
    notes.push(`${sm.matched.count} matched: by cheque number ${byHow('Cheque no.')}, by UTR ${byHow('UTR')}, by the same amount within 3 days ${byHow('Amount and date')}. Opening and closing balances are not used. Read only: nothing was written to Tally.`);
    html += `<p class="hint">${notes.join(' ')}</p>`;
    el.innerHTML = html; el.hidden = false;
  }
  function showReco() {
    const st = reco.statement;
    $('recoInfo').textContent = st
      ? `${st.fileName} · ${st.sheets && st.sheets.length > 1 ? `${st.sheets.length} sheets joined` : `sheet "${st.sheet}", table starts on row ${st.headingRow}`} · ${st.lines.length} line(s), dated ${dmy(st.from)} to ${dmy(st.to)}`
      : `Open the ${recoBankLabel()} statement, pick the period, then reconcile it with Tally. Both credits and debits are matched.`;
    $('recoSplit').hidden = !st;
    $('recoBar').hidden = !st;
    recoSummary();
    if (st) { const maps = pairMaps(); statementRows(maps); tallyRows(maps); }
    refreshButtons();
  }
  const refilter = () => { if (reco.statement) { const maps = pairMaps(); statementRows(maps); tallyRows(maps); } };
  ['fsText', 'fsRef', 'fsAmount', 'ftVch', 'ftName', 'ftAmount', 'ftText'].forEach((id) => $(id).addEventListener('input', refilter));
  ['fsDir', 'fsStatus', 'ftDir', 'ftStatus'].forEach((id) => $(id).addEventListener('change', refilter));
  $('recoFrom').addEventListener('change', () => { if (!reco.result) refilter(); });
  $('recoTo').addEventListener('change', () => { if (!reco.result) refilter(); });

  // "Show" in the reconciliation: filter that side to the unmatched group.
  $('recoSummary').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-show]'); if (!b) return;
    const g = b.dataset.show; const side = g.startsWith('bank') ? 'fs' : 'ft';
    const clear = (ids) => ids.forEach((id) => { $(id).value = ''; });
    clear(side === 'fs' ? ['fsText', 'fsRef', 'fsAmount'] : ['ftVch', 'ftName', 'ftAmount', 'ftText']);
    $(`${side}Dir`).value = g.endsWith('In') ? 'in' : 'out';
    $(`${side}Status`).value = 'open';
    refilter();
    goEntries();
    $(side === 'fs' ? 'recoSTable' : 'recoTTable').scrollTop = 0;
  });
  // The tables get the screen. "Go to entries" scrolls the summary away; "Hide summary"
  // takes it off the page until pressed again.
  function goEntries() { $('recoBar').scrollIntoView({ block: 'start' }); }
  $('recoGoEntries').addEventListener('click', goEntries);
  $('recoFocus').addEventListener('click', () => {
    const page = $('recoView'); const on = !page.classList.contains('reco-focus');
    page.classList.toggle('reco-focus', on);
    $('recoFocus').setAttribute('aria-pressed', String(on));
    $('recoFocus').textContent = on ? 'Show summary' : 'Hide summary';
    $('recoGoEntries').hidden = on;
    page.scrollTop = 0;
  });
  // The mouse wheel over a table: first bring the table fully into view by scrolling the
  // page, then scroll the table itself, and at the table's end go back to the page.
  $('recoSplit').addEventListener('wheel', (e) => {
    if (!e.deltaY || e.ctrlKey) return;
    const page = $('recoView'); const side = e.target.closest('.reco-side'); if (!side) return;
    const table = side.querySelector('.reco-table');
    const box = page.getBoundingClientRect(); const r = side.getBoundingClientRect();
    const down = e.deltaY > 0;
    const pageCan = down ? page.scrollTop + page.clientHeight < page.scrollHeight - 1 : page.scrollTop > 0;
    const sideHidden = down ? r.bottom > box.bottom + 1 : r.top < box.top - 1;
    const tableCan = down ? table.scrollTop + table.clientHeight < table.scrollHeight - 1 : table.scrollTop > 0;
    const usePage = pageCan && (sideHidden || !tableCan);
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 18 : e.deltaMode === 2 ? e.deltaY * page.clientHeight : e.deltaY;
    (usePage ? page : table).scrollBy({ top: dy });
  }, { passive: false });
  // A matched row: light up both rows and bring the other one into view.
  function pick(tr) {
    if (!tr || !tr.dataset.pair) return;
    picked = picked === tr.dataset.id ? '' : tr.dataset.id;
    const other = tr.dataset.pair;
    refilter();
    if (!picked) return;
    const target = document.querySelector(`#recoSplit tr[data-id="${other}"]`);
    if (target) target.scrollIntoView({ block: 'nearest' });
    else sayIn('recoMessage', 'Its matched line is hidden by the filters on the other side.', '');
  }
  ['recoSTable', 'recoTTable'].forEach((id) => {
    $(id).addEventListener('click', (e) => pick(e.target.closest('tr[data-pair]')));
    $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { const tr = e.target.closest('tr[data-pair]'); if (tr) { e.preventDefault(); pick(tr); } } });
  });

  $('recoOpen').addEventListener('click', () => busy(async () => {
    try {
      const r = await api.recoOpenStatement(rbank());
      if (!r) return;
      reco = r; picked = '';
      setPeriod();
      const st = reco.statement;
      const ins = st.lines.filter((l) => l.amount > 0).length;
      sayIn('recoMessage', `Statement opened: ${st.lines.length} line(s), ${ins} credit(s) and ${st.lines.length - ins} debit(s), dated ${dmy(st.from)} to ${dmy(st.to)}.`, 'ok');
      showReco();
    } catch (err) { sayIn('recoMessage', err.message, 'bad'); }
  }));
  $('recoRun').addEventListener('click', () => busy(async () => {
    const from = $('recoFrom').value; const to = $('recoTo').value;
    if (!from || !to) { sayIn('recoMessage', 'Pick the From and To dates.', 'bad'); return; }
    sayIn('recoMessage', 'Reading the bank ledger in Tally, one date at a time…');
    setProgress('recoProgress', { done: 0, total: 1, label: 'Connecting to Tally…' });
    const hide = () => setTimeout(() => { $('recoProgress').hidden = true; }, 1500);
    try {
      reco = await api.recoRun(rbank(), from, to); picked = '';
      const sm = reco.result.summary;
      const sLeft = sm.bankInNotTally.count + sm.bankOutNotTally.count; const tLeft = sm.tallyInNotBank.count + sm.tallyOutNotBank.count;
      sayIn('recoMessage', `Reconciled ${dmy(from)} to ${dmy(to)}: ${sm.matched.count} matched, ${sLeft} statement line(s) not in Tally, ${tLeft} Tally entr${tLeft === 1 ? 'y' : 'ies'} not in the bank.`, sLeft || tLeft ? 'bad' : 'ok');
      showReco();
      hide();
    } catch (err) { $('recoProgress').hidden = true; sayIn('recoMessage', err.message, 'bad'); }
  }));
  $('recoSave').addEventListener('click', () => busy(async () => {
    try { const r = await api.recoSave(rbank()); if (r) sayIn('recoMessage', `Saved ${r.saved}.`, 'ok'); } catch (err) { sayIn('recoMessage', err.message, 'bad'); }
  }));

  // ---------- progress from the main process ----------
  function setProgress(id, p) {
    const box = $(id); if (!box) return;
    const pct = p.total ? Math.round((Math.min(p.done, p.total) / p.total) * 100) : 0;
    box.hidden = false;
    box.querySelector('.bar i').style.width = `${pct}%`;
    box.querySelector('.bar').setAttribute('aria-valuenow', String(pct));
    box.querySelector('.plabel').textContent = p.label;
  }
  api.onProgress((p) => setProgress(p.phase === 'post' ? 'postProgress' : p.phase === 'reco' ? 'recoProgress' : p.phase === 'multi' ? 'multiProgress' : 'checkProgress', p));

  // ---------- start: ask for the date first ----------
  // ---------- sign-in (0.19.0): who is signed in, Sign out, Settings > People ----------
  // The app signs out on its own after some minutes without use. Keys count in the main process; clicks, scrolling
  // and mouse moves are reported from here, at most every 20 seconds.
  let lastPing = 0;
  const ping = () => { const t = Date.now(); if (t - lastPing < 20000) return; lastPing = t; api.active().catch(() => {}); };
  for (const ev of ['pointerdown', 'wheel', 'mousemove']) window.addEventListener(ev, ping, { passive: true, capture: true });
  const showWho = (name) => { $('whoName').textContent = name || '–'; };
  api.who().then((w) => { showWho(w.name); $('idleMinutes').textContent = String(w.idleMinutes); }).catch(() => {});
  api.onSession((p) => { showWho(p.name); lastPing = 0; if (setPanel === 'people' && $('settings').open) showPeople(); });
  $('signOut').addEventListener('click', () => { api.signOut().catch((err) => say(err.message, 'bad')); });

  let people = [];
  let removingPerson = '';
  async function showPeople() {
    try { people = await api.listUsers(); } catch (err) { sayIn('peopleMessage', err.message, 'bad'); return; }
    const when = (iso) => { const d = iso ? new Date(iso) : null; return d && !Number.isNaN(d.getTime()) ? d.toLocaleString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–'; };
    $('peopleList').innerHTML = people.length ? people.map((u) => `<tr><td>${esc(u.name)}${u.you ? '<span class="you">You</span>' : ''}</td><td>${esc(when(u.changedAt))}</td>`
      + `<td class="actions">${u.you || people.length <= 1 ? '' : `<button type="button" class="small danger" data-remove-person="${esc(u.name)}">${removingPerson === u.name ? 'Press again to remove' : 'Remove…'}</button>`}</td></tr>`).join('')
      : '<tr><td colspan="3" class="empty">Nothing here.</td></tr>';
    const keep = $('pwName').value;
    $('pwName').innerHTML = people.map((u) => `<option value="${esc(u.name)}">${esc(u.name)}</option>`).join('');
    if (people.some((u) => u.name === keep)) $('pwName').value = keep;
  }
  $('peopleList').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-remove-person]'); if (!b) return;
    const name = b.dataset.removePerson;
    if (removingPerson !== name) { removingPerson = name; sayIn('peopleMessage', `Press again to remove ${name}. They won't be able to sign in on this computer.`); showPeople(); return; }
    removingPerson = '';
    try { await api.removeUser(name); sayIn('peopleMessage', `Removed ${name}.`, 'ok'); } catch (err) { sayIn('peopleMessage', err.message, 'bad'); }
    showPeople();
  });
  async function addPerson() {
    try {
      const name = await api.addUser($('personName').value, $('personPassword').value, $('personRepeat').value);
      ['personName', 'personPassword', 'personRepeat'].forEach((id) => { $(id).value = ''; });
      sayIn('peopleMessage', `Added ${name}. They can sign in now.`, 'ok');
      showPeople();
    } catch (err) { sayIn('peopleMessage', err.message, 'bad'); }
  }
  async function savePassword() {
    try {
      const name = await api.setUserPassword($('pwName').value, $('pwPassword').value, $('pwRepeat').value);
      ['pwPassword', 'pwRepeat'].forEach((id) => { $(id).value = ''; });
      sayIn('peopleMessage', `New password saved for ${name}.`, 'ok');
      showPeople();
    } catch (err) { sayIn('peopleMessage', err.message, 'bad'); }
  }
  $('personAdd').addEventListener('click', addPerson);
  $('pwSave').addEventListener('click', savePassword);
  // Enter in these boxes adds the person or saves the password, never the whole Settings form.
  for (const [ids, fn] of [[['personName', 'personPassword', 'personRepeat'], addPerson], [['pwPassword', 'pwRepeat'], savePassword]]) {
    for (const id of ids) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); fn(); } });
  }

  Promise.all([api.getSettings(), api.today()]).then(async ([s, t]) => {
    fill(s); today = t;
    $('todayNote').textContent = `Today: ${dmy(today)}`;
    showNav();
    $('recoFrom').value = today; $('recoTo').value = today;
    refreshButtons();
    currentBank = (s.banks && s.banks[0] && s.banks[0].id) || 'sbi';
    showView('daily', currentBank);
    document.body.classList.remove('booting');
    askDate(true);
  }).catch((err) => { document.body.classList.remove('booting'); say(err.message, 'bad'); });
})();
