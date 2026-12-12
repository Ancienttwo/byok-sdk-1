## Desktop web page artifacts, store schema 18 and bridge 31 (#3039)

Manifest entry `desktop-host-store-v16` (with #3058) covers the store schema 18 that also holds web page artifacts (ADR-0070 S1).

- **Host store schema 18.** `store.sqlite` adds `pages` and `page_versions` metadata tables (and `meta.page_seq`); each version's static MCP Apps shell HTML file is stored immutably under `<hostStorageRoot>/host/pages/<botId>/<pageId>/v<N>.html`. Follow #3058 for the desktop store upgrade and backup procedure.
- **Bridge version 31 additions.** Folded into `BRIDGE_VERSION = 31` (`EXPECTED_BRIDGE_VERSION = 31`): `shell.openPage` (`{ botId, pageId, version? } → { path }`), `shell.savePage` (`{ botId, pageId, version? } → { path } | null`), and shell-only `bot.pageFile` (`{ botId, pageId, version? } → { path, name }`). Package the desktop Host and shell together. Transcript items and `bot.library` now include `kind: 'page'` entries keyed `g<pageId>`.
