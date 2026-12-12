import { describe, expect, test } from 'nsh/test';

import { derivePhoneIdBytes } from '../../dist/direct-channel/index.js';
import { checkPhoneIdentityVectors } from '../../src/__tests__/support/direct-channel-vectors.ts';

describe('direct-channel phone identity vectors', () => {
  test('validates P-256 points and hashes the canonical bytes under Policy::harden', async () => {
    expect(typeof (globalThis as { eval?: unknown }).eval).toBe('undefined');
    expect(Object.isFrozen(Object.prototype)).toBe(true);
    await checkPhoneIdentityVectors(derivePhoneIdBytes);
  });
});
