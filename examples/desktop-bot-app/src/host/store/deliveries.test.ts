import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { HostStore } from './store.ts';

it('accepts a new adapter in the Outbox without giving any Bot permission to use it', () => {
  const store = HostStore.open(':memory:');
  try {
    const target = { artifactId: 'b/r9', format: 'text', rev: 1 };
    const attempt = store.deliveries.prepare('crm', 'tenant1/user', target)!;
    expect(store.deliveries.dispatch(attempt)).toBe(true);
    expect(store.deliveries.commit(attempt, { id: 'note', url: null })).toBe(true);
    expect(store.deliveries.get('crm', 'tenant1/user', target)).toEqual({ id: 'note', url: null, rev: 1 });
    expect(store.deliveries.get('crm', 'tenant2/user', target)).toBeUndefined();
    store.saveBot({ id: 'b', name: 'Reader', role: 'role', persona: '', model: 'pi' }, () => {});
    // @ts-expect-error A product-defined ID is outside the desktop Host's approved bindings.
    expect(() => store.setBotConnector('b', 'crm', true)).toThrow('Unsupported Bot connector');
    expect(store.botConnectors('b')).toEqual([]);
  } finally { store.close(); }
});

it('accepts only one writer for a reviewed attempt, even when both connections saw the same revision', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'delivery-'));
  const file = path.join(root, 'host.sqlite');
  const first = HostStore.open(file);
  const other = HostStore.open(file);
  try {
    const ref = ['feishu', 'a', { artifactId: 'b/r9', format: 'markdown', rev: 1 }] as const;
    const original = first.deliveries.prepare(...ref)!;
    expect(other.deliveries.prepare(...ref)).toBeUndefined();
    expect(first.deliveries.dispatch(original)).toBe(true);
    first.deliveries.uncertain(original);
    expect(other.deliveries.get(...ref)).toEqual({ state: 'uncertain', attempt: original, rev: 1 });
    const retry = first.deliveries.prepare(...ref, original)!;
    expect(other.deliveries.prepare(...ref, original)).toBeUndefined();
    expect(first.deliveries.dispatch(retry)).toBe(true);
    expect(other.deliveries.commit(original, { id: 'late', url: null })).toBe(false);
    expect(other.deliveries.release(original)).toBe(false);
    expect(first.deliveries.commit(retry, { id: 'current', url: null })).toBe(true);
    expect(other.deliveries.commit(retry, { id: 'late', url: null })).toBe(false);
    expect(other.deliveries.get(...ref)).toEqual({ id: 'current', url: null, rev: 1 });
  } finally {
    first.close();
    other.close();
    rmSync(root, { recursive: true, force: true });
  }
});
