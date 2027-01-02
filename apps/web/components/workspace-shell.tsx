'use client';

import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import * as Dialog from '@radix-ui/react-dialog';
import { Menu, X } from 'lucide-react';
import { Sidebar } from '@/components/sidebar';
import {
  MOBILE_NAV_DRAWER_ID,
  openMobileNav,
  closeMobileNav,
  consumeMobileNavTrigger,
  subscribeMobileNav,
  hasDocumentMobileHeader,
  bindMobileNavDesktopClose,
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
  initialSidebarCollapsed = false,
  children,
}: {
  workspaceSlug: string;
  workspace: SidebarWorkspaceSummary;
  initialSidebarCollapsed?: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const showFallbackMobileHeader = !hasDocumentMobileHeader(
    pathname,
    workspaceSlug
  );
  const mobileOpenRef = useRef(false);
  const prevPathnameRef = useRef(pathname);
  const suppressCloseFocusRestoreRef = useRef(false);

  useEffect(() => {
    const unsubNav = subscribeMobileNav((open) => {
      mobileOpenRef.current = open;
      if (open) {
        suppressCloseFocusRestoreRef.current = false;
      }
      setMobileOpen(open);
    });
    const unsubDesktopClose = bindMobileNavDesktopClose(() => {
      suppressCloseFocusRestoreRef.current = true;
    });
    return () => {
      unsubNav();
      unsubDesktopClose();
    };
  }, []);

  // Auto-close mobile drawer on route change without restoring focus to the old trigger
  useEffect(() => {
    if (prevPathnameRef.current !== pathname) {
      prevPathnameRef.current = pathname;
      if (mobileOpenRef.current) {
        suppressCloseFocusRestoreRef.current = true;
        closeMobileNav();
      }
    }
  }, [pathname]);

  return (
    <WorkspaceProvider value={workspace}>
      <div className="flex h-screen min-w-0 overflow-hidden">
        {/* Desktop sidebar (>=768px) */}
        <div className="hidden md:flex h-full shrink-0">
          <Sidebar
            initialWorkspace={workspace}
            initialCollapsed={initialSidebarCollapsed}
          />
        </div>

        {/* Mobile slide-over drawer (<768px) */}
        <Dialog.Root
          open={mobileOpen}
          onOpenChange={(open) => {
            if (open) {
              openMobileNav();
            } else {
              closeMobileNav();
            }
          }}
        >
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-30 bg-black/40 md:hidden" />
            <Dialog.Content
              id={MOBILE_NAV_DRAWER_ID}
              className="fixed inset-y-0 left-0 z-40 flex w-[260px] max-w-[85vw] md:hidden"
              style={{ background: 'var(--bg-secondary)' }}
              onCloseAutoFocus={(event) => {
                const trigger = consumeMobileNavTrigger();
                if (suppressCloseFocusRestoreRef.current) {
                  suppressCloseFocusRestoreRef.current = false;
                  event.preventDefault();
                  return;
                }
                if (trigger && trigger.isConnected) {
                  event.preventDefault();
                  trigger.focus();
                }
              }}
            >
              <Dialog.Title className="sr-only">
                Workspace navigation
              </Dialog.Title>
              <Dialog.Description className="sr-only">
                Browse workspace spaces and pages
              </Dialog.Description>
              <Sidebar
                initialWorkspace={workspace}
                forceExpanded
                renderSearchDialog={false}
              />
              <Dialog.Close asChild>
                <button
                  type="button"
                  aria-label="Close navigation"
                  className="absolute right-2 top-3 flex h-7 w-7 items-center justify-center rounded-md"
                  style={{
                    color: 'var(--text-tertiary)',
                    background: 'transparent',
                  }}
                >
                  <X className="h-4 w-4" />
                </button>
              </Dialog.Close>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>

        {/* Main content column */}
        <div className="flex flex-1 min-w-0 flex-col overflow-hidden bg-[var(--bg-primary)]">
          {showFallbackMobileHeader && (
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
                aria-expanded={mobileOpen}
                aria-controls={MOBILE_NAV_DRAWER_ID}
                onClick={(e) => openMobileNav(e.currentTarget)}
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
