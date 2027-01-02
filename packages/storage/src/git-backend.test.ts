import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import git from 'isomorphic-git';
import { GitBackend } from './git-backend';
import type { CommitMeta, PaginationOpts, Revision } from './types';

const execFileAsync = promisify(execFile);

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

const MISSING_GIT_BINARY = path.join(
  os.tmpdir(),
  'nogaps-nonexistent-git-binary-enoent'
);

describe('GitBackend.listRevisions', () => {
  it('returns identical revisions for created, edited, deleted, re-created, and moved files across paginated and unpaginated queries (native and fallback)', async () => {
    const tmpDir = await fsp.mkdtemp(
      path.join(os.tmpdir(), 'nogaps-git-revs-equiv-')
    );
    try {
      const nativeBackend = new GitBackend({ repoPath: tmpDir });
      const fallbackBackend = new GitBackend({
        repoPath: tmpDir,
        gitBinary: MISSING_GIT_BINARY,
      });
      await nativeBackend.initialize();

      // Create target file and interleave unrelated commits
      await nativeBackend.writeFile(
        'spaces/docs/guide.md',
        Buffer.from('# Guide v1\n'),
        makeMeta('Create guide', 'Alice')
      );
      await nativeBackend.writeFile(
        'spaces/other/noise.md',
        Buffer.from('noise 1'),
        makeMeta('Noise 1', 'Bob')
      );
      await nativeBackend.writeFile(
        'spaces/docs/guide.md',
        Buffer.from('# Guide v2\n'),
        makeMeta('Edit guide v2', 'Alice')
      );
      await nativeBackend.writeFile(
        'spaces/docs/guide.md',
        Buffer.from('# Guide v3\n'),
        makeMeta('Edit guide v3', 'Carol')
      );
      await nativeBackend.writeFile(
        'spaces/other/noise.md',
        Buffer.from('noise 2'),
        makeMeta('Noise 2', 'Bob')
      );

      // Delete and re-create the file
      await nativeBackend.deleteFile(
        'spaces/docs/guide.md',
        makeMeta('Delete guide', 'Alice')
      );
      await nativeBackend.writeFile(
        'spaces/docs/guide.md',
        Buffer.from('# Guide v4\n'),
        makeMeta('Recreate guide', 'Dave')
      );

      // Move the file to a new path, then edit at the new path
      await nativeBackend.moveFile(
        'spaces/docs/guide.md',
        'spaces/docs/renamed-guide.md',
        makeMeta('Move guide', 'Alice')
      );
      await nativeBackend.writeFile(
        'spaces/other/noise.md',
        Buffer.from('noise 3'),
        makeMeta('Noise 3', 'Bob')
      );
      await nativeBackend.writeFile(
        'spaces/docs/renamed-guide.md',
        Buffer.from('# Renamed Guide v2\n'),
        makeMeta('Edit renamed guide', 'Eve')
      );

      // Compare full and paginated results for original, moved, and missing paths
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
          const actualNative = await nativeBackend.listRevisions(
            targetPath,
            opts
          );
          const actualFallback = await fallbackBackend.listRevisions(
            targetPath,
            opts
          );
          assert.deepEqual(
            actualNative,
            expected,
            `Native mismatch for ${targetPath} with opts=${JSON.stringify(opts)}`
          );
          assert.deepEqual(
            actualFallback,
            expected,
            `Fallback mismatch for ${targetPath} with opts=${JSON.stringify(opts)}`
          );
        }
      }

      // Directory path (tree, not blob) should return empty list on both paths
      assert.deepEqual(await nativeBackend.listRevisions('spaces/docs'), []);
      assert.deepEqual(await fallbackBackend.listRevisions('spaces/docs'), []);

      // Invalid path must still reject even when limit is 0
      await assert.rejects(
        nativeBackend.listRevisions('../escape.md', { limit: 0, offset: 0 })
      );
      await assert.rejects(
        fallbackBackend.listRevisions('../escape.md', { limit: 0, offset: 0 })
      );
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('detects files present in the root commit and ignores files absent from the root commit (native and fallback)', async () => {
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

      const nativeBackend = new GitBackend({ repoPath: tmpDir });
      const fallbackBackend = new GitBackend({
        repoPath: tmpDir,
        gitBinary: MISSING_GIT_BINARY,
      });

      // Commit 2: unrelated file
      await nativeBackend.writeFile(
        'docs/later-page.md',
        Buffer.from('# Later v1\n'),
        makeMeta('Add later page', 'Second Author')
      );

      // Commit 3: edit root-page.md
      await nativeBackend.writeFile(
        'docs/root-page.md',
        Buffer.from('# Root v2\n'),
        makeMeta('Edit root page', 'Third Author')
      );

      for (const filePath of ['docs/root-page.md', 'docs/later-page.md']) {
        const expected = await referenceListRevisions(tmpDir, filePath);
        assert.deepEqual(await nativeBackend.listRevisions(filePath), expected);
        assert.deepEqual(
          await fallbackBackend.listRevisions(filePath),
          expected
        );
      }

      const rootRevs = await nativeBackend.listRevisions('docs/root-page.md');
      assert.equal(rootRevs.length, 2);
      assert.equal(rootRevs[1]?.id, rootSha);

      const laterRevs = await nativeBackend.listRevisions('docs/later-page.md');
      assert.equal(laterRevs.length, 1);
      assert.notEqual(laterRevs[0]?.id, rootSha);
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('handles multiline/special commit messages, deleted directories, and empty repositories identically on native and fallback paths', async () => {
    const tmpDir = await fsp.mkdtemp(
      path.join(os.tmpdir(), 'nogaps-git-revs-edge-')
    );
    try {
      await git.init({ fs, dir: tmpDir, defaultBranch: 'main' });

      const nativeBackend = new GitBackend({ repoPath: tmpDir });
      const fallbackBackend = new GitBackend({
        repoPath: tmpDir,
        gitBinary: MISSING_GIT_BINARY,
      });

      // Empty repository (0 commits) returns [] without throwing
      assert.deepEqual(await nativeBackend.listRevisions('docs/page.md'), []);
      assert.deepEqual(await fallbackBackend.listRevisions('docs/page.md'), []);

      // Multiline and special-character commit messages (including raw-diff-like text)
      await nativeBackend.writeFile(
        'docs/special[1].md',
        Buffer.from('# Special v1\n'),
        makeMeta(
          'Title line\n\nBody with %H %x00 "quotes"\n:100644 100644 0000000 1111111 M\tdocs/special[1].md',
          "Alice O'Connor"
        )
      );
      await nativeBackend.writeFile(
        'docs/special[1].md',
        Buffer.from('# Special v2\n'),
        makeMeta('Second edit\nwith newline\n', 'Bob')
      );

      // Create and delete a file inside a directory so the directory is pruned
      await nativeBackend.writeFile(
        'spaces/deleted-dir/temp.md',
        Buffer.from('temp\n'),
        makeMeta('Add temp file', 'Carol')
      );
      await nativeBackend.deleteFile(
        'spaces/deleted-dir/temp.md',
        makeMeta('Delete temp file', 'Carol')
      );

      const expectedSpecial = await referenceListRevisions(
        tmpDir,
        'docs/special[1].md'
      );
      assert.deepEqual(
        await nativeBackend.listRevisions('docs/special[1].md'),
        expectedSpecial
      );
      assert.deepEqual(
        await fallbackBackend.listRevisions('docs/special[1].md'),
        expectedSpecial
      );

      // Deleted directory must return empty list on both paths
      assert.deepEqual(
        await nativeBackend.listRevisions('spaces/deleted-dir'),
        []
      );
      assert.deepEqual(
        await fallbackBackend.listRevisions('spaces/deleted-dir'),
        []
      );
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('avoids isomorphic-git tree reads on native path and stops scanning early on fallback path for { limit: 5, offset: 0 }', async () => {
    const tmpDir = await fsp.mkdtemp(
      path.join(os.tmpdir(), 'nogaps-git-revs-early-')
    );
    try {
      const nativeBackend = new GitBackend({ repoPath: tmpDir });
      const fallbackBackend = new GitBackend({
        repoPath: tmpDir,
        gitBinary: MISSING_GIT_BINARY,
      });
      await nativeBackend.initialize();

      // Create 30 commits: 10 edits to target page interleaved with 20 unrelated commits
      for (let i = 1; i <= 30; i++) {
        if (i % 3 === 0) {
          await nativeBackend.writeFile(
            'docs/target.md',
            Buffer.from(`# Target revision ${i}\n`),
            makeMeta(`Target edit ${i}`)
          );
        } else {
          await nativeBackend.writeFile(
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
        // 1. Native path: zero isomorphic-git readBlob/readCommit/readTree calls
        const nativeFullRevs =
          await nativeBackend.listRevisions('docs/target.md');
        assert.equal(nativeFullRevs.length, 10);
        assert.equal(readBlobCalls, 0);
        assert.equal(readCommitCalls, 0);
        assert.equal(readTreeCalls, 0);

        const nativePagedRevs = await nativeBackend.listRevisions(
          'docs/target.md',
          { limit: 5, offset: 0 }
        );
        assert.equal(nativePagedRevs.length, 5);
        assert.deepEqual(nativePagedRevs, nativeFullRevs.slice(0, 5));
        assert.equal(readBlobCalls, 0);
        assert.equal(readCommitCalls, 0);
        assert.equal(readTreeCalls, 0);

        // 2. Fallback path (ENOENT): zero readBlob calls and stops early on pagination
        const fallbackFullRevs =
          await fallbackBackend.listRevisions('docs/target.md');
        const fullReadCommitCalls = readCommitCalls;
        const fullReadTreeCalls = readTreeCalls;
        assert.deepEqual(fallbackFullRevs, nativeFullRevs);
        assert.equal(
          readBlobCalls,
          0,
          'fallback listRevisions must not call git.readBlob'
        );

        readBlobCalls = 0;
        readCommitCalls = 0;
        readTreeCalls = 0;

        const fallbackPagedRevs = await fallbackBackend.listRevisions(
          'docs/target.md',
          { limit: 5, offset: 0 }
        );
        const pagedReadCommitCalls = readCommitCalls;
        const pagedReadTreeCalls = readTreeCalls;

        assert.deepEqual(fallbackPagedRevs, nativePagedRevs);
        assert.equal(
          readBlobCalls,
          0,
          'paginated fallback listRevisions must not call git.readBlob'
        );
        assert.ok(
          pagedReadTreeCalls < fullReadTreeCalls,
          `Expected paginated fallback scan (${pagedReadTreeCalls} readTree calls) to stop early compared to full scan (${fullReadTreeCalls} readTree calls)`
        );
        assert.ok(
          pagedReadCommitCalls < fullReadCommitCalls,
          `Expected paginated fallback scan (${pagedReadCommitCalls} readCommit calls) to stop early compared to full scan (${fullReadCommitCalls} readCommit calls)`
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

  it('caches native git unavailability after ENOENT and returns identical revisions without throwing', async () => {
    const tmpDir = await fsp.mkdtemp(
      path.join(os.tmpdir(), 'nogaps-git-revs-enoent-')
    );
    try {
      const nativeBackend = new GitBackend({ repoPath: tmpDir });
      await nativeBackend.initialize();

      await nativeBackend.writeFile(
        'docs/fallback.md',
        Buffer.from('# v1\n'),
        makeMeta('Create fallback doc', 'Alice')
      );
      await nativeBackend.writeFile(
        'docs/fallback.md',
        Buffer.from('# v2\n'),
        makeMeta('Edit fallback doc', 'Bob')
      );

      const missingGitBackend = new GitBackend({
        repoPath: tmpDir,
        gitBinary: MISSING_GIT_BINARY,
      });

      const expected = await nativeBackend.listRevisions('docs/fallback.md');

      const warnings: string[] = [];
      const origWarn = console.warn;
      console.warn = (...args: unknown[]) => {
        warnings.push(args.map(String).join(' '));
      };

      try {
        // First call detects ENOENT, caches unavailability, logs once, and falls back
        const firstResult =
          await missingGitBackend.listRevisions('docs/fallback.md');
        assert.deepEqual(firstResult, expected);
        assert.equal(
          (
            missingGitBackend as unknown as {
              nativeGitAvailable: boolean | null;
            }
          ).nativeGitAvailable,
          false
        );
        assert.equal(warnings.length, 1);
        assert.match(warnings[0] ?? '', /ENOENT/);

        // Second call uses cached unavailability directly without logging again
        const secondResult = await missingGitBackend.listRevisions(
          'docs/fallback.md',
          { limit: 1, offset: 0 }
        );
        assert.deepEqual(secondResult, expected.slice(0, 1));
        assert.equal(warnings.length, 1);
      } finally {
        console.warn = origWarn;
      }
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('disables native git on timeout and maxBuffer overflow, and propagates hard git errors', async () => {
    const tmpDir = await fsp.mkdtemp(
      path.join(os.tmpdir(), 'nogaps-git-revs-errors-')
    );
    const binDir = await fsp.mkdtemp(
      path.join(os.tmpdir(), 'nogaps-fake-git-bin-')
    );
    try {
      const nativeBackend = new GitBackend({ repoPath: tmpDir });
      await nativeBackend.initialize();
      await nativeBackend.writeFile(
        'docs/page.md',
        Buffer.from('# v1\n'),
        makeMeta('Create page', 'Alice')
      );
      const expected = await nativeBackend.listRevisions('docs/page.md');

      // 1. Timeout (killed): falls back, logs once, and caches unavailability
      const slowGitPath = path.join(binDir, 'git-slow.sh');
      const slowCounterPath = path.join(binDir, 'slow-count.txt');
      await fsp.writeFile(
        slowGitPath,
        `#!/bin/sh\necho x >> "${slowCounterPath}"\nsleep 5\n`,
        { mode: 0o755 }
      );

      const timeoutBackend = new GitBackend({
        repoPath: tmpDir,
        gitBinary: slowGitPath,
        gitLogTimeoutMs: 50,
      });

      const warnings: string[] = [];
      const origWarn = console.warn;
      console.warn = (...args: unknown[]) => {
        warnings.push(args.map(String).join(' '));
      };

      try {
        const timeoutRes1 = await timeoutBackend.listRevisions('docs/page.md');
        assert.deepEqual(timeoutRes1, expected);
        assert.equal(
          (timeoutBackend as unknown as { nativeGitAvailable: boolean | null })
            .nativeGitAvailable,
          false
        );
        assert.equal(warnings.length, 1);

        // Second call must NOT re-spawn the slow git script
        const timeoutRes2 = await timeoutBackend.listRevisions('docs/page.md');
        assert.deepEqual(timeoutRes2, expected);
        const spawnCount = (await fsp.readFile(slowCounterPath, 'utf8'))
          .trim()
          .split('\n').length;
        assert.equal(spawnCount, 1);
        assert.equal(warnings.length, 1);

        // 2. maxBuffer overflow: falls back, logs once, and caches unavailability
        const hugeGitPath = path.join(binDir, 'git-huge.sh');
        await fsp.writeFile(
          hugeGitPath,
          `#!/bin/sh\n"${process.execPath}" -e "process.stdout.write('x'.repeat(11 * 1024 * 1024))"\n`,
          { mode: 0o755 }
        );
        const maxBufferBackend = new GitBackend({
          repoPath: tmpDir,
          gitBinary: hugeGitPath,
        });
        const maxBufRes = await maxBufferBackend.listRevisions('docs/page.md');
        assert.deepEqual(maxBufRes, expected);
        assert.equal(
          (
            maxBufferBackend as unknown as {
              nativeGitAvailable: boolean | null;
            }
          ).nativeGitAvailable,
          false
        );
        assert.equal(warnings.length, 2);
        assert.match(warnings[1] ?? '', /ERR_CHILD_PROCESS_STDIO_MAXBUFFER/);

        // 3. Genuine git failure (exit 128): propagates instead of returning []
        const fatalGitPath = path.join(binDir, 'git-fatal.sh');
        await fsp.writeFile(
          fatalGitPath,
          '#!/bin/sh\necho "fatal: detected dubious ownership in repository" >&2\nexit 128\n',
          { mode: 0o755 }
        );
        const fatalBackend = new GitBackend({
          repoPath: tmpDir,
          gitBinary: fatalGitPath,
        });
        await assert.rejects(
          fatalBackend.listRevisions('docs/page.md'),
          /dubious ownership/
        );
        assert.equal(warnings.length, 2);
      } finally {
        console.warn = origWarn;
      }
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
      await fsp.rm(binDir, { recursive: true, force: true });
    }
  });

  it('ignores ambient GIT_* environment variables when invoking native git log', async () => {
    const repoA = await fsp.mkdtemp(
      path.join(os.tmpdir(), 'nogaps-git-env-a-')
    );
    const repoB = await fsp.mkdtemp(
      path.join(os.tmpdir(), 'nogaps-git-env-b-')
    );
    const prevEnv: Record<string, string | undefined> = {
      GIT_DIR: process.env.GIT_DIR,
      GIT_WORK_TREE: process.env.GIT_WORK_TREE,
      GIT_OBJECT_DIRECTORY: process.env.GIT_OBJECT_DIRECTORY,
      GIT_CONFIG_PARAMETERS: process.env.GIT_CONFIG_PARAMETERS,
    };

    try {
      const backendA = new GitBackend({ repoPath: repoA });
      const backendB = new GitBackend({ repoPath: repoB });
      await backendA.initialize();
      await backendB.initialize();

      await backendA.writeFile(
        'docs/shared.md',
        Buffer.from('# Repo A\n'),
        makeMeta('Repo A commit', 'Alice')
      );
      await backendB.writeFile(
        'docs/shared.md',
        Buffer.from('# Repo B\n'),
        makeMeta('Repo B commit', 'Bob')
      );

      process.env.GIT_DIR = path.join(repoB, '.git');
      process.env.GIT_WORK_TREE = repoB;
      process.env.GIT_OBJECT_DIRECTORY = path.join(repoB, '.git', 'objects');
      process.env.GIT_CONFIG_PARAMETERS = "'core.bare=true'";

      const revsA = await backendA.listRevisions('docs/shared.md');
      assert.equal(revsA.length, 1);
      assert.equal(revsA[0]?.message, 'Repo A commit\n');
      assert.equal(revsA[0]?.authorName, 'Alice');
    } finally {
      for (const [key, val] of Object.entries(prevEnv)) {
        if (val === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = val;
        }
      }
      await fsp.rm(repoA, { recursive: true, force: true });
      await fsp.rm(repoB, { recursive: true, force: true });
    }
  });

  it('follows first-parent mainline history across merge commits identically on native and fallback paths', async () => {
    const tmpDir = await fsp.mkdtemp(
      path.join(os.tmpdir(), 'nogaps-git-revs-merge-')
    );
    try {
      const gitEnv = {
        ...process.env,
        GIT_AUTHOR_NAME: 'Merge Tester',
        GIT_AUTHOR_EMAIL: 'merge@example.com',
        GIT_COMMITTER_NAME: 'Merge Tester',
        GIT_COMMITTER_EMAIL: 'merge@example.com',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: os.devNull,
      };
      const runGit = (args: string[]) =>
        execFileAsync('git', args, { cwd: tmpDir, env: gitEnv });

      await runGit(['init', '-b', 'main']);
      await fsp.mkdir(path.join(tmpDir, 'docs'), { recursive: true });
      await fsp.writeFile(
        path.join(tmpDir, 'docs/merged.md'),
        '# Base v1\n',
        'utf8'
      );
      await fsp.writeFile(
        path.join(tmpDir, 'docs/main-only.md'),
        '# Main v1\n',
        'utf8'
      );
      await runGit(['add', '.']);
      await runGit(['commit', '-m', 'Base commit']);
      const baseSha = (await runGit(['rev-parse', 'HEAD'])).stdout.trim();

      // Side branch with two edits to docs/merged.md
      await runGit(['checkout', '-b', 'feature']);
      await fsp.writeFile(
        path.join(tmpDir, 'docs/merged.md'),
        '# Feature v2\n',
        'utf8'
      );
      await runGit(['commit', '-am', 'Feature edit 1']);
      await fsp.writeFile(
        path.join(tmpDir, 'docs/merged.md'),
        '# Feature v3\n',
        'utf8'
      );
      await runGit(['commit', '-am', 'Feature edit 2']);

      // Back on main: unrelated edit, then merge feature (--no-ff)
      await runGit(['checkout', 'main']);
      await fsp.writeFile(
        path.join(tmpDir, 'docs/main-only.md'),
        '# Main v2\n',
        'utf8'
      );
      await runGit(['commit', '-am', 'Main edit']);
      await runGit(['merge', '--no-ff', 'feature', '-m', 'Merge feature']);
      const featureMergeSha = (
        await runGit(['rev-parse', 'HEAD'])
      ).stdout.trim();

      // Second side branch that does NOT touch docs/merged.md
      await runGit(['checkout', '-b', 'unrelated']);
      await fsp.writeFile(
        path.join(tmpDir, 'docs/unrelated.md'),
        '# Unrelated\n',
        'utf8'
      );
      await runGit(['add', 'docs/unrelated.md']);
      await runGit(['commit', '-m', 'Add unrelated doc']);
      await runGit(['checkout', 'main']);
      await runGit(['merge', '--no-ff', 'unrelated', '-m', 'Merge unrelated']);
      const unrelatedMergeSha = (
        await runGit(['rev-parse', 'HEAD'])
      ).stdout.trim();

      const nativeBackend = new GitBackend({ repoPath: tmpDir });
      const fallbackBackend = new GitBackend({
        repoPath: tmpDir,
        gitBinary: MISSING_GIT_BINARY,
      });

      const nativeMerged = await nativeBackend.listRevisions('docs/merged.md');
      const fallbackMerged =
        await fallbackBackend.listRevisions('docs/merged.md');

      // First-parent walk surfaces the mainline merge commit (not side-branch commits)
      // and skips unrelated merges.
      assert.deepEqual(nativeMerged, fallbackMerged);
      assert.deepEqual(
        nativeMerged.map((r) => r.id),
        [featureMergeSha, baseSha]
      );

      const nativeUnrelated =
        await nativeBackend.listRevisions('docs/unrelated.md');
      const fallbackUnrelated =
        await fallbackBackend.listRevisions('docs/unrelated.md');
      assert.deepEqual(nativeUnrelated, fallbackUnrelated);
      assert.deepEqual(
        nativeUnrelated.map((r) => r.id),
        [unrelatedMergeSha]
      );

      const nativeMainOnly =
        await nativeBackend.listRevisions('docs/main-only.md');
      const fallbackMainOnly =
        await fallbackBackend.listRevisions('docs/main-only.md');
      assert.deepEqual(nativeMainOnly, fallbackMainOnly);
      assert.equal(nativeMainOnly.length, 2);
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
