# Desktop extension preview and CLI recovery (#3166)

Baseline `064209a36` is the frozen #3168 candidate. This experiment belongs after 0.53.
The first preview at `a4cb5b382` adds two local Bridge methods with no change
to SQLite DDL. The [second experiment](#delivery-recovery-in-schema-19) at
`c4725cea6` changes the desktop store. Neither changes public SDK exports.
Use a disposable store and a matching Host for each experiment.

## First preview on schema 18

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

### Cost and rollback of the first preview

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

## Delivery recovery in schema 19

The schema-18 preview models a missing first receipt as an empty remote ID.
Two independent SQLite connections read the same pending revision. Both
could replace the reservation at that revision, even if one review was
already stale. For both Feishu and DingTalk, accepted replacements fell
from two to one when the update required the original attempt ID. This
counts successful reservations. The experiment sent no remote requests.

- **Scope and complexity.** Between `a4cb5b382` and `c4725cea6`, production
  TypeScript grew by 187 lines (+407 / −220) and tests by 323 (+403 / −80).
  The diff includes the four capability declarations, common startup and
  storage migration. One CLI-specific table became two generic tables.
  This adds a migration and four explicit states. The old empty ID convention
  and four HostStore receipt methods have no runtime fallback. One implementation
  handles both vendors. Drive, OneDrive and Notion still own their receipts.
- **Local performance.** On Linux x64, Node 24.22.3, SQLite 3.54.1, WAL with
  FULL synchronization, warm up once per version. Alternate the leading
  version over seven pairs of fresh on-disk databases. In each, look up 500
  unique Markdown artifacts for one Feishu account and record their first saves.
  Time only the lookup, reservation and local receipt operations including
  dispatch in schema 19. Exclude open, close, rendering and all vendor work.
  Count changed rows with `total_changes()`. After each batch, reopen and
  compare ID, URL and revision. Check that a second account sees no rows.

| Seven measured batches | Schema 18 preview | Schema 19 |
| --- | ---: | ---: |
| Median ms per 500 creates | 408.40 | 504.16 |
| Range in ms | 347.25–754.97 | 426.61–670.82 |
| Changed rows per batch | 1,000 | 1,501 |
| Receipts verified after reopening | 3,500 / 3,500 | 3,500 / 3,500 |

The median difference was +0.192 ms per first save (+23.45%). The ranges
overlap. This shared-machine sample cannot predict end-to-end latency.
The extra changes are one connection and 500 transitions to `in_flight`.

- **Reliability.** The [two-adapter suite](../../examples/desktop-bot-app/src/host/cli-connectors/recovery.test.ts)
  passed 36 cases. A simulated provider could return a verified receipt on
  lookup without another create. Account changes, failed reads and late
  responses could not commit a mismatched attempt. The two bundled CLIs
  lack exact read-back. They retain the manual check. The [store tests](../../examples/desktop-bot-app/src/host/store/deliveries.test.ts)
  cover two connections and a third synthetic adapter with no Bot grant.
- **Interrupted process.** A Linux child wrote synthetic records for both
  adapters to an on-disk WAL and terminated itself with SIGKILL without
  closing SQLite. Reopen twice, calling `deliveries.recover()` before queues
  on each start. For 18 → 19, confirmed IDs survived and empty IDs stayed
  uncertain. For 19 → 19, an ordinary preparation was cleared. An in-flight
  create and a reviewed preparation both stayed uncertain. SQLite quick and
  foreign key checks passed. This exercises process loss, with no power-loss
  or vendor availability claim.
- **Migration and rollback.** The 33 migration cases passed. Separate runs
  used four historical schema-17 definitions (`8c4e8b446`, `e576a78a9`,
  `2ceb256ec`, `372e5f74e`) and the schema-18 HostStore from `a4cb5b382`.
  Each direct conversion retained the source file digest in the matching
  backup. The original schema-18 Host reopened its backup with the original
  roster and confirmed and pending receipts. Stop the new Host before rollback.
  Retain the newer data separately, restore the matched pre-test backup and
  original build, then reconcile external changes before enabling writes.
- **Maintenance.** Adding a storage identity no longer changes the schema or
  confers a Bot grant. A product still needs a trusted binding, its permission
  checks and an adapter with tested recovery semantics. Run the following
  in the desktop app to exercise those boundaries.

```sh
bun run test --maxWorkers=1 extensions src/host/market-data/market-data.test.ts src/host/cli-connectors src/host/store/deliveries.test.ts src/host/store/migrate-18.test.ts src/host/connectors/connectors.test.ts
```

The built-in market declaration matched nine approved reads and five
trusted snapshot sources. In-memory esbuild graphs for the empty product
and read-only starter contained no market modules or package imports.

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
