import { HPKE_P256_PUBLIC_KEY_BYTES, sha256 } from '../crypto.js';
import { ByokCoreError } from '../errors.js';
import { importP256PublicKey } from '../hpke.js';

export type { ClientKeyStore } from './key-store.js';

/**
 * ADR-0079 phone identity is SHA-256 of the validated signing public key
 * in uncompressed SEC1 form. The result is the full 32-byte digest.
 */
export async function derivePhoneIdBytes(phoneSigningPublicKey: Uint8Array): Promise<Uint8Array> {
  if (!(phoneSigningPublicKey instanceof Uint8Array) || phoneSigningPublicKey.byteLength !== HPKE_P256_PUBLIC_KEY_BYTES) {
    throw new ByokCoreError('sealed_secret_invalid', 'Expected a 65-byte P-256 signing public key');
  }
  // WebCrypto import is asynchronous. Hash the same bytes that passed validation.
  const point = new Uint8Array(phoneSigningPublicKey);
  await importP256PublicKey(point);
  return sha256(point);
}
