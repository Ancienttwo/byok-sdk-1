import { declareTraits, type Operation } from '../../../extensions/preview.ts';
import { CLI_ARTIFACT_FORMATS, type CliConnectorId, type CliLoginMode, type CliSaveParams } from '../../bridge/domains/cli-connectors.ts';

/** Both bundled vendors support all three CLI capabilities. The adapters remain Host-owned. */
export interface CliConnectorTraits {
  readonly id: CliConnectorId;
  readonly auth: { readonly modes: readonly CliLoginMode[]; readonly operation: Operation };
  readonly artifactSink: { readonly formats: readonly CliSaveParams['format'][]; readonly operation: Operation };
  readonly notifier: { readonly target: 'self'; readonly operation: Operation };
}

function connector(id: CliConnectorId, modes: readonly CliLoginMode[]): CliConnectorTraits {
  const { auth, artifactSink, notifier } = declareTraits({ id, auth: true, artifactSink: true, notifier: true });
  return Object.freeze({
    id,
    auth: Object.freeze({ modes: Object.freeze(modes), operation: auth }),
    artifactSink: Object.freeze({ formats: Object.freeze([...CLI_ARTIFACT_FORMATS]), operation: artifactSink }),
    notifier: Object.freeze({ target: 'self', operation: notifier }),
  });
}

export const cliConnectorTraits = Object.freeze({
  feishu: connector('feishu', ['device-code']),
  dingtalk: connector('dingtalk', ['device-code', 'browser']),
}) satisfies Readonly<Record<CliConnectorId, CliConnectorTraits>>;
