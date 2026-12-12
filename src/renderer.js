'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const api = window.brc;
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (p) => `₹${((Number(p) || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const dmy = (iso) => { const [y, m, d] = String(iso || '').split('-'); return d ? `${d}/${m}/${y}` : ''; };
  const weekday = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short' });
  const longDate = (iso) => `${weekday(iso)} ${dmy(iso)}`;
  const shiftDay = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const vch = (r) => `${r.type || 'Voucher'} ${r.voucher || ''}`.trim();

  let settings = null; let today = ''; let working = ''; let day = null; let tab = 'report';
  const bank = () => $('bank').value;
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
    $('check').disabled = !e || !e.statement || !e.dateCheck || e.dateCheck.onDate === 0;
    $('save').disabled = !e || !e.result;
    $('postTally').disabled = !e || !e.result || !(e.result.totals.notEntered.count + e.result.totals.toCheck.count);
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
    say('');
    await showDays();
    showPage();
  }

  async function showDays() {
    const list = await api.listDays();
    if (working && !list.some((d) => d.date === working)) list.unshift({ date: working, banks: {}, unsaved: true });
    list.sort((a, b) => b.date.localeCompare(a.date));
    $('dayList').innerHTML = list.map((d) => {
      const banks = Object.entries(d.banks).map(([b, x]) => {
        const name = b === 'other' ? (settings && settings.otherName) || 'Other' : 'SBI';
        const state = x.issue ? 'date issue' : x.totals ? `${x.totals.notEntered.count} not entered` : `${x.credits} credits`;
        return `<span class="tag ${x.issue ? 'bad' : x.totals && !x.totals.notEntered.count && !x.totals.toCheck.count ? 'ok' : ''}">${esc(name)}: ${esc(state)}</span>`;
      }).join('');
      return `<li><button type="button" data-date="${esc(d.date)}" class="${d.date === working ? 'current' : ''}" ${d.date === working ? 'aria-current="page"' : ''}><strong>${esc(longDate(d.date))}</strong>${banks || '<span class="tag">nothing uploaded</span>'}</button></li>`;
    }).join('');
  }
  $('dayList').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-date]');
    if (b && b.dataset.date !== working) busy(() => openDate(b.dataset.date));
  });

  // ---------- the page for the date ----------
  function showPage() {
    const e = entry();
    $('issue').hidden = true; $('tabs').hidden = true; $('fileInfo').textContent = ''; $('summary').innerHTML = '';
    if (!e || !e.statement) {
      $('table').innerHTML = `<p class="empty">No ${esc(bankLabel())} statement for ${esc(longDate(working))} yet. Upload it with "1. Upload statement".</p>`;
      refreshButtons();
      return;
    }
    const st = e.statement;
    $('fileInfo').textContent = `${st.fileName} · sheet "${st.sheet}", table starts on row ${st.headingRow} · ${st.credits.length} credit line(s), ${money(st.credits.reduce((s, c) => s + c.amount, 0))}${st.skipped.debit ? ` · ${st.skipped.debit} debit line(s) left out` : ''}`;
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
      $('tabs').hidden = false;
      showTab();
    } else showCredits(st.credits);
    refreshButtons();
  }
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
      html += card('c-cyan', 'In Tally, not in the statement', sm.tallyOnly.count, sm.tallyOnly.amount, sm.tallyOnly.count ? 'bad' : '', sm.tallyNoUtr ? `${sm.tallyNoUtr} with no UTR in the narration` : '');
    } else {
      html += '<div class="card c-grey muted"><span><i class="pip" aria-hidden="true"></i>Next</span><strong>–</strong><small>Check with Tally to see which entries are already entered.</small></div>';
    }
    $('summary').innerHTML = html;
  }
  const bankLabel = () => (bank() === 'other' ? (settings && settings.otherName) || 'other bank' : 'SBI');

  function showIssue(dc) {
    if (!dc || dc.ok) { $('issue').hidden = true; return; }
    const others = dc.other.map((o) => `${dmy(o.date)} (${o.count} line${o.count === 1 ? '' : 's'}, ${money(o.amount)})`).join(', ');
    $('issue').innerHTML = dc.noneOnDate
      ? `<strong>Date issue:</strong> this statement has no credit lines dated ${esc(dmy(dc.workingDate))}, the date you are entering. Its credit lines are dated ${esc(others)}. Upload the right statement, or change the date.`
      : `<strong>Date issue:</strong> ${esc(String(dc.other.reduce((s, o) => s + o.count, 0)))} credit line(s) are not dated ${esc(dmy(dc.workingDate))}: ${esc(others)}. Only the ${esc(String(dc.onDate))} line(s) dated ${esc(dmy(dc.workingDate))} are checked with Tally; the others are in "Other dates" after the check and are not checked.`;
    $('issue').hidden = false;
  }

  function showCredits(credits) {
    const rows = credits.map((c) => `<tr class="${c.date !== working ? 'offdate' : ''}"><td>${dmy(c.date)}${c.date !== working ? ' <span class="flag">other date</span>' : ''}</td><td class="desc">${esc(c.description)}</td><td>${esc(c.ref)}</td><td>${c.utr ? esc(c.utr) : '<span class="warn">none</span>'}</td><td class="num">${money(c.amount)}</td></tr>`).join('');
    $('table').innerHTML = `<table><thead><tr><th>Txn date</th><th>Description</th><th>Ref No.</th><th>UTR (last 6)</th><th class="num">Credit</th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="empty">No credit lines in this statement.</td></tr>'}</tbody></table>`;
  }

  $('bank').addEventListener('change', () => { say(''); showPage(); });

  // ---------- settings ----------
  const fields = ['host', 'port', 'company', 'sbiLedger', 'otherName', 'otherLedger', ...['sbi', 'other'].flatMap((b) => ['VoucherType', 'LastSerial', 'TargetLedger', 'TransactionType'].map((f) => `${b}${f}`))];
  function fill(s) {
    settings = s;
    fields.forEach((f) => { $(f).value = s[f] ?? ''; });
    $('narrationAmount').checked = s.narrationAmount !== false;
    $('otherOption').textContent = s.otherName || 'Other bank';
    $('otherImportHead').textContent = s.otherName || 'Other bank';
  }
  const formValues = () => ({ ...Object.fromEntries(fields.map((f) => [f, f === 'port' ? Number($(f).value) : $(f).value])), narrationAmount: $('narrationAmount').checked });
  const options = (listId, names) => { $(listId).innerHTML = names.map((n) => `<option value="${esc(n)}"></option>`).join(''); };
  let opener = null;
  $('openSettings').addEventListener('click', () => { opener = document.activeElement; sayIn('settingsMessage', ''); fill(settings); $('settings').showModal(); $('host').focus(); });
  $('settings').addEventListener('close', () => { if (opener && opener.focus) opener.focus(); });
  $('closeSettings').addEventListener('click', () => $('settings').close());
  $('settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { fill(await api.saveSettings(formValues())); $('settings').close(); say('Settings saved.', 'ok'); await showDays(); } catch (err) { sayIn('settingsMessage', err.message, 'bad'); }
  });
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
      await showDays();
      showPage();
    } catch (err) { say(err.message, 'bad'); }
  }));

  $('check').addEventListener('click', () => busy(async () => {
    say('Reading the receipts in Tally…');
    try {
      day = await api.check(working, bank());
      const r = entry().result; const t = r.totals;
      say(`Checked against "${r.ledger}" for ${dmy(working)}: ${t.entered.count} already in Tally (cleared), ${t.notEntered.count} to import, ${t.toCheck.count} to check, ${t.tallyOnly.count} in Tally only.`, t.toCheck.count || t.tallyOnly.count ? 'bad' : 'ok');
      tab = 'report';
      await showDays();
      showPage();
    } catch (err) { say(err.message, 'bad'); }
  }));
  $('save').addEventListener('click', () => busy(async () => {
    try { const r = await api.save(working, bank()); if (r) say(`Saved ${r.saved}.`, 'ok'); } catch (err) { say(err.message, 'bad'); }
  }));

  // ---------- post to Tally: preview first, nothing goes until Post is pressed ----------
  let plan = null; let postOpener = null;
  const ticked = () => [...document.querySelectorAll('#postTable input[data-key]:checked')].map((i) => i.dataset.key);
  function postCount() {
    const n = ticked().length;
    $('postRun').textContent = n ? `Post ${n} voucher${n === 1 ? '' : 's'} to Tally` : 'Post';
    $('postRun').disabled = !plan || !n || (!plan.backupConfirmed && !$('backupConfirmed').checked);
  }
  function showPlan(p) {
    plan = p;
    const ready = p.vouchers.filter((v) => !v.hold).length; const holds = p.vouchers.length - ready;
    $('postTitle').textContent = `Post receipts to Tally for ${dmy(p.date)}`;
    $('postSetup').innerHTML = `<strong>Posting into Tally company: ${esc(p.company)}</strong><br>Voucher type: ${esc(p.voucherType)} · Dr ${esc(p.bankLedger)} · Cr ${esc(p.targetLedger)} · Transaction type: ${esc(p.transactionType)} · Amount in narration: ${p.narrationAmount ? 'yes' : 'no'} · ${ready} ready${holds ? `, ${holds} to check (unticked)` : ''}`;
    $('backupBox').hidden = !!p.backupConfirmed;
    $('backupConfirmed').checked = false;
    const rows = p.vouchers.map((v) => `<tr class="${v.hold ? 'offdate' : ''}"><td><input type="checkbox" ${v.hold ? '' : 'checked'} data-key="${esc(v.key)}" aria-label="Post the ${esc(money(v.amount))} entry"></td><td>${v.number ? esc(v.number) : '<span class="hint">by Tally</span>'}</td><td>${dmy(v.date)}</td><td class="num">${money(v.amount)}</td><td>${v.utr ? esc(v.utr) : '<span class="warn">none</span>'}</td><td>${dmy(v.instrumentDate)}</td><td class="desc">${esc(v.narration)}${v.hold ? `<br><span class="flag">To check</span> ${esc(v.reason)}. Tick only after checking it against the statement.` : ''}</td></tr>`).join('');
    $('postTable').innerHTML = `<table><thead><tr><th></th><th>Serial no.</th><th>Date</th><th class="num">Amount</th><th>UTR</th><th>Instrument date</th><th>Narration</th></tr></thead><tbody>${rows || '<tr><td colspan="7" class="empty">Nothing left to post: every line is already in Tally or was posted before.</td></tr>'}</tbody></table>`;
    const notes = [];
    if (p.cleared) notes.push(`${p.cleared} already in Tally (cleared) and left out`);
    if (p.held) notes.push(`${p.held} "To check" line(s) listed unticked; tick one only after you have checked it`);
    if (p.postedBefore) notes.push(`${p.postedBefore} posted from this app before and left out`);
    const serialNote = p.autoNumber
      ? `Tally numbers "${p.voucherType}" vouchers itself (${p.numbering || 'automatic'}), so no serial number is sent; the numbers Tally gives show after posting.`
      : p.serialFrom === 'Tally'
        ? `Serial numbers follow ${p.lastSerial}, the latest "${p.voucherType}" number Tally shows in ${p.bankLedger} on ${dmy(p.serialDate)}.`
        : `Serial numbers follow ${p.lastSerial}, the last serial in Settings (Tally showed no later one in ${p.bankLedger} on ${dmy(p.date)} or the days just before).`;
    $('postNotes').textContent = `${notes.length ? `${notes.join('; ')}. ` : ''}${serialNote} Serial numbers close up if you untick a line. Each voucher is posted one at a time; posting stops at the first one Tally refuses.`;
    sayIn('postMessage', '');
    postCount();
  }
  $('postTable').addEventListener('change', postCount);
  $('backupConfirmed').addEventListener('change', postCount);
  $('postClose').addEventListener('click', () => $('postDialog').close());
  $('postDialog').addEventListener('close', () => { plan = null; if (postOpener && postOpener.focus) postOpener.focus(); });
  $('postTally').addEventListener('click', async () => {
    const p = await busy(async () => {
      say('Reading Tally again before posting…');
      try { const r = await api.previewPost(working, bank()); say(''); return r; } catch (err) { say(err.message, 'bad'); return null; }
    });
    if (!p) return;
    postOpener = $('postTally');
    showPlan(p);
    $('postDialog').showModal();
  });
  $('postForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const keys = ticked();
    if (!plan || !keys.length) return;
    $('postRun').disabled = true;
    sayIn('postMessage', `Posting ${keys.length} voucher(s) to Tally…`);
    try {
      const r = await api.post(working, bank(), keys, $('backupConfirmed').checked);
      day = r.day;
      settings = await api.getSettings();
      const rows = r.landed.map((l) => `<tr><td>${esc(l.number || l.tallyVoucher || '–')}</td><td class="num">${money(l.amount)}</td><td>${l.utr ? esc(l.utr) : '–'}</td><td class="desc">${esc(l.narration)}</td><td>${l.landed ? `<span class="landed">In Tally${l.tallyVoucher ? ` as ${esc(l.tallyType)} ${esc(l.tallyVoucher)}` : ''}</span>` : '<span class="notlanded">Not found in Tally on read-back</span>'}</td></tr>`).join('');
      $('postTitle').textContent = `Posted to Tally for ${dmy(working)}`;
      $('postTable').innerHTML = `<table><thead><tr><th>Serial no.</th><th class="num">Amount</th><th>UTR</th><th>Narration</th><th>Read back from Tally</th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="empty">Nothing was posted.</td></tr>'}</tbody></table>`;
      const parts = [`Posted ${r.posted} into "${r.company}"; ${r.landedCount} found in Tally on read-back.`];
      if (r.failed) parts.push(`Tally refused serial ${r.failed.number} (${money(r.failed.amount)}): ${r.failed.message}${r.notTried ? ` ${r.notTried} after it were not tried.` : ''}`);
      if (r.readError) parts.push(`Could not read back from Tally: ${r.readError}`);
      sayIn('postMessage', parts.join(' '), r.failed || r.readError || r.landedCount < r.posted ? 'bad' : 'ok');
      $('postNotes').textContent = plan.autoNumber ? 'Tally numbered these vouchers itself.' : `The last serial number in Settings is now ${settings[`${bank()}LastSerial`]}.`;
      $('backupBox').hidden = true;
      $('postRun').textContent = 'Post'; $('postRun').disabled = true;
      plan = { ...plan, vouchers: [] };
      tab = 'entered';
      await showDays();
      showPage();
    } catch (err) { sayIn('postMessage', err.message, 'bad'); postCount(); }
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
    const list = result[tab];
    const bankCells = (c) => `<td>${dmy(c.date)}</td><td class="desc">${esc(c.description)}</td><td>${esc(c.ref)}</td><td>${c.utr ? esc(c.utr) : '<span class="warn">none</span>'}</td><td class="num">${money(c.amount)}</td>`;
    const bankHead = '<th>Date</th><th>Description</th><th>Ref No.</th><th>UTR</th><th class="num">Credit</th>';
    let head; let body;
    if (tab === 'report') {
      head = '<th>Tally voucher</th><th>Party</th><th>UTR</th><th class="num">Tally amount</th><th class="num">Statement amount</th><th class="num">Difference</th><th>Result</th>';
      body = list.map((x) => `<tr class="${x.ok ? '' : 'offdate'}"><td>${esc(vch(x))}</td><td>${esc(x.parties.join('; '))}</td><td>${x.tallyUtr ? esc(x.tallyUtr) : '<span class="warn">none</span>'}</td><td class="num">${money(x.tallyAmount)}</td><td class="num">${x.statementAmount == null ? '–' : money(x.statementAmount)}</td><td class="num">${x.difference == null ? '–' : money(x.difference)}</td><td>${esc(x.result)}</td></tr>`);
    } else if (tab === 'notEntered') { head = `${bankHead}<th>Note</th>`; body = list.map((c) => `<tr>${bankCells(c)}<td>${esc(c.hint)}</td></tr>`); }
    else if (tab === 'toCheck') { head = `${bankHead}<th>Why</th><th>Note</th>`; body = list.map((c) => `<tr>${bankCells(c)}<td>${esc(c.reason)}</td><td>${esc(c.hint)}</td></tr>`); }
    else if (tab === 'otherDates') { head = `${bankHead}<th>Issue</th>`; body = list.map((c) => `<tr class="offdate">${bankCells(c)}<td>Not dated ${esc(dmy(working))}; not checked with Tally</td></tr>`); }
    else if (tab === 'entered') { head = `${bankHead}<th>Tally voucher</th><th>Party</th><th>Import</th>`; body = list.map((c) => `<tr>${bankCells(c)}<td>${esc(vch(c.tally))}</td><td>${esc((c.tally.parties || []).join('; '))}</td><td><span class="cleared">Cleared, not imported</span></td></tr>`); }
    else { head = '<th>Date</th><th>Voucher</th><th>Party</th><th class="num">Amount</th><th>Narration</th>'; body = list.map((r) => `<tr><td>${dmy(r.date)}</td><td>${esc(vch(r))}</td><td>${esc((r.parties || []).join('; '))}</td><td class="num">${money(r.amount)}</td><td class="desc">${esc(r.narration)}</td></tr>`); }
    const cols = (head.match(/<th/g) || []).length;
    $('table').innerHTML = `<table><thead><tr>${head}</tr></thead><tbody>${body.join('') || `<tr><td colspan="${cols}" class="empty">Nothing here.</td></tr>`}</tbody></table>`;
  }

  // ---------- start: ask for the date first ----------
  Promise.all([api.getSettings(), api.today()]).then(async ([s, t]) => {
    fill(s); today = t;
    $('todayNote').textContent = `Today: ${dmy(today)}`;
    await showDays();
    refreshButtons();
    if (!s.sbiLedger && !s.otherLedger) say('Set the Tally bank ledger for each bank in Settings before you check with Tally.');
    askDate(true);
  }).catch((err) => say(err.message, 'bad'));
})();
