'use strict';
// Run: LICENSE_TEST_OFF=1 LOGIN_TEST_IDLE_MS=4000 xvfb-run -a node_modules/.bin/electron --no-sandbox --disable-gpu test/login-electron-smoke.cjs [shots-folder]
// Sign-in (0.19.0) on a new computer, end to end: set up, main window, Sign out, wrong and right password (the page
// keeps its place), sign-out after the idle time, People in Settings, and closing the sign-in window quits.
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'brc-login-')));
const shots = process.argv.find((a) => a.startsWith('--shots='));
const shotDir = shots ? shots.slice(8) : '';

const problems = [];
const steps = [];
app.on('web-contents-created', (_e, wc) => {
  wc.on('console-message', (e) => { const level = e.level ?? e; const msg = e.message ?? ''; if (level === 'error' || level === 3 || /Content Security Policy|Uncaught/i.test(msg)) problems.push(msg); });
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const isLogin = (w) => !w.isDestroyed() && /login\.html$/.test(w.webContents.getURL());
const isMain = (w) => !w.isDestroyed() && /index\.html$/.test(w.webContents.getURL());
async function until(fn, ms = 8000, what = 'something') {
  const end = Date.now() + ms;
  for (;;) { const v = fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await wait(50); }
}
const loginWin = () => until(() => BrowserWindow.getAllWindows().find((w) => isLogin(w) && w.isVisible()), 8000, 'the sign-in window');
const js = (w, code) => w.webContents.executeJavaScript(code);
async function fill(w, values) {
  await js(w, `(() => { const v = ${JSON.stringify(values)}; for (const [id, val] of Object.entries(v)) { const el = document.getElementById(id); el.value = val; el.dispatchEvent(new Event('input')); } })()`);
}
const submit = (w) => js(w, `document.getElementById('form').requestSubmit()`);
async function shot(w, name) {
  if (!shotDir) return;
  const img = await w.webContents.capturePage();
  fs.mkdirSync(shotDir, { recursive: true });
  fs.writeFileSync(path.join(shotDir, `${name}.png`), img.toPNG());
}

let quitting = false;
app.on('will-quit', (e) => { quitting = true; e.preventDefault(); });

async function run() {
  // 1. New computer: set up the first person.
  let lw = await loginWin();
  await until(async () => true);
  await wait(300);
  const s1 = await js(lw, `({ title: document.getElementById('title').textContent, repeat: !document.getElementById('repeatField').hidden, forgot: !document.getElementById('forgot').hidden, booting: document.body.classList.contains('booting'), font: getComputedStyle(document.querySelector('h1')).fontFamily })`);
  if (s1.title !== 'Set up sign-in' || !s1.repeat || s1.forgot || s1.booting || !/Archivo/.test(s1.font)) throw new Error(`setup page wrong: ${JSON.stringify(s1)}`);
  await shot(lw, '0.19.0-setup-dark');
  // Same colours as the main window (theme.js), readable in every palette, also with buttons hovered.
  {
    const { PAGE_AUDIT } = require('./contrast-audit.cjs');
    const pal = await js(lw, `typeof window.BRCTheme + ' ' + document.documentElement.dataset.palette`);
    if (pal !== 'object graphite') throw new Error(`sign-in window theme ${pal}`);
    const bad = [];
    for (const t of [{ palette: 'graphite', mode: 'light' }, { palette: 'black', mode: 'dark' }, { palette: 'ocean', mode: 'dark' }, { palette: 'ocean', mode: 'light' }, { palette: 'custom', custom: { bg: '#3b2a1e', primary: '#d9822b', highlight: '#c8a27a' } }, { palette: 'custom', custom: { bg: '#fff6c8', primary: '#ffe100', highlight: '#ffffff' } }, { palette: 'graphite', mode: 'dark' }]) {
      await js(lw, `window.BRCTheme.apply(${JSON.stringify(t)}, false)`);
      const r = await js(lw, PAGE_AUDIT);
      bad.push(...r.bad.map((b) => ({ theme: JSON.stringify(t), ...b })));
    }
    if (bad.length) throw new Error(`sign-in window contrast: ${JSON.stringify(bad)}`);
    steps.push('sign-in window readable in 7 colour sets');
  }
  await fill(lw, { name: 'TEST USER', password: 'abcd', repeat: 'abcd' });
  await submit(lw); await wait(400);
  const weak = await js(lw, `document.getElementById('error').textContent`);
  if (!/at least 4 characters/.test(weak)) throw new Error(`weak password not refused: ${weak}`);
  await fill(lw, { name: 'TEST USER', password: 'ab12', repeat: 'ab12' });
  let t0 = Date.now();
  await submit(lw);
  let mw = await until(() => BrowserWindow.getAllWindows().find((w) => isMain(w) && w.isVisible()), 10000, 'the main window');
  steps.push(`set up and main window shown in ${Date.now() - t0} ms`);
  await until(() => !BrowserWindow.getAllWindows().some((w) => isLogin(w)), 3000, 'the sign-in window to close');
  await wait(800);
  const who = await js(mw, `document.getElementById('whoName').textContent`);
  if (who !== 'TEST USER') throw new Error(`signed-in name shows ${who}`);
  // Mark the page so we can tell it kept its place (was not reloaded) after signing in again.
  await js(mw, `window.__marker = 42`);

  // 2. Sign out: the main window hides, the sign-in window asks; wrong then right password.
  await js(mw, `document.getElementById('signOut').click()`);
  lw = await loginWin();
  await wait(300);
  if (mw.isVisible()) throw new Error('main window still shown after Sign out');
  const s2 = await js(lw, `({ title: document.getElementById('title').textContent, name: document.getElementById('name').value, focus: document.activeElement.id, repeat: !document.getElementById('repeatField').hidden })`);
  if (s2.title !== 'Sign in' || s2.name !== 'TEST USER' || s2.focus !== 'password' || s2.repeat) throw new Error(`sign-in page wrong: ${JSON.stringify(s2)}`);
  // While signed out the main window's calls are refused.
  const refused = await js(mw, `window.brc.getSettings().then(() => 'allowed', (e) => e.message)`);
  if (refused === 'allowed') throw new Error('main window could read settings while signed out');
  await fill(lw, { password: 'wrong1' });
  await submit(lw); await wait(400);
  const bad = await js(lw, `document.getElementById('error').textContent`);
  if (!/don't match/.test(bad)) throw new Error(`wrong password not refused: ${bad}`);
  await shot(lw, '0.19.0-signin-error-dark');
  await fill(lw, { password: 'ab12' });
  t0 = Date.now();
  await submit(lw);
  await until(() => mw.isVisible(), 5000, 'the main window again');
  steps.push(`sign in to main window in ${Date.now() - t0} ms`);
  if (await js(mw, `window.__marker`) !== 42) throw new Error('page was reloaded after signing in again');

  // 3. People in Settings.
  const people = await js(mw, `(async () => { await window.brc.addUser('SECOND', 'cd34', 'cd34'); return (await window.brc.listUsers()).map((u) => u.name + (u.you ? '*' : '')).join(','); })()`);
  if (people !== 'TEST USER*,SECOND') throw new Error(`people list: ${people}`);
  await js(mw, `document.getElementById('openSettings').click()`); await wait(300);
  await js(mw, `document.querySelector('[data-set-panel="people"]').click()`); await wait(300);
  const rows = await js(mw, `document.querySelectorAll('#peopleList tr').length`);
  if (rows !== 2) throw new Error(`People panel shows ${rows} rows`);
  await shot(mw, '0.19.0-people-dark');
  await js(mw, `document.getElementById('settings').close()`);

  // 4. No use for the idle time: signs out on its own, with a note; the second person signs in.
  t0 = Date.now();
  lw = await until(() => BrowserWindow.getAllWindows().find((w) => isLogin(w) && w.isVisible()), 20000, 'sign-out after the idle time');
  await wait(300);
  const note = await js(lw, `document.getElementById('notice').hidden ? '' : document.getElementById('notice').textContent`);
  if (!/Signed out after/.test(note)) throw new Error(`no idle note: ${note}`);
  steps.push(`signed out on its own after ${Date.now() - t0} ms idle`);
  await js(lw, `document.documentElement.dataset.theme = 'light'`); await wait(100);
  await shot(lw, '0.19.0-idle-light');
  await fill(lw, { name: 'second', password: 'cd34' });
  await submit(lw);
  await until(() => mw.isVisible(), 5000, 'the main window for the second person');
  await wait(300);
  const who2 = await js(mw, `document.getElementById('whoName').textContent`);
  if (who2 !== 'SECOND') throw new Error(`second person shows ${who2}`);

  // 5. Closing the sign-in window quits the app.
  await js(mw, `document.getElementById('signOut').click()`);
  lw = await loginWin();
  await wait(200);
  lw.close();
  await until(() => quitting, 5000, 'the app to quit');
  steps.push('closing the sign-in window quits');
}

app.whenReady().then(() => setTimeout(() => {
  run().then(() => {
    const ok = !problems.length;
    console.log(ok ? 'PASS' : 'FAIL', steps.join('; '), problems.join(' | '));
    app.exit(ok ? 0 : 1);
  }, (err) => { console.log('FAIL', err.message, steps.join('; '), problems.join(' | ')); app.exit(1); });
}, 200));
require('../src/main.cjs');
setTimeout(() => { console.log('FAIL timeout', steps.join('; ')); app.exit(1); }, 90000);
