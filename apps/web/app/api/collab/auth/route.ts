import { hkdfSync } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@nogaps/auth';
import { adminDb } from '@nogaps/db';
import { workspaceMembers } from '@nogaps/db';
import { eq, and } from 'drizzle-orm';
import { SignJWT } from 'jose';
import { z } from 'zod';
import type { WorkspaceRole } from '@nogaps/shared';

import { env } from '@/lib/env';
import { requirePageAccessByPath } from '@/server/access';
import { toNextErrorResponse } from '@/server/http-error';

const COLLAB_HKDF_INFO = 'nogaps:collab-jwt:v1';
const COLLAB_JWT_ISSUER = 'nogaps-web';
const COLLAB_JWT_AUDIENCE = 'nogaps-collab';
const COLLAB_JWT_PURPOSE = 'collab';

const uuidSchema = z.string().uuid();
const collabAuthBodySchema = z.object({
  workspaceId: uuidSchema,
  pagePath: z.string().min(1).max(1000),
});

let _cachedSecret: string | undefined;
let _cachedKey: Uint8Array | undefined;

function getCollabJwtKey(): Uint8Array {
  const secret = env.AUTH_SECRET;
  if (_cachedKey && _cachedSecret === secret) {
    return _cachedKey;
  }
  const derived = new Uint8Array(
    hkdfSync('sha256', secret, '', COLLAB_HKDF_INFO, 32)
  );
  _cachedSecret = secret;
  _cachedKey = derived;
  return derived;
}

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const rawBody = await request.json().catch(() => null);
  const parsedBody = collabAuthBodySchema.safeParse(rawBody);
  if (!parsedBody.success) {
    return NextResponse.json(
      { error: 'Invalid workspaceId or pagePath' },
      { status: 400 }
    );
  }

  const { workspaceId, pagePath } = parsedBody.data;

  // Verify membership
  const membership = await adminDb.query.workspaceMembers.findFirst({
    where: and(
      eq(workspaceMembers.workspaceId, workspaceId),
      eq(workspaceMembers.userId, session.user.id)
    ),
  });

  if (!membership) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const normalizedPagePath = pagePath.endsWith('.md')
    ? pagePath
    : `${pagePath}.md`;
  let page: Awaited<ReturnType<typeof requirePageAccessByPath>>['page'];
  try {
    ({ page } = await requirePageAccessByPath({
      workspaceId,
      userId: session.user.id,
      userRole: membership.role as WorkspaceRole,
      filePath: normalizedPagePath,
      action: 'edit_page',
    }));
  } catch (error) {
    return toNextErrorResponse(
      error,
      'Unable to authorize collaboration session'
    );
  }

  const userName = session.user.name || session.user.email || 'Anonymous';

  // Issue a short-lived JWT for Hocuspocus
  const token = await new SignJWT({
    userId: session.user.id,
    userName,
    workspaceId,
    pagePath: page.filePath,
    purpose: COLLAB_JWT_PURPOSE,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(COLLAB_JWT_ISSUER)
    .setAudience(COLLAB_JWT_AUDIENCE)
    .setExpirationTime('15m')
    .sign(getCollabJwtKey());

  return NextResponse.json({
    token,
    user: {
      id: session.user.id,
      name: userName,
    },
  });
}
