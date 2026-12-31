import {
  randomBytes,
  scrypt,
  timingSafeEqual,
  type ScryptOptions,
} from 'node:crypto';

const SCRYPT_N = 32768;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SALT_BYTES = 16;
const KEY_BYTES = 64;
const DEFAULT_MAXMEM = 64 * 1024 * 1024;
const MAX_ALLOWED_MEM = 256 * 1024 * 1024;

const STRICT_BASE64_RE =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const HEX_RE = /^[0-9a-fA-F]+$/;

function scryptAsync(
  password: string,
  salt: string | Buffer,
  keylen: number,
  options?: ScryptOptions
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (options) {
      scrypt(password, salt, keylen, options, (err, derivedKey) => {
        if (err) reject(err);
        else resolve(derivedKey);
      });
    } else {
      scrypt(password, salt, keylen, (err, derivedKey) => {
        if (err) reject(err);
        else resolve(derivedKey);
      });
    }
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const derived = await scryptAsync(password, salt, KEY_BYTES, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: DEFAULT_MAXMEM,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${derived.toString('base64')}`;
}

function isPowerOfTwo(n: number): boolean {
  return n > 0 && (n & (n - 1)) === 0;
}

export async function verifyPassword(
  password: string,
  storedHash: string
): Promise<boolean> {
  if (
    typeof password !== 'string' ||
    typeof storedHash !== 'string' ||
    !storedHash
  ) {
    return false;
  }

  try {
    if (storedHash.startsWith('scrypt$')) {
      const parts = storedHash.split('$');
      if (parts.length !== 6) return false;

      const [, nRaw, rRaw, pRaw, saltB64, hashB64] = parts;
      if (!nRaw || !rRaw || !pRaw || !saltB64 || !hashB64) return false;

      const N = Number(nRaw);
      const r = Number(rRaw);
      const p = Number(pRaw);

      if (
        !Number.isInteger(N) ||
        !Number.isInteger(r) ||
        !Number.isInteger(p) ||
        N < 16384 ||
        N > 131072 ||
        !isPowerOfTwo(N) ||
        r < 1 ||
        r > 32 ||
        p < 1 ||
        p > 16
      ) {
        return false;
      }

      const estimatedMem = 128 * N * r * p;
      if (
        !Number.isSafeInteger(estimatedMem) ||
        estimatedMem > MAX_ALLOWED_MEM
      ) {
        return false;
      }

      if (!STRICT_BASE64_RE.test(saltB64) || !STRICT_BASE64_RE.test(hashB64)) {
        return false;
      }

      const salt = Buffer.from(saltB64, 'base64');
      const expected = Buffer.from(hashB64, 'base64');
      if (salt.length < 8 || expected.length === 0 || expected.length > 128) {
        return false;
      }

      const derived = await scryptAsync(password, salt, expected.length, {
        N,
        r,
        p,
        maxmem: Math.max(DEFAULT_MAXMEM, 256 * N * r),
      });

      if (derived.length !== expected.length) {
        return false;
      }

      return timingSafeEqual(derived, expected);
    }

    // Legacy `<saltHex>:<hashHex>` format
    const parts = storedHash.split(':');
    if (parts.length !== 2) return false;

    const [salt, hash] = parts;
    if (!salt || !hash || hash.length % 2 !== 0 || !HEX_RE.test(hash)) {
      return false;
    }

    const expected = Buffer.from(hash, 'hex');
    if (expected.length === 0) return false;

    const derived = await scryptAsync(password, salt, KEY_BYTES);
    if (derived.length !== expected.length) {
      return false;
    }

    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}
