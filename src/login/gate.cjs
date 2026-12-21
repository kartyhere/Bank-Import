'use strict';
// The sign-in window (0.19.0). Shown after the license key, before the main window:
//
//   const name = await signIn({ appName, store, keyMatches, canReset });
//   if (!name) return app.quit();
//
// On a new computer (nobody in the user store) it asks the first person for a user name and password; otherwise
// it asks for them. "Forgot password?" sets a new password with this computer's license key.

const path = require('node:path');
const os = require('node:os');
const { app, BrowserWindow, ipcMain } = require('electron');

const PAGE = path.join(__dirname, 'login.html');

// A request counts only from the sign-in window's own page (same check as the license window).
function fromOurPage(event, win) {
  try {
    if (win.isDestroyed() || event.sender !== win.webContents) return false;
    const frame = event.senderFrame;
    return Boolean(frame) && frame === win.webContents.mainFrame && frame.url.startsWith('file:');
  } catch {
    return false;
  }
}

const text = (v, max) => String(v ?? '').slice(0, max);

/**
 * Shows the sign-in window. Resolves the signed-in user name, or null when the window is closed.
 * opts: { appName, store, keyMatches(key) -> Promise<bool> (may ask the key server once), canReset() -> bool, setupNeedsKey() -> bool, notice?, icon? }
 */
function signIn(opts) {
  return new Promise((resolve) => {
    let done = false;
    const win = new BrowserWindow({
      width: 480,
      height: 700,
      useContentSize: true,
      resizable: false,
      maximizable: false,
      minimizable: true,
      fullscreenable: false,
      autoHideMenuBar: true,
      title: `${opts.appName}: sign in`,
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

    const finish = (name) => {
      done = true;
      cleanup();
      // Resolve first so the app opens its main window, then close this one (closing first would leave no window).
      resolve(name);
      setTimeout(() => { if (!win.isDestroyed()) win.destroy(); }, 300);
    };
    const handlers = {
      'login:info': () => ({
        appName: opts.appName,
        computer: os.hostname(),
        mode: opts.store.count() ? 'signin' : 'setup',
        lastName: opts.store.lastName(),
        canReset: Boolean(opts.canReset && opts.canReset()),
        setupNeedsKey: !opts.store.count() && Boolean(opts.setupNeedsKey && opts.setupNeedsKey()),
        notice: opts.notice || null,
      }),
      'login:setup': async (_e, name, password, repeat, key) => {
        // Setting up again (the people file was deleted or damaged) needs this computer's license key, so removing
        // a file can't skip the sign-in. Not on a new computer where the key was typed just now.
        if (opts.setupNeedsKey && opts.setupNeedsKey() && !(await opts.keyMatches(text(key, 60)))) {
          return { ok: false, message: "Enter the license key activated on this computer. It isn't the one typed." };
        }
        try {
          const who = await opts.store.setUp(text(name, 60), text(password, 80), text(repeat, 80));
          finish(who);
          return { ok: true, name: who };
        } catch (err) {
          return { ok: false, message: err.message };
        }
      },
      'login:signin': async (_e, name, password) => {
        const r = await opts.store.signIn(text(name, 60), text(password, 80));
        if (r.ok) finish(r.name);
        return r;
      },
      'login:reset': async (_e, key, name, password, repeat) => {
        if (!(opts.canReset && opts.canReset())) return { ok: false, message: 'A password can only be reset with the license key when this computer has one.' };
        if (!(await opts.keyMatches(text(key, 60)))) return { ok: false, message: "That isn't the license key activated on this computer." };
        try {
          const who = await opts.store.setPassword(text(name, 60), text(password, 80), text(repeat, 80));
          return { ok: true, name: who };
        } catch (err) {
          return { ok: false, message: err.message };
        }
      },
      'login:quit': () => { win.close(); },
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
        resolve(null);
      }
    });
    win.once('ready-to-show', () => win.show());
    win.loadFile(PAGE);
  });
}

module.exports = { signIn };
