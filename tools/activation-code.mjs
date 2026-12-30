import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const context = 'loop-rental-kiosk-activation-v1:';
const defaultKeyPath = join(
  process.env.LOCALAPPDATA || join(homedir(), '.local', 'share'),
  'LoopRentalKiosk',
  'activation-private.pem',
);

function usage() {
  console.log(
    'Usage:\n' +
    '  node tools/activation-code.mjs keygen\n' +
    '  node tools/activation-code.mjs issue <device-id>\n' +
    'Set LOOP_RENTAL_ACTIVATION_KEY to use a different private-key file.',
  );
}

function keygen() {
  mkdirSync(join(defaultKeyPath, '..'), { recursive: true });
  try {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    writeFileSync(defaultKeyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), {
      flag: 'wx',
      mode: 0o600,
    });
    const account = `${process.env.USERDOMAIN || ''}\\${process.env.USERNAME || ''}`.replace(/^\\|\\$/, '');
    if (process.platform === 'win32' && account !== '\\') {
      const acl = spawnSync('icacls.exe', [
        defaultKeyPath,
        '/inheritance:r',
        '/grant:r',
        `${account}:(F)`,
        'NT AUTHORITY\\SYSTEM:(F)',
      ], { encoding: 'utf8' });
      if (acl.status !== 0) {
        throw new Error(`Could not restrict private-key file permissions: ${acl.stderr || acl.stdout}`);
      }
    }
    const publicKeyDer = publicKey.export({ type: 'spki', format: 'der' });
    console.log(`Owner public key (copy into src/license/activation.ts): ${publicKeyDer.subarray(-32).toString('hex')}`);
    console.log(`Private key saved with restricted access: ${defaultKeyPath}`);
    console.log('Back up the private key securely. Never commit it or include it in an APK.');
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new Error(`Refusing to overwrite the existing private key: ${defaultKeyPath}`);
    }
    throw error;
  }
}

function issue(deviceId) {
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(deviceId)) {
    throw new Error('Device ID must contain 8–128 letters, digits, dots, underscores, colons, or hyphens.');
  }
  const keyPath = process.env.LOOP_RENTAL_ACTIVATION_KEY || defaultKeyPath;
  const privateKey = readFileSync(keyPath, 'utf8');
  const activationCode = sign(null, Buffer.from(`${context}${deviceId}`, 'utf8'), privateKey)
    .toString('base64url');
  console.log(`Activation code: ${activationCode}`);
  console.log(`This code permanently activates only device ID: ${deviceId}`);
}

const [command, ...arguments_] = process.argv.slice(2);
if (command === 'keygen' && arguments_.length === 0) {
  keygen();
} else if (command === 'issue' && arguments_.length === 1) {
  issue(arguments_[0]);
} else {
  usage();
  process.exitCode = 64;
}
