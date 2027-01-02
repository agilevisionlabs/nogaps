import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

import { renamePageSchema, updatePageSchema } from '@nogaps/shared';
import { parsePage, serializePage } from '@nogaps/markdown';
import {
  flushPendingPageSaves,
  registerPendingSaveFlusher,
} from '../../apps/web/lib/pending-save-coordinator';
import { formatTrpcError } from '../../apps/web/lib/format-error';

describe('renamePageSchema validation', () => {
  it('accepts a valid title and trims surrounding whitespace', () => {
    const parsed = renamePageSchema.parse({
      title: '  API authentication guide  ',
    });
    assert.deepEqual(parsed, { title: 'API authentication guide' });
  });

  it('rejects empty, whitespace-only, and overlong titles', () => {
    assert.throws(() => renamePageSchema.parse({ title: '' }));
    assert.throws(() => renamePageSchema.parse({ title: '   ' }));
    assert.throws(() => renamePageSchema.parse({ title: 'a'.repeat(201) }));
  });

  it('omits content from schema shape and strips extra content fields', () => {
    assert.deepEqual(Object.keys(renamePageSchema.shape), ['title']);
    const parsed = renamePageSchema.parse({
      title: 'API authentication guide',
      content: 'stale body that must be ignored',
    }) as Record<string, unknown>;
    assert.equal(parsed.title, 'API authentication guide');
    assert.equal('content' in parsed, false);
  });

  it('preserves updatePageSchema requiring content for editor autosave', () => {
    assert.equal('content' in updatePageSchema.shape, true);
    assert.throws(() =>
      updatePageSchema.parse({ title: 'Missing content should fail' })
    );
    const parsed = updatePageSchema.parse({
      title: 'Valid update',
      content: '# Body',
    });
    assert.equal(parsed.content, '# Body');
  });
});

describe('Pending save flush ordering & frontmatter preservation', () => {
  it('flushes dirty editor body edits before a title-only rename preserves them', async () => {
    const callOrder: string[] = [];
    let storedMarkdown = serializePage(
      {
        title: 'Old Title',
        created: '2026-01-01T00:00:00.000Z',
        authors: ['Alice'],
        tags: ['api'],
      },
      'Original body'
    );

    const unsavedEditorBody = 'Original body\n\nNewly typed unsaved paragraph.';
    const unregister = registerPendingSaveFlusher(async () => {
      callOrder.push('flush:start');
      await new Promise((resolve) => setTimeout(resolve, 10));
      const current = parsePage(storedMarkdown);
      storedMarkdown = serializePage(current.frontmatter, unsavedEditorBody);
      callOrder.push('flush:end');
    });

    try {
      await flushPendingPageSaves();
      callOrder.push('rename:start');
      const existingParsed = parsePage(storedMarkdown);
      storedMarkdown = serializePage(
        { ...existingParsed.frontmatter, title: 'API authentication guide' },
        existingParsed.content
      );
      callOrder.push('rename:end');
    } finally {
      unregister();
    }

    assert.deepEqual(callOrder, [
      'flush:start',
      'flush:end',
      'rename:start',
      'rename:end',
    ]);

    const finalParsed = parsePage(storedMarkdown);
    assert.equal(finalParsed.frontmatter.title, 'API authentication guide');
    assert.deepEqual(finalParsed.frontmatter.authors, ['Alice']);
    assert.deepEqual(finalParsed.frontmatter.tags, ['api']);
    assert.equal(finalParsed.content.trim(), unsavedEditorBody.trim());
  });
});

describe('page.rename router and PageTreeNode contracts', () => {
  it('page router defines title-only page.rename preserving existingParsed.content', async () => {
    const routerSource = await fs.readFile(
      path.join(process.cwd(), 'apps/web/server/routers/page.ts'),
      'utf8'
    );

    const renameIdx = routerSource.indexOf('rename: workspaceProcedure');
    assert.ok(renameIdx > 0, 'page router must define rename mutation');

    const deleteIdx = routerSource.indexOf('delete: workspaceProcedure');
    assert.ok(deleteIdx > renameIdx);
    const renameBlock = routerSource.slice(renameIdx, deleteIdx);

    assert.ok(renameBlock.includes('.extend(renamePageSchema.shape)'));
    assert.ok(renameBlock.includes('existingParsed.content'));
    assert.ok(renameBlock.includes('backend.moveFile('));
    assert.ok(renameBlock.includes('recordSlugHistory('));
    assert.ok(renameBlock.includes('contentTsv:'));
    assert.ok(renameBlock.includes('contentPlain:'));
    assert.equal(
      renameBlock.includes('input.content'),
      false,
      'page.rename must never read input.content'
    );
  });

  it('PageTreeNode uses trpc.page.rename with flush, in-flight guard, optimistic UI, and formatted Retry error', async () => {
    const pageTreeSource = await fs.readFile(
      path.join(process.cwd(), 'apps/web/components/sidebar/page-tree.tsx'),
      'utf8'
    );

    assert.ok(pageTreeSource.includes('trpc.page.rename.mutationOptions'));
    assert.equal(
      pageTreeSource.includes('trpc.page.update.mutationOptions'),
      false,
      'PageTreeNode should not use trpc.page.update for sidebar renames'
    );
    assert.equal(
      pageTreeSource.includes('trpc.page.get.queryOptions'),
      false,
      'PageTreeNode should not fetch stale page content before renaming'
    );
    assert.ok(pageTreeSource.includes('renameInFlightRef'));
    assert.ok(
      pageTreeSource.includes(
        'if (renameInFlightRef.current) {\n        setRenaming(false);\n        return;\n      }'
      )
    );
    assert.ok(pageTreeSource.includes('disabled={isRenaming}'));
    assert.ok(pageTreeSource.includes('disabled={isItemPending}'));
    assert.ok(
      pageTreeSource.includes(
        'queryClient.setQueryData(\n              trpc.page.getByPath.queryKey('
      )
    );
    assert.ok(pageTreeSource.includes('await flushPendingPageSaves();'));
    assert.ok(
      pageTreeSource.includes(
        'isItemPending = isMoving || isDeleting || isCreatingChild || isRenaming'
      )
    );
    assert.ok(pageTreeSource.includes('disabled: !canEdit || isItemPending'));
    assert.ok(
      pageTreeSource.includes("formatTrpcError(error, 'Failed to rename page')")
    );
    assert.ok(pageTreeSource.includes('failedRenameTitle'));
    assert.ok(pageTreeSource.includes('Retry'));

    // Verify formatTrpcError preserves server error message and falls back on internal errors
    assert.equal(
      formatTrpcError(
        { message: 'You do not have permission to edit this page' },
        'Failed to rename page'
      ),
      'You do not have permission to edit this page'
    );
    assert.equal(
      formatTrpcError(
        { message: 'INTERNAL_SERVER_ERROR' },
        'Failed to rename page'
      ),
      'Failed to rename page'
    );
  });

  it('PageEditor re-syncs title, titleRef, savedTitleRef, and currentFilePath on external rename', async () => {
    const pageViewSource = await fs.readFile(
      path.join(
        process.cwd(),
        'apps/web/app/(app)/[workspaceSlug]/[spaceSlug]/[...pagePath]/page.tsx'
      ),
      'utf8'
    );

    assert.ok(
      pageViewSource.includes('const prevSavedTitle = savedTitleRef.current;')
    );
    assert.ok(pageViewSource.includes('if (initialTitle !== prevSavedTitle)'));
    assert.ok(pageViewSource.includes('savedTitleRef.current = initialTitle;'));
    assert.ok(pageViewSource.includes('titleRef.current = initialTitle;'));
    assert.ok(pageViewSource.includes('setTitle(initialTitle);'));
    assert.ok(
      pageViewSource.includes(
        'if (initialFilePath !== currentFilePathRef.current)'
      )
    );
    assert.ok(
      pageViewSource.includes('currentFilePathRef.current = initialFilePath;')
    );
    assert.ok(pageViewSource.includes('setCurrentFilePath(initialFilePath);'));
  });
});
