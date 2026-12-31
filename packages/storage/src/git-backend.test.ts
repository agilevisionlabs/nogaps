import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import git from 'isomorphic-git';
import { GitBackend } from './git-backend';
import type { CommitMeta, PaginationOpts, Revision } from './types';

function makeMeta(message: string, authorName = 'Test Author'): CommitMeta {
  return {
    authorId: 'user-1',
    authorName,
    authorEmail: 'test@example.com',
    message,
  };
}

/**
 * Reference implementation matching the original blob-inflation behavior
 * to verify exact functional equivalence of GitBackend.listRevisions.
 */
async function referenceListRevisions(
  repoPath: string,
  filePath: string,
  opts?: PaginationOpts
): Promise<Revision[]> {
  const log = await git.log({ fs, dir: repoPath });
  const revisions: Revision[] = [];

  for (const entry of log) {
    const current = await git
      .readBlob({ fs, dir: repoPath, oid: entry.oid, filepath: filePath })
      .catch(() => null);
    const commit = await git.readCommit({
      fs,
      dir: repoPath,
      oid: entry.oid,
    });
    const parents = commit.commit.parent;

    let touched: boolean;
    if (parents.length === 0) {
      touched = current !== null;
    } else {
      const parentBlob = await git
        .readBlob({
          fs,
          dir: repoPath,
          oid: parents[0],
          filepath: filePath,
        })
        .catch(() => null);

      if (current === null && parentBlob === null) {
        touched = false;
      } else if (current === null || parentBlob === null) {
        touched = true;
      } else {
        touched = current.oid !== parentBlob.oid;
      }
    }

    if (touched) {
      revisions.push({
        id: entry.oid,
        message: entry.commit.message,
        authorId: '',
        authorName: entry.commit.author.name,
        timestamp: new Date(entry.commit.author.timestamp * 1000),
      });
    }
  }

  const offset = opts?.offset ?? 0;
  const limit = opts?.limit ?? revisions.length;
  return revisions.slice(offset, offset + limit);
}

describe('GitBackend.listRevisions', () => {
  it('returns identical revisions for created, edited, deleted, re-created, and moved files across paginated and unpaginated queries', async () => {
    const tmpDir = await fsp.mkdtemp(
      path.join(os.tmpdir(), 'nogaps-git-revs-equiv-')
    );
    try {
      const backend = new GitBackend({ repoPath: tmpDir });
      await backend.initialize();

      // Create target file and interleave unrelated commits
      await backend.writeFile(
        'spaces/docs/guide.md',
        Buffer.from('# Guide v1\n'),
        makeMeta('Create guide', 'Alice')
      );
      await backend.writeFile(
        'spaces/other/noise.md',
        Buffer.from('noise 1'),
        makeMeta('Noise 1', 'Bob')
      );
      await backend.writeFile(
        'spaces/docs/guide.md',
        Buffer.from('# Guide v2\n'),
        makeMeta('Edit guide v2', 'Alice')
      );
      await backend.writeFile(
        'spaces/docs/guide.md',
        Buffer.from('# Guide v3\n'),
        makeMeta('Edit guide v3', 'Carol')
      );
      await backend.writeFile(
        'spaces/other/noise.md',
        Buffer.from('noise 2'),
        makeMeta('Noise 2', 'Bob')
      );

      // Delete and re-create the file
      await backend.deleteFile(
        'spaces/docs/guide.md',
        makeMeta('Delete guide', 'Alice')
      );
      await backend.writeFile(
        'spaces/docs/guide.md',
        Buffer.from('# Guide v4\n'),
        makeMeta('Recreate guide', 'Dave')
      );

      // Move the file to a new path, then edit at the new path
      await backend.moveFile(
        'spaces/docs/guide.md',
        'spaces/docs/renamed-guide.md',
        makeMeta('Move guide', 'Alice')
      );
      await backend.writeFile(
        'spaces/other/noise.md',
        Buffer.from('noise 3'),
        makeMeta('Noise 3', 'Bob')
      );
      await backend.writeFile(
        'spaces/docs/renamed-guide.md',
        Buffer.from('# Renamed Guide v2\n'),
        makeMeta('Edit renamed guide', 'Eve')
      );

      // Compare full and paginated results for original path
      const queries: Array<PaginationOpts | undefined> = [
        undefined,
        { limit: 3, offset: 0 },
        { limit: 2, offset: 2 },
        { limit: 5, offset: 4 },
        { offset: 2 },
        { limit: 0, offset: 0 },
        { limit: 5, offset: 50 },
      ];

      for (const targetPath of [
        'spaces/docs/guide.md',
        'spaces/docs/renamed-guide.md',
        'spaces/docs/does-not-exist.md',
      ]) {
        for (const opts of queries) {
          const expected = await referenceListRevisions(
            tmpDir,
            targetPath,
            opts
          );
          const actual = await backend.listRevisions(targetPath, opts);
          assert.deepEqual(
            actual,
            expected,
            `Mismatch for ${targetPath} with opts=${JSON.stringify(opts)}`
          );
        }
      }

      // Directory path (tree, not blob) should return empty list
      assert.deepEqual(await backend.listRevisions('spaces/docs'), []);

      // Invalid path must still reject even when limit is 0
      await assert.rejects(
        backend.listRevisions('../escape.md', { limit: 0, offset: 0 })
      );
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('detects files present in the root commit and ignores files absent from the root commit', async () => {
    const tmpDir = await fsp.mkdtemp(
      path.join(os.tmpdir(), 'nogaps-git-revs-root-')
    );
    try {
      await git.init({ fs, dir: tmpDir, defaultBranch: 'main' });

      // Commit 1 (root commit): contains root-page.md
      await fsp.mkdir(path.join(tmpDir, 'docs'), { recursive: true });
      await fsp.writeFile(
        path.join(tmpDir, 'docs/root-page.md'),
        '# Root v1\n',
        'utf-8'
      );
      await git.add({ fs, dir: tmpDir, filepath: 'docs/root-page.md' });
      const rootSha = await git.commit({
        fs,
        dir: tmpDir,
        message: 'Root commit with root-page',
        author: { name: 'Root Author', email: 'root@example.com' },
      });

      const backend = new GitBackend({ repoPath: tmpDir });

      // Commit 2: unrelated file
      await backend.writeFile(
        'docs/later-page.md',
        Buffer.from('# Later v1\n'),
        makeMeta('Add later page', 'Second Author')
      );

      // Commit 3: edit root-page.md
      await backend.writeFile(
        'docs/root-page.md',
        Buffer.from('# Root v2\n'),
        makeMeta('Edit root page', 'Third Author')
      );

      for (const filePath of ['docs/root-page.md', 'docs/later-page.md']) {
        const expected = await referenceListRevisions(tmpDir, filePath);
        const actual = await backend.listRevisions(filePath);
        assert.deepEqual(actual, expected);
      }

      const rootRevs = await backend.listRevisions('docs/root-page.md');
      assert.equal(rootRevs.length, 2);
      assert.equal(rootRevs[1]?.id, rootSha);

      const laterRevs = await backend.listRevisions('docs/later-page.md');
      assert.equal(laterRevs.length, 1);
      assert.notEqual(laterRevs[0]?.id, rootSha);
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('does not call git.readBlob or git.readCommit and stops scanning early for { limit: 5, offset: 0 }', async () => {
    const tmpDir = await fsp.mkdtemp(
      path.join(os.tmpdir(), 'nogaps-git-revs-early-')
    );
    try {
      const backend = new GitBackend({ repoPath: tmpDir });
      await backend.initialize();

      // Create 30 commits: 10 edits to target page interleaved with 20 unrelated commits
      for (let i = 1; i <= 30; i++) {
        if (i % 3 === 0) {
          await backend.writeFile(
            'docs/target.md',
            Buffer.from(`# Target revision ${i}\n`),
            makeMeta(`Target edit ${i}`)
          );
        } else {
          await backend.writeFile(
            `other/unrelated-${i}.md`,
            Buffer.from(`Unrelated ${i}\n`),
            makeMeta(`Unrelated ${i}`)
          );
        }
      }

      const origReadBlob = git.readBlob;
      const origReadCommit = git.readCommit;
      const origReadTree = git.readTree;

      let readBlobCalls = 0;
      let readCommitCalls = 0;
      let readTreeCalls = 0;

      (git as unknown as Record<string, unknown>).readBlob = (
        ...args: Parameters<typeof git.readBlob>
      ) => {
        readBlobCalls++;
        return origReadBlob(...args);
      };
      (git as unknown as Record<string, unknown>).readCommit = (
        ...args: Parameters<typeof git.readCommit>
      ) => {
        readCommitCalls++;
        return origReadCommit(...args);
      };
      (git as unknown as Record<string, unknown>).readTree = (
        ...args: Parameters<typeof git.readTree>
      ) => {
        readTreeCalls++;
        return origReadTree(...args);
      };

      try {
        // Full scan
        const fullRevs = await backend.listRevisions('docs/target.md');
        const fullReadTreeCalls = readTreeCalls;
        assert.equal(fullRevs.length, 10);
        assert.equal(
          readBlobCalls,
          0,
          'listRevisions must not call git.readBlob'
        );
        assert.equal(
          readCommitCalls,
          0,
          'listRevisions must not call git.readCommit in commit-filtering loop'
        );

        // Reset counters and run paginated query { limit: 5, offset: 0 }
        readBlobCalls = 0;
        readCommitCalls = 0;
        readTreeCalls = 0;

        const pagedRevs = await backend.listRevisions('docs/target.md', {
          limit: 5,
          offset: 0,
        });
        const pagedReadTreeCalls = readTreeCalls;

        assert.equal(pagedRevs.length, 5);
        assert.deepEqual(pagedRevs, fullRevs.slice(0, 5));
        assert.equal(
          readBlobCalls,
          0,
          'paginated listRevisions must not call git.readBlob'
        );
        assert.equal(
          readCommitCalls,
          0,
          'paginated listRevisions must not call git.readCommit'
        );
        assert.ok(
          pagedReadTreeCalls < fullReadTreeCalls,
          `Expected paginated scan (${pagedReadTreeCalls} readTree calls) to stop early compared to full scan (${fullReadTreeCalls} readTree calls)`
        );
      } finally {
        (git as unknown as Record<string, unknown>).readBlob = origReadBlob;
        (git as unknown as Record<string, unknown>).readCommit = origReadCommit;
        (git as unknown as Record<string, unknown>).readTree = origReadTree;
      }
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
