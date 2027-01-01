import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { formatTrpcError } from '@/lib/format-error';
import {
  MAX_VISIBLE_TOASTS,
  clearToasts,
  dismissLatestToast,
  dismissToast,
  getToastsSnapshot,
  subscribeToasts,
  toast,
} from '@/lib/toast-store';

describe('formatTrpcError', () => {
  it('returns fallback when error or message is missing', () => {
    assert.equal(formatTrpcError(null), 'Something went wrong');
    assert.equal(
      formatTrpcError({ message: '   ' }, 'Custom fallback'),
      'Custom fallback'
    );
  });

  it('extracts and deduplicates Zod validation messages', () => {
    const raw = JSON.stringify([
      { message: 'Name is required' },
      { message: 'Name is required' },
      { message: 'Slug must be lowercase' },
    ]);
    assert.equal(
      formatTrpcError({ message: raw }),
      'Name is required; Slug must be lowercase'
    );
  });

  it('preserves plain-language user-facing messages', () => {
    assert.equal(
      formatTrpcError({
        message: 'You do not have permission to move this page.',
      }),
      'You do not have permission to move this page.'
    );
  });

  it('sanitizes raw stack traces, database errors, and backend codes', () => {
    assert.equal(
      formatTrpcError(
        { message: 'TypeError: boom\n    at movePage (/app/server.ts:42:10)' },
        'Could not move page'
      ),
      'Could not move page'
    );
    assert.equal(
      formatTrpcError(
        {
          message:
            'PostgresError: duplicate key value violates unique constraint',
        },
        'Could not save changes'
      ),
      'Could not save changes'
    );
    assert.equal(
      formatTrpcError(
        { message: 'relation "pages" does not exist' },
        'Could not load pages'
      ),
      'Could not load pages'
    );
    assert.equal(
      formatTrpcError(
        { message: 'INTERNAL_SERVER_ERROR' },
        'Something went wrong'
      ),
      'Something went wrong'
    );
    assert.equal(
      formatTrpcError(
        { message: 'connect ECONNREFUSED 127.0.0.1:5432' },
        'Connection failed'
      ),
      'Connection failed'
    );
  });
});

describe('toast store', () => {
  beforeEach(() => {
    clearToasts();
  });

  it('supports error, info, loading, and success variants with optional actions', () => {
    let retried = false;
    const errId = toast.error({
      title: 'Could not move page',
      description: 'Release Notes could not be moved.',
      action: {
        label: 'Retry',
        onClick: () => {
          retried = true;
        },
      },
    });
    const loadId = toast.loading({ title: 'Uploading image...' });
    const okId = toast.success({ title: 'Test webhook sent', duration: null });

    const items = getToastsSnapshot();
    assert.equal(items.length, 3);
    assert.equal(items[0]?.id, errId);
    assert.equal(items[0]?.variant, 'error');
    assert.equal(items[0]?.action?.label, 'Retry');
    assert.equal(items[1]?.id, loadId);
    assert.equal(items[1]?.variant, 'loading');
    assert.equal(items[2]?.id, okId);
    assert.equal(items[2]?.variant, 'success');

    items[0]?.action?.onClick();
    assert.equal(retried, true);
  });

  it('caps visible toasts at MAX_VISIBLE_TOASTS (3)', () => {
    assert.equal(MAX_VISIBLE_TOASTS, 3);
    toast.error({ title: 'First' });
    toast.info({ title: 'Second', duration: null });
    toast.loading({ title: 'Third' });
    toast.success({ title: 'Fourth', duration: null });

    const titles = getToastsSnapshot().map((item) => item.title);
    assert.deepEqual(titles, ['Second', 'Third', 'Fourth']);
  });

  it('dismisses specific and latest toasts and notifies subscribers', () => {
    let notifications = 0;
    const unsubscribe = subscribeToasts(() => {
      notifications += 1;
    });

    const firstId = toast.error({ title: 'First' });
    toast.error({ title: 'Second' });
    assert.equal(getToastsSnapshot().length, 2);

    dismissLatestToast();
    assert.deepEqual(
      getToastsSnapshot().map((item) => item.id),
      [firstId]
    );

    dismissToast(firstId);
    assert.equal(getToastsSnapshot().length, 0);
    assert.ok(notifications >= 4);

    unsubscribe();
  });
});
