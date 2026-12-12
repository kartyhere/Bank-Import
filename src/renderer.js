'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const api = window.brc;
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (p) => `₹${((Number(p) || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const dmy = (iso) => { const [y, m, d] = String(iso || '').split('-'); return d ? `${d}/${m}/${y}` : ''; };
  const vch = (r) => `${r.type || 'Voucher'} ${r.voucher || ''}`.trim();

  let settings = null; let opened = null; let result = null; let tab = 'notEntered';

  function say(text, kind = '') { const el = $('message'); el.textContent = text || ''; el.className = `message ${kind}`; }
  function sayIn(text, kind = '') { const el = $('settingsMessage'); el.textContent = text || ''; el.className = `message ${kind}`; }
  async function busy(fn) {
    $('busy').hidden = false;
    document.querySelectorAll('button').forEach((b) => { b.dataset.was = b.disabled ? '1' : ''; b.disabled = true; });
    try { return await fn(); } finally {
      $('busy').hidden = true;
      document.querySelectorAll('button').forEach((b) => { b.disabled = b.dataset.was === '1'; });
      refreshButtons();
    }
  }
  function refreshButtons() {
    $('check').disabled = !opened || !opened.credits.length;
    $('save').disabled = !result;
  }

  // ---------- settings ----------
  const fields = ['host', 'port', 'company', 'sbiLedger', 'otherName', 'otherLedger'];
  function fill(s) {
    settings = s;
    fields.forEach((f) => { $(f).value = s[f] ?? ''; });
    $('otherOption').textContent = s.otherName || 'Other bank';
  }
  const formValues = () => Object.fromEntries(fields.map((f) => [f, f === 'port' ? Number($(f).value) : $(f).value]));
  function options(listId, names) {
    $(listId).innerHTML = names.map((n) => `<option value="${esc(n)}"></option>`).join('');
  }
  let opener = null;
  function openSettings() { opener = document.activeElement; sayIn(''); fill(settings); $('settings').showModal(); $('host').focus(); }
  $('settings').addEventListener('close', () => { if (opener && opener.focus) opener.focus(); });
  $('openSettings').addEventListener('click', openSettings);
  $('closeSettings').addEventListener('click', () => $('settings').close());
  $('settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { fill(await api.saveSettings(formValues())); $('settings').close(); say('Settings saved.', 'ok'); } catch (err) { sayIn(err.message, 'bad'); }
  });
  $('testTally').addEventListener('click', () => busy(async () => {
    sayIn('Asking Tally…');
    try {
      const r = await api.testTally(formValues());
      options('companyList', r.companies);
      sayIn(r.companies.length ? `Tally answered. Open companies: ${r.companies.join(', ')}.` : 'Tally answered, but no company is open.', r.companies.length ? 'ok' : 'bad');
    } catch (err) { sayIn(err.message, 'bad'); }
  }));
  $('loadLedgers').addEventListener('click', () => busy(async () => {
    sayIn('Loading ledger names…');
    try {
      const r = await api.loadLedgers(formValues());
      const banks = r.ledgers.filter((l) => /bank/i.test(l.group));
      const list = (banks.length ? banks : r.ledgers).map((l) => l.name);
      options('ledgerList', list);
      sayIn(`${list.length} ${banks.length ? 'bank ledgers' : 'ledgers'} loaded. Pick them in the ledger boxes.`, 'ok');
    } catch (err) { sayIn(err.message, 'bad'); }
  }));

  // ---------- statement ----------
  $('openStatement').addEventListener('click', () => busy(async () => {
    try {
      const r = await api.openStatement($('bank').value);
      if (!r) return;
      opened = r; result = null; $('tabs').hidden = true;
      const sk = r.skipped;
      const bits = [`${r.credits.length} credit line(s), ${money(r.credits.reduce((s, c) => s + c.amount, 0))}`];
      if (sk.debit) bits.push(`${sk.debit} debit line(s) left out`);
      if (sk.noDate.length) bits.push(`${sk.noDate.length} credit line(s) without a readable date left out (rows ${sk.noDate.map((x) => x.row).join(', ')})`);
      $('fileInfo').textContent = `${r.fileName} · sheet "${r.sheet}", headings on row ${r.headingRow} · ${r.days.map(dmy).join(', ') || 'no dates'}`;
      say(bits.join('. ') + '.', r.credits.length ? 'ok' : 'bad');
      showCredits();
    } catch (err) { opened = null; say(err.message, 'bad'); $('table').innerHTML = ''; }
  }));
  $('bank').addEventListener('change', () => { if (opened) say('Bank changed. Open the statement again for this bank.', 'bad'); opened = null; result = null; $('tabs').hidden = true; $('table').innerHTML = ''; refreshButtons(); });

  function showCredits() {
    const rows = opened.credits.map((c) => `<tr><td>${dmy(c.date)}</td><td class="desc">${esc(c.description)}</td><td>${esc(c.ref)}</td><td>${c.utr ? esc(c.utr) : '<span class="warn">none</span>'}</td><td class="num">${money(c.amount)}</td></tr>`).join('');
    $('table').innerHTML = `<table><thead><tr><th>Date</th><th>Description</th><th>Ref No.</th><th>UTR (last 6)</th><th class="num">Credit</th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="empty">No credit lines in this statement.</td></tr>'}</tbody></table>`;
  }

  // ---------- check ----------
  $('check').addEventListener('click', () => busy(async () => {
    say('Reading the receipts in Tally…');
    try {
      result = await api.check();
      for (const k of Object.keys(result.totals)) document.querySelector(`[data-count="${k}"]`).textContent = result.totals[k].count;
      $('tabs').hidden = false;
      const t = result.totals;
      say(`Checked against "${result.ledger}": ${t.notEntered.count} not entered (${money(t.notEntered.amount)}), ${t.toCheck.count} to check, ${t.entered.count} entered, ${t.tallyOnly.count} in Tally only.`, t.notEntered.count || t.toCheck.count ? 'bad' : 'ok');
      tab = t.notEntered.count ? 'notEntered' : t.toCheck.count ? 'toCheck' : 'entered';
      showTab();
    } catch (err) { say(err.message, 'bad'); }
  }));
  $('save').addEventListener('click', () => busy(async () => {
    try { const r = await api.save(); if (r) say(`Saved ${r.saved}.`, 'ok'); } catch (err) { say(err.message, 'bad'); }
  }));

  const tabs = [...document.querySelectorAll('[role="tab"]')];
  tabs.forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; showTab(); }));
  $('tabs').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = tabs.findIndex((b) => b.dataset.tab === tab);
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    tab = next.dataset.tab; showTab(); next.focus();
  });

  function showTab() {
    tabs.forEach((b) => { const on = b.dataset.tab === tab; b.setAttribute('aria-selected', on ? 'true' : 'false'); b.tabIndex = on ? 0 : -1; });
    const list = result[tab];
    const bankCells = (c) => `<td>${dmy(c.date)}</td><td class="desc">${esc(c.description)}</td><td>${esc(c.ref)}</td><td>${c.utr ? esc(c.utr) : '<span class="warn">none</span>'}</td><td class="num">${money(c.amount)}</td>`;
    const bankHead = '<th>Date</th><th>Description</th><th>Ref No.</th><th>UTR</th><th class="num">Credit</th>';
    let head; let body;
    if (tab === 'notEntered') { head = `${bankHead}<th>Note</th>`; body = list.map((c) => `<tr>${bankCells(c)}<td>${esc(c.hint)}</td></tr>`); }
    else if (tab === 'toCheck') { head = `${bankHead}<th>Why</th><th>Note</th>`; body = list.map((c) => `<tr>${bankCells(c)}<td>${esc(c.reason)}</td><td>${esc(c.hint)}</td></tr>`); }
    else if (tab === 'entered') { head = `${bankHead}<th>Tally voucher</th><th>Party</th>`; body = list.map((c) => `<tr>${bankCells(c)}<td>${esc(vch(c.tally))}</td><td>${esc((c.tally.parties || []).join('; '))}</td></tr>`); }
    else { head = '<th>Date</th><th>Voucher</th><th>Party</th><th class="num">Amount</th><th>Narration</th>'; body = list.map((r) => `<tr><td>${dmy(r.date)}</td><td>${esc(vch(r))}</td><td>${esc((r.parties || []).join('; '))}</td><td class="num">${money(r.amount)}</td><td class="desc">${esc(r.narration)}</td></tr>`); }
    const cols = (head.match(/<th/g) || []).length;
    $('table').innerHTML = `<table><thead><tr>${head}</tr></thead><tbody>${body.join('') || `<tr><td colspan="${cols}" class="empty">Nothing here.</td></tr>`}</tbody></table>`;
  }

  api.getSettings().then((s) => {
    fill(s);
    if (!s.sbiLedger && !s.otherLedger) say('Start in Settings: set the Tally bank ledger for each bank.');
  }).catch((err) => say(err.message, 'bad'));
  refreshButtons();
})();
