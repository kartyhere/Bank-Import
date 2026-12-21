'use strict';
// Who may open Bank Receipt Check on this computer (0.19.0). No Electron in this file, so it is tested in Node.
//
// - The people are kept on this computer only, in <userData>/users.json. Passwords are never saved: only a salted
//   scrypt hash of each.
// - A new computer has nobody: the first person to open the app (after the license key) sets a user name and
//   password. After that, every start asks for a user name and password.
// - A password needs 4 characters or more, of at least two kinds: letters, numbers, other characters ("ab12").
//   It is only meant to keep people who shouldn't use the app out of it, not to be strong.
// - Anyone signed in can add people, change a password or remove someone in Settings > People. The last person
//   can't be removed. A forgotten password can be reset with this computer's license key on the sign-in window.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_USERS = 50;
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const HASH_LEN = 32;
// After this many wrong passwords in a row, the sign-in waits before it tries again.
const FREE_TRIES = 5;
const WAIT_MS = 30 * 1000;

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]*$/;

const cleanName = (name) => String(name ?? '').replace(/\s+/g, ' ').trim();
const nameKey = (name) => cleanName(name).toUpperCase();

/** null when the user name is fine, else one plain sentence saying what to change. */
function nameProblem(name) {
  const n = cleanName(name);
  if (!n) return 'Type a user name.';
  if (n.length < 2) return 'Use at least 2 characters for the user name.';
  if (n.length > 30) return 'Keep the user name to 30 characters.';
  if (!NAME_RE.test(n)) return 'Use letters, numbers, spaces, dots, dashes or underscores in the user name.';
  return null;
}

/** null when the password is fine, else one plain sentence saying what to change. */
function passwordProblem(password) {
  const p = String(password ?? '');
  if (!p) return 'Type a password.';
  if (p.length > 64) return 'Keep the password to 64 characters.';
  const kinds = [/[A-Za-z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(p)).length;
  if (p.length < 4 || kinds < 2) return 'Use at least 4 characters with letters and a number or symbol, like ab12.';
  return null;
}

// Worked out off the main thread (crypto.scrypt), so the sign-in window never stutters while it checks.
function hashOf(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(password), Buffer.from(salt, 'base64'), HASH_LEN, SCRYPT, (err, key) => (err ? reject(err) : resolve(key.toString('base64'))));
  });
}

function sameHash(a, b) {
  const x = Buffer.from(String(a), 'base64');
  const y = Buffer.from(String(b), 'base64');
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

/**
 * The people of one computer.
 * opts: { file, now? () => ms }
 */
function createUserStore(opts) {
  const now = opts.now || (() => Date.now());
  // Wrong tries are counted while the app is open; closing and opening it again also takes time.
  let wrong = 0;
  let waitUntil = 0;

  function read() {
    try {
      const data = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
      const users = Array.isArray(data.users) ? data.users.filter((u) => u && typeof u.name === 'string' && typeof u.salt === 'string' && typeof u.hash === 'string') : [];
      return { users, last: typeof data.last === 'string' ? data.last : '' };
    } catch {
      return { users: [], last: '' };
    }
  }
  function write(state) {
    fs.mkdirSync(path.dirname(opts.file), { recursive: true });
    const tmp = `${opts.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, users: state.users, last: state.last || '' }, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, opts.file);
  }
  const find = (state, name) => state.users.find((u) => nameKey(u.name) === nameKey(name));
  async function entry(name, password) {
    const salt = crypto.randomBytes(16).toString('base64');
    return { name: cleanName(name), salt, hash: await hashOf(password, salt), changedAt: new Date(now()).toISOString() };
  }
  function checkNew(name, password, repeat) {
    const bad = nameProblem(name) || passwordProblem(password);
    if (bad) throw new Error(bad);
    if (repeat !== undefined && String(repeat) !== String(password)) throw new Error('The two passwords are not the same.');
  }

  return {
    /** How many people may open the app here. 0 means a new computer. */
    count: () => read().users.length,
    /** The user name used last, to fill in the box (not a secret). */
    lastName: () => {
      const s = read();
      const u = find(s, s.last);
      return u ? u.name : '';
    },
    /** For Settings: names and when each password was set; never a hash. */
    list: () => read().users.map((u) => ({ name: u.name, changedAt: u.changedAt || '' })),

    /** The first person on a new computer. Refused once anybody exists. */
    async setUp(name, password, repeat) {
      if (read().users.length) throw new Error('Sign-in is already set up on this computer. Sign in instead.');
      checkNew(name, password, repeat);
      const u = await entry(name, password);
      if (read().users.length) throw new Error('Sign-in is already set up on this computer. Sign in instead.');
      write({ users: [u], last: u.name });
      return u.name;
    },

    /** Checks a user name and password. Returns { ok, name } or { ok: false, message, waitSeconds? }. */
    async signIn(name, password) {
      const t = now();
      if (t < waitUntil) {
        const waitSeconds = Math.ceil((waitUntil - t) / 1000);
        return { ok: false, waitSeconds, message: `Too many wrong tries. Wait ${waitSeconds} seconds and try again.` };
      }
      const s = read();
      const u = find(s, name);
      // A hash is worked out even for an unknown name, so both answers take the same time.
      const good = u ? sameHash(await hashOf(password, u.salt), u.hash) : (await hashOf(password, crypto.randomBytes(16).toString('base64')), false);
      if (!good || !String(password ?? '')) {
        wrong += 1;
        if (wrong >= FREE_TRIES) {
          wrong = 0;
          waitUntil = t + WAIT_MS;
          return { ok: false, waitSeconds: WAIT_MS / 1000, message: `That user name and password don't match. Wait ${WAIT_MS / 1000} seconds and try again.` };
        }
        return { ok: false, message: "That user name and password don't match. Try again." };
      }
      wrong = 0;
      write({ users: read().users, last: u.name });
      return { ok: true, name: u.name };
    },

    async add(name, password, repeat) {
      checkNew(name, password, repeat);
      const u = await entry(name, password);
      const s = read();
      if (find(s, name)) throw new Error(`There is already someone called "${cleanName(name)}".`);
      if (s.users.length >= MAX_USERS) throw new Error(`The app keeps at most ${MAX_USERS} people.`);
      write({ users: [...s.users, u], last: s.last });
      return u.name;
    },

    /** A new password for someone already here (Settings, or the reset with the license key). */
    async setPassword(name, password, repeat) {
      if (!find(read(), name)) throw new Error(`Nobody called "${cleanName(name)}" can sign in on this computer.`);
      const bad = passwordProblem(password);
      if (bad) throw new Error(bad);
      if (repeat !== undefined && String(repeat) !== String(password)) throw new Error('The two passwords are not the same.');
      const s = read();
      const u = find(s, name);
      if (!u) throw new Error(`Nobody called "${cleanName(name)}" can sign in on this computer.`);
      const fresh = await entry(u.name, password);
      const s2 = read();
      write({ users: s2.users.map((x) => (nameKey(x.name) === nameKey(u.name) ? fresh : x)), last: s2.last });
      wrong = 0;
      waitUntil = 0;
      return u.name;
    },

    remove(name, signedIn) {
      const s = read();
      const u = find(s, name);
      if (!u) throw new Error(`Nobody called "${cleanName(name)}" can sign in on this computer.`);
      if (signedIn && nameKey(signedIn) === nameKey(u.name)) throw new Error("You can't remove yourself while signed in. Ask someone else to remove you.");
      if (s.users.length <= 1) throw new Error('Keep at least one person who can sign in.');
      write({ users: s.users.filter((x) => x !== u), last: nameKey(s.last) === nameKey(u.name) ? '' : s.last });
      return u.name;
    },
  };
}

module.exports = { createUserStore, nameProblem, passwordProblem, cleanName, FREE_TRIES, WAIT_MS };
