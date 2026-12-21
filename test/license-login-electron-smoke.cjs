'use strict';
// Run: xvfb-run -a node_modules/.bin/electron --no-sandbox --disable-gpu test/license-login-electron-smoke.cjs [--restore]
// --restore (0.19.2): this PC's key is already active on the server, but the app's files are gone (deleted license
// file): the app finds the key by itself, with no key window, and sign-in is set up without the key (0.20.1).
// License key, then sign-in (0.19.0), against a made-up key server on this computer: the key window hands over to the
// sign-in window with no gap (the app must not quit in between), then Forgot password? with the license key.
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const http = require('node:http');
const crypto = require('node:crypto');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'brc-liclogin-')));

const KEY = 'BRC-TEST-AAAA-BBBB-CCCC';
const RESTORE = process.argv.includes('--restore');
// --reinstall (0.19.4): a PC that used the app before sign-in existed, with a key that has ended. The key window asks
// once; after the new key, sign-in setup must not ask for the key a second time.
const REINSTALL = process.argv.includes('--reinstall');
const OLD_KEY = 'BRC-TEST-OLDD-OLDD-OLDD';
// --update (0.20.1): a newer version over one in use, key still active: no key window, straight to sign-in.
const UPDATE = process.argv.includes('--update');
const { deviceHash } = require('../src/license/client.cjs');
// The PC the key is locked to (as the server knows it). --restore starts with it already set.
let lockedTo = RESTORE ? deviceHash('bank-receipt-check', 'test:test-pc') : '';
let requests = [];
let cancelled = false;
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const q = JSON.parse(body || '{}');
    requests.push(q.action);
    res.setHeader('content-type', 'application/json');
    if (String(q.key || '').toUpperCase().replace(/[^0-9A-Z]/g, '') === OLD_KEY.replace(/-/g, '')) { res.end(JSON.stringify({ ok: false, code: 'expired' })); return; }
    const known = q.action === 'restore' ? Boolean(lockedTo) && lockedTo === q.device
      : String(q.key || '').toUpperCase().replace(/[^0-9A-Z]/g, '') === KEY.replace(/-/g, '');
    if (!known) { res.end(JSON.stringify({ ok: false, code: 'not_found' })); return; }
    if (cancelled) { res.end(JSON.stringify({ ok: false, code: 'cancelled' })); return; }
    if (q.action === 'activate') lockedTo = q.device;
    const now = Math.floor(Date.now() / 1000);
    const p = Buffer.from(JSON.stringify({ v: 1, typ: 'license', app: q.app, dev: q.device, holder: 'TEST PARTY', hint: 'CCCC', exp: now + 86400, iat: now })).toString('base64url');
    res.end(JSON.stringify({ ok: true, license: `${p}.${crypto.sign(null, Buffer.from(p), privateKey).toString('base64url')}` }));
  });
});

const problems = [];
const steps = [];
let windowsSeen = new Set();
app.on('web-contents-created', (_e, wc) => {
  wc.on('console-message', (e) => { const level = e.level ?? e; const msg = e.message ?? ''; if (level === 'error' || level === 3 || /Content Security Policy|Uncaught/i.test(msg)) problems.push(msg); });
});
let quitting = false;
app.on('will-quit', (e) => { quitting = true; e.preventDefault(); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const page = (w) => (w.isDestroyed() ? '' : path.basename(new URL(w.webContents.getURL() || 'file:///x').pathname));
async function until(fn, ms, what) {
  const end = Date.now() + ms;
  for (;;) {
    for (const w of BrowserWindow.getAllWindows()) windowsSeen.add(page(w));
    if (BrowserWindow.getAllWindows().length === 0) throw new Error(`no window open while waiting for ${what}`);
    if (quitting) throw new Error(`the app quit while waiting for ${what}`);
    const v = fn(); if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await wait(25);
  }
}
const shown = (name) => () => BrowserWindow.getAllWindows().find((w) => page(w) === name && w.isVisible());
const js = (w, code) => w.webContents.executeJavaScript(code);
const fill = (w, v) => js(w, `(() => { const v = ${JSON.stringify(v)}; for (const [id, val] of Object.entries(v)) { const el = document.getElementById(id); el.value = val; el.dispatchEvent(new Event('input')); } })()`);
const submit = (w) => js(w, `document.getElementById('form').requestSubmit()`);

async function runRestore() {
  // No key window: the sign-in window comes straight up, and setting up asks for the license key.
  const lw = await until(shown('login.html'), 10000, 'the sign-in window');
  if (BrowserWindow.getAllWindows().some((w) => page(w) === 'license.html')) throw new Error('the key window showed');
  steps.push(`key found online (${requests.join(', ')})`);
  await wait(300);
  const s = await js(lw, `({ title: document.getElementById('title').textContent, key: !document.getElementById('keyField').hidden })`);
  if (s.title !== 'Set up sign-in' || s.key) throw new Error(`setup after a restore: ${JSON.stringify(s)}`);
  await fill(lw, { name: 'TEST USER', password: 'ab12', repeat: 'ab12' });
  await submit(lw);
  await until(shown('index.html'), 8000, 'the main window');
  steps.push('setup without the key, app open');
}

async function runReinstall() {
  const kw = await until(shown('license.html'), 10000, 'the key window');
  await wait(400);
  const note = await js(kw, `document.getElementById('notice').textContent`);
  if (!/expired/.test(note)) throw new Error(`key window note: ${note}`);
  await fill(kw, { key: KEY });
  await submit(kw);
  const lw = await until(shown('login.html'), 8000, 'the sign-in window');
  await wait(400);
  const s = await js(lw, `({ title: document.getElementById('title').textContent, key: !document.getElementById('keyField').hidden })`);
  if (s.title !== 'Set up sign-in' || s.key) throw new Error(`asked for the key a second time: ${JSON.stringify(s)}`);
  await fill(lw, { name: 'TEST USER', password: '1234', repeat: '1234' });
  await submit(lw);
  await until(shown('index.html'), 8000, 'the main window');
  steps.push('ended key asked once, new key typed, sign-in set up without the key again');
}

async function runUpdate() {
  const lw = await until(shown('login.html'), 10000, 'the sign-in window');
  if (BrowserWindow.getAllWindows().some((w) => page(w) === 'license.html')) throw new Error('the key window showed on an update');
  await wait(400);
  const s = await js(lw, `({ title: document.getElementById('title').textContent, key: !document.getElementById('keyField').hidden, name: document.getElementById('name').value })`);
  if (s.title !== 'Sign in' || s.key || s.name !== 'TEST USER') throw new Error(`update sign-in: ${JSON.stringify(s)}`);
  await fill(lw, { password: '1234' });
  await submit(lw);
  await until(shown('index.html'), 8000, 'the main window');
  await wait(1800);
  if (!requests.includes('check')) throw new Error(`no online check of the key at start: ${requests.join(',')}`);
  steps.push('update: no key asked, sign-in with the same password, key checked online at start');
}

async function run() {
  if (RESTORE) return runRestore();
  if (UPDATE) return runUpdate();
  if (REINSTALL) return runReinstall();
  const kw = await until(shown('license.html'), 8000, 'the key window');
  await wait(300);
  await fill(kw, { key: KEY });
  await submit(kw);
  const t0 = Date.now();
  let lw = await until(shown('login.html'), 8000, 'the sign-in window after the key');
  steps.push(`key accepted, sign-in window after ${Date.now() - t0} ms`);
  await until(() => !BrowserWindow.getAllWindows().some((w) => page(w) === 'license.html'), 3000, 'the key window to close');
  await wait(300);
  const forgot0 = await js(lw, `document.getElementById('forgot').hidden`);
  await fill(lw, { name: 'TEST USER', password: 'ab12', repeat: 'ab12' });
  await submit(lw);
  const mw = await until(shown('index.html'), 8000, 'the main window');
  steps.push('set up and opened');

  // Forgot password? with the license key.
  await wait(500);
  await js(mw, `document.getElementById('signOut').click()`);
  lw = await until(shown('login.html'), 8000, 'the sign-in window after Sign out');
  await wait(300);
  if (!forgot0) throw new Error('Forgot password? shown on the setup page');
  if (await js(lw, `document.getElementById('forgot').hidden`)) throw new Error('Forgot password? hidden with a license key on this computer');
  await js(lw, `document.getElementById('forgot').click()`);
  await fill(lw, { key: 'BRC-TEST-AAAA-BBBB-DDDD', name: 'TEST USER', password: 'zz99', repeat: 'zz99' });
  await submit(lw); await wait(300);
  const wrongKey = await js(lw, `document.getElementById('error').textContent`);
  if (!/license key activated/.test(wrongKey)) throw new Error(`wrong key not refused: ${wrongKey}`);
  await fill(lw, { key: KEY.toLowerCase(), password: 'zz99', repeat: 'zz99' });
  await submit(lw); await wait(300);
  const back = await js(lw, `({ title: document.getElementById('title').textContent, notice: document.getElementById('notice').textContent })`);
  if (back.title !== 'Sign in' || !/New password saved/.test(back.notice)) throw new Error(`after reset: ${JSON.stringify(back)}`);
  await fill(lw, { password: 'ab12' });
  await submit(lw); await wait(300);
  if (mw.isVisible()) throw new Error('old password still works after the reset');
  await fill(lw, { password: 'zz99' });
  await submit(lw);
  await until(() => mw.isVisible(), 5000, 'the main window after the reset');
  steps.push('reset with the license key');

  // The people file deleted: the people come back from the copy beside the license, so it still asks to sign in.
  await wait(600); // the old sign-in window closes 300 ms after signing in
  fs.rmSync(path.join(app.getPath('userData'), 'users.json'));
  await js(mw, `document.getElementById('signOut').click()`);
  lw = await until(shown('login.html'), 8000, 'the sign-in window after the file was deleted');
  await wait(300);
  const s3 = await js(lw, `({ title: document.getElementById('title').textContent, key: !document.getElementById('keyField').hidden, name: document.getElementById('name').value })`);
  if (s3.title !== 'Sign in' || s3.key) throw new Error(`after deleting the people file: ${JSON.stringify(s3)}`);
  await fill(lw, { name: 'TEST USER', password: 'zz99' });
  await submit(lw);
  await until(() => mw.isVisible(), 5000, 'the main window after signing in again');
  steps.push('people file deleted: people kept, sign-in still asked, no key');

  // The key is cancelled in Key Admin: the next start's online check brings the key window up at once.
  cancelled = true;
  const { ensureLicensed } = require('../src/license/gate.cjs');
  await ensureLicensed({ appId: 'bank-receipt-check', appName: 'Bank Receipt Check' });
  const kw2 = await until(shown('license.html'), 8000, 'the key window after the key was cancelled');
  await wait(400);
  const msg = await js(kw2, `document.getElementById('notice').textContent`);
  if (!/cancelled/.test(msg)) throw new Error(`no cancelled note: ${msg}`);
  if (mw.isVisible()) throw new Error('the app stayed open with a cancelled key');
  steps.push('a cancelled key is noticed at start');
}

server.listen(0, '127.0.0.1', async () => {
  process.env.LICENSE_TEST_SERVER = `http://127.0.0.1:${server.address().port}/license`;
  process.env.LICENSE_TEST_PUBLIC_KEY = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
  process.env.LICENSE_TEST_DEVICE_ID = 'test-pc';
  delete process.env.LICENSE_TEST_OFF;
  if (UPDATE) {
    // What the version in use left: an active key's license and the people who can sign in.
    lockedTo = deviceHash('bank-receipt-check', 'test:test-pc');
    const now = Math.floor(Date.now() / 1000);
    const p = Buffer.from(JSON.stringify({ v: 1, typ: 'license', app: 'bank-receipt-check', dev: lockedTo, holder: 'TEST PARTY', hint: 'CCCC', exp: now + 300 * 86400, iat: now - 3600, off: now + 6 * 86400 })).toString('base64url');
    const license = `${p}.${crypto.sign(null, Buffer.from(p), privateKey).toString('base64url')}`;
    fs.writeFileSync(path.join(app.getPath('userData'), 'license.json'), JSON.stringify({ v: 1, license, lastRun: now - 3600, key: KEY }));
    const { createUserStore } = require('../src/login/users.cjs');
    await createUserStore({ file: path.join(app.getPath('userData'), 'users.json') }).setUp('TEST USER', '1234', '1234');
  }
  if (REINSTALL) {
    // The license file an older version left: the old key and its license, ended yesterday.
    const now = Math.floor(Date.now() / 1000);
    const dev = deviceHash('bank-receipt-check', 'test:test-pc');
    const p = Buffer.from(JSON.stringify({ v: 1, typ: 'license', app: 'bank-receipt-check', dev, holder: 'TEST PARTY', hint: 'OLDD', exp: now - 86400, iat: now - 8 * 86400, off: now - 86400 })).toString('base64url');
    const license = `${p}.${crypto.sign(null, Buffer.from(p), privateKey).toString('base64url')}`;
    fs.writeFileSync(path.join(app.getPath('userData'), 'license.json'), JSON.stringify({ v: 1, license, lastRun: now - 86400, key: OLD_KEY }));
  }
  delete process.env.LOGIN_TEST_USER;
  app.whenReady().then(() => setTimeout(() => {
    run().then(() => {
      const ok = !problems.length;
      console.log(ok ? 'PASS' : 'FAIL', steps.join('; '), problems.join(' | '));
      app.exit(ok ? 0 : 1);
    }, (err) => { console.log('FAIL', err.stack, steps.join('; '), problems.join(' | ')); app.exit(1); });
  }, 100));
  require('../src/main.cjs');
});
setTimeout(() => { console.log('FAIL timeout', steps.join('; ')); app.exit(1); }, 60000);
