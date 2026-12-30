import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { verifyActivationCode } from '../src/license/activation.ts';

test('issues a signature accepted only for the matching device', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicKeyHex = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
  const deviceId = 'device-12345678';
  const tempDirectory = mkdtempSync(join(tmpdir(), 'loop-rental-license-'));
  const keyPath = join(tempDirectory, 'activation-private.pem');
  writeFileSync(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  try {
    const result = spawnSync(
      process.execPath,
      ['tools/activation-code.mjs', 'issue', deviceId],
      {
        cwd: process.cwd(),
        env: { ...process.env, LOOP_RENTAL_ACTIVATION_KEY: keyPath },
        encoding: 'utf8',
      },
    );
    assert.equal(result.status, 0, result.stderr);
    const code = result.stdout.match(/Activation code: ([A-Za-z0-9_-]+)/)?.[1];

    assert.ok(code);
    assert.equal(verifyActivationCode(deviceId, code, publicKeyHex), true);
    assert.equal(verifyActivationCode(deviceId, ` ${code}\n`, publicKeyHex), true);
    assert.equal(verifyActivationCode('device-87654321', code, publicKeyHex), false);
  } finally {
    rmSync(tempDirectory, { recursive: true, force: true });
  }
});

test('rejects another device, a modified signature, and malformed inputs', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicKeyBytes = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
  const publicKeyHex = publicKeyBytes.toString('hex');
  const deviceId = 'device-12345678';
  const signature = sign(
    null,
    Buffer.from(`loop-rental-kiosk-activation-v1:${deviceId}`),
    privateKey,
  );
  const code = signature.toString('base64url');
  const changed = Buffer.from(signature);
  changed[0] ^= 1;

  assert.equal(verifyActivationCode(deviceId, changed.toString('base64url'), publicKeyHex), false);
  assert.equal(verifyActivationCode(deviceId, 'not an activation code', publicKeyHex), false);
  assert.equal(verifyActivationCode('short', code, publicKeyHex), false);
  assert.equal(verifyActivationCode(deviceId, code, publicKeyHex.slice(2)), false);
});
