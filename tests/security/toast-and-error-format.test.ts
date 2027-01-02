import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  classifyQueryError,
  formatTrpcError,
  type QueryErrorResource,
} from '@/lib/format-error';
import {
  getPollingBackoffInterval,
  handleQueryCacheError,
} from '@/lib/query-cache-error';
import {
  MAX_VISIBLE_TOASTS,
  clearToasts,
  dismissLatestToast,
  dismissToast,
  getToastsSnapshot,
  pauseToast,
  resumeToast,
  showToast,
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

  it('pauses and resumes auto-dismiss timers using remaining time', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });

    const id = toast.info({ title: 'Synced', duration: 4000 });
    assert.equal(getToastsSnapshot().length, 1);

    // Advance 1500ms, then pause: 2500ms should remain
    t.mock.timers.tick(1500);
    pauseToast(id);

    // Advance far past the original 4000ms while paused; toast must remain visible
    t.mock.timers.tick(10_000);
    assert.deepEqual(
      getToastsSnapshot().map((item) => item.id),
      [id]
    );

    // Pausing again while already paused is a no-op
    pauseToast(id);

    // Resume: toast should stay visible until remaining 2500ms elapses
    resumeToast(id);
    t.mock.timers.tick(2499);
    assert.deepEqual(
      getToastsSnapshot().map((item) => item.id),
      [id]
    );

    t.mock.timers.tick(1);
    assert.equal(getToastsSnapshot().length, 0);
  });

  it('dismisses cleanly without scheduling a stale timeout when resumed with zero remaining time', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });

    const id = toast.success({ title: 'Saved', duration: 1000 });
    // Advance clock without firing timer or right up to expiration boundary
    t.mock.timers.setTime(Date.now() + 1000);
    pauseToast(id);
    assert.equal(getToastsSnapshot().length, 1);

    // Resuming with 0 remaining dismisses immediately
    resumeToast(id);
    assert.equal(getToastsSnapshot().length, 0);

    // Calling resume again is a safe no-op
    resumeToast(id);
    assert.equal(getToastsSnapshot().length, 0);
  });

  it('keeps toasts with actions persistent by default while respecting explicit duration overrides', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });

    const persistentId = toast.success({
      title: 'Page archived',
      action: { label: 'Undo', onClick: () => {} },
    });
    const timedActionId = toast.info({
      title: 'Draft saved',
      action: { label: 'View', onClick: () => {} },
      duration: 2000,
    });

    const initial = getToastsSnapshot();
    assert.equal(
      initial.find((item) => item.id === persistentId)?.duration,
      null
    );
    assert.equal(
      initial.find((item) => item.id === timedActionId)?.duration,
      2000
    );

    t.mock.timers.tick(10_000);
    assert.deepEqual(
      getToastsSnapshot().map((item) => item.id),
      [persistentId]
    );
  });

  it('resets paused timer metadata when showToast updates an existing id', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });

    const id = showToast({
      id: 'sync-toast',
      variant: 'info',
      title: 'Syncing...',
      duration: 1000,
    });
    t.mock.timers.tick(600);
    pauseToast(id);

    // Re-show with same id and a fresh 3000ms duration: must reset paused state
    showToast({
      id,
      variant: 'success',
      title: 'Synced',
      duration: 3000,
    });

    // Resume should be a no-op since the new toast is actively running, not paused
    resumeToast(id);
    t.mock.timers.tick(2999);
    assert.equal(getToastsSnapshot().length, 1);

    t.mock.timers.tick(1);
    assert.equal(getToastsSnapshot().length, 0);
  });

  it('cleans up timers on eviction and clearToasts without firing stale dismissals', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });

    const evictedId = toast.info({ title: 'First', duration: 1000 });
    toast.error({ title: 'Second' });
    toast.error({ title: 'Third' });
    toast.error({ title: 'Fourth' });

    // First toast was evicted by MAX_VISIBLE_TOASTS
    assert.equal(
      getToastsSnapshot().some((item) => item.id === evictedId),
      false
    );

    // Re-adding a toast with the same id as the evicted one with null duration
    // must not be dismissed by the old evicted timer
    showToast({
      id: evictedId,
      variant: 'error',
      title: 'Re-added persistent',
    });
    t.mock.timers.tick(5000);
    assert.equal(
      getToastsSnapshot().some((item) => item.id === evictedId),
      true
    );

    // clearToasts cancels all active timers
    toast.info({ id: 'clear-target', title: 'Temporary', duration: 1000 });
    clearToasts();
    assert.equal(getToastsSnapshot().length, 0);

    showToast({
      id: 'clear-target',
      variant: 'error',
      title: 'Persistent after clear',
    });
    t.mock.timers.tick(5000);
    assert.deepEqual(
      getToastsSnapshot().map((item) => item.id),
      ['clear-target']
    );
  });
});

const NEW_SETTINGS_AND_SHARING_RESOURCES: QueryErrorResource[] = [
  'github_integration',
  'api_keys',
  'webhooks',
  'members',
  'invitations',
  'share_links',
  'page_permissions',
];

describe('classifyQueryError for settings and sharing resources', () => {
  it('classifies transient errors as retryable with plain-language copy', () => {
    const rawSqlError = {
      message:
        'PostgresError: relation "api_keys" does not exist\n    at query (/app/db.ts:12:4)',
      data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500 },
    };

    for (const resource of NEW_SETTINGS_AND_SHARING_RESOURCES) {
      const result = classifyQueryError(rawSqlError, { resource });
      assert.equal(result.kind, 'transient', `resource=${resource}`);
      assert.equal(result.canRetry, true, `resource=${resource}`);
      assert.ok(result.title.length > 0, `resource=${resource}`);
      assert.ok(result.message.length > 0, `resource=${resource}`);
      assert.doesNotMatch(
        result.message,
        /PostgresError|INTERNAL_SERVER_ERROR|relation/
      );
      assert.doesNotMatch(result.title, /PostgresError|INTERNAL_SERVER_ERROR/);
    }

    const github = classifyQueryError(rawSqlError, {
      resource: 'github_integration',
    });
    assert.equal(github.title, 'Unable to load GitHub Sync');
    assert.match(
      github.message,
      /Your existing repository connection was not changed\./
    );
  });

  it('classifies NOT_FOUND, FORBIDDEN, and UNAUTHORIZED as non-retryable', () => {
    for (const resource of NEW_SETTINGS_AND_SHARING_RESOURCES) {
      const notFound = classifyQueryError(
        { data: { code: 'NOT_FOUND', httpStatus: 404 } },
        { resource }
      );
      assert.equal(notFound.kind, 'not_found');
      assert.equal(notFound.canRetry, false);

      const forbidden = classifyQueryError(
        { data: { code: 'FORBIDDEN', httpStatus: 403 } },
        { resource }
      );
      assert.equal(forbidden.kind, 'forbidden');
      assert.equal(forbidden.title, 'Access denied');
      assert.equal(forbidden.canRetry, false);

      const unauthorized = classifyQueryError(
        { data: { code: 'UNAUTHORIZED', httpStatus: 401 } },
        { resource }
      );
      assert.equal(unauthorized.kind, 'unauthorized');
      assert.equal(unauthorized.title, 'Sign in required');
      assert.equal(unauthorized.canRetry, false);
    }
  });
});

describe('handleQueryCacheError', () => {
  beforeEach(() => {
    clearToasts();
  });

  it('does not show a toast when initial query fails without cached data', () => {
    const shown = handleQueryCacheError(
      { data: { code: 'INTERNAL_SERVER_ERROR' } },
      { state: { data: undefined } }
    );
    assert.equal(shown, false);
    assert.equal(getToastsSnapshot().length, 0);
  });

  it('shows a sanitized error toast for background refetch errors when cached data exists', () => {
    const shown = handleQueryCacheError(
      {
        message: 'PostgresError: connection reset',
        data: { code: 'INTERNAL_SERVER_ERROR' },
      },
      { state: { data: [{ id: '1' }] } }
    );
    assert.equal(shown, true);
    const toasts = getToastsSnapshot();
    assert.equal(toasts.length, 1);
    assert.equal(toasts[0]?.variant, 'error');
    assert.equal(toasts[0]?.title, 'Unable to load content');
    assert.doesNotMatch(toasts[0]?.description ?? '', /PostgresError/);
  });

  it('respects suppressGlobalErrorToast query meta', () => {
    const shown = handleQueryCacheError(
      { data: { code: 'INTERNAL_SERVER_ERROR' } },
      { meta: { suppressGlobalErrorToast: true }, state: { data: ['cached'] } }
    );
    assert.equal(shown, false);
    assert.equal(getToastsSnapshot().length, 0);
  });

  it('uses query.meta.resource copy instead of generic content copy', () => {
    const shown = handleQueryCacheError(
      { data: { code: 'INTERNAL_SERVER_ERROR' } },
      {
        queryHash: '["webhooks.list",{"workspaceId":"ws-1"}]',
        meta: { resource: 'webhooks' },
        state: { data: [] },
      }
    );
    assert.equal(shown, true);
    const toasts = getToastsSnapshot();
    assert.equal(toasts.length, 1);
    assert.equal(toasts[0]?.title, 'Unable to load webhooks');
    assert.match(toasts[0]?.description ?? '', /webhook endpoints/i);

    const notFoundShown = handleQueryCacheError(
      { data: { code: 'NOT_FOUND', httpStatus: 404 } },
      {
        queryHash: '["sharing.listLinks",{"pageId":"p-1"}]',
        meta: { resource: 'share_links' },
        state: { data: [] },
      }
    );
    assert.equal(notFoundShown, true);
    const updated = getToastsSnapshot();
    assert.equal(updated.length, 2);
    assert.equal(updated[1]?.title, 'Share links not found');
  });

  it('deduplicates repeated background failure toasts per queryHash', () => {
    const query = {
      queryHash: '["githubIntegrations.recentRuns",{"workspaceId":"ws-1"}]',
      meta: { resource: 'github_integration' as const },
      state: { data: [{ id: 'run-1' }] },
    };

    handleQueryCacheError({ data: { code: 'INTERNAL_SERVER_ERROR' } }, query);
    handleQueryCacheError({ data: { code: 'INTERNAL_SERVER_ERROR' } }, query);
    handleQueryCacheError({ data: { code: 'INTERNAL_SERVER_ERROR' } }, query);

    const toasts = getToastsSnapshot();
    assert.equal(toasts.length, 1);
    assert.equal(toasts[0]?.id, `query-error:${query.queryHash}`);
    assert.equal(toasts[0]?.title, 'Unable to load GitHub Sync');
  });
});

describe('getPollingBackoffInterval', () => {
  it('returns base interval when there is no error', () => {
    assert.equal(
      getPollingBackoffInterval({ error: null, errorUpdateCount: 0 }, 5000),
      5000
    );
    assert.equal(
      getPollingBackoffInterval({ error: null, errorUpdateCount: 3 }, 5000),
      5000
    );
  });

  it('backs off exponentially on error and caps at maxMs without disabling polling', () => {
    const err = new Error('network blip');
    assert.equal(
      getPollingBackoffInterval(
        { error: err, errorUpdateCount: 1 },
        5000,
        30000
      ),
      10000
    );
    assert.equal(
      getPollingBackoffInterval(
        { error: err, errorUpdateCount: 2 },
        5000,
        30000
      ),
      20000
    );
    assert.equal(
      getPollingBackoffInterval(
        { error: err, errorUpdateCount: 3 },
        5000,
        30000
      ),
      30000
    );
    assert.equal(
      getPollingBackoffInterval(
        { error: err, errorUpdateCount: 20 },
        5000,
        30000
      ),
      30000
    );
  });
});

describe('query error state precedence over empty/disconnected states', () => {
  const repoRoot = process.cwd();

  function readWebFile(relPath: string): string {
    return fs.readFileSync(path.join(repoRoot, 'apps/web', relPath), 'utf8');
  }

  function assertPrecedes(
    content: string,
    earlier: string,
    later: string,
    label: string
  ) {
    const earlierIdx = content.indexOf(earlier);
    const laterIdx = content.indexOf(later);
    assert.ok(earlierIdx !== -1, `${label}: missing "${earlier}"`);
    assert.ok(laterIdx !== -1, `${label}: missing "${later}"`);
    assert.ok(
      earlierIdx < laterIdx,
      `${label}: expected "${earlier}" (${earlierIdx}) before "${later}" (${laterIdx})`
    );
  }

  it('renders QueryErrorState before ConnectForm and empty RecentRuns in GitHub settings', () => {
    const src = readWebFile(
      'app/(app)/[workspaceSlug]/settings/github/page.tsx'
    );
    assertPrecedes(
      src,
      'resource="github_integration"',
      '<ConnectForm',
      'github Body'
    );
    assertPrecedes(
      src,
      'Unable to load recent syncs',
      'if (!runs || runs.length === 0) return null;',
      'github RecentRuns'
    );
  });

  it('renders QueryErrorState before empty states in Spaces, API Keys, Webhooks, and Members settings', () => {
    const spacesSrc = readWebFile(
      'app/(app)/[workspaceSlug]/settings/spaces/page.tsx'
    );
    assertPrecedes(
      spacesSrc,
      'resource="spaces"',
      'No spaces in this workspace yet.',
      'spaces list'
    );
    assertPrecedes(
      spacesSrc,
      'spaceMembersError && spaceMembers === undefined',
      'No explicit space members yet.',
      'space members panel'
    );

    const apiKeysSrc = readWebFile(
      'app/(app)/[workspaceSlug]/settings/api-keys/page.tsx'
    );
    assertPrecedes(
      apiKeysSrc,
      'resource="api_keys"',
      'No API keys yet.',
      'api keys list'
    );

    const webhooksSrc = readWebFile(
      'app/(app)/[workspaceSlug]/settings/webhooks/page.tsx'
    );
    assertPrecedes(
      webhooksSrc,
      'resource="webhooks"',
      'No webhook endpoints yet.',
      'webhooks list'
    );

    const membersSrc = readWebFile(
      'app/(app)/[workspaceSlug]/settings/members/page.tsx'
    );
    assertPrecedes(
      membersSrc,
      'resource="members"',
      'members?.map',
      'members list'
    );
    assertPrecedes(
      membersSrc,
      'resource="invitations"',
      'invitations.map',
      'members invitations'
    );
  });

  it('gates ShareDialog solo-workspace notice and Publish button behind query error checks', () => {
    const shareSrc = readWebFile('components/sharing/share-dialog.tsx');
    assertPrecedes(
      shareSrc,
      'hasCollaboratorQueryError',
      "You're the only member in this workspace.",
      'ShareDialog InvitePeopleSection'
    );
    assertPrecedes(
      shareSrc,
      'hasLinksError ? (',
      'Anyone with a share link can view this page',
      'ShareDialog CopyLinkSection'
    );
    assertPrecedes(
      shareSrc,
      ') : hasLinksError ? (',
      ') : isPublished ? (',
      'ShareDialog MakePublicSection'
    );
  });
});
