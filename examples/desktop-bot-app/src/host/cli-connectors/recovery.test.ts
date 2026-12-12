import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLI_CONNECTORS, type CliConnectorId } from '../../bridge/domains/cli-connectors.ts';
import { seedReport } from '../../test/report-store.test-support.ts';
import { reportMarkdown } from '../../widgets/report-markdown.ts';
import { createReportAutoSave } from '../connectors/auto-save.ts';
import { HostStore } from '../store/store.ts';
import * as cli from './cli.ts';
import { createCliConnectorDomain, createCliConnectors } from './domain.ts';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  vi.restoreAllMocks();
});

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
      if (connector !== id) throw new Error('Unexpected connector');
      const feishu = id === 'feishu';
      if (args[0] === 'auth' && args[1] === 'status') return reply(feishu
        ? { appId: 'app', identities: { user: { available: !remote.revoked, status: remote.revoked ? 'missing' : 'ready', openId: remote.user } } }
        : { success: true, authenticated: !remote.revoked, corp_id: 'corp', user_id: remote.user });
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
    return { store, auto, bump, close, save: domain.handlers[`${id}.save`], saved: domain.handlers[`${id}.saved`] };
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
  return { ...host, remote, restart, ref, reportId, input: { ...ref, title, content: markdown, rev: 1 } };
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

  it('withholds a second file upload when the local receipt commit failed', async () => {
    const f = await fixture(id);
    const input = { ...f.input, format: 'html' as const, content: '<p>Summary</p>' };
    vi.spyOn(f.store, 'putCliArtifactSave').mockImplementationOnce(() => { throw new Error('Disk full'); });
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
