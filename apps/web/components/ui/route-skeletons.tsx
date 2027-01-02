'use client';

import { useEffect, useState } from 'react';
import { Menu } from 'lucide-react';
import {
  MOBILE_NAV_DRAWER_ID,
  openMobileNav,
  subscribeMobileNav,
} from '@/lib/mobile-nav';
import { Skeleton } from '@/components/ui/skeleton';

function SkeletonMobileNavButton() {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => subscribeMobileNav(setMobileNavOpen), []);

  return (
    <button
      type="button"
      aria-label="Open navigation"
      aria-expanded={mobileNavOpen}
      aria-controls={MOBILE_NAV_DRAWER_ID}
      onClick={(e) => openMobileNav(e.currentTarget)}
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border md:hidden hover:bg-[var(--bg-secondary)]"
      style={{
        borderColor: 'var(--border-mid)',
        color: 'var(--text-secondary)',
      }}
    >
      <Menu className="h-4 w-4" />
    </button>
  );
}

/**
 * Full document route skeleton reserving the 44px top bar, 38px tab bar,
 * and centered 768px editor canvas with title, metadata, and prose blocks.
 */
export function DocumentSkeleton({
  showMobileTopBar = true,
  workspaceName,
  spaceName,
}: {
  /**
   * When false, hides the skeleton top bar below `md` so routes that render
   * WorkspaceShell's fallback mobile header never show two 44px mobile headers.
   */
  showMobileTopBar?: boolean;
  workspaceName?: string;
  spaceName?: string;
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading document"
      className="flex h-full min-h-0 flex-col overflow-hidden"
    >
      <span className="sr-only">Loading document…</span>

      <header
        className="z-20 shrink-0"
        style={{ background: 'var(--bg-primary)' }}
      >
        {/* Persistent 44px document top bar */}
        <div
          className={
            showMobileTopBar
              ? 'flex min-h-[44px] flex-wrap items-center justify-between gap-2 px-4 py-1.5'
              : 'hidden min-h-[44px] flex-wrap items-center justify-between gap-2 px-4 py-1.5 md:flex'
          }
          style={{
            borderBottom: '0.5px solid var(--border-weak)',
            background: 'var(--bg-primary)',
          }}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {showMobileTopBar && <SkeletonMobileNavButton />}
            <div className="flex min-w-0 items-center gap-1.5 text-xs">
              {workspaceName ? (
                <span className="truncate text-[var(--text-secondary)]">
                  {workspaceName}
                </span>
              ) : (
                <Skeleton className="h-3.5 w-24 rounded" />
              )}
              <span
                aria-hidden="true"
                className="select-none text-[var(--text-tertiary)] opacity-40"
              >
                /
              </span>
              {spaceName ? (
                <span className="truncate text-[var(--text-secondary)]">
                  {spaceName}
                </span>
              ) : (
                <Skeleton className="h-3.5 w-20 rounded" />
              )}
              <span
                aria-hidden="true"
                className="select-none text-[var(--text-tertiary)] opacity-40"
              >
                /
              </span>
              <Skeleton className="h-3.5 w-28 rounded" />
            </div>
          </div>

          <div className="hidden items-center gap-2 sm:flex">
            <Skeleton className="h-7 w-14 rounded-md" tone="subtle" />
            <Skeleton className="h-7 w-16 rounded-md" />
          </div>
        </div>

        {/* Persistent 38px view tab bar */}
        <div
          className="flex min-h-[38px] items-center gap-2 px-4 py-1"
          style={{
            borderBottom: '0.5px solid var(--border-weak)',
            background: 'var(--bg-primary)',
          }}
        >
          <Skeleton className="h-6 w-14 rounded-full" />
          <Skeleton className="h-6 w-16 rounded-full" tone="subtle" />
          <Skeleton className="h-6 w-24 rounded-full" tone="subtle" />
        </div>
      </header>

      {/* Centered editor canvas */}
      <div
        className="min-h-0 flex-1 overflow-y-auto"
        style={{ background: 'var(--editor-bg)' }}
      >
        <div
          style={{
            maxWidth: 768,
            margin: '0 auto',
            padding: '56px 32px 120px',
          }}
          className="max-[700px]:!px-5 max-[700px]:!pb-20 max-[700px]:!pt-6"
        >
          {/* Title & metadata skeletons */}
          <div className="mb-10 space-y-3">
            <Skeleton className="h-9 w-3/4 rounded-lg" />
            <Skeleton className="h-4 w-48 rounded-lg" tone="subtle" />
          </div>

          {/* Prose paragraph groups */}
          <div className="space-y-8">
            <div className="space-y-3">
              <Skeleton className="h-4 w-full rounded-lg" tone="subtle" />
              <Skeleton className="h-4 w-11/12 rounded-lg" tone="subtle" />
              <Skeleton className="h-4 w-4/5 rounded-lg" tone="subtle" />
            </div>

            <div className="space-y-3">
              <Skeleton className="h-4 w-full rounded-lg" tone="subtle" />
              <Skeleton className="h-4 w-5/6 rounded-lg" tone="subtle" />
              <Skeleton className="h-4 w-11/12 rounded-lg" tone="subtle" />
              <Skeleton className="h-4 w-2/3 rounded-lg" tone="subtle" />
            </div>

            <div className="space-y-3">
              <Skeleton className="h-4 w-11/12 rounded-lg" tone="subtle" />
              <Skeleton className="h-4 w-full rounded-lg" tone="subtle" />
              <Skeleton className="h-4 w-3/4 rounded-lg" tone="subtle" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Dashboard main content skeleton rendered inside the sticky header shell.
 */
export function DashboardContentSkeleton() {
  return (
    <main
      role="status"
      aria-busy="true"
      aria-label="Loading workspaces"
      className="mx-auto w-full max-w-2xl flex-1 px-4 py-12 sm:px-6"
    >
      <span className="sr-only">Loading workspaces…</span>
      <Skeleton className="h-8 w-48 rounded-lg" />
      <Skeleton className="mt-2 h-4 w-72 max-w-full rounded-md" tone="subtle" />

      <div className="mt-8 space-y-2">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="flex items-center justify-between rounded-lg px-4 py-3"
            style={{
              border: '1px solid var(--border-weak)',
              backgroundColor: 'var(--bg-primary)',
            }}
          >
            <div className="flex min-w-0 items-center gap-3">
              <Skeleton className="h-9 w-9 shrink-0 rounded-md" tone="subtle" />
              <div className="space-y-1.5">
                <Skeleton className="h-4 w-36 rounded" />
                <Skeleton className="h-3 w-24 rounded" tone="subtle" />
              </div>
            </div>
            <Skeleton className="h-4 w-4 shrink-0 rounded" tone="subtle" />
          </div>
        ))}
      </div>

      <Skeleton className="mt-6 h-8 w-36 rounded-md" tone="subtle" />
    </main>
  );
}

/**
 * Full-page dashboard skeleton for `app/(app)/dashboard/loading.tsx`.
 */
export function DashboardSkeleton() {
  return (
    <div className="flex min-h-screen flex-col">
      <header
        className="sticky top-0 z-30 w-full border-b"
        style={{
          backgroundColor: 'var(--bg-primary)',
          borderColor: 'var(--border-weak)',
        }}
      >
        <div className="flex h-16 w-full items-center justify-between px-4 sm:px-6">
          <span
            className="text-lg font-semibold tracking-tight"
            style={{ color: 'var(--text-primary)' }}
          >
            NoGaps
          </span>
          <Skeleton className="h-8 w-8 rounded-full" tone="subtle" />
        </div>
      </header>
      <DashboardContentSkeleton />
    </div>
  );
}

/**
 * Search results list skeleton used while a search query is in flight.
 */
export function SearchResultsSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading search results">
      <span className="sr-only">Loading search results…</span>
      <Skeleton className="mb-5 h-4 w-48 rounded" tone="subtle" />
      <ul className="divide-y divide-[var(--border-weak)] border-b border-t border-[var(--border-weak)]">
        {[0, 1, 2, 3].map((i) => (
          <li key={i} className="py-4">
            <div className="flex items-start gap-3">
              <Skeleton
                className="mt-0.5 h-4 w-4 shrink-0 rounded"
                tone="subtle"
              />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex items-center justify-between gap-4">
                  <Skeleton className="h-5 w-2/5 rounded" />
                  <Skeleton
                    className="h-3.5 w-20 shrink-0 rounded"
                    tone="subtle"
                  />
                </div>
                <Skeleton className="h-3.5 w-full rounded" tone="subtle" />
                <Skeleton className="h-3.5 w-4/5 rounded" tone="subtle" />
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Full search route skeleton preserving the back link, search bar, and results list.
 */
export function SearchSkeleton() {
  return (
    <div className="mx-auto w-full min-w-0 max-w-3xl px-4 py-6 sm:px-8 sm:py-8">
      <Skeleton className="mb-6 h-4 w-32 rounded" tone="subtle" />
      <div className="mb-6 flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <Skeleton className="h-9 flex-1 rounded-lg" tone="subtle" />
        <Skeleton className="h-9 w-full rounded-lg sm:w-36" tone="subtle" />
        <Skeleton className="h-9 w-full rounded-lg sm:w-20" />
      </div>
      <SearchResultsSkeleton />
    </div>
  );
}

/**
 * Settings list/card rows skeleton for settings subpages while queries load.
 */
export function SettingsRowsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading settings"
      className="mt-6 space-y-3"
    >
      <span className="sr-only">Loading settings…</span>
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="rounded-lg border border-[var(--border-weak)] bg-[var(--bg-primary)] p-4"
        >
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-4 w-44 rounded" />
              <Skeleton
                className="h-3.5 w-64 max-w-full rounded"
                tone="subtle"
              />
            </div>
            <Skeleton className="h-8 w-20 shrink-0 rounded-md" tone="subtle" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Settings content column skeleton for `settings/loading.tsx` (rendered inside
 * `WorkspaceSettingsLayout` alongside the persistent breadcrumb and 200px rail).
 */
export function SettingsContentSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading settings">
      <span className="sr-only">Loading settings…</span>
      <Skeleton className="h-8 w-40 rounded-lg" />
      <Skeleton className="mt-2 h-4 w-72 max-w-full rounded" tone="subtle" />
      <SettingsRowsSkeleton rows={2} />
    </div>
  );
}

/**
 * Sidebar space tree skeleton rows shown while `space.list` loads.
 */
export function SidebarSpacesSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading spaces"
      className="space-y-4 py-1"
    >
      <span className="sr-only">Loading spaces…</span>
      {[
        ['w-3/4', 'w-2/3', 'w-4/5'],
        ['w-2/3', 'w-3/4'],
      ].map((widths, groupIdx) => (
        <div key={groupIdx} className="space-y-1.5">
          <div className="flex items-center gap-2 px-1.5 py-1">
            <Skeleton className="h-2.5 w-2.5 shrink-0 rounded-full" />
            <Skeleton className="h-3.5 w-24 rounded" />
          </div>
          <div className="space-y-1 pl-4 pr-1">
            {widths.map((w, rowIdx) => (
              <div key={rowIdx} className="flex items-center gap-2 py-1">
                <Skeleton className={`h-3.5 ${w} rounded`} />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
