const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const KEY_LENGTH = 32;
const VERSION_PREFIX = 'v1:';
const STRICT_BASE64_RE =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

interface NodeProcessLike {
  env?: Record<string, string | undefined>;
  getBuiltinModule?: (id: string) => unknown;
}

interface CipherLike {
  setAAD(buffer: Uint8Array): unknown;
  update(data: string | Uint8Array, inputEncoding?: string): Uint8Array;
  final(): Uint8Array;
  getAuthTag(): Uint8Array;
}

interface DecipherLike {
  setAAD(buffer: Uint8Array): unknown;
  setAuthTag(buffer: Uint8Array): unknown;
  update(data: Uint8Array): Uint8Array;
  final(): Uint8Array;
}

interface NodeCryptoLike {
  createCipheriv(
    algorithm: string,
    key: Uint8Array,
    iv: Uint8Array
  ): CipherLike;
  createDecipheriv(
    algorithm: string,
    key: Uint8Array,
    iv: Uint8Array
  ): DecipherLike;
  randomBytes(size: number): Uint8Array;
}

function getNodeProcess(): NodeProcessLike {
  const proc = (globalThis as { process?: NodeProcessLike }).process;
  if (!proc) {
    throw new Error('secret-box requires a Node.js runtime.');
  }
  return proc;
}

function getNodeCrypto(): NodeCryptoLike {
  const proc = getNodeProcess();
  const mod = proc.getBuiltinModule?.('node:crypto') as
    | NodeCryptoLike
    | undefined;
  if (!mod) {
    throw new Error('node:crypto builtin module is unavailable.');
  }
  return mod;
}

function decodeStrictBase64(value: string, label: string): Uint8Array {
  const trimmed = value.trim();
  if (trimmed.length === 0 || !STRICT_BASE64_RE.test(trimmed)) {
    throw new Error(`${label} must be valid base64.`);
  }
  const binary = atob(trimmed);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function parseKey(raw: string | undefined, envName: string): Uint8Array {
  const trimmed = raw?.trim();
  if (!trimmed) {
    throw new Error(
      `${envName} is not set. Generate one with \`openssl rand -base64 32\`.`
    );
  }
  const buf = decodeStrictBase64(trimmed, envName);
  if (buf.length !== KEY_LENGTH) {
    throw new Error(
      `${envName} must decode to ${KEY_LENGTH} bytes (got ${buf.length}).`
    );
  }
  return buf;
}

function getPrimaryKey(): Uint8Array {
  const env = getNodeProcess().env ?? {};
  return parseKey(env.INTEGRATION_ENCRYPTION_KEY, 'INTEGRATION_ENCRYPTION_KEY');
}

function getPreviousKey(): Uint8Array | null {
  const env = getNodeProcess().env ?? {};
  const raw = env.INTEGRATION_ENCRYPTION_KEY_PREVIOUS?.trim();
  if (!raw) return null;
  return parseKey(raw, 'INTEGRATION_ENCRYPTION_KEY_PREVIOUS');
}

function decryptWithKey(
  buf: Uint8Array,
  key: Uint8Array,
  aad?: string
): string {
  const crypto = getNodeCrypto();
  const iv = buf.subarray(0, IV_LENGTH);
  const tag = buf.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH);
  const ct = buf.subarray(IV_LENGTH + TAG_LENGTH);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  if (aad !== undefined) {
    decipher.setAAD(textEncoder.encode(aad));
  }
  decipher.setAuthTag(tag);
  const pt = concatBytes(decipher.update(ct), decipher.final());
  return textDecoder.decode(pt);
}

/**
 * Encrypts a UTF-8 string using AES-256-GCM with optional AAD binding.
 * Returns `v1:<base64(iv | tag | ciphertext)>`.
 */
export function encryptSecret(plaintext: string, aad?: string): string {
  const crypto = getNodeCrypto();
  const key = getPrimaryKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  if (aad !== undefined) {
    cipher.setAAD(textEncoder.encode(aad));
  }
  const ct = concatBytes(cipher.update(plaintext, 'utf8'), cipher.final());
  const tag = cipher.getAuthTag();
  return `${VERSION_PREFIX}${encodeBase64(concatBytes(iv, tag, ct))}`;
}

/**
 * Decrypts a secret produced by `encryptSecret` (both `v1:` prefixed and
 * legacy unprefixed base64 payloads), supporting key rotation via
 * `INTEGRATION_ENCRYPTION_KEY_PREVIOUS`.
 */
export function decryptSecret(ciphertext: string, aad?: string): string {
  if (typeof ciphertext !== 'string' || ciphertext.trim().length === 0) {
    throw new Error('Ciphertext must be a non-empty string.');
  }

  let payload: string;
  if (ciphertext.startsWith(VERSION_PREFIX)) {
    payload = ciphertext.slice(VERSION_PREFIX.length);
  } else if (/^v\d+:/.test(ciphertext)) {
    throw new Error('Unsupported secret ciphertext version.');
  } else {
    payload = ciphertext;
  }

  const buf = decodeStrictBase64(payload, 'Ciphertext');
  if (buf.length < IV_LENGTH + TAG_LENGTH) {
    throw new Error('Ciphertext is too short.');
  }

  const primaryKey = getPrimaryKey();
  try {
    return decryptWithKey(buf, primaryKey, aad);
  } catch (primaryErr) {
    const previousKey = getPreviousKey();
    if (previousKey) {
      try {
        return decryptWithKey(buf, previousKey, aad);
      } catch {
        // Fall through to rethrow primary decryption error
      }
    }
    throw primaryErr;
  }
}
