'use strict';
// Electron side of the license check. One call before the app opens its main window:
//
//   const { ensureLicensed } = require('./license/gate.cjs');
//   app.whenReady().then(async () => {
//     if (!(await ensureLicensed({ appId: 'bank-receipt-check', appName: 'Bank Receipt Check' }))) return app.quit();
//     createWindow();
//   });
//
// With an empty license/config.json this returns true at once and nothing else happens.

const path = require('node:path');
const os = require('node:os');
const { app, BrowserWindow, ipcMain, safeStorage } = require('electron');
const { createLicenseClient } = require('./client.cjs');

const PAGE = path.join(__dirname, 'license.html');

function loadConfig() {
  try {
    const cfg = require('./config.json');
    return { server: String(cfg.server || ''), publicKey: String(cfg.publicKey || '') };
  } catch {
    return { server: '', publicKey: '' };
  }
}

function protector() {
  try {
    if (!safeStorage.isEncryptionAvailable()) return null;
    return {
      encrypt: (text) => safeStorage.encryptString(text).toString('base64'),
      decrypt: (b64) => safeStorage.decryptString(Buffer.from(b64, 'base64')),
    };
  } catch {
    return null;
  }
}

let client = null;
// A key was typed and activated in the key window since the app started.
let typedThisRun = false;

function getClient(opts) {
  if (client) return client;
  // A test can stand in a fake PC id, but never in the packaged app.
  const testId = !app.isPackaged && process.env.LICENSE_TEST_DEVICE_ID;
  const testServer = !app.isPackaged && process.env.LICENSE_TEST_SERVER;
  // An app's own window tests can switch the check off, but never in the packaged app.
  const config = !app.isPackaged && process.env.LICENSE_TEST_OFF ? { server: '', publicKey: '' } : loadConfig();
  if (testServer) {
    config.server = testServer;
    config.publicKey = process.env.LICENSE_TEST_PUBLIC_KEY || config.publicKey;
  }
  client = createLicenseClient({
    appId: opts.appId,
    appVersion: app.getVersion(),
    config,
    file: path.join(app.getPath('userData'), 'license.json'),
    deviceId: testId ? () => `test:${testId}` : undefined,
    deviceName: () => os.hostname(),
    protect: protector(),
  });
  return client;
}

// A request counts only when it comes from the key window's own page: the same window object, its
// main frame, a file: page. The window can't navigate anywhere else (will-navigate is blocked).
// Address text is not compared: on Windows a portable .exe runs from the temp folder, whose address
// can be written differently (letter case, escaping, short names) from one built here.
function fromOurPage(event, win) {
  try {
    if (win.isDestroyed() || event.sender !== win.webContents) return false;
    const frame = event.senderFrame;
    return Boolean(frame) && frame === win.webContents.mainFrame && frame.url.startsWith('file:');
  } catch {
    return false;
  }
}

/** Shows the key window. Resolves true once a key is activated, false if the window is closed. */
function askForKey(lic, opts, first) {
  return new Promise((resolve) => {
    let done = false;
    const win = new BrowserWindow({
      width: 520,
      height: 600,
      resizable: false,
      maximizable: false,
      minimizable: true,
      fullscreenable: false,
      autoHideMenuBar: true,
      title: `${opts.appName}: license key`,
      icon: opts.icon,
      show: false,
      backgroundColor: '#121316',
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        devTools: !app.isPackaged,
      },
    });
    win.setMenu(null);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());

    // After a good key: a moment to read "Activated", then the app goes on.
    const finish = () => {
      setTimeout(() => {
        done = true;
        cleanup();
        // Resolve first so the app opens its main window, then close this one: closing it first
        // would leave no window open, and most apps quit then.
        resolve(true);
        setTimeout(() => { if (!win.isDestroyed()) win.destroy(); }, 400);
      }, 1400);
    };
    const handlers = {
      'license:info': () => ({
        appName: opts.appName,
        computer: os.hostname(),
        message: first.message || null,
        contact: opts.contact || null,
      }),
      'license:activate': async (_e, key) => {
        const r = await lic.activate(key);
        if (r.ok) { typedThisRun = true; finish(); }
        return r;
      },
      // Check again: asks the server whether a key is already active on this PC (no key typed).
      'license:restore': async () => {
        const r = await lic.restore();
        if (r.state === 'ok' || r.state === 'off') {
          finish();
          return { ok: true, holder: r.holder, expiresAt: r.expiresAt, restored: true };
        }
        return { ok: false, message: r.message || "No license key is active on this computer yet. Enter the key you were given." };
      },

      'license:quit': () => {
        win.close();
      },
      'license:copy-device': () => {
        const { clipboard } = require('electron');
        clipboard.writeText(`${os.hostname()} ${lic.deviceHash().slice(0, 12)}`);
        return true;
      },
    };
    for (const [ch, fn] of Object.entries(handlers)) {
      ipcMain.handle(ch, (event, ...args) => {
        if (!fromOurPage(event, win)) throw new Error('refused');
        return fn(event, ...args);
      });
    }
    function cleanup() {
      for (const ch of Object.keys(handlers)) ipcMain.removeHandler(ch);
    }
    win.on('closed', () => {
      if (!done) {
        cleanup();
        resolve(false);
      }
    });
    win.once('ready-to-show', () => win.show());
    win.loadFile(PAGE);
  });
}

const WATCH_MS = 60 * 1000;

/**
 * While the app is open, checks once a minute (no internet needed) that the key hasn't ended or been
 * refused at a renewal. When it has, it checks online once, and if that doesn't help, it hides the
 * app's windows and shows the key window: a new key brings them back, closing it quits the app.
 */
function watchWhileOpen(lic, opts) {
  let busy = false;
  const look = async () => {
    if (busy || lic.stillValid()) return;
    busy = true;
    try {
      const st = await lic.status();
      if (st.state === 'ok' || st.state === 'off') return;
      const shown = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.isVisible());
      for (const w of shown) w.hide();
      if (await askForKey(lic, opts, st)) {
        for (const w of shown) if (!w.isDestroyed()) w.show();
      } else {
        clearInterval(timer);
        app.quit();
      }
    } catch {
      /* try again next minute */
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(look, WATCH_MS);
  timer.unref();
  return look;
}

/**
 * Call once at start, before the main window. Returns true when the app may open.
 * opts: { appId, appName, icon?, contact? }
 */
async function ensureLicensed(opts) {
  const lic = getClient(opts);
  if (!lic.enabled) return true;
  const first = await lic.status();
  if (first.state === 'off') return true;
  if (first.state === 'ok') {
    // While the app stays open for days, renew once a day.
    setInterval(() => { lic.renewInBackground(); }, 24 * 3600 * 1000).unref();
    const look = watchWhileOpen(lic, opts);
    // Every start checks online at once (21 Dec 2026) whether the key is still active, without making the
    // app wait: offline, it opens as before. A cancelled or ended key brings the key window up straight away.
    if (!first.renewed && !first.restored) {
      setTimeout(async () => {
        const r = await lic.renewInBackground();
        if (r.state === 'failed' && !lic.stillValid()) look();
      }, 1000);
    }
    return true;
  }
  const ok = await askForKey(lic, opts, first);
  if (ok) {
    setInterval(() => { lic.renewInBackground(); }, 24 * 3600 * 1000).unref();
    watchWhileOpen(lic, opts);
  }
  return ok;
}

/** For an About or Settings line: { state: 'off' | 'none' | 'ok', holder, expiresAt, hint }. */
function licenseInfo(opts) {
  return getClient(opts).info();
}

/** True when the typed key is this computer's key (Bank Receipt Check: sign-in reset and setting up again). */
function licenseKeyMatches(opts, typedKey) {
  return getClient(opts).keyMatches(typedKey);
}

/** Sign-in support for Bank Receipt Check: was a key typed this run, and has sign-in been set up on this PC. */
const licenseKeyTypedThisRun = () => typedThisRun;
function licenseSignInSetUp(opts, mark) {
  const lic = getClient(opts);
  if (mark) lic.markSignInSetUp();
  return lic.signInSetUpBefore();
}

/** A value kept beside this PC's license (Bank Receipt Check: a copy of the people who can sign in). */
function licenseExtra(opts, name, value) {
  const lic = getClient(opts);
  if (value === undefined) return lic.getExtra(name);
  return lic.setExtra(name, value);
}

module.exports = { ensureLicensed, licenseInfo, licenseKeyMatches, licenseKeyTypedThisRun, licenseSignInSetUp, licenseExtra };
