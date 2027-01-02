import { env } from './env';
import { hkdfSync } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@hocuspocus/server';
import { jwtVerify } from 'jose';
import { z } from 'zod';
import {
  and,
  eq,
  isNull,
  pages,
  spaceMembers,
  spaces,
  sql,
  withWorkspace,
  workspaceMembers,
  type Database,
} from '@nogaps/db';
import {
  canPerformAction,
  hasMinRole,
  resolveEffectiveLevel,
  workspaceRoleToLevel,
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

/**
 * Authorize whether a user may edit a collaborative document inside an active
 * RLS-scoped `withWorkspace` transaction.
 *
 * Query budget on the shared `pg.Client` (always strictly sequential, never `Promise.all`):
 * 1. Joined workspace membership + active non-deleted page + parent space lookup
 *    (returns immediately for missing rows, workspace admins/owners, and open-space members).
 * 2. Sequential `space_members` lookup (returns immediately when space role grants `edit_page`).
 * 3. Single `WITH RECURSIVE ancestors` CTE joined with `page_permissions` (up to depth 50,
 *    with cycle detection and `deleted_at IS NULL` filtering).
 */
export async function authorizeCollabDocumentEdit(
  db: Database,
  params: {
    workspaceId: string;
    userId: string;
    pagePath: string;
  }
): Promise<boolean> {
  const { workspaceId, userId, pagePath } = params;

  // Query 1: Load workspace membership, active non-deleted page, and parent space together.
  const [target] = await db
    .select({
      workspaceRole: workspaceMembers.role,
      pageId: pages.id,
      spaceId: spaces.id,
      spaceVisibility: spaces.visibility,
    })
    .from(workspaceMembers)
    .innerJoin(
      pages,
      and(
        eq(pages.workspaceId, workspaceMembers.workspaceId),
        eq(pages.filePath, pagePath),
        isNull(pages.deletedAt)
      )
    )
    .innerJoin(
      spaces,
      and(
        eq(spaces.id, pages.spaceId),
        eq(spaces.workspaceId, pages.workspaceId)
      )
    )
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        eq(workspaceMembers.userId, userId)
      )
    )
    .limit(1);

  if (!target) {
    return false;
  }

  const userRole = target.workspaceRole as WorkspaceRole;
  const spaceVisibility: SpaceVisibility =
    target.spaceVisibility === 'private' ? 'private' : 'open';

  if (
    hasMinRole(userRole, 'admin') ||
    canPerformAction(
      workspaceRoleToLevel(userRole, spaceVisibility),
      'edit_page'
    )
  ) {
    return true;
  }

  // Query 2: Sequential space_members lookup on the shared pg.Client.
  const [spaceMember] = await db
    .select({ role: spaceMembers.role })
    .from(spaceMembers)
    .where(
      and(
        eq(spaceMembers.workspaceId, workspaceId),
        eq(spaceMembers.spaceId, target.spaceId),
        eq(spaceMembers.userId, userId)
      )
    )
    .limit(1);

  const spaceRole = (spaceMember?.role as SpaceRole | undefined) ?? null;
  const spaceLevel = resolveEffectiveLevel({
    workspaceRole: userRole,
    spaceVisibility,
    spaceRole,
  });

  if (canPerformAction(spaceLevel, 'edit_page')) {
    return true;
  }

  // Query 3: Resolve highest inherited page_permissions grant across the page and up to 50 ancestors.
  const result = await db.execute(sql`
    WITH RECURSIVE ancestors AS (
      SELECT id, parent_page_id, ARRAY[id] AS path, 0 AS depth
      FROM pages
      WHERE id = ${target.pageId}
        AND workspace_id = ${workspaceId}
        AND deleted_at IS NULL
      UNION ALL
      SELECT p.id, p.parent_page_id, a.path || p.id, a.depth + 1
      FROM pages p
      JOIN ancestors a ON a.parent_page_id = p.id
      WHERE p.workspace_id = ${workspaceId}
        AND p.deleted_at IS NULL
        AND NOT (p.id = ANY(a.path))
        AND a.depth < 50
    )
    SELECT pp.level
    FROM page_permissions pp
    JOIN ancestors a ON pp.page_id = a.id
    WHERE pp.principal_id = ${userId}
      AND pp.principal_type = 'user'
      AND pp.workspace_id = ${workspaceId}
    ORDER BY CASE pp.level WHEN 'editor' THEN 2 WHEN 'viewer' THEN 1 END DESC
    LIMIT 1
  `);
  const rows = result.rows as Array<{ level: string }>;
  const rawLevel = rows[0]?.level;
  const pageRole: PermissionLevel | null =
    rawLevel === 'editor' || rawLevel === 'viewer' ? rawLevel : null;

  const effectiveLevel = resolveEffectiveLevel({
    workspaceRole: userRole,
    spaceVisibility,
    spaceRole,
    pageRole,
  });

  return canPerformAction(effectiveLevel, 'edit_page');
}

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
    const authorized = await withWorkspace(workspaceId, (db) =>
      authorizeCollabDocumentEdit(db, {
        workspaceId,
        userId,
        pagePath,
      })
    );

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

const isMainModule =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) ===
    path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  server.listen();
  console.log(`Hocuspocus collab server running on port ${port}`);
}
