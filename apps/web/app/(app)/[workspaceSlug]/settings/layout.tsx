'use client';

import Link from 'next/link';
import { useParams, usePathname } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { trpc } from '@/lib/trpc';
import { cn } from '@/lib/cn';
import { formatTrpcError } from '@/lib/format-error';
import { SettingsWorkspaceProvider } from './_components/settings-context';

interface SettingsNavItem {
  label: string;
  segment: string;
  adminOnly?: boolean;
}

const PRIMARY_NAV_ITEMS: SettingsNavItem[] = [
  { label: 'General', segment: '' },
  { label: 'Spaces', segment: 'spaces', adminOnly: true },
  { label: 'Members', segment: 'members', adminOnly: true },
];

const DEVELOPER_NAV_ITEMS: SettingsNavItem[] = [
  { label: 'API Keys', segment: 'api-keys', adminOnly: true },
  { label: 'Webhooks', segment: 'webhooks', adminOnly: true },
  { label: 'GitHub Sync', segment: 'github', adminOnly: true },
];

const ALL_NAV_ITEMS = [...PRIMARY_NAV_ITEMS, ...DEVELOPER_NAV_ITEMS];

function getHref(workspaceSlug: string, segment: string): string {
  return segment
    ? `/${workspaceSlug}/settings/${segment}`
    : `/${workspaceSlug}/settings`;
}

function isNavItemActive(
  pathname: string,
  workspaceSlug: string,
  segment: string
): boolean {
  const href = getHref(workspaceSlug, segment);
  if (!segment) {
    return pathname === href;
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

function getCurrentSectionLabel(
  pathname: string,
  workspaceSlug: string
): string | null {
  for (const item of ALL_NAV_ITEMS) {
    if (
      item.segment &&
      isNavItemActive(pathname, workspaceSlug, item.segment)
    ) {
      return item.label;
    }
  }
  return null;
}

export default function WorkspaceSettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { workspaceSlug } = useParams<{ workspaceSlug: string }>();
  const pathname = usePathname();

  const {
    data: workspace,
    isLoading: wsLoading,
    error: wsError,
  } = trpc.workspace.getBySlug.useQuery(
    { slug: workspaceSlug },
    { enabled: !!workspaceSlug }
  );

  if (wsLoading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-[var(--text-tertiary)]" />
      </div>
    );
  }

  if (wsError || !workspace) {
    return (
      <div className="mx-auto w-full min-w-0 max-w-2xl px-4 py-10 sm:px-8">
        <div className="rounded-lg border border-[var(--border-weak)] bg-[var(--bg-secondary)] p-6">
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">
            Workspace not found
          </h1>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            {formatTrpcError(
              wsError,
              'You do not have access to this workspace or it does not exist.'
            )}
          </p>
          <Link
            href="/dashboard"
            className="mt-4 inline-block text-sm font-medium text-[var(--accent-text)] underline"
          >
            Go to dashboard
          </Link>
        </div>
      </div>
    );
  }

  const isGuest = workspace.role === 'guest';
  const isAdmin = workspace.role === 'owner' || workspace.role === 'admin';

  if (isGuest) {
    return (
      <div className="mx-auto w-full min-w-0 max-w-[980px] px-4 py-6 sm:px-8">
        <nav
          aria-label="Breadcrumb"
          className="mb-6 flex min-w-0 flex-wrap items-center gap-1.5 text-xs"
        >
          <Link
            href={`/${workspaceSlug}`}
            className="truncate text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {workspace.name}
          </Link>
          <span
            aria-hidden="true"
            className="select-none text-[var(--text-tertiary)] opacity-40"
          >
            /
          </span>
          <span className="font-medium text-[var(--text-primary)]">
            Settings
          </span>
        </nav>

        <div className="max-w-2xl rounded-lg border border-[var(--border-weak)] bg-[var(--bg-secondary)] p-6">
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">
            Workspace Settings
          </h1>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            Settings are restricted to members and admins.
          </p>
          <Link
            href={`/${workspaceSlug}`}
            className="mt-4 inline-block text-sm font-medium text-[var(--text-primary)] underline"
          >
            Back to workspace
          </Link>
        </div>
      </div>
    );
  }

  const sectionLabel = getCurrentSectionLabel(pathname, workspaceSlug);
  const visiblePrimaryItems = PRIMARY_NAV_ITEMS.filter(
    (item) => !item.adminOnly || isAdmin
  );
  const visibleDeveloperItems = isAdmin ? DEVELOPER_NAV_ITEMS : [];
  const mobileNavItems = [...visiblePrimaryItems, ...visibleDeveloperItems];

  return (
    <SettingsWorkspaceProvider value={{ workspace, workspaceSlug, isAdmin }}>
      <div className="mx-auto w-full min-w-0 max-w-[980px] px-4 py-6 sm:px-8">
        {/* Unified text-xs slash breadcrumb */}
        <nav
          aria-label="Breadcrumb"
          className="mb-6 flex min-w-0 flex-wrap items-center gap-1.5 text-xs"
        >
          <Link
            href={`/${workspaceSlug}`}
            className="truncate text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {workspace.name}
          </Link>
          <span
            aria-hidden="true"
            className="select-none text-[var(--text-tertiary)] opacity-40"
          >
            /
          </span>
          {sectionLabel ? (
            <>
              <Link
                href={`/${workspaceSlug}/settings`}
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                Settings
              </Link>
              <span
                aria-hidden="true"
                className="select-none text-[var(--text-tertiary)] opacity-40"
              >
                /
              </span>
              <span className="truncate font-medium text-[var(--text-primary)]">
                {sectionLabel}
              </span>
            </>
          ) : (
            <span className="font-medium text-[var(--text-primary)]">
              Settings
            </span>
          )}
        </nav>

        {/* Mobile horizontal navigation bar */}
        <nav
          aria-label="Settings navigation"
          className="mb-6 flex items-center gap-1 overflow-x-auto border-b border-[var(--border-weak)] pb-3 md:hidden"
        >
          {mobileNavItems.map((item) => {
            const href = getHref(workspaceSlug, item.segment);
            const active = isNavItemActive(
              pathname,
              workspaceSlug,
              item.segment
            );
            return (
              <Link
                key={item.segment || 'general'}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm transition-colors',
                  active
                    ? 'bg-[var(--accent-light)] font-medium text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]'
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        {/* Two-column Settings shell */}
        <div className="flex items-start gap-10">
          {/* Desktop persistent left navigation rail */}
          <nav
            aria-label="Settings navigation"
            className="hidden w-[200px] shrink-0 flex-col gap-6 md:flex"
          >
            <div className="flex flex-col gap-0.5">
              {visiblePrimaryItems.map((item) => {
                const href = getHref(workspaceSlug, item.segment);
                const active = isNavItemActive(
                  pathname,
                  workspaceSlug,
                  item.segment
                );
                return (
                  <Link
                    key={item.segment || 'general'}
                    href={href}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'rounded-lg px-3 py-1.5 text-sm transition-colors',
                      active
                        ? 'bg-[var(--accent-light)] font-medium text-[var(--accent-text)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]'
                    )}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </div>

            {visibleDeveloperItems.length > 0 && (
              <div className="flex flex-col gap-0.5">
                <div className="mb-1 px-3 text-[11px] font-medium uppercase tracking-wider text-[var(--text-tertiary)]">
                  Developer
                </div>
                {visibleDeveloperItems.map((item) => {
                  const href = getHref(workspaceSlug, item.segment);
                  const active = isNavItemActive(
                    pathname,
                    workspaceSlug,
                    item.segment
                  );
                  return (
                    <Link
                      key={item.segment}
                      href={href}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'rounded-lg px-3 py-1.5 text-sm transition-colors',
                        active
                          ? 'bg-[var(--accent-light)] font-medium text-[var(--accent-text)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]'
                      )}
                    >
                      {item.label}
                    </Link>
                  );
                })}
              </div>
            )}
          </nav>

          {/* Right settings content column */}
          <div className="min-w-0 flex-1 max-w-[680px]">{children}</div>
        </div>
      </div>
    </SettingsWorkspaceProvider>
  );
}
