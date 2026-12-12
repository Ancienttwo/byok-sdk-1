import { cleanup, effect, signal, untracked, type ViewRef } from "nsh";
import type { DriveSaveTarget } from "../../../../../src/bridge/domains/drive.ts";
import { CLI_CONNECTOR_SAVE_PENDING, type CliConnectorId } from "../../../../../src/bridge/domains/cli-connectors.ts";
import type { ReportSurfaceRead } from "../../../../../src/host/genui/wire.ts";
import { reportMarkdown } from "../../../../../src/widgets/report-markdown.ts";
import { t } from "../../../i18n.ts";
import { openExternalUrlOnDomains } from "../../../links.ts";
import {
  cliConnectorConnected,
  cliSaved,
  driveConnected,
  driveSavedFor,
  notionConnected,
  notionSavedFor,
  onedriveConnected,
  onedriveSavedFor,
  prepareCliRetry,
  saveToCliConnector,
  saveToDrive,
  saveToNotion,
  saveToOneDrive,
} from "../../../store.ts";
import { Button, Checkbox, Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DropdownMenu, DropdownMenuItem, Icon } from "../../../ui/index.ts";
import { ConnectorMark } from "../../settings/ConnectorMark.tsx";

export type SaveService = "google_drive" | "onedrive" | "notion" | CliConnectorId;

/** Where each service's saved copies open; a company account may sit under its own subdomain. */
const COPY_DOMAINS: Readonly<Record<SaveService, readonly string[]>> = {
  google_drive: ["drive.google.com", "docs.google.com"],
  onedrive: ["onedrive.live.com", "1drv.ms", "sharepoint.com"],
  notion: ["notion.so", "notion.site"],
  feishu: ["feishu.cn", "larksuite.com"],
  dingtalk: ["dingtalk.com"],
};

/** One service in the menu: whether it is connected, its copy of this report at this rev, and how to save there. */
interface SaveEntry {
  readonly service: SaveService;
  readonly connected: () => boolean;
  /** The copy at this rev or newer, with where it opens; null when there is none yet or it is older. */
  readonly current: () => { url: string | null } | null;
  readonly pending?: () => CliConnectorId | undefined;
  readonly save: () => Promise<unknown>;
}

interface RetryRequest {
  readonly id: CliConnectorId;
  readonly botId: string;
  readonly key: string;
  readonly rev: number;
  readonly confirmationId: string;
}

/** Mounted anew for each check, so the owner's acknowledgement cannot carry over to another attempt. */
function RetryDialog(props: { testID: string; service: CliConnectorId; onKeep: () => void; onRetry: () => void }) {
  const checked = signal(false);
  let keepButton: ViewRef | undefined;
  const service = () => t(`connectors.${props.service}Title`);
  return (
    <Dialog
      testID={props.testID}
      role="alertdialog"
      open
      onOpenChange={(open) => { if (!open) props.onKeep(); }}
      initialFocusRef={() => keepButton}
    >
      <DialogHeader>
        <DialogTitle>{t("save.check", { service: service() })}</DialogTitle>
        <DialogDescription>{t("save.retryRisk", { service: service() })}</DialogDescription>
      </DialogHeader>
      <Checkbox
        testID={`${props.testID}-absent`}
        label={t("save.checkedAbsent")}
        checked={checked()}
        onChange={(value) => checked.set(value)}
      />
      <DialogFooter>
        <Button testID={`${props.testID}-keep`} variant="outline" ref={(node) => { keepButton = node; }} onPress={props.onKeep}>
          {t("save.keepPending")}
        </Button>
        <Button testID={`${props.testID}-confirm`} disabled={!checked()} onPress={() => { if (checked()) props.onRetry(); }}>
          {t("save.retryOnce")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/**
 * 存到… (#3062, DESIGN.md §41): one icon button in a report's header that lists every connected service, each with its
 * mark and name. A service already holding this rev shows a check, and pressing it opens the copy there; otherwise a
 * press saves the report, into the same file, page or document when an older rev is there. The Report tab saves the
 * report (a PDF to Google Drive and OneDrive, a page to Notion, a document to 飞书 and 钉钉); the Data tab saves its tables
 * (a Google Sheet, a spreadsheet in OneDrive). Nothing shows while no service is connected.
 */
export function SaveMenu(props: {
  testID: string;
  botId: string;
  itemKey: string;
  read: ReportSurfaceRead;
  tab: "report" | "data";
  target: () => DriveSaveTarget;
  onFailed: (failure: { service: SaveService; reason: string } | null) => void;
}) {
  const saving = signal(false);
  const retry = signal<RetryRequest | null>(null);
  let mounted = true;
  cleanup(() => { mounted = false; });
  const rev = () => props.read.rev;
  const kind = () => props.target().kind;
  const atRev = (copy: { rev: number; url: string | null } | undefined) => (copy !== undefined && copy.rev >= rev() ? { url: copy.url } : null);
  const report = () => ({ botId: props.botId, key: props.itemKey });
  const cliCopies = { feishu: cliSaved("feishu", report), dingtalk: cliSaved("dingtalk", report) };
  const pending = (id: CliConnectorId) => {
    const error = cliCopies[id].error();
    return error instanceof Error && error.message === CLI_CONNECTOR_SAVE_PENDING;
  };
  const stillPending = (request: RetryRequest) =>
    mounted && props.tab === "report" && props.botId === request.botId && props.itemKey === request.key &&
    rev() === request.rev && cliConnectorConnected(request.id) && pending(request.id);
  effect(() => {
    const request = retry();
    if (request && !stillPending(request)) untracked(() => retry.set(null));
  });
  const cli = (id: CliConnectorId): SaveEntry => ({
    service: id,
    connected: () => cliConnectorConnected(id),
    current: () => cliCopies[id].error() === undefined ? atRev(cliCopies[id]() ?? undefined) : null,
    pending: () => pending(id) ? id : undefined,
    save: () => saveToCliConnector(id, props.botId, props.itemKey, rev(), reportMarkdown({ spec: props.read.spec })),
  });
  const entries = (): readonly SaveEntry[] => [
    {
      service: "google_drive",
      connected: driveConnected,
      current: () => atRev(driveSavedFor(props.botId, props.itemKey, kind())),
      save: () => saveToDrive(props.botId, props.target()),
    },
    {
      service: "onedrive",
      connected: onedriveConnected,
      current: () => atRev(onedriveSavedFor(props.botId, props.itemKey, kind())),
      save: () => saveToOneDrive(props.botId, props.target()),
    },
    ...(props.tab === "report"
      ? [
        {
          service: "notion",
          connected: notionConnected,
          current: () => atRev(notionSavedFor(props.botId, props.itemKey)),
          save: () => saveToNotion(props.botId, props.itemKey),
        } satisfies SaveEntry,
        cli("feishu"),
        cli("dingtalk"),
      ]
      : []),
  ];
  const shown = () => entries().filter((entry) => entry.connected());
  const run = async (service: SaveService, operation: () => Promise<unknown>) => {
    if (saving()) return;
    saving.set(true);
    props.onFailed(null);
    try {
      await operation();
    } catch (error) {
      if (mounted) props.onFailed({ service, reason: error instanceof Error ? error.message : String(error) });
    } finally {
      saving.set(false);
    }
  };
  const press = (entry: SaveEntry) => {
    if (saving() || retry()) return;
    const id = entry.pending?.();
    if (id) {
      const target = { id, ...report(), rev: rev() };
      return run(id, async () => {
        const confirmationId = await prepareCliRetry(id, target.botId, target.key, target.rev);
        const request = { ...target, confirmationId };
        if (confirmationId && stillPending(request)) retry.set(request);
      });
    }
    const copy = entry.current();
    if (copy?.url) return void openExternalUrlOnDomains(copy.url, COPY_DOMAINS[entry.service]);
    return run(entry.service, entry.save);
  };
  const confirm = () => {
    const request = retry();
    retry.set(null);
    if (!request || !stillPending(request)) return;
    const { id, botId, key, rev, confirmationId } = request;
    void run(id, () => saveToCliConnector(id, botId, key, rev, reportMarkdown({ spec: props.read.spec }), confirmationId));
  };
  return (
    <If when={shown().length > 0}>
      <DropdownMenu
        testID={`${props.testID}-menu`}
        align="end"
        trigger={
          <Button testID={props.testID} variant="ghost" size="icon-sm" accessibilityLabel={t("save.to")} loading={saving()}>
            <Icon name="cloud-upload" />
          </Button>
        }
      >
        <Each of={shown()} key={(entry) => entry.service}>
          {(entry) => (
            <DropdownMenuItem
              testID={`${props.testID}-${entry().service}${entry().pending?.() ? "-pending" : entry().current() === null ? "" : "-open"}`}
              leading={<ConnectorMark connector={entry().service} size="xs" />}
              trailingIcon={entry().current() === null ? undefined : "check"}
              accessibilityLabel={t(entry().pending?.() ? "save.check" : entry().current() === null ? "save.toService" : "save.openIn", { service: t(`connectors.${entry().service}Title`) })}
              disabled={saving()}
              onSelect={() => void press(entry())}
            >
              {entry().pending?.() ? t("save.check", { service: t(`connectors.${entry().service}Title`) }) : t(`connectors.${entry().service}Title`)}
            </DropdownMenuItem>
          )}
        </Each>
      </DropdownMenu>
      <If when={retry()}>
        {(request) => (
          <RetryDialog
            testID={`${props.testID}-retry`}
            service={request().id}
            onKeep={() => retry.set(null)}
            onRetry={confirm}
          />
        )}
      </If>
    </If>
  );
}
