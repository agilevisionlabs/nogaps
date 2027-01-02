import Link from 'next/link';
import { FileText } from 'lucide-react';
import type { MarkdownHeading } from '@nogaps/markdown';
import type { PublishedBreadcrumb } from '@/server/published-page';
import { PublishedDocumentShell } from '@/components/published/published-document-shell';

interface PublicPageNavLink {
  id: string;
  title: string;
  href: string;
  isChild: boolean;
}

interface PublicPageShellProps {
  title: string;
  html: string;
  workspaceName: string;
  updatedAt?: string | null;
  authors?: string[];
  readingTimeMinutes?: number;
  headings?: MarkdownHeading[];
  breadcrumbs?: PublishedBreadcrumb[];
  navLinks?: PublicPageNavLink[];
  serializedLdJson?: string;
}

// Safety: `html` is produced server-side by `renderMarkdownDocument()` in
// packages/markdown, which runs rehype-sanitize with a restricted allow-list.
// `serializedLdJson` is escaped via `serializePublishedPageLdJson`.
export function PublicPageShell({
  title,
  html,
  workspaceName,
  updatedAt,
  authors,
  readingTimeMinutes,
  headings,
  breadcrumbs,
  navLinks = [],
  serializedLdJson,
}: PublicPageShellProps) {
  const childLinks = navLinks.filter((l) => l.isChild);
  const siblingLinks = navLinks.filter((l) => !l.isChild);
  const ldMarkup = serializedLdJson ? { __html: serializedLdJson } : null;

  const relatedLinksSlot =
    navLinks.length > 0 ? (
      <nav
        aria-label="Related published pages"
        className="mt-12 space-y-6 pt-8"
        style={{ borderTop: '1px solid var(--editor-border)' }}
      >
        {childLinks.length > 0 && (
          <div>
            <h2
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-tertiary)' }}
            >
              Subpages
            </h2>
            <ul className="mt-3 grid gap-3 sm:grid-cols-2">
              {childLinks.map((item) => (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    className="group flex items-center gap-3 rounded-xl px-4 py-3.5 text-sm font-medium transition-colors hover:bg-[var(--bg-secondary)]"
                    style={{
                      border: '1px solid var(--editor-border)',
                      background: 'var(--bg-primary)',
                      color: 'var(--text-primary)',
                      textDecoration: 'none',
                    }}
                  >
                    <FileText
                      className="h-4 w-4 shrink-0 transition-colors group-hover:text-[var(--accent-text)]"
                      style={{ color: 'var(--text-tertiary)' }}
                      aria-hidden="true"
                    />
                    <span className="truncate transition-colors group-hover:text-[var(--accent-text)]">
                      {item.title}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}

        {siblingLinks.length > 0 && (
          <div>
            <h2
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-tertiary)' }}
            >
              More in this space
            </h2>
            <ul className="mt-3 flex flex-wrap gap-2">
              {siblingLinks.map((item) => (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]"
                    style={{
                      border: '1px solid var(--editor-border)',
                      color: 'var(--text-secondary)',
                      textDecoration: 'none',
                    }}
                  >
                    <span>{item.title}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </nav>
    ) : null;

  return (
    <>
      {ldMarkup && (
        <script type="application/ld+json" dangerouslySetInnerHTML={ldMarkup} />
      )}
      <PublishedDocumentShell
        title={title}
        html={html}
        workspaceName={workspaceName}
        updatedAt={updatedAt}
        authors={authors}
        readingTimeMinutes={readingTimeMinutes}
        headings={headings}
        breadcrumbs={breadcrumbs}
        footerSlot={relatedLinksSlot}
      />
    </>
  );
}
