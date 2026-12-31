import 'server-only';

import { hkdfSync } from 'node:crypto';
import { SignJWT } from 'jose';

import { getEnv } from '@/lib/env';

const COLLAB_RESET_HKDF_INFO = 'nogaps:collab-reset:v1';
const COLLAB_RESET_ISSUER = 'nogaps-web';
const COLLAB_RESET_AUDIENCE = 'nogaps-collab-reset';
const COLLAB_RESET_PURPOSE = 'collab-reset';

let _cachedSecret: string | undefined;
let _cachedKey: Uint8Array | undefined;

function getCollabResetKey(secret: string): Uint8Array {
  if (_cachedKey && _cachedSecret === secret) {
    return _cachedKey;
  }
  const derived = new Uint8Array(
    hkdfSync('sha256', secret, '', COLLAB_RESET_HKDF_INFO, 32)
  );
  _cachedSecret = secret;
  _cachedKey = derived;
  return derived;
}

function resolveCollabHttpBaseUrl(): string | null {
  const env = getEnv();
  const raw =
    env.COLLAB_INTERNAL_URL ||
    env.COLLAB_PUBLIC_URL ||
    env.NEXT_PUBLIC_COLLAB_URL;
  if (!raw || raw.startsWith('/')) return null;

  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'ws:') {
      parsed.protocol = 'http:';
    } else if (parsed.protocol === 'wss:') {
      parsed.protocol = 'https:';
    } else if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export async function notifyCollabDocReset(
  workspaceId: string,
  filePath: string
): Promise<void> {
  const baseUrl = resolveCollabHttpBaseUrl();
  if (!baseUrl) return;

  const documentName = `${workspaceId}/${filePath}`;
  try {
    const env = getEnv();
    const token = await new SignJWT({
      purpose: COLLAB_RESET_PURPOSE,
      documentName,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(COLLAB_RESET_ISSUER)
      .setAudience(COLLAB_RESET_AUDIENCE)
      .setExpirationTime('1m')
      .sign(getCollabResetKey(env.AUTH_SECRET));

    const resetUrl = new URL('/internal/reset', baseUrl).toString();
    const response = await fetch(resetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ documentName }),
      signal: AbortSignal.timeout(2000),
    });

    if (!response.ok) {
      console.warn(
        `[collab-reset] Unexpected status ${response.status} resetting ${documentName}`
      );
    }
  } catch (err) {
    console.warn(`[collab-reset] Failed to reset ${documentName}:`, err);
  }
}
