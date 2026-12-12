import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

// Account keys are opaque vendor identities. Neither a connection nor a delivery grants access.
// Only a validated Host adapter may select a connector. Adding one requires no SQL enum change.
export const DELIVERY_SCHEMA = `
CREATE TABLE connector_connections (
  connector TEXT NOT NULL CHECK (length(trim(connector)) > 0),
  account TEXT NOT NULL CHECK (length(trim(account)) > 0),
  PRIMARY KEY (connector, account)
) STRICT;
CREATE TABLE connector_deliveries (
  connector TEXT NOT NULL, account TEXT NOT NULL,
  artifact_id TEXT NOT NULL CHECK (length(trim(artifact_id)) > 0),
  format TEXT NOT NULL CHECK (length(trim(format)) > 0),
  rev INTEGER NOT NULL CHECK (rev >= 1), attempt TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL CHECK (state IN ('preparing', 'in_flight', 'uncertain', 'committed')),
  reviewed INTEGER NOT NULL DEFAULT 0 CHECK (reviewed IN (0, 1)),
  remote_id TEXT, url TEXT,
  CHECK ((state = 'committed' AND remote_id IS NOT NULL AND length(trim(remote_id)) > 0)
    OR (state <> 'committed' AND remote_id IS NULL AND url IS NULL)),
  PRIMARY KEY (connector, account, artifact_id, format),
  FOREIGN KEY (connector, account) REFERENCES connector_connections (connector, account)
) STRICT;`;

/** Inside the migration transaction. An empty ID in a preview build never proves absence. */
export function importCliReceipts(db: DatabaseSync): void {
  db.exec(`
    INSERT INTO connector_connections SELECT DISTINCT connector, account FROM main.cli_artifact_saves;
    INSERT INTO connector_deliveries (connector, account, artifact_id, format, rev, attempt, state, remote_id, url)
      SELECT connector, account, artifact_id, format, rev, 'legacy-' || hex(randomblob(16)),
        CASE WHEN remote_id = '' THEN 'uncertain' ELSE 'committed' END, nullif(remote_id, ''), url
      FROM main.cli_artifact_saves;
    DROP TABLE main.cli_artifact_saves;`);
}

interface Target { readonly artifactId: string; readonly format: string }
interface Remote { readonly id: string; readonly url: string | null }
export interface Receipt extends Remote { readonly rev: number }
type Pending = { state: 'preparing' | 'in_flight' | 'uncertain'; attempt: string; rev: number };

/** Durable first creation. A known remote ID already makes subsequent overwrites target-specific. */
export class DeliveryOutbox {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  /** Once during Host startup, before opening queues. A reviewed retry never silently becomes automatic. */
  recover(): void {
    this.db.exec(`DELETE FROM connector_deliveries WHERE state = 'preparing' AND reviewed = 0;
      UPDATE connector_deliveries SET state = 'uncertain' WHERE state IN ('preparing', 'in_flight');`);
  }

  get(connector: string, account: string, target: Target): Receipt | Pending | undefined {
    const row = this.db.prepare(`SELECT state, attempt, rev, remote_id AS id, url FROM connector_deliveries
      WHERE connector = ? AND account = ? AND artifact_id = ? AND format = ?`)
      .get(connector, account, target.artifactId, target.format) as unknown as
        (Pending | (Receipt & { state: 'committed' })) | undefined;
    if (!row) return;
    return row.state === 'committed' ? { id: row.id, url: row.url, rev: row.rev }
      : { state: row.state, attempt: row.attempt, rev: row.rev };
  }

  prepare(connector: string, account: string, target: Target & { rev: number }, reviewedAttempt?: string): string | undefined {
    const attempt = randomUUID();
    const key = [connector, account, target.artifactId, target.format];
    if (reviewedAttempt !== undefined) {
      const changed = this.db.prepare(`UPDATE connector_deliveries SET attempt = ?, state = 'preparing', rev = ?, reviewed = 1
        WHERE connector = ? AND account = ? AND artifact_id = ? AND format = ? AND state = 'uncertain' AND attempt = ? AND rev <= ?`)
        .run(attempt, target.rev, ...key, reviewedAttempt, target.rev).changes;
      return changed === 1 ? attempt : undefined;
    }
    this.db.prepare('INSERT INTO connector_connections VALUES (?, ?) ON CONFLICT DO NOTHING').run(connector, account);
    const changed = this.db.prepare(`INSERT INTO connector_deliveries (connector, account, artifact_id, format, rev, attempt, state)
      VALUES (?, ?, ?, ?, ?, ?, 'preparing') ON CONFLICT (connector, account, artifact_id, format) DO NOTHING`)
      .run(...key, target.rev, attempt).changes;
    return changed === 1 ? attempt : undefined;
  }

  dispatch(attempt: string): boolean {
    return this.db.prepare("UPDATE connector_deliveries SET state = 'in_flight' WHERE attempt = ? AND state = 'preparing'")
      .run(attempt).changes === 1;
  }

  /** Only when the launcher can prove the sole write process did not start. */
  release(attempt: string): boolean {
    return this.db.prepare("DELETE FROM connector_deliveries WHERE attempt = ? AND state = 'in_flight' AND reviewed = 0")
      .run(attempt).changes === 1;
  }

  uncertain(attempt: string): void {
    this.db.prepare("UPDATE connector_deliveries SET state = 'uncertain' WHERE attempt = ? AND state = 'in_flight'").run(attempt);
  }

  commit(attempt: string, remote: Remote): boolean {
    return this.db.prepare(`UPDATE connector_deliveries SET state = 'committed', remote_id = ?, url = ?
      WHERE attempt = ? AND state IN ('in_flight', 'uncertain')`).run(remote.id, remote.url, attempt).changes === 1;
  }

  overwrite(connector: string, account: string, target: Target, previous: Receipt, remote: Receipt): boolean {
    return this.db.prepare(`UPDATE connector_deliveries SET rev = ?, remote_id = ?, url = ?
      WHERE connector = ? AND account = ? AND artifact_id = ? AND format = ? AND state = 'committed' AND remote_id = ? AND rev = ?`)
      .run(remote.rev, remote.id, remote.url, connector, account, target.artifactId, target.format, previous.id, previous.rev).changes === 1;
  }
}
