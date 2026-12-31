import { fetchRequestHandler } from '@trpc/server/adapters/fetch';
import { appRouter } from '@/server/routers/_app';
import { createTRPCContext } from '@/server/trpc';

const SENSITIVE_KEY_RE = /password|secret|token|key|authorization/i;

function redactValue(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value !== 'object') {
    return value;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, seen));
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redactValue(v, seen);
    }
  }
  return out;
}

function serializeInput(input: unknown) {
  if (input === undefined) return undefined;
  try {
    const cloned = JSON.parse(JSON.stringify(input));
    return redactValue(cloned, new WeakSet());
  } catch {
    return '[unserializable]';
  }
}

function sanitizeLogUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (!parsed.search) return parsed.toString();
    const redactedParams = new URLSearchParams();
    for (const [k, v] of parsed.searchParams.entries()) {
      if (SENSITIVE_KEY_RE.test(k) || k === 'input') {
        redactedParams.set(k, '[REDACTED]');
      } else {
        redactedParams.set(k, v);
      }
    }
    parsed.search = redactedParams.toString();
    return parsed.toString();
  } catch {
    return rawUrl.split('?')[0] ?? rawUrl;
  }
}

const handler = (req: Request) =>
  fetchRequestHandler({
    endpoint: '/api/trpc',
    req,
    router: appRouter,
    createContext: ({ resHeaders }) => createTRPCContext({ req, resHeaders }),
    onError({ path, error, input, type }) {
      console.error('[trpc]', {
        path,
        type,
        url: sanitizeLogUrl(req.url),
        message: error.message,
        code: error.code,
        cause: error.cause instanceof Error ? error.cause.message : error.cause,
        stack: error.stack,
        input: serializeInput(input),
      });
    },
  });

export { handler as GET, handler as POST };
