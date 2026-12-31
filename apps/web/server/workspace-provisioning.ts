import fsp from 'node:fs/promises';
import { eq, sql } from 'drizzle-orm';
import {
  adminDb,
  withWorkspace,
  workspaces,
  spaces,
  pages,
  type Database,
} from '@nogaps/db';
import { serializePage, stripMarkdownForExcerpt } from '@nogaps/markdown';
import type { StorageBackend } from '@nogaps/storage';
import {
  createWorkspaceStorageBackend,
  resolveWorkspaceGitRepoPath,
} from './storage-backend';

export const STARTER_SPACE_NAME = 'General';
export const STARTER_SPACE_SLUG = 'general';
export const STARTER_SPACE_VISIBILITY = 'open' as const;
export const STARTER_PAGE_TITLE = 'Welcome';
export const STARTER_PAGE_SLUG = 'welcome';
export const STARTER_PAGE_FILE_PATH = `${STARTER_SPACE_SLUG}/${STARTER_PAGE_SLUG}.md`;

export interface StarterWorkspaceActor {
  id: string;
  name?: string | null;
  email?: string | null;
}

export interface ProvisionableWorkspace {
  id: string;
  name: string;
  slug: string;
  storageBackend: string;
  gitRepoPath: string | null;
  s3Prefix: string | null;
}

export interface StarterProvisionResult {
  starterSpaceSlug: string;
  starterPageSlug: string;
  starterPath: string;
}

export interface ProvisionStarterDeps {
  createBackend?: (workspace: ProvisionableWorkspace) => StorageBackend;
  runWithWorkspace?: <T>(
    workspaceId: string,
    fn: (db: Database) => Promise<T>
  ) => Promise<T>;
}

export interface CleanupWorkspaceDeps {
  deleteWorkspaceRow?: (workspaceId: string) => Promise<void>;
  removeGitRepoDir?: (repoPath: string) => Promise<void>;
  createBackend?: (workspace: ProvisionableWorkspace) => StorageBackend;
}

export function buildStarterWelcomeContent(workspaceName: string): string {
  const displayName = workspaceName.trim() || 'new';
  return [
    `Your ${displayName} workspace is ready. Start writing here or organize docs into spaces.`,
    '',
    '- Press / to insert headings, checklists, or code blocks',
    '- Add spaces in the sidebar for teams or projects',
    '- Invite teammates from Workspace Settings',
  ].join('\n');
}

export async function provisionStarterWorkspace(
  workspace: ProvisionableWorkspace,
  actor: StarterWorkspaceActor,
  deps: ProvisionStarterDeps = {}
): Promise<StarterProvisionResult> {
  const createBackend = deps.createBackend ?? createWorkspaceStorageBackend;
  const runWithWorkspace = deps.runWithWorkspace ?? withWorkspace;

  const authorName = actor.name?.trim() || actor.email?.trim() || 'Unknown';
  const authorEmail = actor.email?.trim() ?? '';

  const backend = createBackend(workspace);
  await backend.initialize();

  const spaceCommitMeta = {
    authorId: actor.id,
    authorName,
    authorEmail,
    message: `Create space: ${STARTER_SPACE_NAME}`,
  };

  await backend.writeFile(
    `${STARTER_SPACE_SLUG}/_space.yaml`,
    Buffer.from(
      `name: ${STARTER_SPACE_NAME}\nslug: ${STARTER_SPACE_SLUG}\nvisibility: ${STARTER_SPACE_VISIBILITY}\n`
    ),
    spaceCommitMeta
  );

  await backend.writeFile(
    `${STARTER_SPACE_SLUG}/index.md`,
    Buffer.from(`# ${STARTER_SPACE_NAME}\n\n`),
    spaceCommitMeta
  );

  const starterContent = buildStarterWelcomeContent(workspace.name);
  const serializedWelcome = serializePage(
    {
      title: STARTER_PAGE_TITLE,
      authors: [authorName],
    },
    starterContent
  );

  const welcomeRevision = await backend.writeFile(
    STARTER_PAGE_FILE_PATH,
    Buffer.from(serializedWelcome, 'utf-8'),
    {
      authorId: actor.id,
      authorName,
      authorEmail,
      message: `Create page: ${STARTER_PAGE_TITLE}`,
    }
  );

  await runWithWorkspace(workspace.id, async (db) => {
    const [space] = await db
      .insert(spaces)
      .values({
        workspaceId: workspace.id,
        name: STARTER_SPACE_NAME,
        slug: STARTER_SPACE_SLUG,
        visibility: STARTER_SPACE_VISIBILITY,
        gitPath: STARTER_SPACE_SLUG,
        sortOrder: 1,
      })
      .returning();

    if (!space) {
      throw new Error('Failed to create starter space');
    }

    const [page] = await db
      .insert(pages)
      .values({
        workspaceId: workspace.id,
        spaceId: space.id,
        parentPageId: null,
        filePath: STARTER_PAGE_FILE_PATH,
        title: STARTER_PAGE_TITLE,
        lastRevisionId: welcomeRevision.id,
        lastModifiedAt: new Date(),
        lastModifiedBy: actor.id,
        sortOrder: 0,
        contentTsv: sql`to_tsvector('english', ${STARTER_PAGE_TITLE} || ' ' || ${starterContent})`,
        contentPlain: stripMarkdownForExcerpt(starterContent),
      })
      .returning();

    if (!page) {
      throw new Error('Failed to create starter page');
    }
  });

  return {
    starterSpaceSlug: STARTER_SPACE_SLUG,
    starterPageSlug: STARTER_PAGE_SLUG,
    starterPath: `/${workspace.slug}/${STARTER_SPACE_SLUG}/${STARTER_PAGE_SLUG}`,
  };
}

export async function cleanupFailedWorkspaceProvisioning(
  workspace: ProvisionableWorkspace,
  actor: StarterWorkspaceActor,
  deps: CleanupWorkspaceDeps = {}
): Promise<void> {
  const deleteWorkspaceRow =
    deps.deleteWorkspaceRow ??
    (async (workspaceId: string) => {
      await adminDb.delete(workspaces).where(eq(workspaces.id, workspaceId));
    });

  const removeGitRepoDir =
    deps.removeGitRepoDir ??
    (async (repoPath: string) => {
      await fsp.rm(resolveWorkspaceGitRepoPath(repoPath), {
        recursive: true,
        force: true,
      });
    });

  const createBackend = deps.createBackend ?? createWorkspaceStorageBackend;

  try {
    await deleteWorkspaceRow(workspace.id);
  } catch (cleanupError) {
    console.error(
      `Failed to roll back workspace row ${workspace.id} after provisioning error:`,
      cleanupError
    );
  }

  if (workspace.storageBackend === 'git' && workspace.gitRepoPath) {
    try {
      await removeGitRepoDir(workspace.gitRepoPath);
    } catch (cleanupError) {
      console.error(
        `Failed to remove git repository for workspace ${workspace.id} after provisioning error:`,
        cleanupError
      );
    }
  } else if (workspace.storageBackend === 's3') {
    const cleanupMeta = {
      authorId: actor.id,
      authorName: actor.name?.trim() || actor.email?.trim() || 'Unknown',
      authorEmail: actor.email?.trim() ?? '',
      message: 'Clean up failed starter workspace provisioning',
    };
    const starterFiles = [
      STARTER_PAGE_FILE_PATH,
      `${STARTER_SPACE_SLUG}/index.md`,
      `${STARTER_SPACE_SLUG}/_space.yaml`,
    ];
    try {
      const backend = createBackend(workspace);
      for (const filePath of starterFiles) {
        try {
          await backend.deleteFile(filePath, cleanupMeta);
        } catch {
          // Best-effort cleanup for files that may not have been written yet
        }
      }
    } catch (cleanupError) {
      console.error(
        `Failed to clean up S3 starter files for workspace ${workspace.id} after provisioning error:`,
        cleanupError
      );
    }
  }
}
