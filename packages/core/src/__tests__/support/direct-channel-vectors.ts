import type { ClientKeyStore, derivePhoneIdBytes } from '../../direct-channel/index.js';
import vectors from '../golden/direct-channel-v1.json';

function bytes(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g)!, pair => Number.parseInt(pair, 16));
}

function assertBytes(actual: Uint8Array | null, expectedHex: string): void {
  if (actual === null || [...actual].map(byte => byte.toString(16).padStart(2, '0')).join('') !== expectedHex) {
    throw new Error(`Expected vector bytes ${expectedHex}`);
  }
}

/** Uses the NIST P-256 generator and its independently computed SHA-256 digest. */
export async function checkPhoneIdentityVectors(derive: typeof derivePhoneIdBytes): Promise<void> {
  const { publicKeyHex, phoneIdHex, rejectedPublicKeys } = vectors.phoneIdentity;
  const point = bytes(publicKeyHex);
  const pending = derive(point);
  point.fill(0);
  assertBytes(await pending, phoneIdHex);

  for (const { description, hex } of rejectedPublicKeys) {
    try {
      await derive(bytes(hex));
    } catch (error) {
      if ((error as { code?: string }).code === 'sealed_secret_invalid') continue;
      throw error;
    }
    throw new Error(`Accepted invalid public key: ${description}`);
  }
}

/** Exercises a native or in-memory adapter in an isolated test container. */
export async function checkClientKeyStoreVectors(store: ClientKeyStore): Promise<void> {
  const { key, initialHex, replacementHex } = vectors.clientKeyStore;
  if (await store.get(key) !== null) throw new Error('Storage vector requires an unused test key');
  await store.set(key, bytes(initialHex));
  assertBytes(await store.get(key), initialHex);
  await store.set(key, bytes(replacementHex));
  assertBytes(await store.get(key), replacementHex);
  if (await store.delete(key) !== true) throw new Error('Expected to delete the stored blob');
  if (await store.get(key) !== null) throw new Error('Expected the deleted blob to be absent');
  if (await store.delete(key) !== false) throw new Error('Expected deletion of an absent key to return false');
}
