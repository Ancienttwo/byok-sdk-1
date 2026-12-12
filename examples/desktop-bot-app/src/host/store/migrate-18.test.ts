import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { HostSurfaceItem } from '@aimpact-inc/gen-ui-host';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { seedReport } from '../../test/report-store.test-support.ts';
import { isPlainObject } from '../../widgets/spec.ts';
import { GOLDEN } from '../../widgets/fixtures.ts';
import { itemConfig } from '../genui/config.ts';
import { HostStore, inspectHostStore } from './store.ts';
import { DELIVERY_SCHEMA } from './deliveries.ts';
import { migrateHostStore, migrateReport as migrateReportRow, migrateWidget, StoreMigrationRefused, TOPIC_DECISIONS_PENDING, type MigratedReport } from './migrate-18.ts';

const finance = GOLDEN.find(fixture => fixture.item.snapshot !== null && Object.hasOwn(fixture.item.snapshot as object, 'subject'))!.item;
const { subject: _subject, ...withoutSubject } = finance.snapshot as unknown as Record<string, unknown>;
const go = { actionId: 'go', label: 'Go' };

const oldWidget = (component: string, props: Record<string, unknown>) =>
  JSON.stringify({ kind: 'widget', specVersion: 1, id: 'w7', rev: 2, component, props, snapshot: null, state: 'ready' });
const components = (json: string) => migrateWidget(7, json).record.components;
const restores = (itemId: string, presentation: 'card' | 'report', record: unknown) =>
  HostSurfaceItem.restore(itemConfig(itemId, presentation, () => ({ ok: false, reason: 'unresolved' })), record).ok;
const placeholder = [{ id: 'root', component: 'Card', child: 'c1' }, { id: 'c1', component: 'UpgradeRequired' }];

/**
 * A golden as base main stored it in schema 17 (`git diff 5d46a4730 -- src/widgets/fixtures.ts`): no `subject` object in
 * the snapshot, a model-written `code`, and w06's numeric title.
 */
function schema17(name: 'w01' | 'w02' | 'w06' | 'w08' | 'w09', id: number): Record<string, unknown> {
  const { item } = GOLDEN.find(fixture => fixture.name === name)!;
  const { subject, ...rest } = item.snapshot as unknown as Record<string, unknown>;
  return {
    ...item, id: `w${id}`, snapshot: isPlainObject(subject) ? rest : item.snapshot,
    props: { ...item.props, code: 'HBLH', ...(name === 'w06' ? { title: 'Change since day 0, 120 sessions' } : {}) },
  };
}

const refusal = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    if (error instanceof StoreMigrationRefused) return error.rule;
    throw error;
  }
  return undefined;
};

describe('schema-17 widget rows', () => {
  it('keeps the stored rev and makes a toggle a required yes/no choice', () => {
    const migrated = migrateWidget(7, oldWidget('form', { fields: [{ id: 'notify', type: 'toggle', label: 'Notify me', default: true }], submit: go }));
    expect(migrated.record).toMatchObject({ itemId: 'w7', rev: 2, uiInitial: { f0: 'yes' } });
    expect(migrated.record.components).toContainEqual(expect.objectContaining({
      component: 'ChoicePicker', options: [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }],
    }));
    expect(migrated.actions).toEqual({ go: { label: 'Go', required: ['notify'] } });
  });

  it('drops a choice min and max, a key_value variant, and size and layout', () => {
    expect(components(oldWidget('choice', {
      prompt: 'Pick', mode: 'multi', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], min: 1, max: 2, submit: go, size: 'lg',
    }))).toContainEqual(expect.objectContaining({ component: 'ChoicePicker', selectionMode: 'multiple', value: { '@path': '/ui/choices' } }));
    expect(components(oldWidget('key_value', { rows: [{ label: 'x', value: 'y', variant: 'positive' }], layout: 'full' })))
      .toContainEqual({ id: 'c1', component: 'KeyValue', entries: [{ label: 'x', valueText: 'y' }] });
  });

  it('draws a progress without value, top-level or in a tab, as a partial Status', () => {
    expect(components(oldWidget('progress', { label: 'Building', detail: 'step 2' }))).toEqual(expect.arrayContaining([
      { id: 'c1', component: 'Status', state: 'partial', label: 'Building' },
      { id: 'c2', component: 'Text', variant: 'caption', text: 'step 2' },
    ]));
    expect(components(oldWidget('tabs', { tabs: [{ label: 'A', blocks: [{ component: 'progress', props: { label: 'Build' } }] }] })))
      .toContainEqual({ id: 'c1', component: 'Status', state: 'partial', label: 'Build' });
  });

  it('binds a finance snapshot and drops the model-written code', () => {
    const migrated = migrateWidget(4, JSON.stringify({ ...finance, id: 'w4', props: { ...finance.props, code: '00700' } }));
    expect(Object.keys(migrated.record.bindings)).toHaveLength(1);
    expect(JSON.stringify(migrated.record.components)).not.toContain('00700');
  });

  it('keeps a finance card whose snapshot fin-ui no longer reads as UpgradeRequired, never filling the subject', () => {
    const migrated = migrateWidget(4, JSON.stringify({ ...finance, id: 'w4', props: { ...finance.props, code: '00700', title: 'Px' }, snapshot: withoutSubject }));
    expect(migrated.record.bindings).toEqual({});
    expect(migrated.record.components).toEqual([
      { id: 'root', component: 'Card', title: 'Px', child: 'c1' },
      { id: 'c1', component: 'Column', children: ['c2', 'c3'] },
      expect.objectContaining({ id: 'c2', component: 'UpgradeRequired', missingCatalogId: 'aimpact-inc/fin-ui/finance/v1' }),
      { id: 'c3', component: 'Text', variant: 'caption', text: `00700 · ${(finance as { source: { asOf: string } }).source.asOf}` },
    ]);
  });

  it('turns content with no faithful form into a card with only UpgradeRequired, keeping the rev and component', () => {
    for (const json of [
      oldWidget('table', { columns: 'nope' }),
      oldWidget('form', { fields: 'nope', submit: go }),
      oldWidget('text', { markdown: 'Turkey: inflation eased.' }),
      oldWidget('status', { title: '', label: 'Up', variant: 'default' }),
      oldWidget('link', { links: [{ label: 'Filing', url: 'not a uri' }] }),
    ]) {
      const migrated = migrateWidget(7, json);
      expect(migrated).toMatchObject({ component: JSON.parse(json).component, actions: {}, record: { rev: 2, bindings: {} } });
      expect(migrated.record.components).toEqual(placeholder);
    }
    expect(migrateWidget(6, JSON.stringify(schema17('w06', 6))).record.components).toEqual([
      placeholder[0], { ...placeholder[1], missingCatalogId: 'aimpact-inc/fin-ui/finance/v1', missingComponent: expect.any(String) },
    ]);
  });

  it('refuses a row that is not a schema-17 widget item', () => {
    expect(refusal(() => migrateWidget(7, 'not json'))).toBe('json');
  });
});

const good = { ...finance, id: 'w4' };
const bad = { ...finance, id: 'w5', snapshot: withoutSubject };

/** A report row that the migration writes. */
function migrateReport(...args: Parameters<typeof migrateReportRow>): MigratedReport {
  const migrated = migrateReportRow(...args);
  if ('dropped' in migrated) throw new Error(`r${args[0]} was dropped (${migrated.dropped})`);
  return migrated;
}

function oldReport(copies: readonly Record<string, unknown>[], attempts = (_index: number) => [{ attemptId: 'a1', status: 'ready', snapshot: { ref: '' } }],
  markdown = 'Price moved.', reportId = 'r2') {
  const blocks = copies.map((copy, index) => ({ blockId: `b_${index}`, kind: copy.component, binding: { widgetId: copy.id } }));
  const spec = {
    schemaVersion: 'dynamic_report.v1', root: 'root', blocks,
    elements: [
      { id: 'root', type: 'report_root', props: { title: 'Weekly', layout: 'report' }, children: ['n1', ...copies.map((_, index) => `d${index}`)] },
      { id: 'n1', type: 'narrative', props: { markdown, citations: blocks.map(block => block.blockId) } },
      ...copies.map((_, index) => ({ id: `d${index}`, type: 'data_block', props: { blockId: `b_${index}`, emphasis: 'primary' } })),
    ],
  };
  const payload = {
    schemaVersion: 'dynamic_report.v1', reportId, spec,
    blocks: copies.map((copy, index) => ({
      blockId: `b_${index}`,
      attempts: attempts(index).map(attempt => ({ ...attempt, snapshot: { ref: `${copy.id as string}@${copy.rev as number}` } })),
    })),
  };
  return [JSON.stringify(payload), JSON.stringify(copies.map(copy => ({ ref: `${copy.id as string}@${copy.rev as number}`, item: copy })))] as const;
}

describe('schema-17 report rows', () => {
  it('pins each ready copy at the stored rev', () => {
    const migrated = migrateReport(2, 3, ...oldReport([good]));
    expect(migrated.record).toMatchObject({ itemId: 'r2', rev: 3 });
    expect(Object.keys(migrated.record.bindings)).toEqual(['b_0']);
  });

  it('keeps a block citing an unreadable copy as UpgradeRequired in place and drops citations of it', () => {
    const { record } = migrateReport(2, 3, ...oldReport([good, bad]));
    expect(Object.keys(record.bindings)).toEqual(['b_0']);
    expect(record.components).toContainEqual(expect.objectContaining({ id: 'd1', component: 'UpgradeRequired' }));
    expect(record.components).toContainEqual(expect.objectContaining({ id: 'n1', component: 'Narrative', citations: ['d0'] }));
  });

  it('keeps a block whose first attempt is not one ready attempt as UpgradeRequired', () => {
    const { record } = migrateReport(2, 3, ...oldReport([good, good], index => [{ attemptId: 'a1', status: index === 0 ? 'ready' : 'failed', snapshot: { ref: '' } }]));
    expect(Object.keys(record.bindings)).toEqual(['b_0']);
    expect(record.components).toContainEqual(expect.objectContaining({ id: 'd1', component: 'UpgradeRequired' }));
  });

  it('refuses a structurally invalid stored report before gen-ui admission', () => {
    const [payload, items] = oldReport([good]);
    const invalid = JSON.parse(payload);
    invalid.spec.root = 'missing';
    expect(refusal(() => migrateReportRow(2, 3, JSON.stringify(invalid), items))).toBe('spec');
  });

  it('drops a report that gen-ui does not admit once its blocks are placeholders, naming only the rule', () => {
    expect(migrateReportRow(2, 3, ...oldReport([bad]))).toEqual({ dropped: 'no_ready_block' });
    expect(migrateReportRow(2, 3, ...oldReport([good], undefined, 'Revenue rose 99.9%.'))).toEqual({ dropped: 'evidence_unsupported' });
  });
});

/** The save receipts that name a report by `r<id>`; a page's (`g<id>`) are another artifact's. */
const RECEIPTS = `
CREATE TABLE artifact_saves (service TEXT NOT NULL, bot_id TEXT NOT NULL, artifact_key TEXT NOT NULL, kind TEXT NOT NULL, item_id TEXT NOT NULL, PRIMARY KEY (service, bot_id, artifact_key, kind)) STRICT;
CREATE TABLE notion_saves (bot_id TEXT NOT NULL, artifact_key TEXT NOT NULL, kind TEXT NOT NULL, page_id TEXT NOT NULL, rev INTEGER NOT NULL, PRIMARY KEY (bot_id, artifact_key, kind)) STRICT;
`;
const CLI_RECEIPTS = `CREATE TABLE cli_artifact_saves (connector TEXT NOT NULL, account TEXT NOT NULL,
  artifact_id TEXT NOT NULL, format TEXT NOT NULL, remote_id TEXT NOT NULL, url TEXT, rev INTEGER NOT NULL,
  PRIMARY KEY (connector, account, artifact_id, format)) STRICT;`;
const OLD_SCHEMA = `CREATE TABLE meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL) STRICT; INSERT INTO meta VALUES ('schema', 17), ('widget_seq', 1);
CREATE TABLE entries (seq INTEGER PRIMARY KEY AUTOINCREMENT, action_id TEXT UNIQUE) STRICT;
CREATE TABLE topics (id TEXT PRIMARY KEY, viewed INTEGER NOT NULL) STRICT; INSERT INTO topics VALUES ('t1', 3);
CREATE TABLE widgets (id INTEGER PRIMARY KEY, bot_id TEXT NOT NULL, thread_id TEXT NOT NULL, turn_id TEXT NOT NULL, anchor INTEGER NOT NULL, item TEXT NOT NULL) STRICT;
CREATE TABLE widget_actions (widget_id INTEGER NOT NULL REFERENCES widgets (id), action TEXT NOT NULL, action_key TEXT NOT NULL REFERENCES entries (action_id), PRIMARY KEY (widget_id, action)) STRICT;
CREATE TABLE reports (id INTEGER PRIMARY KEY, bot_id TEXT NOT NULL, thread_id TEXT NOT NULL, turn_id TEXT NOT NULL, anchor INTEGER NOT NULL, rev INTEGER NOT NULL, payload TEXT NOT NULL, subjects TEXT NOT NULL, items TEXT NOT NULL) STRICT;${RECEIPTS}${CLI_RECEIPTS}`;
const NEW_SCHEMA = `CREATE TABLE meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL) STRICT; INSERT INTO meta VALUES ('schema', 19), ('widget_seq', 0);
CREATE TABLE entries (seq INTEGER PRIMARY KEY AUTOINCREMENT, action_id TEXT UNIQUE) STRICT;
CREATE TABLE topics (id TEXT PRIMARY KEY, viewed INTEGER NOT NULL, budget INTEGER) STRICT;
CREATE TABLE standing_rules (id TEXT PRIMARY KEY) STRICT;
CREATE TABLE widgets (id INTEGER PRIMARY KEY, bot_id TEXT NOT NULL, thread_id TEXT NOT NULL, turn_id TEXT NOT NULL, anchor INTEGER NOT NULL, component TEXT NOT NULL, record TEXT NOT NULL, actions TEXT NOT NULL) STRICT;
CREATE TABLE widget_actions (widget_id INTEGER NOT NULL REFERENCES widgets (id), action TEXT NOT NULL, action_key TEXT NOT NULL REFERENCES entries (action_id), PRIMARY KEY (widget_id, action)) STRICT;
CREATE TABLE reports (id INTEGER PRIMARY KEY, bot_id TEXT NOT NULL, thread_id TEXT NOT NULL, turn_id TEXT NOT NULL, anchor INTEGER NOT NULL, spec TEXT NOT NULL, record TEXT NOT NULL) STRICT;${RECEIPTS}${DELIVERY_SCHEMA}`;

describe('migrateHostStore', () => {
  let dir: string | undefined;
  afterEach(() => { if (dir !== undefined) rmSync(dir, { recursive: true, force: true }); });

  /** A schema-17 store whose rows sit in a WAL that a writer left without a checkpoint, as a crash does. */
  function store17(widgets: readonly (readonly [number, string])[], reports: readonly (readonly [number, number, string, string])[] = [], rows = ''): string {
    dir = mkdtempSync(path.join(os.tmpdir(), 'host-store-19-'));
    const file = path.join(dir, 'store.sqlite');
    execFileSync(process.execPath, ['-e', `
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(process.argv[1]);
      db.exec(process.argv[2]);
      const widget = db.prepare("INSERT INTO widgets VALUES (?, 'b', 't', 'u', 0, ?)");
      for (const row of JSON.parse(process.argv[3])) widget.run(...row);
      const report = db.prepare("INSERT INTO reports VALUES (?, 'b', 't', 'u', 0, ?, ?, '[]', ?)");
      for (const row of JSON.parse(process.argv[4])) report.run(...row);
      db.exec("INSERT INTO widget_actions VALUES (1, '\\"go\\"', 'k1')");
      process.exit(0);
    `, file, `PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; ${OLD_SCHEMA}
      INSERT INTO entries (action_id) VALUES ('k1'), ('k2'); DELETE FROM entries WHERE seq = 2; ${rows}`, JSON.stringify(widgets), JSON.stringify(reports)]);
    return file;
  }
  const digest = (file: string) => (existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : null);

  const preRevisionReceipts = 'ALTER TABLE notion_saves DROP COLUMN rev; ALTER TABLE cli_artifact_saves DROP COLUMN rev;';

  it.each([
    ['notion_saves', "INSERT INTO notion_saves VALUES ('b', 'r9', 'report', 'n9')"],
    ['cli_artifact_saves', "INSERT INTO cli_artifact_saves VALUES ('feishu', 'me', 'b/r9', 'markdown', 'x9', NULL)"],
  ])('refuses to lose %s mappings when the saved revision is unknown (#3163)', (table, seed) => {
    const file = store17([[1, JSON.stringify({ ...finance, id: 'w1' })]], [], preRevisionReceipts + seed);
    const before = [digest(file), digest(`${file}-wal`)];
    const reason = `${table} cannot move to schema 19 (missing_saved_revision)`;
    expect(inspectHostStore(file)).toMatchObject({
      verdict: 'rejected', code: 'host_store_migration_refused', reason: expect.stringContaining(reason),
    });
    expect(() => HostStore.open(file)).toThrow(reason);
    expect([digest(file), digest(`${file}-wal`)]).toEqual(before);
    expect(existsSync(`${file}.schema-19`)).toBe(false);
    expect(existsSync(`${file}.schema17`)).toBe(false);
  });

  it('folds the WAL and copies by column name, including empty older receipt tables', () => {
    const file = store17([[1, JSON.stringify({ ...finance, id: 'w1' })]], [], preRevisionReceipts);
    expect(existsSync(`${file}-wal`)).toBe(true);
    migrateHostStore(file, NEW_SCHEMA, 17);
    const migrated = new DatabaseSync(file, { readOnly: true });
    try {
      expect(migrated.prepare(`SELECT key, value FROM meta ORDER BY key`).all()).toEqual([
        { key: 'schema', value: 19 }, { key: TOPIC_DECISIONS_PENDING, value: 1 }, { key: 'widget_seq', value: 1 },
      ]);
      expect(migrated.prepare(`SELECT name, seq FROM sqlite_sequence`).all()).toEqual([{ name: 'entries', seq: 2 }]);
      expect(migrated.prepare(`SELECT component FROM widgets`).all()).toEqual([{ component: finance.component }]);
      expect(migrated.prepare(`SELECT count(*) AS n FROM widget_actions`).get()).toEqual({ n: 1 });
      expect(migrated.prepare(`SELECT id, viewed, budget FROM topics`).all()).toEqual([{ id: 't1', viewed: 3, budget: null }]);
      expect(migrated.prepare(`SELECT count(*) AS n FROM standing_rules`).get()).toEqual({ n: 0 });
      expect(migrated.prepare(`SELECT (SELECT count(*) FROM notion_saves) + (SELECT count(*) FROM connector_deliveries) AS n`).get()).toEqual({ n: 0 });
    } finally {
      migrated.close();
    }
    expect(existsSync(`${file}.schema-19`)).toBe(false);
  });

  it.each([true, false])('upgrades once with the #3156 topic tables present: %s (#3163)', async present => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'host-topics-19-'));
    const file = path.join(dir, 'store.sqlite');
    // The two schema-17 variants differ only in the presence of these topic tables. Build the unchanged
    // tables from the Host and give widgets and reports their old storage shape.
    HostStore.open(file).close();
    const source = new DatabaseSync(file);
    try {
      source.exec(`
        UPDATE meta SET value = 17 WHERE key = 'schema';
        DROP TABLE connector_deliveries;
        DROP TABLE connector_connections;
        ${CLI_RECEIPTS}
        DROP TABLE widgets;
        DROP TABLE reports;
        CREATE TABLE widgets (id INTEGER PRIMARY KEY, bot_id TEXT, thread_id TEXT, turn_id TEXT, anchor INTEGER, item TEXT);
        CREATE TABLE reports (id INTEGER PRIMARY KEY, bot_id TEXT, thread_id TEXT, turn_id TEXT, anchor INTEGER, rev INTEGER, payload TEXT, subjects TEXT, items TEXT);
        INSERT INTO bots (id, name, role, persona, model, created) VALUES ('b', 'Bot', 'role', '', 'pi', 1);
        INSERT INTO groups (id, name, created) VALUES ('g', 'group', 1);
        INSERT INTO topics (id, group_id, title, created) VALUES ('t', 'g', 'topic', 2);
        INSERT INTO cli_artifact_saves VALUES ('feishu', 'account', 'b/r9', 'markdown', 'copy', NULL, 2);
      `);
      if (present) {
        source.exec(`
          INSERT INTO topic_decisions VALUES ('d', 't', 'b', 'choice', 'q', 'a', 'owner', NULL, 3);
          INSERT INTO topic_files VALUES ('t', 'report.txt', 4);
        `);
      } else source.exec('DROP TABLE topic_decisions; DROP TABLE topic_files;');
    } finally { source.close(); }
    const before = digest(file);
    expect(inspectHostStore(file).verdict).toBe('accepted');
    const load = vi.fn(async () => [{
      id: 'd', topicId: 't', botId: 'b', kind: 'choice' as const, question: 'q', answer: 'recovered', by: 'owner' as const, at: 3,
    }]);
    // The second open reads schema 19 and must not replace the rollback copy.
    for (let n = 0; n < 2; n++) {
      const store = HostStore.open(file);
      try {
        if (n === 0) expect(store.topicDecisions('t')).toHaveLength(present ? 1 : 0);
        await store.backfillTopicDecisions(load);
        expect(load).toHaveBeenCalledTimes(1);
        expect(store.topicDecisions('t')).toEqual([
          { botId: 'b', at: 3, kind: 'choice', by: 'owner', question: 'q', answer: present ? 'a' : 'recovered' },
        ]);
        expect(store.topicFiles('t')).toEqual(present ? [{ path: 'report.txt', at: 4 }] : []);
        expect(store.deliveries.get('feishu', 'account', { artifactId: 'b/r9', format: 'markdown' })).toMatchObject({ id: 'copy', rev: 2 });
      } finally { store.close(); }
      expect(digest(`${file}.schema17`)).toBe(before);
    }
  });

  function store18(extra = ''): string {
    dir = mkdtempSync(path.join(os.tmpdir(), 'host-store-18-'));
    const file = path.join(dir, 'store.sqlite');
    const store = HostStore.open(file);
    try {
      store.saveBot({ id: 'b', name: 'Reader', role: 'role', persona: '', model: 'pi' }, () => {});
      store.recordInput('k1', 'b', 'thread', 'retained input');
      seedReport(store, {
        activeTurn: () => ({ id: 'turn', botId: 'b', threadId: 'thread', source: 'user' }), inputRoot: () => undefined,
      });
    } finally { store.close(); }
    const source = new DatabaseSync(file);
    try {
      source.exec(`
        UPDATE meta SET value = 18 WHERE key = 'schema';
        DROP TABLE connector_deliveries;
        DROP TABLE connector_connections;
        ${CLI_RECEIPTS}
        DROP TABLE bot_connectors;
        CREATE TABLE bot_connectors (bot_id TEXT NOT NULL REFERENCES bots (id),
          connector TEXT NOT NULL CHECK (connector IN ('feishu', 'dingtalk')), PRIMARY KEY (bot_id, connector)) STRICT;
        INSERT INTO bot_connectors VALUES ('b', 'feishu');
        INSERT INTO groups (id, name, created) VALUES ('g', 'group', 1);
        INSERT INTO topics (id, group_id, title, created) VALUES ('t', 'g', 'topic', 2);
        INSERT INTO topic_files VALUES ('t', 'retained.txt', 3);
        INSERT INTO cli_artifact_saves VALUES
          ('feishu', 'a', 'b/r1', 'markdown', 'copy', 'https://example.com/doc', 2),
          ('feishu', 'b', 'b/r1', 'markdown', '', NULL, 1),
          ('dingtalk', 'a', 'b/r1', 'html', 'node', NULL, 3);
        ${extra}
      `);
    } finally { source.close(); }
    return file;
  }

  it.each([true, false])('moves 18 directly to 19 once, preserving 17 topic import pending: %s', async pending => {
    const file = store18(pending ? `INSERT INTO meta VALUES ('${TOPIC_DECISIONS_PENDING}', 1)` : '');
    writeFileSync(`${file}.schema17`, 'retained older backup');
    const before = digest(file);
    expect(inspectHostStore(file).verdict).toBe('accepted');
    expect(digest(file)).toBe(before);
    expect(existsSync(`${file}.schema18`)).toBe(false);
    const load = vi.fn(async () => []);
    const target = { artifactId: 'b/r1', format: 'markdown' };
    let attempt: string | undefined;
    for (let n = 0; n < 2; n++) {
      const store = HostStore.open(file);
      try {
        expect(store.botConnectors('b')).toEqual(['feishu']);
        expect(() => store.setBotConnector('b', 'unknown' as never, true)).toThrow('Unsupported Bot connector');
        expect(store.topicFiles('t')).toEqual([{ path: 'retained.txt', at: 3 }]);
        await store.backfillTopicDecisions(load);
        expect(load).toHaveBeenCalledTimes(pending ? 1 : 0);
        expect(store.deliveries.get('feishu', 'a', target)).toEqual({ id: 'copy', url: 'https://example.com/doc', rev: 2 });
        expect(store.deliveries.get('dingtalk', 'a', { ...target, format: 'html' })).toEqual({ id: 'node', url: null, rev: 3 });
        const uncertain = store.deliveries.get('feishu', 'b', target);
        expect(uncertain).toMatchObject({ state: 'uncertain', rev: 1 });
        if (!uncertain || !('attempt' in uncertain)) throw new Error('Missing uncertain delivery');
        attempt ??= uncertain.attempt;
        expect(uncertain.attempt).toBe(attempt);
        expect(store.deliveries.prepare('feishu', 'b', { ...target, rev: 2 })).toBeUndefined();
      } finally { store.close(); }
      expect(digest(`${file}.schema18`)).toBe(before);
      expect(readFileSync(`${file}.schema17`, 'utf8')).toBe('retained older backup');
    }
    const db = new DatabaseSync(file, { readOnly: true });
    const backup = new DatabaseSync(`${file}.schema18`, { readOnly: true });
    try {
      for (const table of ['widgets', 'reports']) {
        const original = backup.prepare(`SELECT * FROM ${table}`).all();
        expect(original).toHaveLength(1);
        expect(db.prepare(`SELECT * FROM ${table}`).all()).toEqual(original);
      }
      expect(db.prepare("SELECT value FROM meta WHERE key = 'schema'").get()?.value).toBe(19);
      expect(db.prepare("SELECT text FROM entries WHERE action_id = 'k1'").get()?.text).toBe('retained input');
      expect(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'bot_connectors'").get()?.sql).not.toContain('feishu');
      expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'cli_artifact_saves'").get()).toBeUndefined();
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally { backup.close(); db.close(); }
  });

  it.each([
    ['unknown receipt field', 'ALTER TABLE cli_artifact_saves ADD COLUMN unsupported TEXT'],
    ['missing revision', 'ALTER TABLE cli_artifact_saves DROP COLUMN rev'],
    ['missing table', 'DROP TABLE cli_artifact_saves'],
    ['unrecognized table', 'CREATE TABLE other (id TEXT)'],
    ['unconfirmed URL', "UPDATE cli_artifact_saves SET url = 'https://example.com/wrong' WHERE remote_id = ''"],
    ['blank confirmed ID', "UPDATE cli_artifact_saves SET remote_id = ' ' WHERE remote_id = 'node'"],
    ['invalid switch', "PRAGMA ignore_check_constraints = ON; UPDATE bot_connectors SET connector = 'unknown'"],
  ])('refuses schema 18 with %s without replacing the source or backup', (_label, edit) => {
    const file = store18(edit);
    writeFileSync(`${file}.schema18`, 'prior backup');
    const before = digest(file);
    expect(inspectHostStore(file)).toMatchObject({ verdict: 'rejected', code: 'host_store_migration_refused' });
    expect(() => HostStore.open(file)).toThrow('cannot move to schema 19');
    expect(digest(file)).toBe(before);
    expect(existsSync(`${file}.schema-19`)).toBe(false);
    expect(readFileSync(`${file}.schema18`, 'utf8')).toBe('prior backup');
  });

  it('keeps the schema-17 file as <store>.schema17, replacing an older backup, and puts schema 19 at the main path with its mode', () => {
    const file = store17([[1, JSON.stringify({ ...finance, id: 'w1' })]]);
    const folded = new DatabaseSync(file);
    try { folded.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } finally { folded.close(); }
    if (process.platform !== 'win32') chmodSync(file, 0o600);
    writeFileSync(`${file}.schema17`, 'an earlier run');
    const before = digest(file);
    migrateHostStore(file, NEW_SCHEMA, 17);
    expect(digest(`${file}.schema17`)).toBe(before);
    expect(statSync(`${file}.schema17`).mode).toBe(statSync(file).mode);
    if (process.platform !== 'win32') {
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(statSync(`${file}.schema17`).mode & 0o777).toBe(0o600);
    }
    const migrated = new DatabaseSync(file, { readOnly: true });
    try {
      expect(migrated.prepare(`SELECT value FROM meta WHERE key = 'schema'`).get()).toEqual({ value: 19 });
    } finally {
      migrated.close();
    }
  });

  it('moves base main\'s goldens: a row with no faithful form becomes a placeholder, the others round-trip', () => {
    const [w01, w06, w08, w09] = [schema17('w01', 1), schema17('w06', 6), schema17('w08', 8), schema17('w09', 9)];
    const turkey = JSON.stringify({ ...JSON.parse(oldWidget('text', { markdown: 'Turkey: inflation eased.' })), id: 'w90' });
    // The narrative's figures are w09's market cap and w08's P/E in fin-ui units; it cites w01, which has no subject,
    // and w06, which is degraded and whose title fails its own number check.
    const report = oldReport([w01, w06, w08, w09], undefined, 'HBLH: market cap 152.8bn, P/E 11.4倍, ROE 14.2%.');
    const file = store17([[1, JSON.stringify(w01)], [6, JSON.stringify(w06)], [8, JSON.stringify(w08)], [9, JSON.stringify(w09)], [90, turkey]], [[2, 3, ...report]]);
    migrateHostStore(file, NEW_SCHEMA, 17);
    const migrated = new DatabaseSync(file, { readOnly: true });
    try {
      const widgets = new Map((migrated.prepare('SELECT id, record FROM widgets ORDER BY id').all() as { id: number; record: string }[])
        .map(row => [`w${row.id}`, JSON.parse(row.record) as { components: Record<string, unknown>[]; bindings: object }]));
      for (const [id, record] of widgets) expect(restores(id, 'card', record)).toBe(true);
      const upgraded = [...widgets].filter(([, record]) => record.components.some(component => component.component === 'UpgradeRequired')).map(([id]) => id);
      expect(upgraded).toEqual(['w1', 'w6', 'w90']);
      expect(widgets.get('w90')!.components).toEqual(placeholder);
      expect(Object.keys(widgets.get('w8')!.bindings)).toHaveLength(1);
      const { record } = migrated.prepare('SELECT record FROM reports').get() as { record: string };
      const migratedReport = JSON.parse(record) as { components: Record<string, unknown>[]; bindings: object };
      expect(restores('r2', 'report', migratedReport)).toBe(true);
      expect(Object.keys(migratedReport.bindings)).toEqual(['b_2', 'b_3']);
      expect(migratedReport.components.filter(component => component.component === 'UpgradeRequired').map(component => component.id)).toEqual(['d0', 'd1']);
      expect(migratedReport.components).toContainEqual(expect.objectContaining({ id: 'n1', citations: ['d2', 'd3'] }));
    } finally {
      migrated.close();
    }
  });

  it('drops a report of base main\'s snapshots without subject, with its save receipts, and logs its id and rule only', () => {
    const [w01, w02, w08] = [schema17('w01', 1), schema17('w02', 2), schema17('w08', 8)];
    const kept = oldReport([w08], undefined, 'HBLH P/E 11.4倍.');
    const dropped = oldReport([w01, w02], undefined, 'Price moved.', 'r3');
    const file = store17([[1, JSON.stringify(w01)]], [[2, 1, ...kept], [3, 1, ...dropped]], `
      INSERT INTO artifact_saves VALUES ('drive', 'b', 'r2', 'report_pdf', 'f2'), ('drive', 'b', 'r3', 'report_pdf', 'f3'),
        ('onedrive', 'b', 'r3', 'report_table', 'o3'), ('onedrive', 'b', 'g3', 'page_html', 'p3');
      INSERT INTO notion_saves VALUES ('b', 'r2', 'report', 'n2', 1), ('b', 'r3', 'report', 'n3', 1);
      INSERT INTO cli_artifact_saves VALUES ('feishu', 'me', 'b/r2', 'markdown', 'x2', NULL, 1), ('feishu', 'me', 'b/r3', 'markdown', 'x3', NULL, 1);`);
    const logged: unknown[][] = [];
    const log = console.error;
    console.error = (...line: unknown[]) => { logged.push(line); };
    try {
      migrateHostStore(file, NEW_SCHEMA, 17);
    } finally {
      console.error = log;
    }
    expect(logged).toHaveLength(1);
    expect(/\br3\b.*\(no_ready_block\)$/.test(String(logged[0]![0]))).toBe(true);
    const migrated = new DatabaseSync(file, { readOnly: true });
    try {
      expect(migrated.prepare('SELECT id FROM reports').all()).toEqual([{ id: 2 }]);
      expect(restores('r2', 'report', JSON.parse((migrated.prepare('SELECT record FROM reports').get() as { record: string }).record))).toBe(true);
      expect(migrated.prepare('SELECT item_id FROM artifact_saves ORDER BY item_id').all()).toEqual([{ item_id: 'f2' }, { item_id: 'p3' }]);
      expect(migrated.prepare('SELECT page_id FROM notion_saves').all()).toEqual([{ page_id: 'n2' }]);
      expect(migrated.prepare('SELECT remote_id FROM connector_deliveries').all()).toEqual([{ remote_id: 'x2' }]);
      expect(migrated.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      migrated.close();
    }
  });

  it('drops a report that mounts one block twice, as schema 17 allowed, and the store still opens', () => {
    const [payload, items] = oldReport([good]);
    const twice = JSON.parse(payload);
    twice.spec.elements[0].children.push('d0_again');
    twice.spec.elements.push({ id: 'd0_again', type: 'data_block', props: { blockId: 'b_0', emphasis: 'compact' } });
    const file = store17([[1, JSON.stringify({ ...finance, id: 'w1' })]], [[2, 1, JSON.stringify(twice), items]]);
    const logged: unknown[][] = [];
    const log = console.error;
    console.error = (...line: unknown[]) => { logged.push(line); };
    try {
      migrateHostStore(file, NEW_SCHEMA, 17);
    } finally {
      console.error = log;
    }
    expect(logged).toHaveLength(1);
    expect(/\br2\b.*\(duplicate_block_id\)$/.test(String(logged[0]![0]))).toBe(true);
    const migrated = new DatabaseSync(file, { readOnly: true });
    try {
      expect(migrated.prepare('SELECT count(*) AS n FROM reports').get()).toEqual({ n: 0 });
      expect(migrated.prepare(`SELECT value FROM meta WHERE key = 'schema'`).get()).toEqual({ value: 19 });
    } finally {
      migrated.close();
    }
  });

  it('keeps the original store and WAL when report admission unexpectedly throws', () => {
    const file = store17([[1, JSON.stringify({ ...finance, id: 'w1' })]], [[2, 1, ...oldReport([good])]],
      "INSERT INTO artifact_saves VALUES ('drive', 'b', 'r2', 'report_pdf', 'f2');");
    const before = [digest(file), digest(`${file}-wal`)];
    const create = HostSurfaceItem.create;
    const spy = vi.spyOn(HostSurfaceItem, 'create').mockImplementation((config, ...args) => {
      if (config.itemId === 'r2') throw new Error('unexpected admission failure');
      return create(config, ...args);
    });
    try {
      expect(() => migrateHostStore(file, NEW_SCHEMA, 17)).toThrow('unexpected admission failure');
    } finally {
      spy.mockRestore();
    }
    expect([digest(file), digest(`${file}-wal`)]).toEqual(before);
    expect(existsSync(`${file}.schema-19`)).toBe(false);
    expect(existsSync(`${file}.schema17`)).toBe(false);
  });

  it('refuses while another connection keeps the checkpoint busy, leaving the WAL and a schema-17 store', () => {
    const file = store17([[1, JSON.stringify({ ...finance, id: 'w1' })]]);
    const reader = new DatabaseSync(file);
    try {
      reader.exec('BEGIN');
      reader.prepare('SELECT count(*) FROM widgets').get();
      const wal = digest(`${file}-wal`);
      expect(refusal(() => migrateHostStore(file, NEW_SCHEMA, 17))).toBe('checkpoint_busy');
      expect(digest(`${file}-wal`)).toBe(wal);
    } finally {
      reader.close();
    }
    expect(existsSync(`${file}.schema-19`)).toBe(false);
    expect(existsSync(`${file}.schema17`)).toBe(false);
    const store = new DatabaseSync(file, { readOnly: true });
    try {
      expect(store.prepare(`SELECT count(*) AS n FROM widgets`).get()).toEqual({ n: 1 });
      expect(store.prepare(`SELECT value FROM meta WHERE key = 'schema'`).get()).toEqual({ value: 17 });
    } finally {
      store.close();
    }
  });

  it('refuses a row that is not a schema-17 row and leaves the store and its WAL byte-identical', () => {
    const file = store17([[1, 'not json']]);
    const before = [digest(file), digest(`${file}-wal`)];
    expect(() => migrateHostStore(file, NEW_SCHEMA, 17)).toThrow(StoreMigrationRefused);
    expect([digest(file), digest(`${file}-wal`)]).toEqual(before);
    expect(existsSync(`${file}.schema-19`)).toBe(false);
    expect(existsSync(`${file}.schema17`)).toBe(false);
  });
});
