import 'server-only';

import { eq, and, isNull, isNotNull, ne, or, gt, asc, sql } from 'drizzle-orm';

import { adminDb, withWorkspace, type Database } from '@nogaps/db';
import {
  shareLinks,
  pages,
  PAGE_METADATA_COLUMNS,
  workspaces,
} from '@nogaps/db';
import {
  parsePage,
  renderMarkdownDocument,
  type MarkdownHeading,
  type RenderMarkdownResult,
} from '@nogaps/markdown';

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

export async function renderMarkdownDocumentWithAttachmentShareToken(opts: {
  markdown: string;
  workspaceId: string;
  pageId: string;
  pageFilePath: string;
  shareLinkId: string;
}): Promise<RenderMarkdownResult> {
  return renderMarkdownDocument(opts.markdown, {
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

export async function renderMarkdownWithAttachmentShareToken(opts: {
  markdown: string;
  workspaceId: string;
  pageId: string;
  pageFilePath: string;
  shareLinkId: string;
}): Promise<string> {
  const { html } = await renderMarkdownDocumentWithAttachmentShareToken(opts);
  return html;
}

export const MAX_PUBLISHED_NAV_LINKS = 50;

export type PublishedBreadcrumb = {
  id: string;
  title: string;
  slug: string;
  href: string;
};

export type PublishedPageOk = {
  status: 'ok';
  title: string;
  description: string;
  html: string;
  headings: MarkdownHeading[];
  readingTimeMinutes: number;
  workspaceName: string;
  allowIndexing: boolean;
  publishedAt: string | null;
  updatedAt: string;
  authors: string[];
  passwordHashVersion: string | null;
  breadcrumbs: PublishedBreadcrumb[];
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
  | Omit<PublishedPageOk, 'passwordHashVersion' | 'navLinks' | 'breadcrumbs'>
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

/**
 * Resolve published-only ancestor breadcrumbs (root-most first, immediate
 * parent last) in a single recursive CTE. Unpublished, deleted, expired, or
 * password-protected ancestors are never exposed.
 */
async function queryPublishedAncestors(
  db: Database,
  opts: {
    workspaceId: string;
    currentPageId: string;
    parentPageId: string | null;
    currentSlug: string | null;
    now: Date;
  }
): Promise<PublishedBreadcrumb[]> {
  if (!opts.parentPageId || opts.parentPageId === opts.currentPageId) {
    return [];
  }

  const result = await db.execute(sql`
    WITH RECURSIVE ancestors AS (
      SELECT id, title, parent_page_id, ARRAY[${opts.currentPageId}::uuid, id] AS path, 1 AS depth
      FROM pages
      WHERE id = ${opts.parentPageId}
        AND workspace_id = ${opts.workspaceId}
        AND deleted_at IS NULL
      UNION ALL
      SELECT p.id, p.title, p.parent_page_id, a.path || p.id, a.depth + 1
      FROM pages p
      JOIN ancestors a ON a.parent_page_id = p.id
      WHERE p.workspace_id = ${opts.workspaceId}
        AND p.deleted_at IS NULL
        AND NOT (p.id = ANY(a.path))
        AND a.depth < 50
    )
    SELECT a.id, a.title, sl.published_slug, a.depth
    FROM ancestors a
    INNER JOIN share_links sl
      ON sl.page_id = a.id
     AND sl.workspace_id = ${opts.workspaceId}
     AND sl.mode = 'published'
     AND sl.scope = 'page'
     AND sl.password_hash IS NULL
     AND sl.published_slug IS NOT NULL
     AND (sl.expires_at IS NULL OR sl.expires_at > ${opts.now})
    ORDER BY a.depth DESC, sl.created_at ASC
  `);

  const rows = result.rows as Array<{
    id: string;
    title: string;
    published_slug: string | null;
    depth: number;
  }>;

  const seenIds = new Set<string>();
  const breadcrumbs: PublishedBreadcrumb[] = [];
  for (const row of rows) {
    if (!row.published_slug || row.published_slug === opts.currentSlug) {
      continue;
    }
    if (seenIds.has(row.id)) continue;
    seenIds.add(row.id);
    breadcrumbs.push({
      id: row.id,
      title: row.title,
      slug: row.published_slug,
      href: `/pub/${row.published_slug}`,
    });
  }

  return breadcrumbs;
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

    const breadcrumbs = opts?.includeNavLinks
      ? await queryPublishedAncestors(db, {
          workspaceId: workspace.id,
          currentPageId: found.id,
          parentPageId: found.parentPageId,
          currentSlug: opts.currentSlug ?? link.publishedSlug,
          now,
        })
      : [];

    return { page: found, navLinks, breadcrumbs };
  });

  if (!loaded) return { status: 'not-found' };

  const { page, navLinks, breadcrumbs } = loaded;
  const backend = createStorage(workspace);
  const raw = await backend.readFile(page.filePath);
  const parsed = parsePage(raw.toString('utf-8'));

  const rendered = await renderMarkdownDocumentWithAttachmentShareToken({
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
    html: rendered.html,
    headings: rendered.headings,
    readingTimeMinutes: rendered.readingTimeMinutes,
    workspaceName: workspace.name,
    allowIndexing: link.allowIndexing,
    publishedAt: link.createdAt ? link.createdAt.toISOString() : null,
    updatedAt: (page.lastModifiedAt ?? page.createdAt).toISOString(),
    authors: parsed.frontmatter.authors ?? [],
    passwordHashVersion: link.passwordHash
      ? getPasswordVersion(link.passwordHash)
      : null,
    breadcrumbs,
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
    breadcrumbs: _breadcrumbs,
    ...rest
  } = rendered;
  return rest;
}
