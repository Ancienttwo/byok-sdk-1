---
schemaVersion: archcontext.adr/v1
title: Connector switches act by themselves
decidedAt: 2026-12-12
appliesTo:
  - capability.desktop.desktop-bot-app
---

# ADR-0087 Connector switches act by themselves

[Issue #3062](https://github.com/aimpact-inc/byok-sdk/issues/3062) · Extends [ADR-0075](./ADR-0075-google-connectors.md), [ADR-0076](./ADR-0076-remote-mcp-oauth.md), [ADR-0077](./ADR-0077-desktop-feishu-dingtalk-cli-connectors.md), and [ADR-0078](./ADR-0078-microsoft-365-connectors.md)

## Owner rule

A Bot's connector switch in **Bot settings › Tools** has one meaning across every connector: **on** lets the Bot use that connector by itself; **off** keeps that connector manual for the owner. Google Drive already followed this rule through `drive.pending` and renderer PDF auto-save. This decision extends the same rule to OneDrive, Notion, Feishu, DingTalk, and Outlook.

**Reuse across entry points, 2026-12-12 · [ADR-0088 D3](ADR-0088-sdk-capability-extensions.md).** Share the save operation and account-scoped receipt when the owner and an authorized Bot target the same artifact and format. Keep the trigger and its permission explicit. A manual save cannot enable automatic saves. Supporting one action does not imply another, e.g. creating an Outlook draft cannot grant sending. A downstream can add a destination by implementing the appropriate save operation while keeping its own account, format and recovery semantics.

## D1 · OneDrive report auto-save

The renderer builds report print PDFs, so the Host only lists what is pending:

- Bridge method `onedrive.pending` (params none → `{ botId, key }[]`, folded into unreleased bridge version 31) mirrors `drive.pending`.
- `HostStore.oneDrivePending()` selects reports of unarchived Bots whose `onedrive` switch is on and whose newest `rev` is not recorded in `artifact_saves` under `service = 'onedrive'` and `kind = 'report_pdf'`, oldest first.
- `OneDriveArtifacts.pending()` returns `[]` whenever Microsoft is not connected or lacks the OneDrive grant.

## D2 · Host-side report auto-save for Notion, Feishu, and DingTalk

Notion already builds page content from stored reports, and `reportMarkdown` (`src/widgets/report-markdown.ts`) builds Markdown directly from stored reports for Feishu and DingTalk without the renderer.

- **Revision tracking (store schema 17).** Introduced in pre-release schema 17. [ADR-0068 D7](./ADR-0068-gen-ui-a2ui.md#d7-host-store) covers the transition to schema 18.
  - `notion_saves` adds `rev INTEGER NOT NULL CHECK (rev >= 1)`.
  - `notion_account` keeps the app language sent with the last `notion.connect` (`{ locale: 'en' | 'zh' }`), which names the root page ("<Product> 作品" or "<Product> Artifacts"); `notion.save` takes no locale, so a save the Host starts by itself names it the same way.
  - `cli_artifact_saves` adds `rev INTEGER NOT NULL CHECK (rev >= 1)`.
  - Every manual and automatic save writes `rev`.
  - `notion.saved` (`NotionSaved.rev`) and `feishu.saved` / `dingtalk.saved` (`CliSavedArtifact.rev`, also returned from `feishu.save` / `dingtalk.save`) return the saved `rev` so the app's checkmark survives restarts. `CliSaveParams` requires `rev`: the caller states which revision it saves.
- **Shared copy identity.** Automatic CLI saves use `artifactId = "${botId}/${key}"`, `format = 'markdown'`, and the report root's `title` from `reportMarkdown`, matching the renderer's manual saves so manual and automatic saves update the same remote document.
- **Pending rules.** A report is pending for a service when its Bot is unarchived, that Bot's switch for the service is on, and the newest report `rev` is not saved there (for CLI connectors, scoped to the currently connected account while connected). Web page artifacts (`g<n>`, [ADR-0070](./ADR-0070-web-page-artifacts-mcp-apps.md)) stay manual; only reports auto-save.
- **Serial Host queues.** Each of Notion, Feishu, and DingTalk has one serial Host auto-save queue. Queues trigger when a report is accepted, patched, or block-retried, when a connection becomes connected, when a Bot switch turns on (`bot.setConnector`), and once after Host composition to catch up pending reports after a restart. A report whose save fails is logged without local paths, tokens, or raw provider errors and is skipped until its `rev` changes or the Host restarts (no retry loop or backoff). Host shutdown aborts all queues and drains them before closing connectors and the store.

### Recovery check for downstream extensions

The [desktop store](../../examples/desktop-bot-app/src/host/store/store.ts) uses three forms of receipt. The following failure windows inform [#3166](https://github.com/aimpact-inc/byok-sdk/issues/3166). The packaging work in [#3165](https://github.com/aimpact-inc/byok-sdk/issues/3165) keeps these tables unchanged.

| Receipt | Remote write before local commit | If the reply or local write is lost |
| --- | --- | --- |
| `artifact_saves` by service, Bot, artifact key and kind | [Drive](../../examples/desktop-bot-app/src/host/drive/service.ts) and [OneDrive](../../examples/desktop-bot-app/src/host/onedrive/service.ts) upload, validate the returned link, then call `recordArtifactSave`. | The previous ID or revision may be stale. A first upload has no saved ID. Verify the destination before a new upload. |
| `cli_artifact_saves` by connector, account, artifact ID and format | The [CLI service](../../examples/desktop-bot-app/src/host/cli-connectors/service.ts) reserves a first create before calling `document` or `upload`. It records the returned ID on success. | An unresolved first attempt blocks ordinary saves and automatic replay. With an already confirmed ID, updates target that ID. |
| `notion_saves` by Bot, artifact key and kind | [Notion](../../examples/desktop-bot-app/src/host/notion/service.ts) replaces content or creates a page before `setNotionSaved`. Folder and Bot page IDs are recorded separately. | An existing page may already have changed. A created page may lack a local mapping. Check the connected workspace and parent page before repeating. |

For [#3161](https://github.com/aimpact-inc/byok-sdk/issues/3161), simulate a successful first create followed by a lost reply and a restart. Check the remote object count as well as the local receipt. When the provider can verify the account, destination and artifact revision, reconcile the existing object. Otherwise leave the result pending for the owner and withhold automatic replay. Repeat after an account change and revocation. This is an acceptance test for [ADR-0088 D3](ADR-0088-sdk-capability-extensions.md#d3-人与-bot-复用动作保留不同授权). Current queues have no general lost-reply guarantee.

**CLI preview, 2026-12-13 · [#3166](https://github.com/aimpact-inc/byok-sdk/issues/3166) and [#3172](https://github.com/aimpact-inc/byok-sdk/pull/3172).** Both adapters require a nonempty remote ID. Reserve the existing primary key with an empty ID, null URL and attempted revision. A pending row overrides the ordinary retry rule even on a new revision, reconnect or restart. Release it only when the local launcher proves the only write process never started and the exact reservation still matches. A child exit, timeout, later failed step or failed local receipt cannot prove this.

The report menu lets the device owner review the connected account. Keep the reservation if a copy exists or the owner is unsure. An owner who confirms absence may retry once. This choice can create a duplicate if the check was wrong. The Host cannot establish identity by title and offers no automatic read-back or binding.

The desktop renderer calls `prepareRetry` for that connector. Preparation leaves storage untouched. The serial connector service retains one in-memory confirmation for at most five minutes, bound to the current account, artifact, format, pending revision and requested revision. A new review, observed account change, sign-in or restart discards it. An owner save with `confirmedAbsent` consumes it once. Before dispatch, conditionally update the matching pending revision in place so a crash never opens a gap for automatic creation. The remote bridge, Bot queue and task tools cannot request or exercise this confirmation. Roll back with the previous Host and its matching pre-test store. Reconcile external changes before enabling saves.

The automatic queue binds the account selected for this pass and checks the Bot switch again before dispatch. A stale selection skips the write without recording a failure for the revision. A later grant can select it again. The owner can still save with the Bot switch off. The [recovery suite](../../examples/desktop-bot-app/src/host/cli-connectors/recovery.test.ts) exercises both vendor adapters with simulated CLI processes. The other receipt tables retain their existing behavior.

## D3 · Outlook Bot tools (drafts only)

Outlook exposes a Host-reserved stdio MCP toolset `byok-desktop-outlook` (argv command `byok-desktop-outlook-mcp`, task-assertion audience `byok-desktop-outlook`), following the same Host-reserved loopback pattern as widgets and pages (`src/host/pages/{protocol,mcp-server,service}.ts`). Its ID is reserved against user and product toolsets and required on Bot templates.

- **`outlook_create_draft` (`write` / `allow`).** Input `{ to?: string[] (emails, ≤20), subject (≤200 chars), body (Markdown, ≤32 KiB UTF-8) }`. Converts Markdown into simple escaped HTML (escaping raw HTML and permitting only `https:`, `http:`, and `mailto:` links), calls `Outlook.createDraft` (`POST /me/messages`), and returns `{ webLink }` when Microsoft Graph gives one (or `{}` otherwise). It never sends mail; the owner reviews and sends from Outlook.
- **`outlook_agenda` (`read` / `allow`).** Input `{ from, to }` (ISO-8601 dates or datetimes with offset, `from < to`, span ≤31 days). Calls `Outlook.agenda` (`GET /me/calendarView`) and returns `{ events }`.
- **Per-call gating.** Every call verifies the single-use Host MCP task assertion and active task attempt, resolves the calling Bot through `callerOf(taskId, agentRef)`, and checks both gates before touching Microsoft Graph:
  1. The calling Bot must be unarchived with its `outlook` switch on; otherwise the tool refuses with `connector_off`.
  2. Microsoft must be connected with the Outlook grant (`Mail.ReadWrite`, `Calendars.Read`); otherwise (including an expired grant) the tool refuses with `outlook_not_connected`.
