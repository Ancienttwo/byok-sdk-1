/** Device-owned opaque blob storage for direct-channel client keys. */
export interface ClientKeyStore {
  /** Resolves to null when the key is absent. */
  get(key: string): Promise<Uint8Array | null>;
  /** Replaces any previous blob at this key. */
  set(key: string, value: Uint8Array): Promise<void>;
  /** Resolves to true when an entry was removed, or false when it was absent. */
  delete(key: string): Promise<boolean>;
}
