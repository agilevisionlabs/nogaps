'use client';

import { useState } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronDown, LogOut } from 'lucide-react';
import { signOut } from 'next-auth/react';
import {
  useCurrentUser,
  type CurrentUser,
} from '@/components/current-user-context';

export function getUserInitials(
  name?: string | null,
  email?: string | null
): string {
  const trimmedName = name?.trim();
  if (trimmedName) {
    const parts = trimmedName.split(/\s+/);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    return trimmedName.slice(0, 2).toUpperCase();
  }
  const trimmedEmail = email?.trim();
  if (trimmedEmail) {
    const local = trimmedEmail.split('@')[0] || trimmedEmail;
    return local.slice(0, 2).toUpperCase();
  }
  return '?';
}

export function AccountMenu({
  user,
  variant = 'topbar',
}: {
  user?: CurrentUser | null;
  variant?: 'sidebar' | 'topbar';
}) {
  const contextUser = useCurrentUser();
  const resolvedUser = user ?? contextUser;
  const [open, setOpen] = useState(false);

  const initials = getUserInitials(resolvedUser?.name, resolvedUser?.email);
  const displayName = resolvedUser?.name || resolvedUser?.email || 'Account';
  const isSidebar = variant === 'sidebar';

  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen}>
      <DropdownMenu.Trigger asChild>
        {isSidebar ? (
          <button
            type="button"
            aria-label="Account menu"
            aria-expanded={open}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-[var(--bg-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent-text)]"
            style={{
              background: open ? 'var(--bg-primary)' : 'transparent',
              border: 'none',
              cursor: 'pointer',
            }}
          >
            <span
              aria-hidden="true"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-medium"
              style={{
                background: 'var(--bg-tertiary)',
                color: 'var(--text-primary)',
              }}
            >
              {initials}
            </span>
            <span className="min-w-0 flex-1">
              <span
                className="block truncate text-xs font-medium"
                style={{ color: 'var(--text-primary)' }}
                title={resolvedUser?.email ?? undefined}
              >
                {displayName}
              </span>
              {resolvedUser?.name && resolvedUser?.email && (
                <span
                  className="block truncate text-[11px]"
                  style={{ color: 'var(--text-tertiary)' }}
                  title={resolvedUser.email}
                >
                  {resolvedUser.email}
                </span>
              )}
            </span>
          </button>
        ) : (
          <button
            type="button"
            aria-label="Account menu"
            aria-expanded={open}
            className="flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-secondary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent-text)]"
            style={{
              background: open ? 'var(--bg-secondary)' : 'transparent',
              border: 'none',
              cursor: 'pointer',
            }}
          >
            <span
              aria-hidden="true"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold"
              style={{
                background: 'var(--purple-bg)',
                color: 'var(--purple-text)',
              }}
            >
              {initials}
            </span>
            <span
              className="max-w-[140px] truncate text-sm font-medium sm:max-w-[200px]"
              style={{ color: 'var(--text-primary)' }}
              title={resolvedUser?.email ?? undefined}
            >
              {displayName}
            </span>
            <ChevronDown
              aria-hidden="true"
              className="h-4 w-4 shrink-0"
              style={{ color: 'var(--text-secondary)' }}
            />
          </button>
        )}
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side={isSidebar ? 'top' : 'bottom'}
          align={isSidebar ? 'start' : 'end'}
          sideOffset={8}
          className={
            isSidebar
              ? 'z-50 min-w-[200px] rounded-lg border p-1.5 shadow-md'
              : 'z-50 w-60 rounded-xl border py-1.5 shadow-md'
          }
          style={{
            background: 'var(--bg-primary)',
            borderColor: 'var(--border-mid)',
          }}
        >
          {(resolvedUser?.email || resolvedUser?.name) && (
            <>
              {isSidebar ? (
                <div
                  className="truncate px-2.5 py-1.5 text-xs"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Signed in as{' '}
                  <span
                    className="font-medium"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {resolvedUser.email || resolvedUser.name}
                  </span>
                </div>
              ) : (
                <div className="px-3.5 py-2">
                  <p
                    className="text-xs"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Signed in as
                  </p>
                  <p
                    className="truncate text-sm font-medium"
                    style={{ color: 'var(--text-primary)' }}
                    title={resolvedUser.email || resolvedUser.name || undefined}
                  >
                    {resolvedUser.email || resolvedUser.name}
                  </p>
                </div>
              )}
              <DropdownMenu.Separator
                className="my-1"
                style={{
                  height: 1,
                  background: 'var(--border-weak)',
                }}
              />
            </>
          )}
          <DropdownMenu.Item
            onSelect={() => signOut({ callbackUrl: '/login' })}
            className={
              isSidebar
                ? 'flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium outline-none transition-colors data-[highlighted]:bg-[var(--bg-secondary)]'
                : 'mx-1 flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium outline-none transition-colors data-[highlighted]:bg-[var(--bg-secondary)]'
            }
            style={{ color: 'var(--text-primary)' }}
          >
            <LogOut
              className={
                isSidebar ? 'h-3.5 w-3.5 shrink-0' : 'h-4 w-4 shrink-0'
              }
              style={{ color: 'var(--text-secondary)' }}
            />
            <span>Sign out</span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
