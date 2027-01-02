import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

import { classifyQueryError } from '../../apps/web/lib/format-error';
import {
  filterRootComments,
  isBlockingCommentError,
  type CommentFilter,
} from '../../apps/web/components/comments/comment-section';
import {
  handleCommentTextareaKeyDown,
  type CommentTextareaKeyEvent,
} from '../../apps/web/components/comments/comment-keyboard';
import type { CommentItem } from '../../apps/web/components/comments/comment-thread';

function makeRootComment(
  id: string,
  resolvedAt: Date | null = null
): CommentItem {
  return {
    id,
    pageId: 'page-1',
    parentId: null,
    authorId: 'user-1',
    authorName: 'Maya Lin',
    authorAvatar: null,
    blockId: null,
    body: `Comment ${id}`,
    resolvedAt,
    resolvedBy: resolvedAt ? 'user-1' : null,
    deletedAt: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
  };
}

function makeKeyEvent(
  overrides: Partial<CommentTextareaKeyEvent>
): CommentTextareaKeyEvent & { defaultPrevented: boolean } {
  const event: CommentTextareaKeyEvent & { defaultPrevented: boolean } = {
    key: 'Enter',
    metaKey: false,
    ctrlKey: false,
    defaultPrevented: false,
    preventDefault() {
      event.defaultPrevented = true;
    },
    ...overrides,
  };
  return event;
}

describe('classifyQueryError comments resource', () => {
  it('returns plain-language copy for not_found, forbidden, unauthorized, and transient errors', () => {
    const notFound = classifyQueryError(
      { data: { code: 'NOT_FOUND' } },
      { resource: 'comments' }
    );
    assert.equal(notFound.kind, 'not_found');
    assert.equal(notFound.title, 'Comments not found');
    assert.equal(notFound.canRetry, false);

    const forbidden = classifyQueryError(
      { data: { code: 'FORBIDDEN' } },
      { resource: 'comments' }
    );
    assert.equal(forbidden.kind, 'forbidden');
    assert.equal(forbidden.title, 'Access denied');
    assert.match(forbidden.message, /comments/i);
    assert.equal(forbidden.canRetry, false);

    const unauthorized = classifyQueryError(
      { data: { code: 'UNAUTHORIZED' } },
      { resource: 'comments' }
    );
    assert.equal(unauthorized.kind, 'unauthorized');
    assert.equal(unauthorized.canRetry, false);

    const transient = classifyQueryError(
      { data: { code: 'INTERNAL_SERVER_ERROR' } },
      { resource: 'comments' }
    );
    assert.equal(transient.kind, 'transient');
    assert.equal(transient.title, 'Unable to load comments');
    assert.equal(transient.canRetry, true);
  });
});

describe('filterRootComments', () => {
  const comments: CommentItem[] = [
    makeRootComment('open-1', null),
    makeRootComment('resolved-1', new Date('2026-01-02T00:00:00Z')),
    makeRootComment('open-2', null),
  ];

  it('computes accurate counts and filters open, resolved, and all root threads', () => {
    const cases: Array<[CommentFilter, string[]]> = [
      ['open', ['open-1', 'open-2']],
      ['resolved', ['resolved-1']],
      ['all', ['open-1', 'resolved-1', 'open-2']],
    ];

    for (const [filter, expectedIds] of cases) {
      const result = filterRootComments(comments, filter);
      assert.equal(result.openCount, 2);
      assert.equal(result.resolvedCount, 1);
      assert.equal(result.allCount, 3);
      assert.deepEqual(
        result.filteredComments.map((c) => c.id),
        expectedIds
      );
    }
  });

  it('returns empty filteredComments for open filter when all threads are resolved', () => {
    const onlyResolved = [
      makeRootComment('resolved-1', new Date('2026-01-02T00:00:00Z')),
    ];
    const result = filterRootComments(onlyResolved, 'open');
    assert.equal(result.openCount, 0);
    assert.equal(result.resolvedCount, 1);
    assert.equal(result.allCount, 1);
    assert.deepEqual(result.filteredComments, []);
  });
});

describe('handleCommentTextareaKeyDown', () => {
  it('submits on Cmd+Enter and Ctrl+Enter when text is non-empty and not pending', () => {
    let submits = 0;

    const cmdEvent = makeKeyEvent({ key: 'Enter', metaKey: true });
    handleCommentTextareaKeyDown(cmdEvent, {
      value: 'Looks good!',
      isPending: false,
      onSubmit: () => {
        submits += 1;
      },
    });
    assert.equal(cmdEvent.defaultPrevented, true);
    assert.equal(submits, 1);

    const ctrlEvent = makeKeyEvent({ key: 'Enter', ctrlKey: true });
    handleCommentTextareaKeyDown(ctrlEvent, {
      value: 'Ship it',
      isPending: false,
      onSubmit: () => {
        submits += 1;
      },
    });
    assert.equal(ctrlEvent.defaultPrevented, true);
    assert.equal(submits, 2);
  });

  it('does not submit when text is blank, mutation is pending, or IME composition is active', () => {
    let submits = 0;
    const onSubmit = () => {
      submits += 1;
    };

    handleCommentTextareaKeyDown(
      makeKeyEvent({ key: 'Enter', metaKey: true }),
      { value: '   ', isPending: false, onSubmit }
    );
    handleCommentTextareaKeyDown(
      makeKeyEvent({ key: 'Enter', ctrlKey: true }),
      { value: 'Valid', isPending: true, onSubmit }
    );

    const composingEvent = makeKeyEvent({
      key: 'Enter',
      metaKey: true,
      nativeEvent: { isComposing: true },
    });
    handleCommentTextareaKeyDown(composingEvent, {
      value: '日本語',
      isPending: false,
      onSubmit,
    });
    assert.equal(composingEvent.defaultPrevented, false);

    // Plain Enter without modifier should not submit
    const plainEnter = makeKeyEvent({ key: 'Enter' });
    handleCommentTextareaKeyDown(plainEnter, {
      value: 'Line 1',
      isPending: false,
      onSubmit,
    });
    assert.equal(plainEnter.defaultPrevented, false);

    assert.equal(submits, 0);
  });

  it('triggers onCancel on Escape when provided and ignores Escape during IME composition', () => {
    let cancels = 0;
    const escEvent = makeKeyEvent({ key: 'Escape' });
    handleCommentTextareaKeyDown(escEvent, {
      value: 'draft',
      isPending: false,
      onSubmit: () => {},
      onCancel: () => {
        cancels += 1;
      },
    });
    assert.equal(escEvent.defaultPrevented, true);
    assert.equal(cancels, 1);

    const composingEsc = makeKeyEvent({
      key: 'Escape',
      nativeEvent: { isComposing: true },
    });
    handleCommentTextareaKeyDown(composingEsc, {
      value: 'draft',
      isPending: false,
      onSubmit: () => {},
      onCancel: () => {
        cancels += 1;
      },
    });
    assert.equal(composingEsc.defaultPrevented, false);
    assert.equal(cancels, 1);

    // Without onCancel (e.g. CommentComposer), Escape does nothing
    const noCancelEsc = makeKeyEvent({ key: 'Escape' });
    handleCommentTextareaKeyDown(noCancelEsc, {
      value: 'draft',
      isPending: false,
      onSubmit: () => {},
    });
    assert.equal(noCancelEsc.defaultPrevented, false);
  });
});

describe('comment error gating and filter button accessibility', () => {
  it('blocks comment list only when an error occurs with no cached comments', () => {
    const err = { data: { code: 'INTERNAL_SERVER_ERROR' } };
    const cached = [makeRootComment('open-1', null)];

    // Initial load failure (no cached data) blocks list/empty-state rendering
    assert.equal(isBlockingCommentError(err, undefined), true);

    // Background refetch failure with cached data keeps threads visible alongside error
    assert.equal(isBlockingCommentError(err, cached), false);
    assert.equal(isBlockingCommentError(err, []), false);

    // No error never blocks
    assert.equal(isBlockingCommentError(null, undefined), false);
    assert.equal(isBlockingCommentError(undefined, cached), false);
  });

  it('uses aria-pressed toggle buttons inside role="group" instead of incomplete tablist roles', async () => {
    const source = await fs.readFile(
      path.join(
        process.cwd(),
        'apps/web/components/comments/comment-section.tsx'
      ),
      'utf8'
    );
    assert.equal(source.includes('role="tablist"'), false);
    assert.equal(source.includes('role="tab"'), false);
    assert.equal(source.includes('role="group"'), true);
    assert.equal(source.includes('aria-pressed={isActive}'), true);
  });
});
