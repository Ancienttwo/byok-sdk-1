# Desktop extension preview and CLI recovery (#3166)

Baseline `064209a36` is the frozen #3168 candidate. This experiment belongs after 0.53.
The follow-up adds two local Bridge methods. SDK exports and SQLite tables stay unchanged.
The stored values do have new meaning. Use a disposable store.

## What the tests distinguish

Run `bun run test src/host/cli-connectors/recovery.test.ts --maxWorkers=1` in
`examples/desktop-bot-app`. The fixture reopens an on-disk HostStore, rebuilds the queue
and uses the actual Feishu and DingTalk adapters. A fake CLI keeps the remote object
count across restarts. The two adapters each run the same cases.

| Measurement per adapter | Before | With reservation and grant checks |
| --- | ---: | ---: |
| Account A documents after a lost reply and restart | 2 | 1 |
| Account B documents under the same title | 1 | 1 |
| Uploads after losing the local commit and trying again | 2 | 1 |
| Stale automatic writes after account switch | 1 | 0 |
| Stale automatic writes after revocation | 1 | 0 |

The original suite went from 2/10 to 10/10. Two added cases then exposed a second
problem. A stale grant was counted as a failed revision even though no write had
started. Skipping that attempt without marking failure changed 10/12 to 12/12.
Both providers now accept a fresh grant for the same revision. A manual save
works while the Bot switch is off. Confirmed IDs are updated in place.

The review follow-up adds ten cases to the same suite. All 22 passed with
one serial Host service per connector and on-disk SQLite. Tests cover a double
submission, changed receipt, expired or replaced confirmation, scope mismatch,
restart, a lost retry reply, and owner confirmation while automatic saves remain
blocked. A separate executable fixture removes the CLI after status succeeds
to exercise a real launch failure on Linux. Simulated vendor failures cannot
release the row by carrying an ENOENT code.

The isolated NSH 0.9.0 harness passed 10 menu and 5 localization cases with a
simulated bridge and stand-ins for native modules. The full native shell still
requires platform CI. No OS crash or live vendor outage was simulated at the
process level. An owner can confirm absence and retry a report, but cannot
bind an existing remote document. There is no verified remote read-back.
See [ADR-0087](../adr/ADR-0087-connector-switches-act-by-themselves.md#recovery-check-for-downstream-extensions).

## Cost and rollback

- **Complexity.** The first preview at `463a42726` added 79 lines and removed
  31 across the CLI service and automatic queue. The review adds a local
  one-shot confirmation per connector. A receipt lookup now has three outcomes, absent, pending and confirmed.
  Both vendors reuse the same logic. An empty remote ID is reserved for pending.
- **Local performance at `463a42726`.** Node 24.22.3 on Linux, SQLite WAL, a new on-disk store per
  batch, alternating order, one warm-up and seven measured batches per version.
  For 500 unique Markdown artifacts under one account, time the lookup and successful
  local receipt commits, excluding store open, close, staging and vendor calls.
  The candidate also reserves before each put. The median rose from 165.76 ms to
  287.30 ms per batch (about 0.24 ms more per first save). SQLite total changes
  went from 500 to 1,000. The two stores had identical `sqlite_schema` entries.
  These measurements exclude the later owner review path and end-to-end latency.
- **Maintenance.** Both connectors use the existing account-scoped table and the
  same regression suite. An older Host can misread a pending row as success.
  Retain the test store for investigation. Restore the previous binary together
  with its matching pre-test backup and reconcile external changes before resuming.
  Do not point an older Host at the changed store.

## Template checks

Follow the [fork guide](../../examples/desktop-bot-app/FORKING.md#try-a-read-only-extension-in-a-disposable-fork).
A separate directory used locally packed 0.53.0 candidate dependencies, the shared
compiler settings and temp setup copied locally, and SDK inlining for fixture mocks.
Replacing the Host export with the starter passed type checking and 18 extension,
market and Notion tests. In a separate portable run, all four tests using the
shared Host turn helper passed. The SDK checkout retains its private Notion wire test.

In a disposable workspace copy, CJS and Linux SEA Hosts both listed only
`renewals_due`, returned one synthetic contract for seven days and rejected zero
days with `-32602`. Neither bundle included Market data inputs. This is a local
rehearsal. Independent developer reproduction, native UI execution, live vendor
checks and the two-tenant SaaS exercise remain outstanding.
