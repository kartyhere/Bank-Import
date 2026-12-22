'use strict';
// The several-days section (0.21.0, karty 22 Dec 2026): one statement with several dates, as one sheet per day or many
// dates on one sheet. Each date goes onto its own page; Tally is checked one date at a time; each date is posted on
// its own through the daily page's preview, earliest date first. The daily upload is not changed by any of this.
(() => {
  const $ = (id) => document.getElementById(id);
  const api = window.brc;
  const page = () => window.BRCPage;
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rupee = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = (p) => `₹${rupee.format((Number(p) || 0) / 100)}`;
  const dmy = (iso) => { const [y, m, d] = String(iso || '').split('-'); return d ? `${d}/${m}/${y}` : ''; };
  const day3 = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short' });
  const say = (text, kind = '') => { const el = $('multiMessage'); el.textContent = text || ''; el.className = `message ${kind}`; };

  let st = null; // { bank, list, staged } from the main process
  let backAfterPost = false;
  const bank = () => $('multiBank').value;

  function buttons() {
    const staged = !!(st && st.staged); const list = st && st.list;
    $('multiAdd').disabled = !staged || !document.querySelectorAll('#multiTable input[data-add]:checked').length;
    $('multiCheck').disabled = staged || !list || !document.querySelectorAll('#multiTable input[data-check]:checked').length;
    $('multiPost').disabled = staged || !nextToPost();
  }
  // The earliest date that has been checked and still has lines to post: dates are posted in date order, so the
  // serial numbers go up with the dates.
  function nextToPost() {
    if (!st || !st.list) return null;
    return st.list.days.find((d) => d.totals && d.toPost > 0) || null;
  }
  function existingNote(d) {
    const x = d.existing;
    if (!x) return '<span class="hint">Nothing yet</span>';
    const what = `${x.multiDay ? 'Lines from a several-days file' : 'Its own statement'} (${esc(x.fileName)}, ${x.count} line(s)${x.posted ? `, ${x.posted} posted` : ''})`;
    return x.same
      ? `${what}. <span class="hint">Same number of lines and total as this file, so it is left unticked.</span>`
      : `<span class="warn">${what}.</span> <span class="hint">Tick to replace it with this file's lines; lines posted before stay marked as posted.</span>`;
  }

  function showStaged(s) {
    const sheets = s.sheets.length > 1 ? `${s.sheets.length} sheets (${s.sheets.map((x) => `${esc(x.name)}: ${x.credits}`).join(', ')})` : `sheet ${esc(s.sheets[0].name)}`;
    const extra = [];
    if (s.repeated) extra.push(`${s.repeated} line(s) that were on two sheets kept once`);
    if (s.skipped.debit) extra.push(`${s.skipped.debit} debit line(s) left out`);
    if (s.skipped.noDate) extra.push(`<span class="warn">${s.skipped.noDate} credit line(s) without a readable date left out</span>`);
    $('multiInfo').innerHTML = `${esc(s.fileName)} · ${sheets} · ${s.days.length} date(s), ${dmy(s.from)} to ${dmy(s.to)} · ${s.credits} credit line(s), ${money(s.amount)}${extra.length ? ` · ${extra.join(' · ')}` : ''}`;
    const rows = s.days.map((d) => `<tr><td><input type="checkbox" data-add="${esc(d.date)}" ${d.existing ? '' : 'checked'} aria-label="Bring in ${esc(dmy(d.date))}"></td><td>${esc(day3(d.date))} ${esc(dmy(d.date))}</td><td>${esc(d.sheets.join(', '))}</td><td class="num">${d.count}</td><td class="num">${money(d.amount)}</td><td>${existingNote(d)}</td></tr>`).join('');
    $('multiTable').innerHTML = `<table><thead><tr><th><input type="checkbox" id="multiAddAll" aria-label="Tick every date"></th><th>Date</th><th>Sheet</th><th class="num">Credit lines</th><th class="num">Total</th><th>This date's page now</th></tr></thead><tbody>${rows}</tbody>`
      + `<tfoot><tr><td></td><td><b>${s.days.length} date(s)</b></td><td></td><td class="num"><b>${s.credits}</b></td><td class="num"><b>${money(s.amount)}</b></td><td></td></tr></tfoot></table>`;
    syncAll('multiAddAll', 'data-add');
  }

  function stepFor(d, next) {
    if (!d.lines) return '<span class="warn">No lines on this page now</span>';
    if (!d.totals) return 'Check with Tally';
    if (d.toPost) return next && next.date === d.date ? '<b class="ok-text">Post this date next</b>' : `${d.toPost} to post`;
    return d.posted ? '<span class="ok-text">All posted</span>' : '<span class="ok-text">Nothing to post</span>';
  }
  function showList(l) {
    const checked = l.days.filter((d) => d.totals).length;
    $('multiInfo').innerHTML = `${esc(l.fileName)} · ${l.days.length} date(s), ${dmy(l.from)} to ${dmy(l.to)} · ${checked} of ${l.days.length} checked with Tally · Open a date to see its page, or post the dates one by one with step 4.`;
    const next = nextToPost();
    const t = (d, k) => (d.totals ? d.totals[k] : '–');
    const rows = l.days.map((d) => `<tr><td><input type="checkbox" data-check="${esc(d.date)}" checked aria-label="Check ${esc(dmy(d.date))} with Tally"></td><td>${esc(day3(d.date))} ${esc(dmy(d.date))}</td><td class="num">${d.lines}</td><td class="num">${money(d.amount)}</td><td class="num">${t(d, 'entered')}</td><td class="num">${t(d, 'notEntered')}</td><td class="num">${d.totals && d.totals.toCheck ? `<span class="warn">${d.totals.toCheck}</span>` : t(d, 'toCheck')}</td><td class="num">${d.posted || '–'}</td><td>${stepFor(d, next)}</td><td><button type="button" class="small secondary" data-open="${esc(d.date)}">Open</button></td></tr>`).join('');
    const sum = (k) => l.days.reduce((s, d) => s + (d.totals ? d.totals[k] : 0), 0);
    $('multiTable').innerHTML = `<table><thead><tr><th><input type="checkbox" id="multiCheckAll" aria-label="Tick every date"></th><th>Date</th><th class="num">Lines</th><th class="num">Total</th><th class="num">In Tally</th><th class="num">To import</th><th class="num">To check</th><th class="num">Posted</th><th>Next step</th><th></th></tr></thead><tbody>${rows}</tbody>`
      + `<tfoot><tr><td></td><td><b>${l.days.length} date(s)</b></td><td class="num"><b>${l.days.reduce((s, d) => s + d.lines, 0)}</b></td><td class="num"><b>${money(l.days.reduce((s, d) => s + d.amount, 0))}</b></td><td class="num"><b>${sum('entered')}</b></td><td class="num"><b>${sum('notEntered')}</b></td><td class="num"><b>${sum('toCheck')}</b></td><td class="num"><b>${l.days.reduce((s, d) => s + d.posted, 0)}</b></td><td></td><td></td></tr></tfoot></table>`;
    syncAll('multiCheckAll', 'data-check');
  }
  function syncAll(allId, attr) {
    const all = $(allId); const boxes = [...document.querySelectorAll(`#multiTable input[${attr}]`)];
    all.checked = boxes.length > 0 && boxes.every((b) => b.checked);
  }

  function show() {
    if (!st) { $('multiInfo').textContent = ''; $('multiTable').innerHTML = ''; buttons(); return; }
    if (st.staged) showStaged(st.staged);
    else if (st.list) showList(st.list);
    else {
      $('multiInfo').textContent = '';
      $('multiTable').innerHTML = '<div class="empty empty-panel"><strong>No several-days statement opened for this bank yet.</strong><span>Press 1, Open statement, and pick the bank\'s Excel or CSV. The dates in it are listed here before anything is saved.</span></div>';
    }
    buttons();
  }
  async function load() {
    if (!bank()) { st = null; show(); return; }
    try { st = await api.multiGet(bank()); show(); } catch (err) { say(err.message, 'bad'); }
  }
  // Runs a step with every button off (as the daily page does), then sets this section's buttons again.
  const run = async (fn) => { await page().busy(fn); buttons(); };

  $('multiTable').addEventListener('change', (e) => {
    if (e.target.id === 'multiAddAll' || e.target.id === 'multiCheckAll') {
      const attr = e.target.id === 'multiAddAll' ? 'data-add' : 'data-check';
      document.querySelectorAll(`#multiTable input[${attr}]`).forEach((b) => { b.checked = e.target.checked; });
    } else if (e.target.matches('input[data-add]')) syncAll('multiAddAll', 'data-add');
    else if (e.target.matches('input[data-check]')) syncAll('multiCheckAll', 'data-check');
    buttons();
  });
  $('multiTable').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-open]');
    if (b) { backAfterPost = false; page().openDay(b.dataset.open, bank()).catch((err) => say(err.message, 'bad')); }
  });
  $('multiBank').addEventListener('change', () => { say(''); load(); });

  $('multiOpen').addEventListener('click', () => run(async () => {
    try {
      const r = await api.multiOpen(bank());
      if (!r) return;
      st = r; show();
      const s = st.staged; const had = s.days.filter((d) => d.existing).length;
      say(`${s.days.length} date(s) found. Nothing is saved yet: untick any date you don't want, then press 2.${had ? ` ${had} date(s) already have a statement for this bank and are left unticked.` : ''}`, 'ok');
    } catch (err) { say(err.message, 'bad'); }
  }));

  $('multiAdd').addEventListener('click', () => run(async () => {
    const dates = [...document.querySelectorAll('#multiTable input[data-add]:checked')].map((b) => b.dataset.add);
    try {
      st = await api.multiAdd(bank(), dates); show();
      say(`${dates.length} date(s) brought in, each on its own page. Next, press 3 to check them with Tally, one date at a time.`, 'ok');
    } catch (err) { say(err.message, 'bad'); }
  }));

  $('multiCheck').addEventListener('click', () => run(async () => {
    const dates = [...document.querySelectorAll('#multiTable input[data-check]:checked')].map((b) => b.dataset.check);
    say(`Checking ${dates.length} date(s) with Tally, one at a time…`);
    try {
      const r = await api.multiCheck(bank(), dates);
      st = r.state; show();
      setTimeout(() => { $('multiProgress').hidden = true; }, 1500);
      if (r.failed) say(`Checked ${r.done.length} date(s). Stopped at ${dmy(r.failed.date)}: ${r.failed.error}${r.left.length ? ` ${r.left.length} date(s) after it were not checked.` : ''}`, 'bad');
      else say(`Checked ${r.done.length} date(s) with Tally, one at a time.${nextToPost() ? ` Next, press 4 to post ${dmy(nextToPost().date)}.` : ' Nothing is left to post.'}`, 'ok');
    } catch (err) { $('multiProgress').hidden = true; say(err.message, 'bad'); }
  }));

  // Opens the earliest date with lines to post on its own page, with its posting preview. Nothing posts until Post is
  // pressed there. When the preview closes, the section comes back so the next date can follow.
  $('multiPost').addEventListener('click', async () => {
    const d = nextToPost();
    if (!d) return;
    try { await page().openDay(d.date, bank()); } catch (err) { say(err.message, 'bad'); return; }
    backAfterPost = true;
    if (!page().previewPost()) backAfterPost = false;
  });
  $('postDialog').addEventListener('close', () => {
    if (!backAfterPost) return;
    backAfterPost = false;
    setTimeout(() => { if ($('confirmDialog').open) return; page().show('multi'); }, 0);
  });

  window.addEventListener('brc-view', (e) => {
    if (e.detail.view !== 'multi') { if (e.detail.view !== 'daily') backAfterPost = false; return; }
    backAfterPost = false;
    if (e.detail.bank && [...$('multiBank').options].some((o) => o.value === e.detail.bank) && !st) $('multiBank').value = e.detail.bank;
    load();
  });
  $('navMulti').addEventListener('click', () => page().show('multi'));
})();
