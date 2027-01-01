import './_env';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { parsePage } from '@nogaps/markdown';
import type { StorageBackend } from '@nogaps/storage';
import type { Database } from '@nogaps/db';
import {
  STARTER_PAGE_FILE_PATH,
  STARTER_PAGE_SLUG,
  STARTER_PAGE_TITLE,
  STARTER_SPACE_NAME,
  STARTER_SPACE_SLUG,
  STARTER_SPACE_VISIBILITY,
  buildStarterWelcomeContent,
  cleanupFailedWorkspaceProvisioning,
  provisionStarterWorkspace,
  type ProvisionableWorkspace,
  type StarterWorkspaceActor,
} from '@/server/workspace-provisioning';

function createMemoryStorageBackend(options?: { failOnWritePath?: string }): {
  backend: StorageBackend;
  initialized: () => boolean;
  files: Map<string, string>;
  deletedFiles: string[];
} {
  let isInitialized = false;
  const files = new Map<string, string>();
  const deletedFiles: string[] = [];

  const backend = {
    async initialize() {
      isInitialized = true;
    },
    async writeFile(filePath: string, content: Buffer) {
      if (options?.failOnWritePath === filePath) {
        throw new Error(`Simulated write failure for ${filePath}`);
      }
      files.set(filePath, content.toString('utf-8'));
      return {
        id: `rev-${files.size}`,
        message: 'commit',
        authorId: 'user-1',
        authorName: 'Alice',
        timestamp: new Date(),
      };
    },
    async deleteFile(filePath: string) {
      deletedFiles.push(filePath);
      files.delete(filePath);
      return {
        id: `del-${deletedFiles.length}`,
        message: 'delete',
        authorId: 'user-1',
        authorName: 'Alice',
        timestamp: new Date(),
      };
    },
  } as unknown as StorageBackend;

  return {
    backend,
    initialized: () => isInitialized,
    files,
    deletedFiles,
  };
}

function createFakeWorkspaceDb(options?: { failOnInsertCount?: number }) {
  const insertedValues: Array<Record<string, unknown>> = [];
  let insertCount = 0;

  const fakeDb = {
    insert() {
      return {
        values(val: Record<string, unknown>) {
          return {
            async returning() {
              insertCount += 1;
              if (options?.failOnInsertCount === insertCount) {
                throw new Error(`Simulated DB insert failure #${insertCount}`);
              }
              insertedValues.push(val);
              return [{ id: `row-${insertCount}`, ...val }];
            },
          };
        },
      };
    },
  } as unknown as Database;

  return { fakeDb, insertedValues };
}

describe('workspace starter provisioning', () => {
  const baseWorkspace: ProvisionableWorkspace = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Acme Product',
    slug: 'acme-product',
    storageBackend: 'git',
    gitRepoPath: null,
    s3Prefix: null,
  };

  const actor: StarterWorkspaceActor = {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Alice Founder',
    email: 'alice@acme.test',
  };

  it('builds concise starter welcome guidance mentioning the workspace name', () => {
    const content = buildStarterWelcomeContent('Acme Product');
    assert.match(content, /Your Acme Product workspace is ready\./);
    assert.match(content, /Press \/ to insert headings/);
    assert.match(content, /Add spaces in the sidebar/);
    assert.match(content, /Invite teammates from Workspace Settings/);
  });

  it('provisions General space and Welcome page in storage and DB and returns starter route metadata', async () => {
    const storage = createMemoryStorageBackend();
    const { fakeDb, insertedValues } = createFakeWorkspaceDb();

    const result = await provisionStarterWorkspace(baseWorkspace, actor, {
      createBackend: () => storage.backend,
      runWithWorkspace: async (_workspaceId, fn) => fn(fakeDb),
    });

    assert.equal(storage.initialized(), true);
    assert.deepEqual(result, {
      starterSpaceSlug: STARTER_SPACE_SLUG,
      starterPageSlug: STARTER_PAGE_SLUG,
      starterPath: '/acme-product/general/welcome',
    });

    assert.equal(
      storage.files.get('general/_space.yaml'),
      `name: ${STARTER_SPACE_NAME}\nslug: ${STARTER_SPACE_SLUG}\nvisibility: ${STARTER_SPACE_VISIBILITY}\n`
    );
    assert.equal(storage.files.get('general/index.md'), '# General\n\n');

    const welcomeRaw = storage.files.get(STARTER_PAGE_FILE_PATH);
    assert.ok(welcomeRaw, 'Expected general/welcome.md to be written');
    const parsed = parsePage(welcomeRaw);
    assert.equal(parsed.frontmatter.title, STARTER_PAGE_TITLE);
    assert.deepEqual(parsed.frontmatter.authors, ['Alice Founder']);
    assert.match(parsed.content, /Your Acme Product workspace is ready\./);

    assert.equal(insertedValues.length, 2);
    assert.equal(insertedValues[0]?.name, STARTER_SPACE_NAME);
    assert.equal(insertedValues[0]?.slug, STARTER_SPACE_SLUG);
    assert.equal(insertedValues[0]?.visibility, STARTER_SPACE_VISIBILITY);
    assert.equal(insertedValues[0]?.gitPath, STARTER_SPACE_SLUG);

    assert.equal(insertedValues[1]?.title, STARTER_PAGE_TITLE);
    assert.equal(insertedValues[1]?.filePath, STARTER_PAGE_FILE_PATH);
    assert.equal(insertedValues[1]?.spaceId, 'row-1');
    assert.equal(insertedValues[1]?.lastModifiedBy, actor.id);
    assert.equal(insertedValues[1]?.lastRevisionId, 'rev-3');
  });

  it('cleans up DB workspace row and git repo directory when provisioning fails', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'nogaps-prov-'));
    const gitRepoDir = path.join(tmpDir, 'acme-product');
    await fsp.mkdir(gitRepoDir, { recursive: true });
    await fsp.writeFile(path.join(gitRepoDir, 'marker.txt'), 'partial');

    const workspaceWithGit: ProvisionableWorkspace = {
      ...baseWorkspace,
      gitRepoPath: gitRepoDir,
    };

    const storage = createMemoryStorageBackend({
      failOnWritePath: STARTER_PAGE_FILE_PATH,
    });
    const { fakeDb } = createFakeWorkspaceDb();
    const deletedWorkspaceIds: string[] = [];

    try {
      await assert.rejects(async () => {
        try {
          await provisionStarterWorkspace(workspaceWithGit, actor, {
            createBackend: () => storage.backend,
            runWithWorkspace: async (_workspaceId, fn) => fn(fakeDb),
          });
        } catch (err) {
          await cleanupFailedWorkspaceProvisioning(workspaceWithGit, actor, {
            deleteWorkspaceRow: async (id) => {
              deletedWorkspaceIds.push(id);
            },
            removeGitRepoDir: async (repoPath) => {
              await fsp.rm(repoPath, { recursive: true, force: true });
            },
          });
          throw err;
        }
      }, /Simulated write failure/);

      assert.deepEqual(deletedWorkspaceIds, [workspaceWithGit.id]);
      await assert.rejects(() => fsp.access(gitRepoDir), { code: 'ENOENT' });
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('cleans up DB workspace row and S3 starter files when DB insert fails', async () => {
    const s3Workspace: ProvisionableWorkspace = {
      ...baseWorkspace,
      storageBackend: 's3',
      s3Prefix: 'workspaces/acme-product',
    };

    const storage = createMemoryStorageBackend();
    const { fakeDb } = createFakeWorkspaceDb({ failOnInsertCount: 2 });
    const deletedWorkspaceIds: string[] = [];

    await assert.rejects(async () => {
      try {
        await provisionStarterWorkspace(s3Workspace, actor, {
          createBackend: () => storage.backend,
          runWithWorkspace: async (_workspaceId, fn) => fn(fakeDb),
        });
      } catch (err) {
        await cleanupFailedWorkspaceProvisioning(s3Workspace, actor, {
          deleteWorkspaceRow: async (id) => {
            deletedWorkspaceIds.push(id);
          },
          createBackend: () => storage.backend,
        });
        throw err;
      }
    }, /Simulated DB insert failure #2/);

    assert.deepEqual(deletedWorkspaceIds, [s3Workspace.id]);
    assert.deepEqual(storage.deletedFiles, [
      STARTER_PAGE_FILE_PATH,
      'general/index.md',
      'general/_space.yaml',
    ]);
  });
});
