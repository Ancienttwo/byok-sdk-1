import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  CLI_CONNECTOR_MISSING, CLI_CONNECTOR_SAVE_PENDING,
  type CliAuthProgress, type CliConnectionState, type CliConnectorView, type CliLoginMode, type CliSaveParams,
} from '../../bridge/domains/cli-connectors.ts';
import { trackCliWrite, type managedCli } from './cli.ts';
import { SignInExpiredError, type Account, type CliStatus, type ConnectorCli, type SavedRemote } from './vendors.ts';

export interface StoredCliArtifact extends SavedRemote {
  readonly rev: number;
}

type SaveTarget = Pick<CliSaveParams, 'artifactId' | 'format' | 'rev'>;

export interface ArtifactSaves {
  get(account: string, artifact: Pick<CliSaveParams, 'artifactId' | 'format'>): StoredCliArtifact | { pending: true; rev: number } | undefined;
  reserve(account: string, artifact: SaveTarget, pendingRev?: number): boolean;
  release(account: string, artifact: SaveTarget): boolean;
  put(account: string, artifact: Pick<CliSaveParams, 'artifactId' | 'format'>, remote: StoredCliArtifact): void;
}

export class CliSavePendingError extends Error {
  constructor() { super(CLI_CONNECTOR_SAVE_PENDING); }
}

export class CliLaunchError extends Error {
  constructor() { super('The connector CLI could not start. Ask the owner to check the installation and try again.'); }
}

export class CliMissingError extends Error {
  constructor() { super(CLI_CONNECTOR_MISSING); }
}

/** Selection went stale before any write. A future grant or account change may select it again. */
export class CliAutoSaveSkipped extends Error {}

export interface AutomaticCliSave {
  readonly account: string;
  enabled(): boolean;
}

const STATUS_TIMEOUT = 15_000;
const OPERATION_TIMEOUT = 360_000;
const LOGIN_TIMEOUT = 600_000;

export class CliConnectorService {
  #state: CliConnectionState = 'none';
  #auth: CliAuthProgress | undefined;
  #login: { abort: AbortController; done: Promise<void> } | undefined;
  // One review per connector. Never persist it, pass it to the vendor or accept it from the automatic queue.
  #review: (SaveTarget & { account: string; pendingRev: number; confirmationId: string; expires: number }) | undefined;
  #operations: Promise<unknown> = Promise.resolve();
  #closing = new AbortController();

  constructor(
    private readonly cli: ReturnType<typeof managedCli>,
    private readonly vendor: ConnectorCli,
    private readonly artifacts: ArtifactSaves,
    private readonly scratchRoot: string,
    private readonly emit: (event: CliAuthProgress) => void,
    private readonly shutdown?: AbortSignal,
    private readonly onConnected?: () => void,
  ) {}

  #signal(timeout: number): AbortSignal {
    const deadline = AbortSignal.timeout(timeout);
    const signals = [deadline, this.#closing.signal];
    if (this.shutdown) signals.push(this.shutdown);
    return AbortSignal.any(signals);
  }

  #view(): CliConnectorView {
    return { state: this.#state, ...(this.#login && this.#auth ? { auth: this.#auth } : {}) };
  }

  #queue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.#operations.then(operation);
    this.#operations = next.catch(() => {});
    return next;
  }

  async #status(signal: AbortSignal, required = false): Promise<CliStatus> {
    signal.throwIfAborted();
    if (await this.cli.present()) return this.vendor.status(this.cli.run, signal);
    if (required) throw new CliMissingError();
    return { state: 'none' };
  }

  #observe(status: CliStatus, notify = true): void {
    if (status.state !== 'connected' || this.#review?.account !== status.account.key) this.#review = undefined;
    const previous = this.#state;
    if (status.state !== 'none' || this.#state !== 'needs_admin') this.#state = status.state;
    if (notify && previous !== 'connected' && this.#state === 'connected') this.onConnected?.();
  }

  view(): Promise<CliConnectorView> {
    return this.#queue(async () => {
      if (!this.#login) this.#observe(await this.#status(this.#signal(STATUS_TIMEOUT)));
      return this.#view();
    });
  }

  connect(mode: CliLoginMode): Promise<CliConnectorView> {
    return this.#queue(async () => {
      this.#review = undefined;
      if (this.#login) return this.#view();
      const previous = this.#state;
      const abort = new AbortController();
      const signal = AbortSignal.any([abort.signal, this.#signal(LOGIN_TIMEOUT)]);
      signal.throwIfAborted();
      const update = (event: CliAuthProgress) => {
        this.#auth = event;
        this.emit(event);
      };
      this.#state = 'signing_in';
      const done = Promise.resolve().then(async () => {
        let connected = false;
        try {
          await this.cli.provision(signal);
          let status = await this.#status(signal);
          if (status.state !== 'connected') {
            const outcome = await this.vendor.login(this.cli.run, status, mode, signal, event => {
              this.#state = event.state === 'needs_admin' ? 'needs_admin' : 'signing_in';
              update(event);
            });
            if (outcome === 'needs_admin') {
              if (this.#state !== 'needs_admin') update({ state: 'needs_admin', step: 'authorize' });
              this.#state = 'needs_admin';
              return;
            }
            status = await this.#status(signal);
          }
          signal.throwIfAborted();
          if (status.state !== 'connected') throw new Error('The CLI did not report a connected account');
          this.#state = 'connected';
          connected = true;
          update({ state: 'succeeded', step: 'authorize' });
        } catch (error) {
          const step = this.#auth?.step ?? 'authorize';
          const cancelled = abort.signal.aborted || this.#closing.signal.aborted || this.shutdown?.aborted;
          const timedOut = error instanceof SignInExpiredError || (error instanceof DOMException && error.name === 'TimeoutError');
          this.#state = this.#state === 'needs_admin' ? 'needs_admin' : previous;
          if (cancelled) update({ state: 'cancelled', step });
          else if (this.#state !== 'needs_admin') {
            update({ state: 'failed', step, code: timedOut ? 'sign_in_expired' : 'sign_in_failed' });
          }
        } finally {
          this.#auth = undefined;
          this.#login = undefined;
          if (connected) this.onConnected?.();
        }
      });
      this.#login = { abort, done };
      return this.#view();
    });
  }

  cancel(): Promise<CliConnectorView> {
    return this.#queue(async () => {
      this.#login?.abort.abort();
      await this.#login?.done;
      return this.#view();
    });
  }

  disconnect(): Promise<CliConnectorView> {
    return this.#queue(async () => {
      this.#review = undefined;
      this.#login?.abort.abort();
      await this.#login?.done;
      const signal = this.#signal(STATUS_TIMEOUT);
      if ((await this.#status(signal)).state !== 'none') await this.vendor.logout(this.cli.run, signal);
      this.#state = 'none';
      return this.#view();
    });
  }

  async #account(signal: AbortSignal): Promise<Account> {
    if (this.#login) throw new Error('Finish connector sign-in before using this connection.');
    const status = await this.#status(signal, true);
    this.#observe(status);
    if (status.state !== 'connected') throw new Error('Connect this account in Settings › Connections.');
    return status.account;
  }

  /** The connected vendor account key, or undefined while disconnected or signing in. */
  connectedAccount(): Promise<string | undefined> {
    return this.#queue(async () => {
      if (this.#login) return undefined;
      const status = await this.#status(this.#signal(STATUS_TIMEOUT));
      this.#observe(status, false);
      return status.state === 'connected' ? status.account.key : undefined;
    });
  }

  #receipt(account: string, input: Pick<CliSaveParams, 'artifactId' | 'format'>): StoredCliArtifact | undefined {
    const receipt = this.artifacts.get(account, input);
    if (receipt && 'pending' in receipt) throw new CliSavePendingError();
    return receipt;
  }

  saved(input: Pick<CliSaveParams, 'artifactId' | 'format'>): Promise<StoredCliArtifact | undefined> {
    return this.#queue(async () => {
      if (this.#login) return undefined;
      const status = await this.#status(this.#signal(STATUS_TIMEOUT));
      this.#observe(status);
      return status.state === 'connected' ? this.#receipt(status.account.key, input) : undefined;
    });
  }

  prepareRetry(target: SaveTarget): Promise<{ confirmationId: string }> {
    return this.#queue(async () => {
      this.#review = undefined;
      const account = await this.#account(this.#signal(STATUS_TIMEOUT));
      const receipt = this.artifacts.get(account.key, target);
      if (!receipt || !('pending' in receipt) || target.rev < receipt.rev) throw new Error('No matching pending save.');
      const confirmationId = randomUUID();
      this.#review = { ...target, account: account.key, pendingRev: receipt.rev, confirmationId, expires: Date.now() + 300_000 };
      return { confirmationId };
    });
  }

  save(input: CliSaveParams, automatic?: AutomaticCliSave, confirmedAbsent?: string): Promise<StoredCliArtifact> {
    return this.#queue(async () => {
      const signal = this.#signal(OPERATION_TIMEOUT);
      const account = await this.#account(signal);
      if (automatic && account.key !== automatic.account) throw new CliAutoSaveSkipped('The connected account changed.');
      const review = confirmedAbsent === undefined ? undefined : this.#review;
      if (confirmedAbsent !== undefined) {
        this.#review = undefined;
        if (automatic || !review || review.confirmationId !== confirmedAbsent || review.expires <= Date.now()
          || review.account !== account.key || review.artifactId !== input.artifactId
          || review.format !== input.format || review.rev !== input.rev) throw new Error('Review the pending save again.');
      }
      const existing = review ? undefined : this.#receipt(account.key, input);
      if (automatic && existing && existing.rev >= input.rev) return existing;
      await mkdir(this.scratchRoot, { recursive: true, mode: 0o700 });
      const cwd = await mkdtemp(path.join(this.scratchRoot, 'artifact-'));
      const write = trackCliWrite(this.cli.run);
      let reserved = false;
      try {
        const file = `artifact.${input.format}`;
        if (input.format !== 'markdown') {
          await writeFile(path.join(cwd, file), input.content, { encoding: input.format === 'pdf' ? 'base64' : 'utf8', mode: 0o600 });
        }
        signal.throwIfAborted();
        if (automatic && !automatic.enabled()) throw new CliAutoSaveSkipped('The Bot connector is off.');
        // Commit before launching the first write. A timeout, crash or lost local commit cannot prove
        // a create failed. An earlier confirmed ID instead targets an overwrite on both providers.
        if (!existing) {
          reserved = this.artifacts.reserve(account.key, input, review?.pendingRev);
          if (!reserved) throw new CliSavePendingError();
        }
        const remote = input.format === 'markdown'
          ? await this.vendor.document(write.run, account, input, existing, cwd, signal)
          : await this.vendor.upload(write.run, account, file, `${input.title}.${input.format}`, existing, cwd, signal);
        const stored: StoredCliArtifact = { ...remote, rev: input.rev };
        this.artifacts.put(account.key, input, stored);
        return stored;
      } catch (error) {
        const launchFailure = write.launchFailure(error);
        if (reserved && launchFailure) {
          let released = false;
          try { released = this.artifacts.release(account.key, input); }
          catch { /* The reservation may still be present. Do not recommend retrying. */ }
          if (released) throw launchFailure === 'missing' ? new CliMissingError() : new CliLaunchError();
        }
        if (reserved) throw new CliSavePendingError();
        throw error;
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    });
  }

  sendToSelf(text: string): Promise<null> {
    return this.#queue(async () => {
      const signal = this.#signal(STATUS_TIMEOUT);
      await this.vendor.send(this.cli.run, await this.#account(signal), text, signal);
      return null;
    });
  }

  async close(): Promise<void> {
    this.#closing.abort();
    await this.#login?.done;
    await this.#operations;
  }
}
