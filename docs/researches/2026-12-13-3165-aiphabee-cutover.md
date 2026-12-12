# AiphaBee desktop cutover rehearsal (#3163, #3165)

A disposable Linux x64 clone of AiphaBee `3161c9b5` ran its product tests against both SDK
`v0.52.0` and a local 0.53 candidate. The candidate used the desktop template at `5aceb47f7`,
Node 24.22.3 and Bun 1.4.5. The SDK PR carries the upstream changes only. AiphaBee still needs
its own port, validation against a released tag and platform packaging checks.

## Repeating the rehearsal

1. Keep the original app and lockfile together. In an isolated copy with the parent workspace
   installed, run `bun ci --ignore-scripts` and `bun run test aiphabee --maxWorkers 2` in
   `desktop/`. Save all downstream packages being changed, including finance projections.
2. Stage a fresh desktop template and reapply the product files and brand overlays. Install the
   local release dry run's SDK tarballs with matching transitive overrides. Replace the old
   UI runtime dependency with the candidate template's dependencies. Run
   `node_modules/.bin/byok-agent upgrade check --from 0.52.0 --json`.
   This build reported 26 distinct breaking entries, all with matching headings in the generated
   Host upgrade guide, and eight additive entries. Exit 2 required action. Nine installed SDK
   packages resolved to 0.53.0. The desktop did not install cloud-dataplane.
   Repeating with `--from 0.53.0` returned `pass` for the installed versions.
3. In [the product extension](../../examples/desktop-bot-app/extensions/host.ts), dispatch the
   product's two child commands in `runArgvRole`. Build the account, inbound MCP, meter and Bot
   toolsets in `createExtensions` with the resolved helper executable, entry and native asset root.
   Supply `snapshotSources` for the exact product toolset, server and approved finance producers.
   Exclude the bundled `xlsx` skill in the brand config. Map each shipped private workspace by name
   and path and declare the Excel Wasm binary in
   [the packaging extension](../../examples/desktop-bot-app/extensions/packaging.mjs).
4. Run the same product tests and `bun run typecheck`. For a standalone copy, vendor the matching
   `scripts/testing/host-turn.ts` and market-data test fixture pair and adjust three test imports.
   This copy excluded `src/host/notion/notion.test.ts` from typechecking because it imports three
   private client sources. Keep that test in SDK CI. See the [fork guide](../../examples/desktop-bot-app/FORKING.md).
5. Run `bundleHost` from `scripts/package/bundle-host.mjs` for `cjs` and `sea` in separate
   empty directories. Pass the SEA metafile and output directory to `hostLicenseInventory` and
   `licenseReport`. Run the two product commands under each artifact in a temporary home.
   Send MCP `initialize`, `notifications/initialized`, `tools/list` and `tools/call` over stdio.
6. Stop the candidate. Restore the saved desktop and finance package together, reinstall with
   the old lockfile, check `git diff --quiet HEAD -- desktop packages` and rerun the baseline tests.

## Observations

| Check | Result |
| --- | --- |
| Product tests | Baseline 62/62. Before adapting the fork, 59/62. Ported candidate 63/63 in 11 files, including one new refusal case. Rollback 62/62. |
| Registration | Three additional factory checks passed with mocked platform selection and memory custody. macOS and Windows selected account and meter. Linux retained its existing no-account behavior. |
| Product behavior | Offline device-code and credit tests, encrypted remote relay, workspace RPC, inbound and locked Bot finance, and Excel passed. No live account, external data provider or hosted service was exercised. |
| Packaged commands | CJS and Linux SEA each listed 39 finance and four Excel tools. Both produced a relative-trend snapshot from supplied price rows and wrote an Excel formula whose inspected result was 7 for 3 + 4. |
| License gate | Seven declared private packages initially left three refused. After verifying ownership and listing all ten explicitly, 173 third-party packages had zero refusals. The inventory included the Excel Rust Wasm notice. |
| Rollback | Tracked desktop and workspace package sources matched the original commit and the restored dependency tree included UI runtime 0.52.0. |

The three initial failures exposed product migration work. New Bots need an explicit autonomy
choice. The finance tests now use same-task snapshot resolution, gen-ui widget admission and
`composeReport`. The test port supplied source-bound subjects to single-security projections,
omitted a projection when the subject was absent and removed model-authored security codes.
Confirm the actual provider supplies the required identity before enabling these projections.
The product also needs localized role starters and the updated TypeScript library target.

## What the counts measure

Compare each template file byte-for-byte with its counterpart in the staged desktop, then
regenerate the `UPSTREAM.json` categories locally. No template path was missing. These are
candidate counts. The downstream tag checker requires a published tag and exact registry pins.

| Category | 0.52 | Staged 0.53 |
| --- | ---: | ---: |
| Changed upstream files | 49 | 36 |
| Of which under `src/host/` | 8 | 3 |
| Of which under `scripts/package/` | 5 | 0 |
| Product-only files | 54 | 50 |
| Vendored upstream files | 11 | 13 |

The three remaining Host changes are test fixture imports. The two extension files count as
changed. The overall delta also includes three native branding overrides made redundant by SDK
product constants and two UI test paths absent from the new template. Recheck the associated
UI behavior separately. The four product-only removals were the two obsolete notice and CI
keychain helpers and their tests. Before removing downstream keychain routing, change macOS CI
to set `CI=true` and `BYOK_CI_MACOS_KEYCHAIN_PATH` to the dedicated absolute keychain path.
Check isolation on the runner before any sign-in test.

This rehearsal covers the application and dependency rollback. A live rollback also requires
the matching pre-upgrade data snapshot. For schema 15, retain that snapshot before explicit
**Start fresh** to schema 18, re-pair and reconfirm permissions. Never open the new store with
the old executable. Signed installers, native keychain custody, macOS and Windows packaging,
the NSH UI suite and performance comparisons remain outside this run.

## Separate data rollback drill

A second fixture used the actual AiphaBee `3161c9b5` HostStore and HostLedger modules with
synthetic Bot, room and input records, a v2 permissions file and in-memory credentials.
The 0.53 precheck refused the schema 15 store unchanged. After a snapshot and one explicit
**Start fresh**, the new Host opened an empty schema 18. For each of `store.sqlite`, `k8.sqlite`
and `permissions.json`, the SHA-256 digest in both the moved-aside data and the retained snapshot
matched the original. Opening a restored copy in the 0.52 Host returned the original Bot and room
roster. This checks local file recovery. It does not transfer prior conversations or authorizations
into 0.53 or test a live account, OS keychain or the packaged recovery UI.

Re-run the [Host tests](../../examples/desktop-bot-app/src/host/host.test.ts) and
[conversion tests](../../examples/desktop-bot-app/src/host/store/migrate-18.test.ts) before
selecting a release. Only schema 17 has an automatic converter. A populated Notion or CLI receipt
table missing the saved revision blocks conversion. Review the
[upgrade instructions](../releases/next/2975.md) for reports that cannot be admitted in schema 18.
