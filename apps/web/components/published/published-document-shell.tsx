import type { ReactNode } from 'react';
import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
import type { MarkdownHeading } from '@nogaps/markdown';
import type { PublishedBreadcrumb } from '@/server/published-page';

import {
  PublishedArticleEnhancer,
  PublishedOutlineNav,
  PublishedTopBarActions,
} from './published-reader-controls';

const DATE_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

export function formatPublishedDate(isoDate?: string | null): string | null {
  if (!isoDate) return null;
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return null;
  return DATE_FORMATTER.format(parsed);
}

export interface PublishedDocumentShellProps {
  title: string;
  html: string;
  workspaceName: string;
  updatedAt?: string | null;
  authors?: string[];
  readingTimeMinutes?: number;
  headings?: MarkdownHeading[];
  breadcrumbs?: PublishedBreadcrumb[];
  footerSlot?: ReactNode;
}

const ARTICLE_ELEMENT_ID = 'published-document-article';

export function PublishedDocumentShell({
  title,
  html,
  workspaceName,
  updatedAt,
  authors = [],
  readingTimeMinutes = 1,
  headings = [],
  breadcrumbs = [],
  footerSlot,
}: PublishedDocumentShellProps) {
  const formattedUpdated = formatPublishedDate(updatedAt);
  const metadataParts: string[] = [];
  if (formattedUpdated) {
    metadataParts.push(`Updated ${formattedUpdated}`);
  }
  const cleanAuthors = authors.map((author) => author.trim()).filter(Boolean);
  if (cleanAuthors.length > 0) {
    metadataParts.push(cleanAuthors.join(', '));
  }
  const safeReadingTime = Math.max(1, Math.round(readingTimeMinutes || 1));
  metadataParts.push(`${safeReadingTime} min read`);

  const showOutline = headings.length >= 2;
  // html comes from renderMarkdownDocument() -> rehype-sanitize (server-side, safe).
  const htmlMarkup = { __html: html };

  return (
    <div
      className="published-shell flex min-h-screen flex-col"
      style={{ background: 'var(--bg-primary)', color: 'var(--text-primary)' }}
    >
      {/* Sticky Top Orientation & Utility Bar */}
      <header
        className="published-no-print sticky top-0 z-30 w-full"
        style={{
          background: 'var(--bg-primary)',
          borderBottom: '1px solid var(--editor-border)',
        }}
      >
        <div className="mx-auto flex h-14 w-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className="shrink-0 text-sm font-semibold tracking-tight sm:text-[15px]"
              style={{ color: 'var(--text-primary)' }}
            >
              {workspaceName}
            </span>

            {breadcrumbs.length > 0 && (
              <>
                <span
                  aria-hidden="true"
                  className="select-none text-xs"
                  style={{ color: 'var(--text-tertiary)', opacity: 0.55 }}
                >
                  /
                </span>
                <nav
                  aria-label="Breadcrumb"
                  className="flex min-w-0 items-center gap-1.5 text-[13px]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {breadcrumbs.map((crumb, index) => (
                    <span
                      key={crumb.id}
                      className="inline-flex min-w-0 items-center gap-1.5"
                    >
                      {index > 0 && (
                        <span
                          aria-hidden="true"
                          className="shrink-0 select-none text-xs"
                          style={{
                            color: 'var(--text-tertiary)',
                            opacity: 0.55,
                          }}
                        >
                          /
                        </span>
                      )}
                      <Link
                        href={crumb.href}
                        className="truncate transition-colors hover:text-[var(--text-primary)]"
                        style={{
                          color: 'var(--text-secondary)',
                          textDecoration: 'none',
                        }}
                      >
                        {crumb.title}
                      </Link>
                    </span>
                  ))}
                  <span
                    aria-hidden="true"
                    className="hidden shrink-0 select-none text-xs sm:inline"
                    style={{ color: 'var(--text-tertiary)', opacity: 0.55 }}
                  >
                    /
                  </span>
                  <span
                    aria-current="page"
                    className="hidden truncate font-medium sm:inline"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {title}
                  </span>
                </nav>
              </>
            )}

            {breadcrumbs.length === 0 && (
              <>
                <span
                  aria-hidden="true"
                  className="hidden select-none text-xs sm:inline"
                  style={{ color: 'var(--text-tertiary)', opacity: 0.55 }}
                >
                  /
                </span>
                <span
                  className="hidden truncate text-[13px] sm:inline"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {title}
                </span>
              </>
            )}
          </div>

          <PublishedTopBarActions />
        </div>
      </header>

      {/* Main Two-Column Reading Layout */}
      <main className="published-main mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-8 sm:py-12">
        <div
          className={`flex flex-col items-start gap-10 lg:flex-row lg:gap-16 ${
            showOutline ? 'justify-center' : 'justify-center'
          }`}
        >
          {/* Main Centered Reading Column */}
          <div className="published-article-column w-full max-w-[72ch] min-w-0">
            <header className="mb-8">
              <h1
                className="text-3xl font-semibold tracking-tight sm:text-4xl"
                style={{
                  color: 'var(--text-primary)',
                  lineHeight: 1.2,
                  letterSpacing: '-0.02em',
                }}
              >
                {title}
              </h1>

              {metadataParts.length > 0 && (
                <p
                  className="mt-3 text-sm"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {metadataParts.join(' \u00b7 ')}
                </p>
              )}
            </header>

            {/* Collapsible Mobile Outline Disclosure */}
            {showOutline && (
              <details
                className="published-mobile-outline published-no-print mb-8 rounded-xl lg:hidden"
                style={{
                  background: 'var(--bg-secondary)',
                  border: '1px solid var(--editor-border)',
                }}
              >
                <summary
                  className="flex cursor-pointer items-center justify-between px-4 py-3 text-xs font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <span>On this page</span>
                  <ChevronDown
                    className="published-mobile-outline-chevron h-4 w-4 transition-transform duration-150"
                    aria-hidden="true"
                  />
                </summary>
                <div
                  className="px-4 pb-3 pt-1"
                  style={{ borderTop: '1px solid var(--editor-border)' }}
                >
                  <nav aria-label="On this page" className="flex flex-col">
                    {headings.map((heading) => (
                      <a
                        key={heading.id}
                        href={`#${heading.id}`}
                        className={`py-1.5 text-sm transition-colors hover:text-[var(--text-primary)] ${
                          heading.level === 3 ? 'pl-4' : 'pl-0'
                        }`}
                        style={{
                          color: 'var(--text-secondary)',
                          textDecoration: 'none',
                        }}
                      >
                        {heading.text}
                      </a>
                    ))}
                  </nav>
                </div>
              </details>
            )}

            <article
              id={ARTICLE_ELEMENT_ID}
              className="nogaps-content published-article"
              dangerouslySetInnerHTML={htmlMarkup}
            />
            <PublishedArticleEnhancer
              articleId={ARTICLE_ELEMENT_ID}
              html={html}
            />

            {footerSlot && (
              <div className="published-no-print">{footerSlot}</div>
            )}
          </div>

          {/* Sticky Right-Hand Outline Rail (Desktop) */}
          {showOutline && (
            <aside className="published-no-print sticky top-24 hidden max-h-[calc(100vh-7rem)] w-[220px] shrink-0 overflow-y-auto lg:block">
              <div
                className="mb-3 text-[11px] font-semibold uppercase tracking-wider"
                style={{ color: 'var(--text-tertiary)' }}
              >
                On this page
              </div>
              <PublishedOutlineNav headings={headings} />
            </aside>
          )}
        </div>
      </main>

      {/* Subtle Centered Footer */}
      <footer
        className="published-no-print mt-12 w-full py-6 text-center"
        style={{
          background: 'var(--bg-secondary)',
          borderTop: '1px solid var(--editor-border)',
        }}
      >
        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          Published on{' '}
          <span
            className="font-medium"
            style={{ color: 'var(--text-primary)' }}
          >
            {workspaceName}
          </span>
          {' \u00b7 '}
          <Link
            href="/login"
            className="underline-offset-2 hover:underline"
            style={{ color: 'var(--text-secondary)' }}
          >
            Sign in
          </Link>
        </p>
      </footer>
    </div>
  );
}
