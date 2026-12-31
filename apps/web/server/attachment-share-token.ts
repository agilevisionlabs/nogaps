import { hkdfSync } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';

import { env } from '@/lib/env';

const HKDF_INFO = 'nogaps:attachment-share-jwt:v1';
const TOKEN_ISSUER = 'nogaps-web';
const TOKEN_AUDIENCE = 'nogaps-attachments';
const TOKEN_PURPOSE = 'attachment-share';

export interface AttachmentShareTokenPayload extends Record<string, unknown> {
  pageId: string;
  shareLinkId: string;
  workspaceId: string;
  allowedPaths?: string[];
  allowedAttachmentIds?: string[];
}

let _cachedSecret: string | undefined;
let _cachedKey: Uint8Array | undefined;

function getDerivedKey(): Uint8Array {
  const secret = env.AUTH_SECRET;
  if (_cachedKey && _cachedSecret === secret) {
    return _cachedKey;
  }
  const derived = new Uint8Array(hkdfSync('sha256', secret, '', HKDF_INFO, 32));
  _cachedSecret = secret;
  _cachedKey = derived;
  return derived;
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === 'string')
  );
}

export async function signAttachmentShareToken(
  payload: AttachmentShareTokenPayload,
  expiresIn: string = '1h'
): Promise<string> {
  const claims: Record<string, unknown> = {
    pageId: payload.pageId,
    shareLinkId: payload.shareLinkId,
    workspaceId: payload.workspaceId,
    purpose: TOKEN_PURPOSE,
  };

  if (payload.allowedPaths !== undefined) {
    claims.allowedPaths = payload.allowedPaths;
  }
  if (payload.allowedAttachmentIds !== undefined) {
    claims.allowedAttachmentIds = payload.allowedAttachmentIds;
  }

  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(TOKEN_ISSUER)
    .setAudience(TOKEN_AUDIENCE)
    .setExpirationTime(expiresIn)
    .sign(getDerivedKey());
}

export async function verifyAttachmentShareToken(
  token: string
): Promise<AttachmentShareTokenPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getDerivedKey(), {
      algorithms: ['HS256'],
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
    });

    if (
      payload.purpose !== TOKEN_PURPOSE ||
      typeof payload.pageId !== 'string' ||
      typeof payload.shareLinkId !== 'string' ||
      typeof payload.workspaceId !== 'string'
    ) {
      return null;
    }

    if (
      payload.allowedPaths !== undefined &&
      !isStringArray(payload.allowedPaths)
    ) {
      return null;
    }

    if (
      payload.allowedAttachmentIds !== undefined &&
      !isStringArray(payload.allowedAttachmentIds)
    ) {
      return null;
    }

    return {
      pageId: payload.pageId,
      shareLinkId: payload.shareLinkId,
      workspaceId: payload.workspaceId,
      ...(payload.allowedPaths !== undefined
        ? { allowedPaths: payload.allowedPaths }
        : {}),
      ...(payload.allowedAttachmentIds !== undefined
        ? { allowedAttachmentIds: payload.allowedAttachmentIds }
        : {}),
    };
  } catch {
    return null;
  }
}
