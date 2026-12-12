# Desktop extension preview and CLI recovery (#3166)

Baseline `064209a36` is the frozen #3168 candidate. This experiment belongs after 0.53.
No published SDK dependency, public export, Bridge method or SQLite table changed.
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

This reproduces a lost response or receipt, not an OS crash or a real vendor outage.
There is no verified remote read-back or unlock. An interrupted first attempt,
even immediately before dispatch, can leave the key blocked indefinitely.
The owner must check the provider. The Host never guesses from the title.
See [ADR-0087](../adr/ADR-0087-connector-switches-act-by-themselves.md#recovery-check-for-downstream-extensions).

## Cost and rollback

- **Complexity.** The CLI service and automatic queue gained 79 lines and removed
  31 together. A receipt lookup now has three outcomes, absent, pending and confirmed.
  Both vendors reuse the same logic. An empty remote ID is reserved for pending.
- **Local performance.** Node 24.22.3 on Linux, SQLite WAL, a new on-disk store per
  batch, alternating order, one warm-up and seven measured batches per version.
  For 500 unique Markdown artifacts under one account, time the lookup and successful
  local receipt commits, excluding store open, close, staging and vendor calls.
  The candidate also reserves before each put. The median rose from 165.76 ms to
  287.30 ms per batch (about 0.24 ms more per first save). SQLite total changes
  went from 500 to 1,000. The two stores had identical `sqlite_schema` entries.
  These measurements say nothing about end-to-end latency.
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
