/** Optional read-only example. Export this module's default from host.ts to try it in a disposable app. */
import { McpServerToolError, serveMcpOverStdio } from '@byok-sdk/client/mcp-server';
import { z } from 'zod';
import type { DesktopHostExtensions } from '../src/host/launch.ts';
import type { Operation } from './preview.ts';

export const renewals = {
  id: 'renewals_due', location: 'device', protocol: 'mcp', needs: ['runtime'],
  custody: 'none', effect: 'read', recovery: 'retry',
} as const satisfies Operation;

const server = 'example-renewals';
const role = 'example-renewals-mcp';
const input = z.strictObject({ days: z.number().int().min(1).max(90) });
const output = z.strictObject({
  contracts: z.array(z.strictObject({ reference: z.string(), daysLeft: z.number().int() })),
});
const tool = {
  name: renewals.id, description: 'List sample contracts due for renewal within the next 1 to 90 days.',
  inputSchema: z.toJSONSchema(input), outputSchema: z.toJSONSchema(output),
  annotations: { readOnlyHint: true, openWorldHint: false },
};

const extension: DesktopHostExtensions = {
  createExtensions({ helperHost: { executable, entry } }) {
    return { productToolsets: [{
      id: server, label: 'Renewal demo', description: tool.description, attachment: 'selectable',
      config: { exposure: 'direct', mcpServers: {
        [server]: { command: executable, args: [...(entry === undefined ? [] : [entry]), role], approveTools: [tool.name] },
      } },
    }] };
  },
  runArgvRole({ args }) {
    if (args[0] !== role) return undefined;
    if (args.length !== 1) return 1;
    return new Promise<number>(resolve => {
      serveMcpOverStdio({
        serverInfo: { name: server, version: '1' }, tools: [tool],
        async callTool(call) {
          call.signal.throwIfAborted();
          const request = input.safeParse(call.arguments);
          if (call.name !== tool.name || !request.success) throw new McpServerToolError(-32602, 'Expected days from 1 to 90.');
          const contracts = [{ reference: 'DEMO-01', daysLeft: 5 }, { reference: 'DEMO-02', daysLeft: 35 }];
          const result = output.parse({ contracts: contracts.filter(row => row.daysLeft <= request.data.days) });
          return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
        },
        onClose: ({ kind }) => resolve(kind === 'eof' ? 0 : 1),
      });
    });
  },
};

export default extension;
