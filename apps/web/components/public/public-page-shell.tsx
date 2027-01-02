import Link from 'next/link';
import { FileText } from 'lucide-react';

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
  navLinks?: PublicPageNavLink[];
  serializedLdJson?: string;
}

// Safety: `html` is produced server-side by `renderMarkdown()` in
// packages/markdown, which runs rehype-sanitize with a restricted allow-list.
// `serializedLdJson` is escaped via `serializePublishedPageLdJson`.
export function PublicPageShell({
  title,
  html,
  workspaceName,
  navLinks = [],
  serializedLdJson,
}: PublicPageShellProps) {
  const childLinks = navLinks.filter((l) => l.isChild);
  const siblingLinks = navLinks.filter((l) => !l.isChild);
  const htmlMarkup = { __html: html };
  const ldMarkup = serializedLdJson ? { __html: serializedLdJson } : null;

  return (
    <div
      className="flex min-h-screen flex-col"
      style={{ background: 'var(--bg-primary)' }}
    >
      {ldMarkup && (
        <script type="application/ld+json" dangerouslySetInnerHTML={ldMarkup} />
      )}
      <main className="mx-auto w-full max-w-prose flex-1 px-6 py-12 sm:px-8 sm:py-16">
        <h1
          className="text-3xl font-bold tracking-tight"
          style={{ color: 'var(--text-primary)' }}
        >
          {title}
        </h1>
        <article
          className="nogaps-content mt-8"
          dangerouslySetInnerHTML={htmlMarkup}
        />

        {navLinks.length > 0 && (
          <nav
            aria-label="Related published pages"
            className="mt-12 space-y-6 pt-8"
            style={{ borderTop: '0.5px solid var(--border-weak)' }}
          >
            {childLinks.length > 0 && (
              <div>
                <h2
                  className="text-xs font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--text-tertiary)' }}
                >
                  Subpages
                </h2>
                <ul className="mt-2.5 grid gap-2 sm:grid-cols-2">
                  {childLinks.map((item) => (
                    <li key={item.id}>
                      <Link
                        href={item.href}
                        className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors hover:bg-[var(--bg-secondary)]"
                        style={{
                          border: '0.5px solid var(--border-weak)',
                          color: 'var(--text-primary)',
                          textDecoration: 'none',
                        }}
                      >
                        <FileText
                          className="h-3.5 w-3.5 shrink-0"
                          style={{ color: 'var(--text-tertiary)' }}
                          aria-hidden="true"
                        />
                        <span className="truncate">{item.title}</span>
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
                <ul className="mt-2.5 flex flex-wrap gap-2">
                  {siblingLinks.map((item) => (
                    <li key={item.id}>
                      <Link
                        href={item.href}
                        className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors hover:bg-[var(--bg-secondary)]"
                        style={{
                          border: '0.5px solid var(--border-weak)',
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
        )}
      </main>
      <footer
        className="py-6 text-center"
        style={{ borderTop: '0.5px solid var(--border-weak)' }}
      >
        <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
          Published on{' '}
          <span
            className="font-medium"
            style={{ color: 'var(--text-secondary)' }}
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
