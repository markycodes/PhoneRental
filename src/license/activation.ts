import nacl from 'tweetnacl';

export const ACTIVATION_PUBLIC_KEY_HEX =
  '64afd53c27f2edc54de63b81402ea59cd1e0dc0771c5a08ca7c1d846bb82e9f4';
const ACTIVATION_CONTEXT = 'loop-rental-kiosk-activation-v1:';

export function verifyActivationCode(
  deviceId: string,
  code: string,
  publicKeyHex = ACTIVATION_PUBLIC_KEY_HEX,
): boolean {
  if (
    !/^[A-Za-z0-9._:-]{8,128}$/.test(deviceId) ||
    publicKeyHex.length !== 64 ||
    !/^[0-9a-f]{64}$/i.test(publicKeyHex)
  ) {
    return false;
  }

  try {
    const normalizedCode = code.replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(normalizedCode)) return false;
    const paddedCode = normalizedCode + '='.repeat((4 - normalizedCode.length % 4) % 4);
    const signatureBinary = globalThis.atob(paddedCode);
    if (signatureBinary.length !== nacl.sign.signatureLength) return false;
    const signature = Uint8Array.from(signatureBinary, (character) => character.charCodeAt(0));
    const publicKey = Uint8Array.from(
      publicKeyHex.match(/.{2}/g) ?? [],
      (byte) => Number.parseInt(byte, 16),
    );
    const message = Uint8Array.from(
      `${ACTIVATION_CONTEXT}${deviceId}`,
      (character) => character.charCodeAt(0),
    );
    return nacl.sign.detached.verify(message, signature, publicKey);
  } catch {
    return false;
  }
}
