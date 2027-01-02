import 'server-only';

import { eq, and, isNull, isNotNull, ne, or, gt, asc, sql } from 'drizzle-orm';

import { adminDb, withWorkspace, type Database } from '@nogaps/db';
import {
  shareLinks,
  pages,
  PAGE_METADATA_COLUMNS,
  workspaces,
} from '@nogaps/db';
import { parsePage, renderMarkdown } from '@nogaps/markdown';

import { signAttachmentShareToken } from './attachment-share-token';
import { buildPublishedUrlRewriter } from '@/lib/attachment-urls';
import { resolveFromPage } from '@/lib/portable-paths';
import { verifyPassword } from './lib/password';
import { createWorkspaceStorageBackend } from './storage-backend';
import {
  getPasswordVersion,
  verifyShareUnlockCookieValue,
} from './share-unlock-cookie';

const ATTACHMENT_URL_MATCH_RE =
  /\/api\/attachments\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\?[^)\s"'<>]*)?/i;

export async function renderMarkdownWithAttachmentShareToken(opts: {
  markdown: string;
  workspaceId: string;
  pageId: string;
  pageFilePath: string;
  shareLinkId: string;
}): Promise<string> {
  return renderMarkdown(opts.markdown, {
    prepareUrlRewriter: async (urls) => {
      const allowedAttachmentIds = new Set<string>();
      const allowedPaths = new Set<string>();

      for (const { rawUrl } of urls) {
        const uuidMatch = ATTACHMENT_URL_MATCH_RE.exec(rawUrl);
        if (uuidMatch?.[1]) {
          allowedAttachmentIds.add(uuidMatch[1].toLowerCase());
        } else if (rawUrl.startsWith('./') || rawUrl.startsWith('../')) {
          const resolved = resolveFromPage(opts.pageFilePath, rawUrl);
          if (resolved) {
            allowedPaths.add(resolved);
          }
        }
      }

      if (allowedAttachmentIds.size === 0 && allowedPaths.size === 0) {
        return undefined;
      }

      const attachmentShareToken = await signAttachmentShareToken({
        pageId: opts.pageId,
        shareLinkId: opts.shareLinkId,
        workspaceId: opts.workspaceId,
        allowedAttachmentIds: [...allowedAttachmentIds],
        allowedPaths: [...allowedPaths],
      });

      return buildPublishedUrlRewriter({
        workspaceId: opts.workspaceId,
        pageFilePath: opts.pageFilePath,
        shareToken: attachmentShareToken,
      });
    },
  });
}

export const MAX_PUBLISHED_NAV_LINKS = 50;

export type PublishedPageOk = {
  status: 'ok';
  title: string;
  description: string;
  html: string;
  workspaceName: string;
  allowIndexing: boolean;
  publishedAt: string | null;
  updatedAt: string;
  authors: string[];
  passwordHashVersion: string | null;
  navLinks: PublishedNavLink[];
};

export type PublishedPageResult =
  | PublishedPageOk
  | { status: 'needs-password' }
  | { status: 'wrong-password' }
  | { status: 'expired' }
  | { status: 'not-found' }
  | { status: 'unsupported' };

export type ShareLinkPageResult =
  | Omit<PublishedPageOk, 'passwordHashVersion' | 'navLinks'>
  | { status: 'needs-password' }
  | { status: 'expired' }
  | { status: 'not-found' }
  | { status: 'unsupported' };

export type PublishedNavLink = {
  id: string;
  title: string;
  slug: string;
  href: string;
  isChild: boolean;
};

export type PublishedPageDeps = {
  adminDb?: typeof adminDb;
  withWorkspace?: typeof withWorkspace;
  createStorageBackend?: typeof createWorkspaceStorageBackend;
  now?: () => Date;
};

function extractDescription(markdown: string, max = 160): string {
  // Skip frontmatter-free markdown (parsePage already strips it). Walk
  // paragraph blocks and pick the first one that looks like prose — skip
  // headings, code fences, images, blockquotes, tables, lists, and HTML.
  const firstPara = markdown
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .find((block) => {
      if (block.length === 0) return false;
      const firstChar = block[0];
      if (
        firstChar === '#' ||
        firstChar === '>' ||
        firstChar === '|' ||
        firstChar === '-' ||
        firstChar === '*' ||
        firstChar === '+' ||
        firstChar === '<'
      ) {
        return false;
      }
      if (block.startsWith('```') || block.startsWith('~~~')) return false;
      if (block.startsWith('![')) return false;
      if (/^\d+\.\s/.test(block)) return false; // ordered list
      return true;
    });

  if (!firstPara) return '';

  const plain = firstPara
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  if (plain.length <= max) return plain;
  return plain.slice(0, max - 1).trimEnd() + '\u2026';
}

async function queryPublishedNavLinks(
  db: Database,
  opts: {
    workspaceId: string;
    spaceId: string;
    currentPageId: string;
    currentSlug: string | null;
    now: Date;
  }
): Promise<PublishedNavLink[]> {
  const conditions = [
    eq(shareLinks.workspaceId, opts.workspaceId),
    eq(shareLinks.mode, 'published'),
    eq(shareLinks.scope, 'page'),
    isNull(shareLinks.passwordHash),
    isNotNull(shareLinks.publishedSlug),
    ne(pages.id, opts.currentPageId),
    or(isNull(shareLinks.expiresAt), gt(shareLinks.expiresAt, opts.now)),
    eq(pages.spaceId, opts.spaceId),
    isNull(pages.deletedAt),
  ];

  if (opts.currentSlug) {
    conditions.push(ne(shareLinks.publishedSlug, opts.currentSlug));
  }

  const rows = await db
    .select({
      id: pages.id,
      title: pages.title,
      parentPageId: pages.parentPageId,
      publishedSlug: shareLinks.publishedSlug,
    })
    .from(shareLinks)
    .innerJoin(pages, eq(shareLinks.pageId, pages.id))
    .where(and(...conditions))
    .orderBy(
      sql`CASE WHEN ${pages.parentPageId} = ${opts.currentPageId} THEN 0 ELSE 1 END`,
      asc(pages.sortOrder),
      asc(pages.title)
    )
    .limit(MAX_PUBLISHED_NAV_LINKS);

  const seenSlugs = new Set<string>();
  const navLinks: PublishedNavLink[] = [];
  for (const row of rows) {
    if (!row.publishedSlug || row.publishedSlug === opts.currentSlug) continue;
    if (seenSlugs.has(row.publishedSlug)) continue;
    seenSlugs.add(row.publishedSlug);
    navLinks.push({
      id: row.id,
      title: row.title,
      slug: row.publishedSlug,
      href: `/pub/${row.publishedSlug}`,
      isChild: row.parentPageId === opts.currentPageId,
    });
  }

  return navLinks;
}

async function renderLinkPageOk(
  link: typeof shareLinks.$inferSelect,
  workspace: typeof workspaces.$inferSelect,
  opts?: {
    includeNavLinks?: boolean;
    currentSlug?: string | null;
    deps?: PublishedPageDeps;
  }
): Promise<PublishedPageOk | { status: 'not-found' }> {
  const runWithWorkspace = opts?.deps?.withWorkspace ?? withWorkspace;
  const createStorage =
    opts?.deps?.createStorageBackend ?? createWorkspaceStorageBackend;
  const now = opts?.deps?.now?.() ?? new Date();

  const loaded = await runWithWorkspace(workspace.id, async (db) => {
    const [found] = await db
      .select(PAGE_METADATA_COLUMNS)
      .from(pages)
      .where(
        and(
          eq(pages.id, link.pageId!),
          eq(pages.workspaceId, workspace.id),
          isNull(pages.deletedAt)
        )
      )
      .limit(1);

    if (!found) return null;

    const navLinks = opts?.includeNavLinks
      ? await queryPublishedNavLinks(db, {
          workspaceId: workspace.id,
          spaceId: found.spaceId,
          currentPageId: found.id,
          currentSlug: opts.currentSlug ?? link.publishedSlug,
          now,
        })
      : [];

    return { page: found, navLinks };
  });

  if (!loaded) return { status: 'not-found' };

  const { page, navLinks } = loaded;
  const backend = createStorage(workspace);
  const raw = await backend.readFile(page.filePath);
  const parsed = parsePage(raw.toString('utf-8'));

  const html = await renderMarkdownWithAttachmentShareToken({
    markdown: parsed.content,
    workspaceId: workspace.id,
    pageId: page.id,
    pageFilePath: page.filePath,
    shareLinkId: link.id,
  });
  const description = extractDescription(parsed.content);

  return {
    status: 'ok',
    title: page.title,
    description,
    html,
    workspaceName: workspace.name,
    allowIndexing: link.allowIndexing,
    publishedAt: link.createdAt ? link.createdAt.toISOString() : null,
    updatedAt: (page.lastModifiedAt ?? page.createdAt).toISOString(),
    authors: parsed.frontmatter.authors ?? [],
    passwordHashVersion: link.passwordHash
      ? getPasswordVersion(link.passwordHash)
      : null,
    navLinks,
  };
}

export async function loadPublishedPage(
  slug: string,
  password?: string,
  opts?: {
    unlockCookieValue?: string;
    includeNavLinks?: boolean;
    deps?: PublishedPageDeps;
  }
): Promise<PublishedPageResult> {
  const dbAdmin = opts?.deps?.adminDb ?? adminDb;
  const now = opts?.deps?.now?.() ?? new Date();

  const [row] = await dbAdmin
    .select({
      link: shareLinks,
      workspace: workspaces,
    })
    .from(shareLinks)
    .innerJoin(workspaces, eq(shareLinks.workspaceId, workspaces.id))
    .where(eq(shareLinks.publishedSlug, slug))
    .limit(1);

  if (!row || row.link.mode !== 'published') {
    return { status: 'not-found' };
  }

  const { link, workspace } = row;

  if (link.expiresAt && link.expiresAt < now) {
    return { status: 'expired' };
  }

  if (link.passwordHash) {
    if (password) {
      if (!(await verifyPassword(password, link.passwordHash))) {
        return { status: 'wrong-password' };
      }
    } else {
      const cookieValid = await verifyShareUnlockCookieValue(
        opts?.unlockCookieValue,
        {
          kind: 'slug',
          target: slug,
          pwVer: getPasswordVersion(link.passwordHash),
        }
      );
      if (!cookieValid) {
        return { status: 'needs-password' };
      }
    }
  }

  if (!link.pageId || link.scope !== 'page') {
    return { status: 'unsupported' };
  }

  return renderLinkPageOk(link, workspace, {
    includeNavLinks: opts?.includeNavLinks ?? true,
    currentSlug: slug,
    deps: opts?.deps,
  });
}

export async function loadShareLinkPageByToken(
  token: string,
  opts?: { unlockCookieValue?: string; deps?: PublishedPageDeps }
): Promise<ShareLinkPageResult> {
  const dbAdmin = opts?.deps?.adminDb ?? adminDb;
  const now = opts?.deps?.now?.() ?? new Date();

  const [row] = await dbAdmin
    .select({
      link: shareLinks,
      workspace: workspaces,
    })
    .from(shareLinks)
    .innerJoin(workspaces, eq(shareLinks.workspaceId, workspaces.id))
    .where(eq(shareLinks.token, token))
    .limit(1);

  if (!row) {
    return { status: 'not-found' };
  }

  const { link, workspace } = row;

  if (link.expiresAt && link.expiresAt < now) {
    return { status: 'expired' };
  }

  if (link.passwordHash) {
    const cookieValid = await verifyShareUnlockCookieValue(
      opts?.unlockCookieValue,
      {
        kind: 'token',
        target: token,
        pwVer: getPasswordVersion(link.passwordHash),
      }
    );
    if (!cookieValid) {
      return { status: 'needs-password' };
    }
  }

  if (!link.pageId || link.scope === 'space') {
    return { status: 'unsupported' };
  }

  const rendered = await renderLinkPageOk(link, workspace, {
    includeNavLinks: false,
    deps: opts?.deps,
  });
  if (rendered.status === 'not-found') {
    return rendered;
  }

  const {
    passwordHashVersion: _pwVer,
    navLinks: _navLinks,
    ...rest
  } = rendered;
  return rest;
}
