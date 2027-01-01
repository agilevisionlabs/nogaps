import { env } from './env';
import { hkdfSync } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Server } from '@hocuspocus/server';
import { jwtVerify } from 'jose';
import { z } from 'zod';
import { withWorkspace } from '@nogaps/db';
import {
  canPerformAction,
  hasMinRole,
  resolveEffectiveLevel,
} from '@nogaps/permissions';
import type {
  PermissionLevel,
  SpaceRole,
  SpaceVisibility,
  WorkspaceRole,
} from '@nogaps/shared';

const COLLAB_HKDF_INFO = 'nogaps:collab-jwt:v1';
const COLLAB_JWT_ISSUER = 'nogaps-web';
const COLLAB_JWT_AUDIENCE = 'nogaps-collab';
const COLLAB_JWT_PURPOSE = 'collab';

const COLLAB_RESET_HKDF_INFO = 'nogaps:collab-reset:v1';
const COLLAB_RESET_ISSUER = 'nogaps-web';
const COLLAB_RESET_AUDIENCE = 'nogaps-collab-reset';
const COLLAB_RESET_PURPOSE = 'collab-reset';

const MAX_RESET_BODY_BYTES = 16 * 1024;

const uuidSchema = z.string().uuid();
const secretKey = new Uint8Array(
  hkdfSync('sha256', env.AUTH_SECRET, '', COLLAB_HKDF_INFO, 32)
);
const resetSecretKey = new Uint8Array(
  hkdfSync('sha256', env.AUTH_SECRET, '', COLLAB_RESET_HKDF_INFO, 32)
);

function writeJson(
  response: ServerResponse,
  statusCode: number,
  body: Record<string, unknown>
): void {
  response.writeHead(statusCode, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
}

async function readRequestBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_RESET_BODY_BYTES) {
      throw new Error('Payload too large');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const parsedPort = Number(env.COLLAB_PORT ?? 3001);
const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3001;

const server = new Server({
  port,
  unloadImmediately: true,
  async onRequest({ request, response, instance }) {
    const reqUrl = new URL(request.url ?? '/', 'http://localhost');
    if (reqUrl.pathname !== '/internal/reset') {
      return;
    }

    if (request.method !== 'POST') {
      writeJson(response, 405, { error: 'Method not allowed' });
      return Promise.reject();
    }

    const authHeader = request.headers.authorization ?? '';
    const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    const token = bearerMatch?.[1];
    if (!token) {
      writeJson(response, 401, { error: 'Unauthorized' });
      return Promise.reject();
    }

    let claims: Record<string, unknown>;
    try {
      const { payload } = await jwtVerify(token, resetSecretKey, {
        algorithms: ['HS256'],
        issuer: COLLAB_RESET_ISSUER,
        audience: COLLAB_RESET_AUDIENCE,
      });
      claims = payload as Record<string, unknown>;
    } catch {
      writeJson(response, 401, { error: 'Invalid or expired reset token' });
      return Promise.reject();
    }

    if (
      claims.purpose !== COLLAB_RESET_PURPOSE ||
      typeof claims.documentName !== 'string' ||
      claims.documentName.length === 0
    ) {
      writeJson(response, 403, { error: 'Invalid reset claims' });
      return Promise.reject();
    }

    let rawBody: string;
    try {
      rawBody = await readRequestBody(request);
    } catch {
      writeJson(response, 413, { error: 'Payload too large' });
      return Promise.reject();
    }

    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(rawBody);
    } catch {
      writeJson(response, 400, { error: 'Invalid JSON body' });
      return Promise.reject();
    }

    const bodyDocName =
      parsedBody &&
      typeof parsedBody === 'object' &&
      'documentName' in parsedBody &&
      typeof (parsedBody as { documentName?: unknown }).documentName ===
        'string'
        ? (parsedBody as { documentName: string }).documentName
        : null;

    if (!bodyDocName || bodyDocName !== claims.documentName) {
      writeJson(response, 400, { error: 'documentName mismatch' });
      return Promise.reject();
    }

    instance.closeConnections(bodyDocName);
    const doc = instance.documents.get(bodyDocName);
    if (doc) {
      instance.documents.delete(bodyDocName);
      doc.destroy();
    }

    writeJson(response, 200, { ok: true, reset: bodyDocName });
    return Promise.reject();
  },
  async onAuthenticate({ token, documentName }) {
    if (!token) {
      throw new Error('Authentication token is required');
    }

    // Verify the JWT signed by the web app's /api/collab/auth endpoint
    let claims: Record<string, unknown>;
    try {
      const { payload } = await jwtVerify(token, secretKey, {
        algorithms: ['HS256'],
        issuer: COLLAB_JWT_ISSUER,
        audience: COLLAB_JWT_AUDIENCE,
      });
      claims = payload as Record<string, unknown>;
    } catch {
      throw new Error('Invalid or expired authentication token');
    }

    const userId = claims.userId;
    const workspaceId = claims.workspaceId;
    const pagePath = claims.pagePath;
    const purpose = claims.purpose;

    if (
      purpose !== COLLAB_JWT_PURPOSE ||
      typeof userId !== 'string' ||
      typeof workspaceId !== 'string' ||
      typeof pagePath !== 'string' ||
      !pagePath ||
      !uuidSchema.safeParse(userId).success ||
      !uuidSchema.safeParse(workspaceId).success
    ) {
      throw new Error('Token is missing required claims');
    }

    // Verify the token's document scope matches the requested document.
    // documentName format: "workspaceId/pagePath"
    const expectedDocName = `${workspaceId}/${pagePath}`;
    if (documentName !== expectedDocName) {
      throw new Error('Token does not grant access to this document');
    }

    // Re-verify active workspace membership and live edit_page permission
    // via RLS-scoped withWorkspace (never adminDb).
    const authorized = await withWorkspace(workspaceId, async (db) => {
      const membership = await db.query.workspaceMembers.findFirst({
        where: (wm, { and, eq }) =>
          and(eq(wm.workspaceId, workspaceId), eq(wm.userId, userId)),
      });

      if (!membership) {
        return false;
      }

      const page = await db.query.pages.findFirst({
        where: (p, { and, eq, isNull }) =>
          and(
            eq(p.workspaceId, workspaceId),
            eq(p.filePath, pagePath),
            isNull(p.deletedAt)
          ),
        with: {
          space: true,
        },
      });

      if (!page || !page.space) {
        return false;
      }

      const userRole = membership.role as WorkspaceRole;
      if (hasMinRole(userRole, 'admin')) {
        return true;
      }

      const [spaceMember, userPagePerms] = await Promise.all([
        db.query.spaceMembers.findFirst({
          where: (sm, { and, eq }) =>
            and(
              eq(sm.workspaceId, workspaceId),
              eq(sm.spaceId, page.space.id),
              eq(sm.userId, userId)
            ),
        }),
        db.query.pagePermissions.findMany({
          where: (pp, { and, eq }) =>
            and(
              eq(pp.workspaceId, workspaceId),
              eq(pp.principalId, userId),
              eq(pp.principalType, 'user')
            ),
        }),
      ]);

      let pageRole: PermissionLevel | null = null;
      if (userPagePerms.length > 0) {
        const permByPageId = new Map<string, PermissionLevel>();
        for (const perm of userPagePerms) {
          if (perm.level === 'editor' || perm.level === 'viewer') {
            permByPageId.set(perm.pageId, perm.level);
          }
        }

        const visited = new Set<string>([page.id]);
        let currentId: string | null = page.id;
        let currentParentId: string | null = page.parentPageId;
        let depth = 0;

        while (currentId && depth < 50) {
          const direct = permByPageId.get(currentId);
          if (direct === 'editor') {
            pageRole = 'editor';
            break;
          }
          if (direct === 'viewer' && !pageRole) {
            pageRole = 'viewer';
          }

          if (!currentParentId || visited.has(currentParentId)) {
            break;
          }
          visited.add(currentParentId);

          const parent = await db.query.pages.findFirst({
            where: (p, { and, eq, isNull }) =>
              and(
                eq(p.workspaceId, workspaceId),
                eq(p.id, currentParentId!),
                isNull(p.deletedAt)
              ),
            columns: { id: true, parentPageId: true },
          });

          if (!parent) {
            break;
          }
          currentId = parent.id;
          currentParentId = parent.parentPageId;
          depth += 1;
        }
      }

      const effectiveLevel = resolveEffectiveLevel({
        workspaceRole: userRole,
        spaceVisibility: (page.space.visibility === 'private'
          ? 'private'
          : 'open') as SpaceVisibility,
        spaceRole: (spaceMember?.role as SpaceRole | undefined) ?? null,
        pageRole,
      });

      return canPerformAction(effectiveLevel, 'edit_page');
    });

    if (!authorized) {
      throw new Error('User is not authorized to edit this document');
    }

    // Return context for use in subsequent hooks
    return {
      userId,
      workspaceId,
      pagePath,
    };
  },
  async onLoadDocument({ documentName, context }) {
    const collabCtx = context as { userId?: string } | undefined;
    console.log(
      `Loading document: ${documentName} for user ${collabCtx?.userId}`
    );
  },
  async onStoreDocument({ documentName, lastContext }) {
    const collabCtx = lastContext as { userId?: string } | undefined;
    console.log(
      `Storing document: ${documentName} for user ${collabCtx?.userId}`
    );
  },
});

server.listen();
console.log(`Hocuspocus collab server running on port ${port}`);
