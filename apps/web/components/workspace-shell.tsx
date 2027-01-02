'use client';

import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useState,
} from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { Menu, X } from 'lucide-react';
import { Sidebar } from '@/components/sidebar';
import {
  openMobileNav,
  closeMobileNav,
  subscribeMobileNav,
  subscribeCustomMobileHeader,
} from '@/lib/mobile-nav';
import type { SidebarWorkspaceSummary } from '@/server/sidebar-bootstrap';

const WorkspaceContext = createContext<SidebarWorkspaceSummary | null>(null);

export function WorkspaceProvider({
  value,
  children,
}: {
  value: SidebarWorkspaceSummary;
  children: React.ReactNode;
}) {
  return createElement(WorkspaceContext.Provider, { value }, children);
}

export function useWorkspace(): SidebarWorkspaceSummary {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used within WorkspaceShell');
  }
  return ctx;
}

export function WorkspaceShell({
  workspaceSlug,
  workspace,
  children,
}: {
  workspaceSlug: string;
  workspace: SidebarWorkspaceSummary;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [hasCustomMobileHeader, setHasCustomMobileHeader] = useState(false);

  useEffect(() => {
    const unsubNav = subscribeMobileNav(setMobileOpen);
    const unsubHeader = subscribeCustomMobileHeader(setHasCustomMobileHeader);
    return () => {
      unsubNav();
      unsubHeader();
    };
  }, []);

  // Auto-close mobile drawer on route change
  useEffect(() => {
    closeMobileNav();
  }, [pathname]);

  // Close mobile drawer on Escape
  useEffect(() => {
    if (!mobileOpen) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        closeMobileNav();
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [mobileOpen]);

  return (
    <WorkspaceProvider value={workspace}>
      <div className="flex h-screen min-w-0 overflow-hidden">
        {/* Desktop sidebar (>=768px) */}
        <div className="hidden md:flex h-full shrink-0">
          <Sidebar initialWorkspace={workspace} />
        </div>

        {/* Mobile slide-over drawer (<768px) */}
        {mobileOpen && (
          <>
            <div
              className="fixed inset-0 z-30 bg-black/40 md:hidden"
              aria-hidden="true"
              onClick={closeMobileNav}
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Workspace navigation"
              className="fixed inset-y-0 left-0 z-40 flex w-[260px] max-w-[85vw] md:hidden"
              style={{ background: 'var(--bg-secondary)' }}
            >
              <Sidebar
                initialWorkspace={workspace}
                forceExpanded
                renderSearchDialog={false}
              />
              <button
                type="button"
                onClick={closeMobileNav}
                aria-label="Close navigation"
                className="absolute right-2 top-3 flex h-7 w-7 items-center justify-center rounded-md"
                style={{
                  color: 'var(--text-tertiary)',
                  background: 'transparent',
                }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </>
        )}

        {/* Main content column */}
        <div className="flex flex-1 min-w-0 flex-col overflow-hidden bg-[var(--bg-primary)]">
          {!hasCustomMobileHeader && (
            <header
              className="flex h-11 shrink-0 items-center gap-2.5 px-3 md:hidden"
              style={{
                borderBottom: '0.5px solid var(--border-weak)',
                background: 'var(--bg-primary)',
              }}
            >
              <button
                type="button"
                aria-label="Open navigation"
                onClick={openMobileNav}
                className="flex h-8 w-8 items-center justify-center rounded-md"
                style={{
                  color: 'var(--text-secondary)',
                  background: 'transparent',
                }}
              >
                <Menu className="h-4 w-4" />
              </button>
              <Link
                href={`/${workspaceSlug}`}
                className="flex min-w-0 items-center gap-2 text-sm font-medium"
                style={{ color: 'var(--text-primary)' }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/logo-icon.svg"
                  alt=""
                  style={{ width: 20, height: 20, flexShrink: 0 }}
                />
                <span className="truncate">
                  {workspace?.name ?? workspaceSlug}
                </span>
              </Link>
            </header>
          )}
          <main className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden">
            {children}
          </main>
        </div>
      </div>
    </WorkspaceProvider>
  );
}
