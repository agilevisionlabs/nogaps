import 'server-only';

import type { withMcpAuth } from 'mcp-handler';
import type { WorkspaceRole } from '@nogaps/shared';

export type McpAuthInfo = NonNullable<
  Awaited<ReturnType<Parameters<typeof withMcpAuth>[1]>>
>;

import { verifyApiKey } from '../api-keys';
import { enforceRateLimit, getClientIp, isRateLimited } from '../rate-limit';

const AUTH_FAIL_LIMIT = 20;
const AUTH_FAIL_WINDOW_MS = 60_000;

export type McpAuthExtra = {
  userId: string;
  userName: string;
  userEmail: string;
  workspaceId: string;
  keyId: string;
  userRole: WorkspaceRole;
};

export async function verifyMcpBearerToken(
  req: Request,
  bearerToken?: string
): Promise<McpAuthInfo | undefined> {
  const ip = getClientIp(req);
  const authFailKey = `auth-fail:${ip}`;

  if (await isRateLimited({ key: authFailKey, limit: AUTH_FAIL_LIMIT })) {
    throw new Error('Rate limit exceeded');
  }

  if (!bearerToken) {
    await enforceRateLimit({
      key: authFailKey,
      limit: AUTH_FAIL_LIMIT,
      windowMs: AUTH_FAIL_WINDOW_MS,
    });
    return undefined;
  }

  const ctx = await verifyApiKey(bearerToken);
  if (!ctx) {
    const allowed = await enforceRateLimit({
      key: authFailKey,
      limit: AUTH_FAIL_LIMIT,
      windowMs: AUTH_FAIL_WINDOW_MS,
    });
    if (!allowed) {
      throw new Error('Rate limit exceeded');
    }
    return undefined;
  }

  if (
    !(await enforceRateLimit({
      key: `mcp:${ctx.keyId}`,
      limit: 600,
      windowMs: 60_000,
    }))
  ) {
    throw new Error('Rate limit exceeded');
  }

  const extra: McpAuthExtra = {
    userId: ctx.userId,
    userName: ctx.userName,
    userEmail: ctx.userEmail,
    workspaceId: ctx.workspaceId,
    keyId: ctx.keyId,
    userRole: ctx.userRole,
  };

  return {
    token: bearerToken,
    clientId: ctx.keyId,
    scopes:
      ctx.userRole === 'guest'
        ? ['nogaps:read']
        : ['nogaps:read', 'nogaps:write'],
    extra: extra as unknown as Record<string, unknown>,
  };
}

export function getMcpAuthContext(
  authInfo: McpAuthInfo | undefined
): McpAuthExtra {
  if (!authInfo?.extra) {
    throw new Error('MCP request is missing auth context');
  }
  const extra = authInfo.extra as unknown as Partial<McpAuthExtra>;
  if (!extra.userId || !extra.workspaceId || !extra.keyId || !extra.userRole) {
    throw new Error('MCP auth context is malformed');
  }
  return {
    userId: extra.userId,
    userName: extra.userName?.trim() || 'MCP',
    userEmail: extra.userEmail?.trim() ?? '',
    workspaceId: extra.workspaceId,
    keyId: extra.keyId,
    userRole: extra.userRole,
  };
}
