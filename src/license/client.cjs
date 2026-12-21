'use strict';
// License check for Karthik's desktop apps. No Electron in this file, so it can be tested in Node.
//
// - Off when config.server or config.publicKey is empty: the app runs as before, with no key.
// - A key is activated once, online, and locks to this PC. The server sends back a signed license.
// - The license is checked here without internet. It is renewed online when it is a day old, and the
//   app keeps running offline for up to 7 days after the last renewal, never past the key's end (short
//   keys of 1 day or 1 week end on time, online or not).
// - stillValid() is for a check while the app is open, so a key that ends or is cancelled stops it then.
// - Restore (21 Dec 2026): when this PC has no saved license (the file was deleted), the app asks the server
//   whether a key is already locked to this PC, with no key typed. An active key comes back as a license for
//   this PC only (never the key text); a cancelled or ended key says so. The key window has Check again.
// - The internet is used for nothing but these calls to config.server.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DAY = 86400;
const REFRESH_AFTER = DAY; // renew in the background once the license is a day old
const CLOCK_SLACK = 2 * 3600; // a clock more than 2 hours behind the last run needs an online check
const TIMEOUT_MS = 15000;

// Answers from the server that mean the key really can't be used (not a network problem).
const FINAL = new Set(['bad_key', 'not_found', 'wrong_app', 'cancelled', 'expired', 'other_device', 'not_activated']);

const MESSAGES = {
  bad_key: "That doesn't look like a license key. Check it and try again.",
  not_found: "This license key isn't known. Check it and try again.",
  wrong_app: 'This license key is for a different app.',
  cancelled: 'This license key has been cancelled. Ask Karthik for a new key.',
  expired: 'This license key has expired. Ask Karthik for a new key.',
  other_device: 'This license key is already in use on another computer. Each computer needs its own key.',
  not_activated: "This license key hasn't been activated on this computer. Enter it again.",
  offline: "This app couldn't check its license for 7 days. Connect to the internet and open it again.",
  network: "Couldn't reach the license server. Check the internet connection and try again.",
  server: 'The license server had a problem. Try again in a few minutes.',
  invalid: 'The saved license on this computer is not valid. Enter your key again.',
  clock: "This computer's date looks wrong. Connect to the internet so the license can be checked.",
};

function b64urlDecode(text) {
  return Buffer.from(text, 'base64url');
}

/** Checks a license token's signature. Returns its payload or null. */
function verifyToken(token, publicKeyB64) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]+$/.test(parts[1])) return null;
  try {
    const raw = Buffer.from(publicKeyB64, 'base64');
    if (raw.length !== 32) return null;
    const key = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') }, format: 'jwk' });
    const ok = crypto.verify(null, Buffer.from(parts[0], 'ascii'), key, b64urlDecode(parts[1]));
    if (!ok) return null;
    const payload = JSON.parse(b64urlDecode(parts[0]).toString('utf8'));
    return payload && payload.v === 1 && payload.typ === 'license' ? payload : null;
  } catch {
    return null;
  }
}

/** This PC's id for one app: a SHA-256, so the raw Windows id never leaves the PC. */
function deviceHash(appId, rawId) {
  return crypto.createHash('sha256').update(`lkdev1|${appId}|${rawId}`).digest('hex');
}

/** Reads the PC's own id: Windows MachineGuid, Linux machine-id, macOS platform UUID. */
function readMachineId() {
  const { execFileSync } = require('node:child_process');
  const os = require('node:os');
  try {
    if (process.platform === 'win32') {
      const reg = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
      const out = execFileSync(reg, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'],
        { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      const m = out.match(/MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]{36})/);
      if (m) return `win:${m[1].toLowerCase()}`;
    } else if (process.platform === 'darwin') {
      const out = execFileSync('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], { encoding: 'utf8', timeout: 5000 });
      const m = out.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/);
      if (m) return `mac:${m[1]}`;
    } else {
      for (const f of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
        try {
          const id = fs.readFileSync(f, 'utf8').trim();
          if (id) return `linux:${id}`;
        } catch { /* next */ }
      }
    }
  } catch { /* fall back below */ }
  const macs = Object.values(os.networkInterfaces()).flat()
    .filter((n) => n && !n.internal && n.mac && n.mac !== '00:00:00:00:00:00')
    .map((n) => n.mac).sort();
  return `host:${os.hostname()}|${macs[0] || ''}`;
}

/**
 * opts: {
 *   appId, appVersion, config: {server, publicKey}, file,
 *   deviceId: () => raw id string (default readMachineId), deviceName: () => string,
 *   fetch, now: () => ms, protect: {encrypt(text) -> base64, decrypt(base64) -> text} | null
 * }
 */
function createLicenseClient(opts) {
  const appId = opts.appId;
  const config = opts.config || {};
  const enabled = Boolean(config.server && config.publicKey);
  const nowSec = () => Math.floor((opts.now ? opts.now() : Date.now()) / 1000);
  const doFetch = opts.fetch || globalThis.fetch;
  let device = null;

  function dev() {
    if (!device) device = deviceHash(appId, (opts.deviceId || readMachineId)());
    return device;
  }

  function read() {
    try {
      const data = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
      if (!data || data.v !== 1) return null;
      let key = null;
      if (typeof data.keyProtected === 'string' && opts.protect) key = opts.protect.decrypt(data.keyProtected);
      else if (typeof data.key === 'string') key = data.key;
      return { key, license: data.license || null, lastRun: Number(data.lastRun) || 0 };
    } catch {
      return null;
    }
  }

  // The raw file, for the one flag kept beside the license (signInSetUp, used by Bank Receipt Check).
  function readRaw() {
    try { return JSON.parse(fs.readFileSync(opts.file, 'utf8')) || {}; } catch { return {}; }
  }

  function write(state) {
    const data = { v: 1, license: state.license || null, lastRun: state.lastRun || nowSec() };
    const raw = readRaw();
    if (state.signInSetUp || raw.signInSetUp === true) data.signInSetUp = true;
    // Extra values an app keeps beside its license (Bank Receipt Check: a copy of the people who can sign in).
    if (raw.extra && typeof raw.extra === 'object') data.extra = raw.extra;
    if (state.key) {
      if (opts.protect) data.keyProtected = opts.protect.encrypt(state.key);
      else data.key = state.key;
    }
    fs.mkdirSync(path.dirname(opts.file), { recursive: true });
    const tmp = `${opts.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, opts.file);
  }

  /** Accepts a license token only if it is ours, for this app and for this PC. */
  function check(token) {
    const p = verifyToken(token, config.publicKey);
    if (!p || p.app !== appId || p.dev !== dev()) return null;
    return p;
  }

  async function ask(action, key) {
    let res;
    try {
      res = await doFetch(config.server, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action,
          app: appId,
          key,
          device: dev(),
          deviceName: (opts.deviceName ? opts.deviceName() : require('node:os').hostname()).slice(0, 120),
          appVersion: String(opts.appVersion || '').slice(0, 40),
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return { ok: false, code: 'network' };
    }
    let body = null;
    try { body = await res.json(); } catch { /* not JSON */ }
    if (!body || typeof body !== 'object') return { ok: false, code: 'server' };
    if (body.ok === true) {
      const p = check(body.license);
      if (!p) return { ok: false, code: 'server' }; // signed by someone else, or for another PC
      return { ok: true, license: body.license, payload: p };
    }
    const code = FINAL.has(body.code) ? body.code : 'server';
    return { ok: false, code };
  }

  function okState(p, extra = {}) {
    return { state: 'ok', holder: p.holder, expiresAt: new Date(p.exp * 1000).toISOString(), hint: p.hint, ...extra };
  }

  function needsKey(code) {
    return { state: 'needs_key', code: code || null, message: code ? (MESSAGES[code] || MESSAGES.server) : null };
  }

  /** Renews online (by key, or by this PC when the key isn't saved). A final "no" removes the saved license. */
  async function renew(saved) {
    const r = saved.key ? await ask('check', saved.key) : await ask('restore');
    if (r.ok && r.payload.exp <= nowSec()) {
      // The server still counts it, but its end date has passed by this PC's clock.
      return { state: 'failed', code: 'expired' };
    }
    if (r.ok) {
      write({ key: saved.key, license: r.license, lastRun: nowSec() });
      return okState(r.payload, { renewed: true });
    }
    if (FINAL.has(r.code)) write({ key: saved.key, license: null, lastRun: nowSec() });
    return { state: 'failed', code: r.code };
  }

  /**
   * No saved key or license on this PC: asks the server for the license of a key already locked to this PC.
   * 'ok' when there is an active one; otherwise needs_key with why (cancelled, expired, network) or none.
   */
  async function restore() {
    if (!enabled) return { state: 'off' };
    const saved = read();
    const r = await ask('restore');
    if (r.ok && r.payload.exp > nowSec()) {
      write({ key: saved && saved.key, license: r.license, lastRun: nowSec() });
      return okState(r.payload, { restored: true });
    }
    if (r.ok) return needsKey('expired');
    if (r.code === 'not_found') return needsKey(null);
    return needsKey(r.code);
  }

  /** What the app should do at start: 'off' or 'ok' -> open; 'needs_key' -> ask for a key. */
  async function status() {
    if (!enabled) return { state: 'off' };
    const saved = read();
    if (!saved || (!saved.key && !saved.license)) return restore();
    const now = nowSec();
    const p = saved.license ? check(saved.license) : null;

    if (!p) {
      // No valid license on this PC (or it was cancelled at the last renewal): ask the server once.
      const r = await renew(saved);
      if (r.state === 'ok') return r;
      return needsKey(saved.license && !FINAL.has(r.code) ? 'invalid' : r.code);
    }

    const clockBack = saved.lastRun && now < saved.lastRun - CLOCK_SLACK;
    if (now >= p.exp || now >= p.off || clockBack) {
      const r = await renew(saved);
      if (r.state === 'ok') return r;
      if (FINAL.has(r.code)) return needsKey(r.code);
      return needsKey(now >= p.exp ? 'expired' : clockBack ? 'clock' : 'offline');
    }

    write({ key: saved.key, license: saved.license, lastRun: Math.max(now, saved.lastRun || 0) });
    return okState(p, { renewDue: now - p.iat >= REFRESH_AFTER });
  }

  /**
   * Quick check without internet while the app is open: false once the key's end has passed by this
   * PC's clock, or once a renewal was refused (cancelled, for example) and the saved license removed.
   */
  function stillValid() {
    if (!enabled) return true;
    const saved = read();
    const p = saved && saved.license ? check(saved.license) : null;
    return Boolean(p) && nowSec() < p.exp;
  }

  /** Renewal in the background while the app runs. Never throws; returns what happened. */
  async function renewInBackground() {
    if (!enabled) return { state: 'off' };
    const saved = read();
    if (!saved || (!saved.key && !saved.license)) return { state: 'none' };
    try {
      return await renew(saved);
    } catch {
      return { state: 'failed', code: 'network' };
    }
  }

  /** Activates a key typed by the person. */
  async function activate(typedKey) {
    if (!enabled) return { ok: true, state: 'off' };
    const key = String(typedKey || '').trim().toUpperCase();
    if (!key || key.length > 60) return { ok: false, code: 'bad_key', message: MESSAGES.bad_key };
    const r = await ask('activate', key);
    if (!r.ok) return { ok: false, code: r.code, message: MESSAGES[r.code] || MESSAGES.server };
    write({ key, license: r.license, lastRun: nowSec() });
    return { ok: true, ...okState(r.payload) };
  }

  /** For an "About / License" line in the app. */
  function info() {
    if (!enabled) return { state: 'off' };
    const saved = read();
    const p = saved && saved.license ? check(saved.license) : null;
    if (!p) return { state: 'none' };
    // keySaved: false after a restore, until the key is typed (Bank Receipt Check asks for it to set up sign-in again).
    return { state: 'ok', holder: p.holder, hint: p.hint, expiresAt: new Date(p.exp * 1000).toISOString(), checkedAt: new Date(p.iat * 1000).toISOString(), keySaved: Boolean(saved.key) };
  }

  /**
   * True when the typed key is the one locked to this computer (dashes, spaces and case don't matter).
   * Compared with the saved key; when only a restored license is saved, checked once online and then kept.
   * Bank Receipt Check uses it to reset a forgotten sign-in password and to set sign-in up again.
   */
  async function keyMatches(typedKey) {
    if (!enabled) return false;
    const saved = read();
    if (!saved || !saved.license || !check(saved.license)) return false;
    const flat = (k) => String(k || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
    const b = flat(typedKey);
    if (!b || b.length > 60) return false;
    if (saved.key) {
      const a = Buffer.from(flat(saved.key));
      return a.length === b.length && crypto.timingSafeEqual(a, Buffer.from(b));
    }
    const typed = String(typedKey).trim().toUpperCase();
    const r = await ask('check', typed);
    if (!r.ok) return false;
    write({ key: typed, license: r.license, lastRun: nowSec() });
    return true;
  }

  /**
   * Bank Receipt Check: sign-in has been set up on this PC. Kept beside the license so that deleting the people
   * file alone can't bring back the first-time setup without the key. Only written when a license file exists.
   */
  function markSignInSetUp() {
    if (!enabled) return;
    const saved = read();
    if (!saved || readRaw().signInSetUp === true) return;
    write({ key: saved.key, license: saved.license, lastRun: saved.lastRun, signInSetUp: true });
  }
  const signInSetUpBefore = () => enabled && readRaw().signInSetUp === true;

  /** An extra value kept beside the license; only when licensing is on and a license file exists. */
  function getExtra(name) {
    if (!enabled) return undefined;
    const raw = readRaw();
    return raw.extra && typeof raw.extra === 'object' ? raw.extra[name] : undefined;
  }
  function setExtra(name, value) {
    if (!enabled) return false;
    const raw = readRaw();
    if (raw.v !== 1) return false;
    raw.extra = { ...(raw.extra && typeof raw.extra === 'object' ? raw.extra : {}), [name]: value };
    fs.mkdirSync(path.dirname(opts.file), { recursive: true });
    const tmp = `${opts.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(raw, null, 2));
    fs.renameSync(tmp, opts.file);
    return true;
  }

  return { enabled, status, restore, activate, renewInBackground, stillValid, info, keyMatches, markSignInSetUp, signInSetUpBefore, getExtra, setExtra, deviceHash: dev };
}

module.exports = { createLicenseClient, verifyToken, deviceHash, readMachineId, MESSAGES };
