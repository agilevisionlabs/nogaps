import 'server-only';

import { eq, and, isNull, or, gt, asc } from 'drizzle-orm';

import { adminDb, withWorkspace } from '@nogaps/db';
import { shareLinks, pages, spaces, workspaces } from '@nogaps/db';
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
  const allowedAttachmentIds = new Set<string>();
  const allowedPaths = new Set<string>();

  const initialHtml = await renderMarkdown(opts.markdown, {
    rewriteUrl: (rawUrl) => {
      const uuidMatch = ATTACHMENT_URL_MATCH_RE.exec(rawUrl);
      if (uuidMatch?.[1]) {
        allowedAttachmentIds.add(uuidMatch[1].toLowerCase());
      } else if (rawUrl.startsWith('./') || rawUrl.startsWith('../')) {
        const resolved = resolveFromPage(opts.pageFilePath, rawUrl);
        if (resolved) {
          allowedPaths.add(resolved);
        }
      }
      return rawUrl;
    },
  });

  if (allowedAttachmentIds.size === 0 && allowedPaths.size === 0) {
    return initialHtml;
  }

  const attachmentShareToken = await signAttachmentShareToken({
    pageId: opts.pageId,
    shareLinkId: opts.shareLinkId,
    workspaceId: opts.workspaceId,
    allowedAttachmentIds: [...allowedAttachmentIds],
    allowedPaths: [...allowedPaths],
  });

  return renderMarkdown(opts.markdown, {
    rewriteUrl: buildPublishedUrlRewriter({
      workspaceId: opts.workspaceId,
      pageFilePath: opts.pageFilePath,
      shareToken: attachmentShareToken,
    }),
  });
}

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
};

export type PublishedPageResult =
  | PublishedPageOk
  | { status: 'needs-password' }
  | { status: 'wrong-password' }
  | { status: 'expired' }
  | { status: 'not-found' }
  | { status: 'unsupported' };

export type ShareLinkPageResult =
  | Omit<PublishedPageOk, 'passwordHashVersion'>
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

async function renderLinkPageOk(
  link: typeof shareLinks.$inferSelect
): Promise<PublishedPageOk | { status: 'not-found' }> {
  const [workspace] = await adminDb
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, link.workspaceId));

  if (!workspace) return { status: 'not-found' };

  const page = await withWorkspace(workspace.id, async (db) => {
    const [found] = await db
      .select()
      .from(pages)
      .where(
        and(
          eq(pages.id, link.pageId!),
          eq(pages.workspaceId, workspace.id),
          isNull(pages.deletedAt)
        )
      );
    return found;
  });

  if (!page) return { status: 'not-found' };

  const backend = createWorkspaceStorageBackend(workspace);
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
  };
}

export async function loadPublishedPage(
  slug: string,
  password?: string,
  opts?: { unlockCookieValue?: string }
): Promise<PublishedPageResult> {
  const [link] = await adminDb
    .select()
    .from(shareLinks)
    .where(eq(shareLinks.publishedSlug, slug));

  if (!link || link.mode !== 'published') {
    return { status: 'not-found' };
  }

  if (link.expiresAt && link.expiresAt < new Date()) {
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

  return renderLinkPageOk(link);
}

export async function loadShareLinkPageByToken(
  token: string,
  opts?: { unlockCookieValue?: string }
): Promise<ShareLinkPageResult> {
  const [link] = await adminDb
    .select()
    .from(shareLinks)
    .where(eq(shareLinks.token, token));

  if (!link) {
    return { status: 'not-found' };
  }

  if (link.expiresAt && link.expiresAt < new Date()) {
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

  const rendered = await renderLinkPageOk(link);
  if (rendered.status === 'not-found') {
    return rendered;
  }

  const { passwordHashVersion: _pwVer, ...rest } = rendered;
  return rest;
}

export async function loadPublishedNavLinks(
  slug: string
): Promise<PublishedNavLink[]> {
  const [currentLink] = await adminDb
    .select()
    .from(shareLinks)
    .where(
      and(eq(shareLinks.publishedSlug, slug), eq(shareLinks.mode, 'published'))
    );

  if (!currentLink || !currentLink.pageId) {
    return [];
  }

  const now = new Date();
  const rows = await withWorkspace(currentLink.workspaceId, async (db) => {
    const [currentPage] = await db
      .select({ id: pages.id, spaceId: pages.spaceId })
      .from(pages)
      .where(
        and(
          eq(pages.id, currentLink.pageId!),
          eq(pages.workspaceId, currentLink.workspaceId),
          isNull(pages.deletedAt)
        )
      );

    if (!currentPage) {
      return [];
    }

    return db
      .select({
        id: pages.id,
        title: pages.title,
        parentPageId: pages.parentPageId,
        publishedSlug: shareLinks.publishedSlug,
      })
      .from(shareLinks)
      .innerJoin(pages, eq(shareLinks.pageId, pages.id))
      .innerJoin(spaces, eq(pages.spaceId, spaces.id))
      .where(
        and(
          eq(shareLinks.workspaceId, currentLink.workspaceId),
          eq(shareLinks.mode, 'published'),
          eq(shareLinks.scope, 'page'),
          isNull(shareLinks.passwordHash),
          or(isNull(shareLinks.expiresAt), gt(shareLinks.expiresAt, now)),
          eq(pages.spaceId, currentPage.spaceId),
          isNull(pages.deletedAt)
        )
      )
      .orderBy(asc(pages.sortOrder), asc(pages.title));
  });

  const seenSlugs = new Set<string>();
  const navLinks: PublishedNavLink[] = [];
  for (const row of rows) {
    if (!row.publishedSlug || row.publishedSlug === slug) continue;
    if (seenSlugs.has(row.publishedSlug)) continue;
    seenSlugs.add(row.publishedSlug);
    navLinks.push({
      id: row.id,
      title: row.title,
      slug: row.publishedSlug,
      href: `/pub/${row.publishedSlug}`,
      isChild: row.parentPageId === currentLink.pageId,
    });
  }

  navLinks.sort((a, b) => Number(b.isChild) - Number(a.isChild));
  return navLinks;
}
