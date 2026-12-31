import {
  randomBytes,
  createHash,
  hkdfSync,
  createCipheriv,
  createDecipheriv,
} from 'node:crypto';
import { getEnv } from '@/lib/env';

const INVITE_TOKEN_HKDF_INFO = 'nogaps:invite-token:v1';
const INVITE_TOKEN_VERSION_PREFIX = 'v1:';
const INVITE_IV_LENGTH = 12;
const INVITE_TAG_LENGTH = 16;

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

let _cachedInviteSecret: string | undefined;
let _cachedInviteKey: Uint8Array | undefined;

function getInviteTokenKey(): Uint8Array {
  const secret = getEnv().AUTH_SECRET;
  if (_cachedInviteKey && _cachedInviteSecret === secret) {
    return _cachedInviteKey;
  }
  const derived = new Uint8Array(
    hkdfSync('sha256', secret, '', INVITE_TOKEN_HKDF_INFO, 32)
  );
  _cachedInviteSecret = secret;
  _cachedInviteKey = derived;
  return derived;
}

function inviteTokenAad(workspaceId: string, invitationId: string): Buffer {
  return Buffer.from(`${workspaceId}:${invitationId}`, 'utf8');
}

export function encryptInviteToken(
  token: string,
  workspaceId: string,
  invitationId: string
): string {
  const key = getInviteTokenKey();
  const iv = randomBytes(INVITE_IV_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(inviteTokenAad(workspaceId, invitationId));
  const ct = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${INVITE_TOKEN_VERSION_PREFIX}${Buffer.concat([iv, tag, ct]).toString('base64')}`;
}

export function decryptInviteToken(
  encrypted: string | null | undefined,
  workspaceId: string,
  invitationId: string
): string | null {
  if (!encrypted || !encrypted.startsWith(INVITE_TOKEN_VERSION_PREFIX)) {
    return null;
  }
  try {
    const raw = Buffer.from(
      encrypted.slice(INVITE_TOKEN_VERSION_PREFIX.length),
      'base64'
    );
    if (raw.length < INVITE_IV_LENGTH + INVITE_TAG_LENGTH) {
      return null;
    }
    const iv = raw.subarray(0, INVITE_IV_LENGTH);
    const tag = raw.subarray(
      INVITE_IV_LENGTH,
      INVITE_IV_LENGTH + INVITE_TAG_LENGTH
    );
    const ct = raw.subarray(INVITE_IV_LENGTH + INVITE_TAG_LENGTH);
    const decipher = createDecipheriv('aes-256-gcm', getInviteTokenKey(), iv);
    decipher.setAAD(inviteTokenAad(workspaceId, invitationId));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString(
      'utf8'
    );
  } catch {
    return null;
  }
}

export function hashInvitationToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
