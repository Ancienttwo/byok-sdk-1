import { describe, expect, it, vi } from 'vitest';
import { cliConnectorTraits } from '../src/host/cli-connectors/traits.ts';
import { declareTraits, inspectOperation, type HostEvidence, type Operation, type TraitSelection } from './preview.ts';

const write = {
  id: 'feishu.save', location: 'device', protocol: 'cli', custody: 'device', effect: 'write',
  needs: ['renderer'], recovery: 'confirm',
} as const satisfies Operation;
const host = {
  id: 'feishu.save', location: 'device', protocol: 'cli', custody: 'device', effect: 'write',
  source: 'user', available: true, enabled: true, environment: ['renderer', 'cli'],
  grants: { person: true, bot: false },
} as const satisfies HostEvidence;

describe('extension operation preview', () => {
  it('replays one operation for three independent grants without mutating the configuration', () => {
    const allowed = { visible: true, ready: true };
    const denied = { visible: false, ready: false };
    const result = inspectOperation(write, host);
    expect(result).toEqual({
      dryRun: true, operation: { ...write, needs: ['renderer', 'cli'] }, source: 'user', blockers: [],
      entries: { person: allowed, bot: denied, routine: denied },
    });
    expect(inspectOperation(write, { ...host, grants: { routine: true } }).entries)
      .toEqual({ person: denied, bot: denied, routine: allowed });
    expect(inspectOperation(write, { ...host, grants: { bot: true } }).entries)
      .toEqual({ person: denied, bot: allowed, routine: denied });
    expect(write.needs).toEqual(['renderer']);
  });

  it('reports both missing device dependencies while unrelated hosted reads remain ready', () => {
    const report = inspectOperation(write, { ...host, environment: [] });
    expect(report.entries.person).toEqual({ visible: true, ready: false });
    expect(report.blockers).toEqual([
      { reason: 'missing-renderer', resolver: 'owner' }, { reason: 'missing-cli', resolver: 'owner' },
    ]);
    const read = {
      id: 'market-data.quote', location: 'host', protocol: 'mcp', custody: 'none', effect: 'read',
    } as const;
    expect(inspectOperation({ ...read, needs: [], recovery: 'retry' },
      { ...host, ...read, source: 'product', environment: [] }).entries.person.ready).toBe(true);
  });

  it('keeps enablement and connection availability separate from grants', () => {
    const report = inspectOperation(write, { ...host, source: 'tenant', enabled: false, available: false });
    expect(report.entries.person.ready).toBe(false);
    expect(report.blockers).toEqual([
      { reason: 'disabled', resolver: 'operator' }, { reason: 'unavailable', resolver: 'owner' },
    ]);
  });

  it.each([
    { id: 'dingtalk.save' }, { location: 'host' }, { protocol: 'http' }, { custody: 'service' }, { effect: 'read' },
  ] as const)('does not transfer a grant from a different binding %o', change => {
    const report = inspectOperation(write, { ...host, ...change });
    expect(report.entries.person).toEqual({ visible: false, ready: false });
    expect(report.blockers).toEqual([{ reason: 'binding-mismatch', resolver: 'operator' }]);
  });

  it('rejects unexpected inputs without executing code or exposing secrets through errors', () => {
    const execute = vi.fn();
    const invalid = [
      { id: 'feishu?token=SECRET' }, { id: 'a'.repeat(129) }, { protocol: 'SECRET' },
      { command: 'SECRET', args: ['SECRET'] }, { credentials: 'SECRET' }, { execute },
      { needs: ['SECRET'] }, { get recovery() { return execute(); } },
    ];
    for (const change of invalid) {
      const operation = Object.defineProperties({ ...write }, Object.getOwnPropertyDescriptors(change));
      expect(() => inspectOperation(operation, host)).toThrow(/^Invalid operation preview$/);
    }
    for (const change of [
      { enabled: 'yes' }, { environment: ['SECRET'] }, { grants: { token: 'SECRET' } },
      { source: 'SECRET' }, { grants: { bot: 'true' } }, { grants: Object.create({ bot: true }) },
    ]) {
      expect(() => inspectOperation(write, { ...host, ...change } as HostEvidence))
        .toThrow(/^Invalid operation preview$/);
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe('declarative desktop traits', () => {
  it('lets a product select just one trait without any implied permissions or installed services', () => {
    const selection = declareTraits({ id: 'calendar', notifier: true });
    expect(Object.keys(selection)).toEqual(['id', 'notifier']);
    expect(selection.notifier).toMatchObject({ id: 'calendar.send-to-self', effect: 'write', recovery: 'confirm' });
    expect(Object.isFrozen(selection.notifier.needs)).toBe(true);
    const result = inspectOperation(selection.notifier, { ...host, id: selection.notifier.id, grants: {} });
    expect(Object.values(result.entries).every(entry => !entry.visible && !entry.ready)).toBe(true);
  });

  it('keeps credential-free MCP reads separate from an optional CLI login', () => {
    const names = ['quote'];
    const traits = declareTraits({ id: 'research', auth: true, mcpToolset: names });
    names.push('late_entry');
    expect(traits.mcpToolset).toEqual([{
      id: 'quote', location: 'device', protocol: 'mcp', effect: 'read', custody: 'none', needs: ['runtime'], recovery: 'retry',
    }]);
    expect(traits.auth).toMatchObject({ id: 'research.connect', protocol: 'cli', custody: 'device' });
    expect(Object.isFrozen(traits.mcpToolset)).toBe(true);
  });

  it('keeps login methods, supported formats and recipient scope in the two reviewed CLI bindings', () => {
    expect(cliConnectorTraits.feishu.auth.modes).toEqual(['device-code']);
    expect(cliConnectorTraits.dingtalk.auth.modes).toEqual(['device-code', 'browser']);
    for (const traits of Object.values(cliConnectorTraits)) {
      expect(JSON.parse(JSON.stringify(traits))).toEqual(traits);
      expect(traits.notifier.target).toBe('self');
      expect(traits.artifactSink.formats).toEqual(['markdown', 'html', 'pdf']);
      for (const { operation } of [traits.auth, traits.artifactSink, traits.notifier]) {
        expect(operation).toMatchObject({ location: 'device', protocol: 'cli', custody: 'device', effect: 'write' });
        expect(Object.isFrozen(operation)).toBe(true);
      }
      const save = inspectOperation(traits.artifactSink.operation, {
        ...host, id: traits.id + '.save', environment: ['filesystem'],
      });
      expect(save.blockers).toEqual([{ reason: 'missing-cli', resolver: 'owner' }]);
    }
  });

  it('rejects credentials, execution hooks and malformed declarations without reading getters or echoing input', () => {
    const execute = vi.fn(() => 'SECRET');
    const names = Object.defineProperty(['read'], 0, { get: execute });
    for (const selection of [
      { id: 'empty' }, { id: 'demo?token=SECRET', auth: true }, { id: 'demo', credential: 'SECRET', notifier: true },
      { id: 'demo', auth: { execute } }, { id: 'demo', auth: true, execute }, { id: 'demo', get artifactSink() { return execute(); } },
      { id: 'demo', mcpToolset: [] }, { id: 'demo', mcpToolset: ['read', 'read'] }, { id: 'demo', mcpToolset: names },
      { id: 'demo', mcpToolset: [execute] }, { id: 'demo', mcpToolset: ['read'], grants: { person: true } },
    ]) {
      expect(() => declareTraits(selection as TraitSelection)).toThrow(/^Invalid operation preview$/);
    }
    expect(execute).not.toHaveBeenCalled();
  });
});
