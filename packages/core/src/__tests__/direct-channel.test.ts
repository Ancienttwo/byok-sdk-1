import { describe, it } from 'vitest';

import { derivePhoneIdBytes } from '@byok-sdk/core/direct-channel';
import { checkClientKeyStoreVectors, checkPhoneIdentityVectors } from './support/direct-channel-vectors';

describe('direct-channel vectors', () => {
  it('derives the phone identity only for a canonical P-256 point', async () => {
    await checkPhoneIdentityVectors(derivePhoneIdBytes);
  });

  it('runs the opaque blob contract with an isolated store', async () => {
    const blobs = new Map<string, Uint8Array>();
    await checkClientKeyStoreVectors({
      async get(key) { return blobs.get(key) ?? null; },
      async set(key, value) { blobs.set(key, value); },
      async delete(key) { return blobs.delete(key); },
    });
  });
});
