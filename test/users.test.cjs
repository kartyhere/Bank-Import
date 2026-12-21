'use strict';
// Sign-in (0.19.0): people kept on this computer, passwords only as salted hashes, wrong-try wait, key reset.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { createUserStore, passwordProblem, nameProblem, FREE_TRIES, WAIT_MS } = require('../src/login/users.cjs');
const { createLicenseClient, deviceHash } = require('../src/license/client.cjs');

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'brc-users-')), 'users.json');

test('password: 4 characters or more, of any kind', () => {
  for (const ok of ['ab12', '1234', 'abcd', '!!!!', 'TEST 9', '00000000']) assert.equal(passwordProblem(ok), null, ok);
  for (const bad of ['', 'ab1', '123', 'x'.repeat(65)]) assert.notEqual(passwordProblem(bad), null, bad);
});

test('user name: 2 to 30 plain characters', () => {
  for (const ok of ['TEST USER', 'ab', 'cashier.1', 'a_b-c']) assert.equal(nameProblem(ok), null, ok);
  for (const bad of ['', 'a', ' ', '<b>', 'x'.repeat(31), '-start']) assert.notEqual(nameProblem(bad), null, bad);
});

test('a new computer has nobody; the first person sets up; then sign in is needed', async () => {
  const file = tmpFile();
  const s = createUserStore({ file });
  assert.equal(s.count(), 0);
  await assert.rejects(s.setUp('TEST USER', 'ab12', 'ab13'), /not the same/);
  await assert.rejects(s.setUp('TEST USER', 'abc', 'abc'), /at least 4 characters/);
  assert.equal(await s.setUp('  TEST   USER ', 'ab12', 'ab12'), 'TEST USER');
  assert.equal(s.count(), 1);
  await assert.rejects(s.setUp('OTHER', 'ab12', 'ab12'), /already set up/);
  // The password is never saved, only a salted hash.
  const raw = fs.readFileSync(file, 'utf8');
  assert.ok(!raw.includes('ab12'));
  assert.equal(JSON.parse(raw).users[0].hash.length, 44);
  // Case of the user name doesn't matter; the password's does.
  assert.deepEqual(await s.signIn('test user', 'ab12'), { ok: true, name: 'TEST USER' });
  assert.equal((await s.signIn('TEST USER', 'AB12')).ok, false);
  assert.equal((await s.signIn('NOBODY', 'ab12')).ok, false);
  assert.equal(s.lastName(), 'TEST USER');
  // A fresh store (the app opened again) reads the same people.
  assert.equal((await createUserStore({ file }).signIn('TEST USER', 'ab12')).ok, true);
});

test('wrong passwords: a wait after a few tries, then it works again', async () => {
  let t = 1_000_000;
  const s = createUserStore({ file: tmpFile(), now: () => t });
  await s.setUp('TEST USER', 'ab12', 'ab12');
  for (let i = 1; i < FREE_TRIES; i++) assert.equal((await s.signIn('TEST USER', 'nope1')).waitSeconds, undefined);
  assert.equal((await s.signIn('TEST USER', 'nope1')).waitSeconds, WAIT_MS / 1000);
  const r = await s.signIn('TEST USER', 'ab12');
  assert.equal(r.ok, false);
  assert.match(r.message, /Wait \d+ seconds/);
  t += WAIT_MS;
  assert.equal((await s.signIn('TEST USER', 'ab12')).ok, true);
});

test('people: add, change a password, remove (never yourself or the last one)', async () => {
  const s = createUserStore({ file: tmpFile() });
  await s.setUp('TEST USER', 'ab12', 'ab12');
  assert.equal(await s.add('SECOND', 'cd34', 'cd34'), 'SECOND');
  await assert.rejects(s.add('second', 'cd34', 'cd34'), /already someone/);
  assert.deepEqual(s.list().map((u) => u.name), ['TEST USER', 'SECOND']);
  assert.ok(!JSON.stringify(s.list()).includes('hash'));
  await s.setPassword('SECOND', 'ef56', 'ef56');
  assert.equal((await s.signIn('SECOND', 'cd34')).ok, false);
  assert.equal((await s.signIn('SECOND', 'ef56')).ok, true);
  await assert.rejects(s.setPassword('NOBODY', 'ef56', 'ef56'), /Nobody/);
  assert.throws(() => s.remove('SECOND', 'second'), /yourself/);
  assert.equal(s.remove('SECOND', 'TEST USER'), 'SECOND');
  assert.throws(() => s.remove('TEST USER'), /at least one/);
  assert.equal(s.count(), 1);
});

test('a damaged people file counts as nobody, so the first person can set up again', async () => {
  const file = tmpFile();
  fs.writeFileSync(file, '{not json');
  const s = createUserStore({ file });
  assert.equal(s.count(), 0);
  assert.equal(await s.setUp('TEST USER', 'ab12', 'ab12'), 'TEST USER');
});

test('license key reset: only the key activated on this computer matches', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const pub = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
  const now = Math.floor(Date.now() / 1000);
  const dev = deviceHash('bank-receipt-check', 'test-pc');
  const body = Buffer.from(JSON.stringify({ v: 1, typ: 'license', app: 'bank-receipt-check', dev, holder: 'TEST PARTY', exp: now + 86400, iat: now })).toString('base64url');
  const license = `${body}.${crypto.sign(null, Buffer.from(body), privateKey).toString('base64url')}`;
  const c = createLicenseClient({
    appId: 'bank-receipt-check', config: { server: 'https://example.invalid/license', publicKey: pub },
    file: tmpFile(), deviceId: () => 'test-pc',
    fetch: async () => ({ json: async () => ({ ok: true, license }) }),
  });
  assert.equal(await c.keyMatches('BRC-AAAA-BBBB-CCCC-DDDD'), false); // nothing activated yet
  assert.equal((await c.activate('brc-aaaa-bbbb-cccc-dddd')).ok, true);
  assert.equal(await c.keyMatches('BRC-AAAA-BBBB-CCCC-DDDD'), true);
  assert.equal(await c.keyMatches('brc aaaa bbbb cccc dddd'), true);
  assert.equal(await c.keyMatches('BRC-AAAA-BBBB-CCCC-DDDE'), false);
  assert.equal(await c.keyMatches(''), false);
  const off = createLicenseClient({ appId: 'bank-receipt-check', config: { server: '', publicKey: '' }, file: tmpFile(), deviceId: () => 'x' });
  assert.equal(await off.keyMatches('anything'), false);
});

test('the people come back from the copy beside the license when users.json is deleted', async () => {
  const file = tmpFile();
  let copy;
  const backup = { save: (d) => { copy = JSON.parse(JSON.stringify(d)); }, load: () => copy };
  const s = createUserStore({ file, backup });
  await s.setUp('TEST USER', '1234', '1234');
  await s.add('SECOND', '5678', '5678');
  assert.deepEqual(copy.users.map((u) => u.name), ['TEST USER', 'SECOND']);
  assert.ok(!JSON.stringify(copy).includes('1234'), 'the copy has no password');
  fs.rmSync(file);
  const again = createUserStore({ file, backup });
  assert.equal(again.count(), 2, 'not a new computer');
  assert.equal((await again.signIn('second', '5678')).ok, true);
  assert.ok(fs.existsSync(file), 'the file is written back');
  fs.writeFileSync(file, '{damaged');
  assert.equal(createUserStore({ file, backup }).count(), 2);
});
