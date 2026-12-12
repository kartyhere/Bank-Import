'use strict';
// The license check must stay off until the key server is live, so releases never lock anyone out.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { createLicenseClient, verifyToken } = require('../src/license/client.cjs');
const config = require('../src/license/config.json');

test('license config: empty (off) or complete', () => {
  const on = Boolean(config.server) || Boolean(config.publicKey);
  if (on) {
    assert.match(config.server, /^https:\/\/[a-z0-9]+\.supabase\.co\/functions\/v1\/license$/);
    assert.equal(Buffer.from(config.publicKey, 'base64').length, 32);
  }
});

test('with an empty config the app opens with no key and no network', async () => {
  let calls = 0;
  const c = createLicenseClient({
    appId: 'bank-receipt-check', config: { server: '', publicKey: '' },
    file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'brc-lic-')), 'license.json'),
    deviceId: () => 'test', fetch: async () => { calls++; throw new Error('no'); },
  });
  assert.deepEqual(await c.status(), { state: 'off' });
  assert.equal(calls, 0);
});

test('a license signed by anyone else is refused', () => {
  const crypto = require('node:crypto');
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const other = crypto.generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x;
  const body = Buffer.from(JSON.stringify({ v: 1, typ: 'license', app: 'bank-receipt-check' })).toString('base64url');
  const sig = crypto.sign(null, Buffer.from(body), privateKey).toString('base64url');
  assert.equal(verifyToken(`${body}.${sig}`, Buffer.from(other, 'base64url').toString('base64')), null);
});
