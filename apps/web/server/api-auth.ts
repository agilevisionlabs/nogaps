import 'server-only';

import type { NextRequest } from 'next/server';
import { withWorkspace, type Database } from '@nogaps/db';
import { verifyApiKey, type ApiKeyContext } from './api-keys';
import { jsonError } from './api-response';
import { enforceRateLimit, getClientIp, isRateLimited } from './rate-limit';
import type { WebhookEvent } from './webhooks/events';
import { flushWebhookEvents } from './webhooks/emit';

const AUTH_FAIL_LIMIT = 20;
const AUTH_FAIL_WINDOW_MS = 60_000;

export async function requireApiAuth(
  request: NextRequest
): Promise<ApiKeyContext | Response> {
  const ip = getClientIp(request);
  const authFailKey = `auth-fail:${ip}`;

  if (await isRateLimited({ key: authFailKey, limit: AUTH_FAIL_LIMIT })) {
    return jsonError('Rate limit exceeded', 429);
  }

  const authHeader = request.headers.get('authorization');
  if (!authHeader) {
    await enforceRateLimit({
      key: authFailKey,
      limit: AUTH_FAIL_LIMIT,
      windowMs: AUTH_FAIL_WINDOW_MS,
    });
    return jsonError('Missing Authorization header', 401);
  }

  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer') {
    await enforceRateLimit({
      key: authFailKey,
      limit: AUTH_FAIL_LIMIT,
      windowMs: AUTH_FAIL_WINDOW_MS,
    });
    return jsonError('Authorization header must be: Bearer <token>', 401);
  }

  const ctx = await verifyApiKey(parts[1]);
  if (!ctx) {
    const allowed = await enforceRateLimit({
      key: authFailKey,
      limit: AUTH_FAIL_LIMIT,
      windowMs: AUTH_FAIL_WINDOW_MS,
    });
    if (!allowed) {
      return jsonError('Rate limit exceeded', 429);
    }
    return jsonError('Invalid or expired API key', 401);
  }

  if (
    !(await enforceRateLimit({
      key: `api:${ctx.keyId}`,
      limit: 600,
      windowMs: 60_000,
    }))
  ) {
    return jsonError('Rate limit exceeded', 429);
  }

  return ctx;
}

export async function withApiWorkspace<T>(
  request: NextRequest,
  fn: (db: Database, ctx: ApiKeyContext) => Promise<T>
): Promise<T | Response> {
  const auth = await requireApiAuth(request);
  if (auth instanceof Response) return auth;

  return withWorkspace(auth.workspaceId, (db) => fn(db, auth));
}

export async function withApiAuthAndEvents<T>(
  request: NextRequest,
  fn: (ctx: ApiKeyContext, emit: (e: WebhookEvent) => void) => Promise<T>
): Promise<T | Response> {
  const auth = await requireApiAuth(request);
  if (auth instanceof Response) return auth;

  const pending: WebhookEvent[] = [];

  const result = await fn(auth, (e) => pending.push(e));

  if (pending.length > 0) {
    flushWebhookEvents(auth.workspaceId, pending).catch((err) => {
      console.error('[webhooks] flush failed:', err);
    });
  }

  return result;
}

export async function withApiWorkspaceAndEvents<T>(
  request: NextRequest,
  fn: (
    db: Database,
    ctx: ApiKeyContext,
    emit: (e: WebhookEvent) => void
  ) => Promise<T>
): Promise<T | Response> {
  return withApiAuthAndEvents(request, (auth, emit) =>
    withWorkspace(auth.workspaceId, (db) => fn(db, auth, emit))
  );
}
