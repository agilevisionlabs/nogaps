import './_env';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { router, publicProcedure } from '@/server/trpc';
import { formatTrpcError } from '@/lib/format-error';

describe('tRPC server errorFormatter', () => {
  const testRouter = router({
    ping: publicProcedure.query(() => 'ok'),
  });
  const errorFormatter = testRouter._def._config.errorFormatter;

  it('formats ZodError causes into a plain deduplicated message', () => {
    const schema = z.object({
      slug: z
        .string()
        .min(1, 'Slug is required')
        .regex(/^[a-z0-9-]+$/, 'Slug must use lowercase letters and hyphens'),
      other: z.string().min(1, 'Slug is required'),
    });

    const parsed = schema.safeParse({ slug: '', other: '' });
    assert.equal(parsed.success, false);

    const trpcError = new TRPCError({
      code: 'BAD_REQUEST',
      message: JSON.stringify(parsed.error.issues),
      cause: parsed.error,
    });

    const baseShape = {
      code: -32600,
      message: trpcError.message,
      data: {
        code: 'BAD_REQUEST' as const,
        httpStatus: 400,
        path: 'space.create',
      },
    };

    const formatted = errorFormatter({
      error: trpcError,
      type: 'mutation',
      path: 'space.create',
      input: { slug: '', other: '' },
      ctx: undefined,
      shape: baseShape,
    });

    assert.equal(
      formatted.message,
      'Slug is required; Slug must use lowercase letters and hyphens'
    );
    assert.equal(formatted.message.startsWith('['), false);
  });

  it('preserves non-ZodError messages unchanged', () => {
    const trpcError = new TRPCError({
      code: 'FORBIDDEN',
      message: 'You do not have permission to perform this action',
    });

    const baseShape = {
      code: -32003,
      message: trpcError.message,
      data: {
        code: 'FORBIDDEN' as const,
        httpStatus: 403,
        path: 'comment.create',
      },
    };

    const formatted = errorFormatter({
      error: trpcError,
      type: 'mutation',
      path: 'comment.create',
      input: undefined,
      ctx: undefined,
      shape: baseShape,
    });

    assert.equal(
      formatted.message,
      'You do not have permission to perform this action'
    );
  });
});

describe('formatTrpcError', () => {
  it('unwraps JSON-serialized Zod issue arrays and deduplicates messages', () => {
    const raw = JSON.stringify([
      { message: 'Name is required' },
      { message: 'Name is required' },
      { message: 'Slug must be at least 1 character' },
    ]);
    assert.equal(
      formatTrpcError({ message: raw }),
      'Name is required; Slug must be at least 1 character'
    );
  });

  it('returns plain messages unchanged and falls back when empty', () => {
    assert.equal(
      formatTrpcError({ message: 'Too many attempts. Try again later.' }),
      'Too many attempts. Try again later.'
    );
    assert.equal(formatTrpcError(null), 'Something went wrong');
    assert.equal(
      formatTrpcError({ message: '   ' }, 'Custom fallback'),
      'Custom fallback'
    );
  });
});
