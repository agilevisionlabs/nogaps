import { listAccessibleSpaces } from '@/server/access';
import { jsonText, runWithWorkspace, type McpServer } from '../runtime';

export function registerSpaceTools(server: McpServer) {
  server.registerTool(
    'list_spaces',
    {
      title: 'List spaces',
      description:
        'List all spaces accessible to the caller in the workspace. Returned IDs are required to create pages.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async (_args, { http }) =>
      runWithWorkspace(
        http?.authInfo,
        async ({ db, workspaceId, userId, userRole }) => {
          const accessible = await listAccessibleSpaces(db, {
            workspaceId,
            userId,
            userRole,
          });

          const rows = accessible.map((s) => ({
            id: s.id,
            name: s.name,
            slug: s.slug,
            icon: s.icon,
            description: s.description,
            visibility: s.visibility,
            sortOrder: s.sortOrder,
            createdAt: s.createdAt,
          }));

          return jsonText(rows);
        }
      )
  );
}
