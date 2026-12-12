import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLI_CONNECTORS, CLI_CONNECTOR_SAVE_PENDING, type CliConnectorId, type CliSaveParams } from '../../bridge/domains/cli-connectors.ts';
import { seedReport } from '../../test/report-store.test-support.ts';
import { reportMarkdown } from '../../widgets/report-markdown.ts';
import { createReportAutoSave } from '../connectors/auto-save.ts';
import { HostStore } from '../store/store.ts';
import * as cli from './cli.ts';
import { createCliConnectorDomain, createCliConnectors } from './domain.ts';
import * as vendors from './vendors.ts';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  vi.restoreAllMocks();
});

// Neither shipping CLI can verify an exact attempt. Only these tests opt into a simulated read-back.
function withReadBack(id: CliConnectorId) {
  const name = id === 'feishu' ? 'feishuCli' : 'dingtalkCli';
  const reconcile = vi.fn<NonNullable<vendors.ConnectorCli['reconcile']>>();
  const vendor = { ...vendors[name], document: vi.fn(vendors[name].document), reconcile };
  vi.spyOn(vendors, name, 'get').mockReturnValue(vendor);
  return vendor;
}

async function fixture(id: CliConnectorId) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'byok-recovery-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));

  // Simulate the CLI process. The real vendor adapters parse the account and destination IDs.
  const remote = { user: 'A', revoked: false, loseReply: false, objects: new Set<string>(), writes: [] as string[] };
  const reply = (data: unknown) => ({ ok: true, stdout: JSON.stringify(data), stderr: '' });
  vi.spyOn(cli, 'managedCli').mockImplementation((_, connector) => ({
    present: async () => true,
    provision: async () => { throw new Error('Unexpected install'); },
    run: async args => {
      // Deliberately give both vendors the same account key to isolate connector scoping.
      const feishu = connector === 'feishu';
      if (args[0] === 'auth' && args[1] === 'status') return reply(feishu
        ? { appId: 'app', identities: { user: { available: !remote.revoked, status: remote.revoked ? 'missing' : 'ready', openId: remote.user } } }
        : { success: true, authenticated: !remote.revoked, corp_id: 'app', user_id: remote.user });
      if (args[0] === 'profile' && args[1] === 'list') return reply({ success: true, profiles: [{ isCurrent: true, status: 'revoked' }] });
      const upload = args[0] === 'drive' && args[1] === '+upload';
      if (!upload && args[0] !== (feishu ? 'docs' : 'doc')) throw new Error('Unexpected command');
      const option = feishu ? (upload ? '--file-token' : '--doc') : '--node';
      const key = args.includes(option) ? args[args.indexOf(option) + 1]! : `${remote.user}-${remote.objects.size + 1}`;
      remote.objects.add(key);
      remote.writes.push(key);
      if (remote.loseReply) {
        remote.loseReply = false;
        throw new Error('Device disconnected after remote commit');
      }
      const url = `https://example.com/${key}`;
      if (upload) return reply(feishu ? { ok: true, data: { file_token: key, url } }
        : { success: true, nodeId: key, file: { docUrl: url } });
      return reply(feishu ? { ok: true, data: { document: { document_id: key, url } } }
        : { ok: true, complete: true, data: { nodeId: key, result: { docUrl: url } } });
    },
  }));

  async function open() {
    const store = HostStore.open(path.join(root, 'host.sqlite'));
    const cliConnectors = createCliConnectors(root, store, undefined);
    const domain = await createCliConnectorDomain({ cliConnectors });
    const runner = createReportAutoSave({
      store, cliConnectors, changed: vi.fn(), logError: vi.fn(),
      notion: { view: async () => ({ state: 'none' }), save: vi.fn() },
    });
    const auto = async (count = 2) => {
      for (let i = 0; i < count; i++) runner.trigger(id);
      await runner.idle();
    };
    const close = async () => { await runner.close(); await domain.close?.(); store.close(); };
    const bump = (key: string) => store.updateReport('bot', key, r => ({
      ok: true, value: { spec: r.spec, requests: r.requests, record: { ...r.record, rev: r.record.rev + 1 } },
    }));
    // Dispatch started, but the Host never learned the outcome.
    const reserve = async (ref: Pick<CliSaveParams, 'artifactId' | 'format' | 'rev'>, connector = id) => {
      const account = (await cliConnectors[connector].connectedAccount())!;
      const attempt = store.deliveries.prepare(connector, account, ref)!;
      expect(store.deliveries.dispatch(attempt)).toBe(true);
      store.deliveries.uncertain(attempt);
      return { account, attempt };
    };
    return { store, auto, bump, close, reserve, service: cliConnectors[id], handlers: domain.handlers, prepare: domain.handlers[`${id}.prepareRetry`],
      save: domain.handlers[`${id}.save`], saved: domain.handlers[`${id}.saved`] };
  }
  let host = await open();
  cleanups.push(() => host.close());
  const restart = async () => { await host.close(); host = await open(); return host; };
  host.store.saveBot({ id: 'bot', name: 'Reader', role: 'Reads', persona: 'Short.', model: 'pi' }, () => {});
  const { reportId } = seedReport(host.store, {
    activeTurn: () => ({ id: 'turn', botId: 'bot', threadId: 'main:bot', source: 'user' }), inputRoot: () => undefined,
  });
  const ref = { artifactId: `bot/${reportId}`, format: 'markdown' } as const;
  const { title, markdown } = reportMarkdown(host.store.report('bot', reportId)!);
  const input = { ...ref, title, content: markdown, rev: 1 };
  const confirmed = async (rev = 1) => ({ ...input, rev, confirmedAbsent: (await host.prepare({ ...ref, rev })).confirmationId });
  return { ...host, remote, restart, ref, reportId, input, confirmed };
}

describe.each(CLI_CONNECTORS)('%s write recovery (ADR-0087)', id => {
  it('uses the owner’s receipt for later authorized auto-saves, once per revision and account', async () => {
    const f = await fixture(id);
    await f.auto();
    expect(f.remote.writes).toEqual([]);
    await f.save(f.input);
    f.store.setBotConnector('bot', id, true);
    await f.auto();
    expect(f.remote.writes).toEqual(['A-1']);
    expect(f.bump(f.reportId)).toEqual({ ok: true, rev: 2 });
    await f.auto();
    expect(await f.saved(f.ref)).toEqual({ rev: 2, url: 'https://example.com/A-1' });
    f.remote.user = 'B';
    expect(await f.saved(f.ref)).toBeNull();
    await f.auto();
    expect(await f.saved(f.ref)).toEqual({ rev: 2, url: 'https://example.com/B-2' });
    f.remote.user = 'A';
    expect(await f.saved(f.ref)).toEqual({ rev: 2, url: 'https://example.com/A-1' });
    expect(f.remote.writes).toEqual(['A-1', 'A-1', 'B-2']);
  });

  it('does not replay a lost document reply after restart or adopt another account’s same-title copy', async () => {
    const f = await fixture(id);
    f.store.setBotConnector('bot', id, true);
    f.remote.loseReply = true;
    await f.auto();
    expect(f.remote.writes).toEqual(['A-1']);
    f.remote.user = 'B';
    const next = await f.restart();
    expect(await next.saved(f.ref)).toBeNull();
    await next.save(f.input);
    expect(await next.saved(f.ref)).toEqual({ rev: 1, url: 'https://example.com/B-2' });
    f.remote.user = 'A';
    f.remote.revoked = true;
    await next.auto();
    await expect(next.save(f.input)).rejects.toMatchObject({ code: 'method_failed' });
    expect(f.remote.writes).toEqual(['A-1', 'B-2']);
    f.remote.revoked = false;
    await next.auto();
    expect([...f.remote.objects]).toEqual(['A-1', 'B-2']);
    await expect(next.saved(f.ref)).rejects.toThrow(/pending confirmation/i);
    expect(next.bump(f.reportId)).toEqual({ ok: true, rev: 2 });
    await next.auto();
    await expect(next.save({ ...f.input, rev: 2 })).rejects.toThrow(/pending confirmation/i);
    expect(f.remote.writes).toEqual(['A-1', 'B-2']);
  });

  it.each(['before initial dispatch', 'after initial dispatch', 'before reviewed dispatch'])('recovers a stop %s', async when => {
    const { reconcile } = withReadBack(id);
    const f = await fixture(id);
    const account = (await f.service.connectedAccount())!;
    const target = { ...f.ref, rev: 1 };
    const prior = when === 'before reviewed dispatch' ? (await f.reserve(target)).attempt : undefined;
    const attempt = f.store.deliveries.prepare(id, account, target, prior)!;
    expect(attempt).toBeTruthy();
    if (when === 'after initial dispatch') expect(f.store.deliveries.dispatch(attempt)).toBe(true);
    await expect(f.saved(f.ref)).rejects.toThrow(CLI_CONNECTOR_SAVE_PENDING);
    await expect(f.prepare(target)).rejects.toThrow();
    expect(reconcile).not.toHaveBeenCalled();
    f.store.setBotConnector('bot', id, true);
    const next = await f.restart();
    await next.auto();
    expect(reconcile).not.toHaveBeenCalled();
    if (when === 'before initial dispatch') {
      expect(await next.saved(f.ref)).toEqual({ rev: 1, url: 'https://example.com/A-1' });
      expect(f.remote.writes).toEqual(['A-1']);
      expect(reconcile).not.toHaveBeenCalled();
    } else {
      await expect(next.saved(f.ref)).rejects.toThrow(CLI_CONNECTOR_SAVE_PENDING);
      expect(reconcile).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ key: account }),
        { ...f.ref, rev: 1, attempt }, expect.any(AbortSignal));
      expect(f.remote.writes).toEqual([]);
    }
  });

  it.each(['account', 'attempt'])('discards a late read-back if the %s changes during the lookup', async change => {
    const { reconcile } = withReadBack(id);
    const f = await fixture(id);
    const target = { ...f.ref, rev: 1 };
    const { account, attempt } = await f.reserve(target);
    let replacement: string | undefined;
    reconcile.mockImplementationOnce(async () => {
      if (change === 'account') f.remote.user = 'B';
      else replacement = f.store.deliveries.prepare(id, account, target, attempt);
      return { id: 'old', url: 'https://example.com/old' };
    });
    await expect(f.saved(f.ref)).rejects.toThrow(CLI_CONNECTOR_SAVE_PENDING);
    expect(reconcile).toHaveBeenCalledOnce();
    expect(f.store.deliveries.get(id, account, f.ref)).toEqual(change === 'account'
      ? { state: 'uncertain', rev: 1, attempt } : { state: 'preparing', rev: 1, attempt: replacement });
    expect(f.remote.writes).toEqual([]);
  });

  it('recovers a lost reply only from the original account and exact attempt, with no second write', async () => {
    const { document, reconcile } = withReadBack(id);
    const f = await fixture(id);
    const account = (await f.service.connectedAccount())!;
    f.remote.loseReply = true;
    await expect(f.save(f.input)).rejects.toThrow(CLI_CONNECTOR_SAVE_PENDING);
    const pending = f.store.deliveries.get(id, account, f.ref);
    if (!pending || !('state' in pending) || pending.state !== 'uncertain') throw new Error('Expected an uncertain delivery');
    expect(document.mock.calls[0]![6]).toBe(pending.attempt);
    const next = await f.restart();
    f.remote.user = 'B';
    expect(await next.saved(f.ref)).toBeNull();
    expect(reconcile).not.toHaveBeenCalled();
    f.remote.user = 'A';
    next.store.setBotConnector('bot', id, true);
    reconcile.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Provider read failed'));
    for (let i = 0; i < 2; i++) {
      await expect(next.saved(f.ref)).rejects.toThrow(CLI_CONNECTOR_SAVE_PENDING);
      await expect(next.save(f.input)).rejects.toThrow(CLI_CONNECTOR_SAVE_PENDING);
      await next.auto();
      expect(next.store.deliveries.get(id, account, f.ref)).toEqual(pending);
    }
    reconcile.mockResolvedValueOnce({ id: 'A-1', url: 'https://example.com/A-1' });
    const receipt = { rev: 1, url: 'https://example.com/A-1' };
    expect(await next.saved(f.ref)).toEqual(receipt);
    const reopened = await f.restart();
    expect(await reopened.saved(f.ref)).toEqual(receipt);
    await reopened.auto();
    expect(reconcile).toHaveBeenCalledTimes(3);
    for (const [, owner, target] of reconcile.mock.calls) {
      expect(owner.key).toBe(account);
      expect(target).toEqual({ ...f.ref, rev: 1, attempt: pending.attempt });
    }
    expect(f.remote.writes).toEqual(['A-1']);
  });

  it('allows one owner-confirmed retry of a pending create, never an automatic replay', async () => {
    const f = await fixture(id);
    const ref = { ...f.ref, rev: 1 };
    await expect(f.prepare(ref)).rejects.toThrow();
    const { account } = await f.reserve(ref);
    f.store.setBotConnector('bot', id, true);
    const owner = await f.confirmed();
    await expect(f.service.save(f.input, { account, enabled: () => true }, owner.confirmedAbsent)).rejects.toThrow();
    expect(f.bump(f.reportId)).toEqual({ ok: true, rev: 2 });
    const input = await f.confirmed(2);
    await f.auto();
    expect(f.remote.writes).toEqual([]);
    await expect(f.saved(f.ref)).rejects.toThrow(CLI_CONNECTOR_SAVE_PENDING);
    const results = await Promise.allSettled([f.save(input), f.save(input)]);
    expect(results.map(result => result.status)).toEqual(['fulfilled', 'rejected']);
    expect(await f.saved(f.ref)).toEqual({ rev: 2, url: 'https://example.com/A-1' });
    await expect(f.prepare({ ...ref, rev: 2 })).rejects.toThrow();
    expect(f.remote.writes).toEqual(['A-1']);
  });

  it.each([1, 2])('refuses a stale confirmation after a new attempt at revision %i', async rev => {
    const f = await fixture(id);
    const { account, attempt } = await f.reserve({ ...f.ref, rev: 1 });
    const stale = await f.confirmed(rev);
    const replacement = f.store.deliveries.prepare(id, account, { ...f.ref, rev }, attempt)!;
    expect(replacement).not.toBe(attempt);
    expect(f.store.deliveries.dispatch(replacement)).toBe(true);
    f.store.deliveries.uncertain(replacement);
    await expect(f.save(stale)).rejects.toThrow();
    const resolved = await f.confirmed(rev);
    expect(f.store.deliveries.commit(replacement, { id: 'existing', url: 'https://example.com/existing' })).toBe(true);
    await expect(f.save(resolved)).rejects.toThrow();
    expect(await f.saved(f.ref)).toEqual({ rev, url: 'https://example.com/existing' });
    expect(f.remote.writes).toEqual([]);
  });

  it('keeps a lost retry pending and requires fresh confirmation even at the same revision', async () => {
    const f = await fixture(id);
    await f.reserve({ ...f.ref, rev: 1 });
    const retry = await f.confirmed(2);
    f.remote.loseReply = true;
    await expect(f.save(retry)).rejects.toThrow(CLI_CONNECTOR_SAVE_PENDING);
    await expect(f.saved(f.ref)).rejects.toThrow(CLI_CONNECTOR_SAVE_PENDING);
    await expect(f.save(retry)).rejects.toThrow();
    await expect(f.prepare({ ...f.ref, rev: 1 })).rejects.toThrow();
    expect(f.remote.writes).toEqual(['A-1']);
    f.remote.objects.clear(); // Owner removes the destination copy before confirming absence.
    await expect(f.save(await f.confirmed(2))).resolves.toMatchObject({ rev: 2 });
    expect(f.remote.writes).toHaveLength(2);
  });

  it('binds confirmation to the pending connector, account, artifact, format and exact retry revision', async () => {
    const f = await fixture(id);
    const ref = { ...f.ref, rev: 1 };
    const other = id === 'feishu' ? 'dingtalk' : 'feishu';
    await f.reserve(ref);
    await f.reserve(ref, other);
    f.remote.user = 'B';
    await f.reserve(ref);
    f.remote.user = 'A';
    await expect(f.handlers[`${other}.save`](await f.confirmed())).rejects.toThrow();
    for (const change of [{ artifactId: 'bot/r2' }, { format: 'html' }] as const) {
      await f.reserve({ ...ref, ...change });
      await expect(f.save({ ...await f.confirmed(), ...change })).rejects.toThrow();
    }
    const revision = await f.confirmed();
    await expect(f.save({ ...revision, rev: 2 })).rejects.toThrow();
    await expect(f.save(revision)).rejects.toThrow();
    const account = await f.confirmed();
    f.remote.user = 'B';
    await expect(f.save(account)).rejects.toThrow();
    f.remote.user = 'A';
    await expect(f.save(account)).rejects.toThrow();
    const switched = await f.confirmed();
    f.remote.user = 'B';
    await expect(f.saved(f.ref)).rejects.toThrow(CLI_CONNECTOR_SAVE_PENDING);
    f.remote.user = 'A';
    await expect(f.save(switched)).rejects.toThrow();
    expect(f.remote.writes).toEqual([]);
  });

  it('rejects unknown, superseded, expired and pre-restart confirmation IDs', async () => {
    const f = await fixture(id);
    const ref = { ...f.ref, rev: 1 };
    await f.reserve(ref);
    await expect(f.save({ ...f.input, confirmedAbsent: crypto.randomUUID() })).rejects.toThrow();
    const old = await f.confirmed();
    await f.prepare(ref);
    await expect(f.save(old)).rejects.toThrow();
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    const expired = await f.confirmed();
    clock.mockReturnValue(now + 5 * 60_000);
    await expect(f.save(expired)).rejects.toThrow();
    const prior = await f.confirmed();
    const next = await f.restart();
    await expect(next.save(prior)).rejects.toThrow();
    await expect(next.saved(f.ref)).rejects.toThrow(CLI_CONNECTOR_SAVE_PENDING);
    expect(f.remote.writes).toEqual([]);
  });

  it('withholds a second file upload when the local receipt commit failed', async () => {
    const f = await fixture(id);
    const input = { ...f.input, format: 'html' as const, content: '<p>Summary</p>' };
    vi.spyOn(f.store.deliveries, 'commit').mockImplementationOnce(() => { throw new Error('Disk full'); });
    await expect(f.save(input)).rejects.toMatchObject({ code: 'method_failed' });
    expect(f.remote.writes).toEqual(['A-1']);
    const next = await f.restart();
    await expect(next.save(input)).rejects.toThrow(/pending confirmation/i);
    await expect(next.saved({ artifactId: input.artifactId, format: input.format })).rejects.toThrow(/pending confirmation/i);
    expect(await next.saved(f.ref)).toBeNull();
    expect(f.remote.writes).toEqual(['A-1']);
  });

  it.each(['account switch', 'grant revocation', 'temporary grant revocation'])('stops an already selected automatic write after %s', async change => {
    const f = await fixture(id);
    f.store.setBotConnector('bot', id, true);
    const pending = f.store.cliPending.bind(f.store);
    const selected = vi.spyOn(f.store, 'cliPending').mockImplementationOnce((connector, account) => {
      const rows = pending(connector, account);
      if (change === 'account switch') f.remote.user = 'B';
      else f.store.setBotConnector('bot', id, false);
      return rows;
    });
    await f.auto(1);
    expect(selected).toHaveReturnedWith([expect.objectContaining({ botId: 'bot', key: f.reportId, rev: 1 })]);
    expect(f.remote.writes).toEqual([]);
    // A fresh queue pass can select B or a newly re-enabled A, still on the original revision.
    if (change === 'temporary grant revocation') f.store.setBotConnector('bot', id, true);
    if (change === 'grant revocation') await f.save(f.input);
    else await f.auto();
    expect(f.remote.writes).toEqual([change === 'account switch' ? 'B-1' : 'A-1']);
  });
});
