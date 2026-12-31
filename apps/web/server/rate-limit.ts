import net from 'node:net';
import Redis from 'ioredis';

const MAX_FALLBACK_BUCKETS = 10_000;
const fallbackBuckets = new Map<string, { count: number; resetAt: number }>();

const INCR_EXPIRE_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
else
  local ttl = redis.call('PTTL', KEYS[1])
  if ttl < 0 then
    redis.call('PEXPIRE', KEYS[1], ARGV[1])
  end
end
return current
`;

let _redisUrl: string | undefined;
let _redis: Redis | null = null;
let _warnedRedisFallback = false;

function getRedisUrl(): string | undefined {
  const url = (process.env.VALKEY_URL ?? process.env.REDIS_URL)?.trim();
  return url || undefined;
}

function getRedisClient(): Redis | null {
  const url = getRedisUrl();
  if (!url) {
    return null;
  }

  if (_redis && _redisUrl === url) {
    return _redis;
  }

  if (_redis) {
    _redis.disconnect();
    _redis = null;
  }

  try {
    const parsed = new URL(url);
    const dbRaw =
      parsed.pathname && parsed.pathname.length > 1
        ? parseInt(parsed.pathname.slice(1), 10)
        : 0;

    const client = new Redis({
      host: parsed.hostname,
      port: parseInt(parsed.port || '6379', 10),
      username: parsed.username
        ? decodeURIComponent(parsed.username)
        : undefined,
      password: parsed.password
        ? decodeURIComponent(parsed.password)
        : undefined,
      db: Number.isFinite(dbRaw) && dbRaw >= 0 ? dbRaw : 0,
      tls: parsed.protocol === 'rediss:' ? {} : undefined,
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 1500,
    });

    client.on('error', (err) => {
      if (!_warnedRedisFallback) {
        _warnedRedisFallback = true;
        console.warn(
          '[rate-limit] Redis unavailable, using bounded fallback:',
          err.message
        );
      }
    });

    _redis = client;
    _redisUrl = url;
    return client;
  } catch {
    return null;
  }
}

function getTrustedProxyHops(): number {
  const raw = process.env.TRUSTED_PROXY_HOPS?.trim();
  if (!raw) return 1;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return parsed;
}

export function getClientIp(req: Request | null | undefined): string {
  if (!req) {
    return 'unknown';
  }

  const forwardedFor = req.headers.get('x-forwarded-for');
  if (forwardedFor) {
    const hops = getTrustedProxyHops();
    const parts = forwardedFor
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part.length > 0);

    if (parts.length > 0) {
      const idx = Math.max(0, parts.length - hops);
      const candidate = parts[idx];
      if (candidate && net.isIP(candidate) !== 0) {
        return candidate;
      }
    }
  }

  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp && net.isIP(realIp) !== 0) {
    return realIp;
  }

  return 'unknown';
}

function pruneFallbackMap(now: number): void {
  if (fallbackBuckets.size < MAX_FALLBACK_BUCKETS) {
    return;
  }

  for (const [key, bucket] of fallbackBuckets) {
    if (bucket.resetAt <= now) {
      fallbackBuckets.delete(key);
    }
    if (fallbackBuckets.size < MAX_FALLBACK_BUCKETS) {
      return;
    }
  }

  while (fallbackBuckets.size >= MAX_FALLBACK_BUCKETS) {
    const oldestKey = fallbackBuckets.keys().next().value;
    if (oldestKey === undefined) break;
    fallbackBuckets.delete(oldestKey);
  }
}

function enforceRateLimitFallback(input: {
  key: string;
  limit: number;
  windowMs: number;
}): boolean {
  const now = Date.now();
  const existing = fallbackBuckets.get(input.key);

  if (!existing || existing.resetAt <= now) {
    if (existing) {
      fallbackBuckets.delete(input.key);
    } else {
      pruneFallbackMap(now);
    }
    fallbackBuckets.set(input.key, {
      count: 1,
      resetAt: now + input.windowMs,
    });
    return 1 <= input.limit;
  }

  // Refresh LRU insertion order
  fallbackBuckets.delete(input.key);

  if (existing.count >= input.limit) {
    fallbackBuckets.set(input.key, existing);
    return false;
  }

  existing.count += 1;
  fallbackBuckets.set(input.key, existing);
  return true;
}

function isRateLimitedFallback(input: { key: string; limit: number }): boolean {
  const now = Date.now();
  const existing = fallbackBuckets.get(input.key);
  if (!existing) return false;
  if (existing.resetAt <= now) {
    fallbackBuckets.delete(input.key);
    return false;
  }
  return existing.count >= input.limit;
}

export async function isRateLimited(input: {
  key: string;
  limit: number;
}): Promise<boolean> {
  const client = getRedisClient();
  if (!client) {
    return isRateLimitedFallback(input);
  }

  try {
    if (client.status === 'wait') {
      await client.connect();
    }
    const raw = await client.get(`rl:${input.key}`);
    if (raw === null) return false;
    const count = Number(raw);
    return Number.isFinite(count) && count >= input.limit;
  } catch {
    return isRateLimitedFallback(input);
  }
}

export async function enforceRateLimit(input: {
  key: string;
  limit: number;
  windowMs: number;
}): Promise<boolean> {
  const client = getRedisClient();
  if (!client) {
    return enforceRateLimitFallback(input);
  }

  try {
    if (client.status === 'wait') {
      await client.connect();
    }
    const count = await client.eval(
      INCR_EXPIRE_LUA,
      1,
      `rl:${input.key}`,
      String(Math.max(1, Math.trunc(input.windowMs)))
    );
    return Number(count) <= input.limit;
  } catch {
    return enforceRateLimitFallback(input);
  }
}
