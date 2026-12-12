# Optional Market data in the desktop Host (#3164)

## What changes for a fork

The reference product registers the MCP command, selectable toolset and trusted snapshot sources in
`examples/desktop-bot-app/extensions/host.ts`. A fork can omit all three with `export default {};`.
Both settings and the Bot editor use the product id to look up brand translations, with the Host's
wording as fallback. An unclaimed helper command exits with status 1. Only empty argv starts the
supervisor. The desktop wire format and SQLite schema stay unchanged in this patch.

## Three-way comparison

The shared base is SDK `v0.52.0` at `26836072ffd067ae4eede655530e710af7a66f97`.
The downstream checkout is AiphaBee `3161c9b5d815b62c1d7934deee134e58b1876559`.
For each SDK revision, intersect the three sets of relative paths from `git ls-tree -r` under
`examples/desktop-bot-app` in the SDK and `desktop` downstream. Compare each Git blob id to
the shared base. Additions and removals fall outside this count, so it measures overlap and
does not count merge conflicts.

| SDK comparison point | Shared | Unchanged | SDK only | AiphaBee only | Both |
| --- | ---: | ---: | ---: | ---: | ---: |
| Reproduction of the issue counts at `611355ae3dd46bf2210d2bebf31106da9eae0b17` | 585 | 346 | 190 | 16 | 33 |
| Main after #3154 at `02e47309521da326dc00dc638c3dbf9c603cb009` | 585 | 343 | 193 | 16 | 33 |

AiphaBee's `desktop/UPSTREAM.json` records 49 changed paths, 54 added and 11 vendored.
Of the 49 changed paths, 8 are in `src/host/` and 5 in `scripts/package/`. The downstream
`src/host/permissions/product-toolsets.ts` and its SDK 0.52 base have identical Git blob
`f18e02f91d819927554a98defbe3934dd4f2e18a`. The SDK has since added selectable defaults.

| Execution path | Entry and responsibility | Measurement scope |
| --- | --- | --- |
| Basic | `examples/basic/server.ts` embeds the SDK server in Hono and pairs a separate daemon. | Unchanged, no timing sample. |
| Personal (L) | `examples/desktop-bot-app/src/host/supervise.ts` loads the product extension. `launch.ts` routes commands or enters supervision and `composeHost` builds the local server, daemon and Bot domains. | Fresh local Host below. |
| Hosted (H) | `examples/hosted-bot-collaboration/src/store.ts` implements the K8 commit contract in Postgres. | Unchanged, no Postgres timing sample. |

AiphaBee's `desktop/aiphabee/account.ts` implements `ProductAccountAdapter` on the Personal Host.
The `remote-bridge-v1` connection reaches its existing owner handlers. The Host tests below use an
in-process paired account. They exclude relay timing and do not establish hosted service performance.

## Policy decision and reliability

Keep the current pure `productToolsetPolicy`. The fork declares two different behaviors through
the same inputs. Extracting a new public interface would remove no duplicate policy in this pair.

| Declaration | Attachment | Declared reads |
| --- | --- | --- |
| Reference Market data | Selectable, initially selected if a slot is available | Allow |
| AiphaBee finance | Required for all Bots | Allow |
| AiphaBee Excel | Required for all Bots | Ask |

The SDK tests model the two downstream declarations with fixtures. They cover an empty set, duplicate
and reserved names, the 16-slot ceiling, per-Bot opt-out across restart and same-task financial widget
evidence. A fresh store and a previously seeded store both exercised Bot save, task admission, tool
approval, card rejection, cancellation and reopening with the product omitted.

The existing `default_toolset:<id>` marker distinguishes formerly seeded products from unrecognized
ids. Withdrawal detaches the marked selection once on active Bots, retaining unrelated custom and
unknown ids for normal validation. It never rewrites frozen execution requirements. Restoring the
declaration requires existing Bots to opt back in. Changing a default to optional while retaining
the selectable tool preserves selections.

From `examples/desktop-bot-app`, `bun run typecheck` passed and
`bun run test src/host/host.test.ts src/host/market-data/market-data.test.ts --maxWorkers=2`
passed 63 of 63 tests. These checks exclude the native NSH UI suite.

## Isolated desktop measurements

The comparison used the integrated #3154, #3156 and #3124 sources at
`20938e06987b3a7f0ee6e2d7b0d197cbc786bc34` and the isolated #3164 change at
`92ddcb6ac5fdaddd5a25adf7db9b6698ec6ad810`. The same patch was integrated as
`5ffd1cecfba6d7bf7cef6e704c36ca2d11b46bf2` (stable patch id `72be05c7d7466d821dfce95fb8f80f7f72a9dc66`).

For dependency reachability, bundle `src/host/supervise.ts` with esbuild 0.28.1 using Node ESM,
external packages and a metafile. In the omitted variant load an empty extension module.
Local inputs were 219 before, 219 with the reference extension and 217 without it. The omitted
graph contained zero Market data modules, package imports or copies of the MCP command. This
count excludes the contents of external dependencies and packaged assets.

For latency, run seven fresh Node 24.22.3 processes per variant on Linux x86-64. Rotate the three
variants by one position each round. Each process uses a fresh temporary home and store, an
in-memory device credential backend, an offline effects fetch and the test login-shell snapshot.
Bundle a small ESM driver around `composeHost`, keeping packages external. Use the original fixed
declarations for the baseline, the actual `createExtensions` output for the reference, or an empty
object for omission. Read `permissions.view` to confirm the expected product rows before closing.

- Cold start uses Node's `performance.now()` immediately after `daemon.whenOpen` resolves.
- Composition measures setup of the test options and declarations through resolution of `composeHost`.
- RSS is `process.memoryUsage().rss` at daemon readiness. This excludes child processes.

| Variant | Cold start, ms | Composition, ms | RSS, MiB |
| --- | ---: | ---: | ---: |
| Fixed declarations | 2596.6 (2194.9–4476.4) | 1380.3 (1055.7–2492.0) | 147.1 (146.8–148.7) |
| Reference extension | 2691.6 (1733.3–3601.8) | 1545.9 (811.4–2106.2) | 147.6 (146.9–161.7) |
| Extension omitted | 2796.4 (2006.9–5187.2) | 1658.3 (934.2–3120.5) | 148.7 (136.2–154.5) |

Values are medians with the observed minimum and maximum in parentheses. All 21 processes reached
daemon readiness with the expected rows. The later medians were higher and the ranges overlap on
this shared runner. These samples establish a baseline only. They exclude native shell startup,
packaging, external services and end-to-end first-task latency.

## Packaged role check

With the integrated sources at `23ca9d152`, copy the app into a disposable SDK checkout with
its built packages. Run `buildHostExecutable` on `src/host/supervise.ts` for each format, then repeat
with only `extensions/host.ts` replaced by `export default {};`. Start each output with a fresh
home and the `byok-desktop-market-data-mcp` argument. Send MCP `initialize`,
`notifications/initialized` and `tools/list` on stdio, then close stdin.

| Linux x86-64, Node 24.22.3 | Reference bytes | Omitted bytes | Reference tools / exit | Omitted tools / exit |
| --- | ---: | ---: | ---: | ---: |
| CJS | 35,799,972 | 35,537,798 | 9 / 0 | 0 / 1 |
| SEA | 162,860,224 | 162,598,080 | 9 / 0 | 0 / 1 |

Both build graphs fell from 3,677 to 3,664 inputs. The reference includes the market package,
identity and MCP server. The omitted build includes none of them and rejects the retired command
without entering supervision. These sizes cover the Host executable only. Roll back by restoring
the three product registrations together and reviewing existing Bot selections before enabling
them again. The comparison exercises discovery offline and excludes provider data and installers.
