import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { jsonText, runWithWorkspace } from '../runtime';

export function registerWorkspaceTools(server: McpServer) {
  server.registerTool(
    'get_workspace_info',
    {
      title: 'Get workspace info',
      description:
        'Return information about the workspace this MCP token is bound to. Use this to confirm the connection target.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async (_args, { authInfo }) =>
      runWithWorkspace(authInfo, async ({ workspace, keyId }) => {
        return jsonText({
          id: workspace.id,
          name: workspace.name,
          slug: workspace.slug,
          icon: workspace.icon,
          storageBackend: workspace.storageBackend,
          apiKeyId: keyId,
        });
      })
  );
}
