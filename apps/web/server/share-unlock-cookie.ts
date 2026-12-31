import { createHash, hkdfSync } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';

import { env } from '@/lib/env';

export const SHARE_UNLOCK_COOKIE_NAME = 'nogaps_pub_unlock';

const HKDF_INFO = 'nogaps:share-unlock-cookie:v1';
const TOKEN_ISSUER = 'nogaps-web';
const TOKEN_AUDIENCE = 'nogaps-share-unlock';
const DEFAULT_MAX_AGE_SECONDS = 3600;

export type ShareUnlockKind = 'token' | 'slug';

export interface ShareUnlockCookiePayload {
  kind: ShareUnlockKind;
  target: string;
  pwVer: string;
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

export function getPasswordVersion(passwordHash: string): string {
  return createHash('sha256')
    .update(passwordHash)
    .digest('base64url')
    .slice(0, 16);
}

function sanitizeTarget(raw: string): string {
  return raw.replace(/[\r\n\0;]/g, '');
}

export function buildShareUnlockCookiePath(
  kind: ShareUnlockKind,
  target: string
): string {
  const clean = sanitizeTarget(target);
  if (kind === 'token') {
    return `/pub/link/${encodeURIComponent(clean)}`;
  }
  const encodedSegments = clean
    .split('/')
    .filter(
      (segment) => segment.length > 0 && segment !== '.' && segment !== '..'
    )
    .map((segment) => encodeURIComponent(segment));
  return `/pub/${encodedSegments.join('/')}`;
}

export async function signShareUnlockCookieValue(
  payload: ShareUnlockCookiePayload,
  expiresInSeconds = DEFAULT_MAX_AGE_SECONDS
): Promise<string> {
  return new SignJWT({
    kind: payload.kind,
    target: payload.target,
    pwVer: payload.pwVer,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(TOKEN_ISSUER)
    .setAudience(TOKEN_AUDIENCE)
    .setExpirationTime(`${expiresInSeconds}s`)
    .sign(getDerivedKey());
}

export async function verifyShareUnlockCookieValue(
  cookieValue: string | undefined | null,
  expected: ShareUnlockCookiePayload
): Promise<boolean> {
  if (!cookieValue) return false;
  try {
    const { payload } = await jwtVerify(cookieValue, getDerivedKey(), {
      algorithms: ['HS256'],
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
    });

    return (
      payload.kind === expected.kind &&
      payload.target === expected.target &&
      payload.pwVer === expected.pwVer
    );
  } catch {
    return false;
  }
}

export function buildShareUnlockSetCookieHeader(opts: {
  kind: ShareUnlockKind;
  target: string;
  value: string;
  maxAgeSeconds?: number;
}): string {
  const maxAge = opts.maxAgeSeconds ?? DEFAULT_MAX_AGE_SECONDS;
  const cookiePath = buildShareUnlockCookiePath(opts.kind, opts.target);
  const parts = [
    `${SHARE_UNLOCK_COOKIE_NAME}=${opts.value}`,
    `Path=${cookiePath}`,
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (process.env.NODE_ENV === 'production') {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function extractCookieFromHeader(
  cookieHeader: string | null | undefined,
  name: string
): string | undefined {
  if (!cookieHeader) return undefined;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = pair.slice(0, eqIndex).trim();
    if (key === name) {
      return pair.slice(eqIndex + 1).trim();
    }
  }
  return undefined;
}
