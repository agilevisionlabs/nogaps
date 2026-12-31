import 'server-only';

import { randomBytes, createHash } from 'node:crypto';
import { and, desc, eq, gte, isNull, or, sql } from 'drizzle-orm';
import { adminDb, type Database } from '@nogaps/db';
import { apiKeys, users, workspaceMembers } from '@nogaps/db';
import type { WorkspaceRole } from '@nogaps/shared';

const KEY_PREFIX = 'ngp_';
const VISIBLE_PREFIX_LENGTH = 8;

export function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

export function generateApiKey(): {
  raw: string;
  prefix: string;
  hash: string;
} {
  const entropy = randomBytes(32).toString('base64url');
  const raw = `${KEY_PREFIX}${entropy}`;
  return {
    raw,
    prefix: raw.slice(0, VISIBLE_PREFIX_LENGTH),
    hash: hashToken(raw),
  };
}

export type ApiKeyContext = {
  userId: string;
  userName: string;
  userEmail: string;
  workspaceId: string;
  keyId: string;
  userRole: WorkspaceRole;
};

export async function verifyApiKey(
  rawKey: string
): Promise<ApiKeyContext | null> {
  if (!rawKey || !rawKey.startsWith(KEY_PREFIX)) return null;

  const keyHash = hashToken(rawKey);
  const now = new Date();

  const [row] = await adminDb
    .select({
      id: apiKeys.id,
      userId: apiKeys.userId,
      userName: users.name,
      userEmail: users.email,
      workspaceId: apiKeys.workspaceId,
      role: workspaceMembers.role,
    })
    .from(apiKeys)
    .innerJoin(users, eq(users.id, apiKeys.userId))
    .innerJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.userId, apiKeys.userId),
        eq(workspaceMembers.workspaceId, apiKeys.workspaceId)
      )
    )
    .where(
      and(
        eq(apiKeys.keyHash, keyHash),
        isNull(apiKeys.revokedAt),
        or(isNull(apiKeys.expiresAt), gte(apiKeys.expiresAt, now))
      )
    )
    .limit(1);

  if (!row) return null;

  adminDb
    .update(apiKeys)
    .set({ lastUsedAt: sql`now()` })
    .where(eq(apiKeys.id, row.id))
    .then(() => {})
    .catch((err) => {
      console.error('[api-keys] last_used_at update failed:', err);
    });

  return {
    userId: row.userId,
    userName: row.userName?.trim() || row.userEmail?.trim() || 'API',
    userEmail: row.userEmail?.trim() ?? '',
    workspaceId: row.workspaceId,
    keyId: row.id,
    userRole: row.role as WorkspaceRole,
  };
}

export async function createApiKey(
  db: Database,
  params: {
    workspaceId: string;
    userId: string;
    name: string;
    expiresAt?: Date | null;
  }
): Promise<{ id: string; raw: string; prefix: string }> {
  const { raw, prefix, hash } = generateApiKey();

  const [inserted] = await db
    .insert(apiKeys)
    .values({
      workspaceId: params.workspaceId,
      userId: params.userId,
      name: params.name,
      keyPrefix: prefix,
      keyHash: hash,
      expiresAt: params.expiresAt ?? null,
    })
    .returning({ id: apiKeys.id });

  return { id: inserted.id, raw, prefix };
}

export type ApiKeyRow = {
  id: string;
  name: string;
  keyPrefix: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
};

export async function listApiKeys(
  db: Database,
  workspaceId: string
): Promise<ApiKeyRow[]> {
  return db
    .select({
      id: apiKeys.id,
      name: apiKeys.name,
      keyPrefix: apiKeys.keyPrefix,
      createdAt: apiKeys.createdAt,
      lastUsedAt: apiKeys.lastUsedAt,
      expiresAt: apiKeys.expiresAt,
      revokedAt: apiKeys.revokedAt,
    })
    .from(apiKeys)
    .where(eq(apiKeys.workspaceId, workspaceId))
    .orderBy(desc(apiKeys.createdAt));
}

export async function revokeApiKey(
  db: Database,
  workspaceId: string,
  keyId: string
): Promise<boolean> {
  const updated = await db
    .update(apiKeys)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(apiKeys.id, keyId), eq(apiKeys.workspaceId, workspaceId)))
    .returning({ id: apiKeys.id });

  return updated.length > 0;
}

export async function deleteApiKey(
  db: Database,
  workspaceId: string,
  keyId: string
): Promise<boolean> {
  const deleted = await db
    .delete(apiKeys)
    .where(and(eq(apiKeys.id, keyId), eq(apiKeys.workspaceId, workspaceId)))
    .returning({ id: apiKeys.id });

  return deleted.length > 0;
}
