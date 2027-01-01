import { createMcpHandler, withMcpAuth } from 'mcp-handler';

import { verifyMcpBearerToken } from '@/server/mcp/auth';
import { registerPageTools } from '@/server/mcp/tools/pages';
import { registerSearchTools } from '@/server/mcp/tools/search';
import { registerSpaceTools } from '@/server/mcp/tools/spaces';
import { registerWorkspaceTools } from '@/server/mcp/tools/workspace';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const handler = createMcpHandler(
  (server) => {
    registerWorkspaceTools(server);
    registerSpaceTools(server);
    registerPageTools(server);
    registerSearchTools(server);
  },
  {
    serverInfo: {
      name: 'nogaps',
      version: '0.1.0',
    },
    capabilities: { tools: {} },
    maxSubscriptions: 0,
    verboseLogs: process.env.NODE_ENV !== 'production',
  }
);

const authedHandler = withMcpAuth(handler, verifyMcpBearerToken, {
  required: true,
});

export { authedHandler as POST };
