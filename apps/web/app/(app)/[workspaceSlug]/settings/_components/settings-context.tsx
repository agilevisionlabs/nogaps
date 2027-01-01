'use client';

import { createContext, useContext } from 'react';
import Link from 'next/link';
import type { inferRouterOutputs } from '@trpc/server';
import type { AppRouter } from '@/server/routers/_app';

type WorkspaceBySlug = inferRouterOutputs<AppRouter>['workspace']['getBySlug'];

export interface SettingsWorkspaceContextValue {
  workspace: WorkspaceBySlug;
  workspaceSlug: string;
  isAdmin: boolean;
}

const SettingsWorkspaceContext =
  createContext<SettingsWorkspaceContextValue | null>(null);

export function SettingsWorkspaceProvider({
  value,
  children,
}: {
  value: SettingsWorkspaceContextValue;
  children: React.ReactNode;
}) {
  return (
    <SettingsWorkspaceContext.Provider value={value}>
      {children}
    </SettingsWorkspaceContext.Provider>
  );
}

export function useSettingsWorkspace(): SettingsWorkspaceContextValue {
  const ctx = useContext(SettingsWorkspaceContext);
  if (!ctx) {
    throw new Error(
      'useSettingsWorkspace must be used within WorkspaceSettingsLayout'
    );
  }
  return ctx;
}

export function AdminOnlyNotice({
  workspaceSlug,
  description,
}: {
  workspaceSlug: string;
  description: string;
}) {
  return (
    <div className="rounded-lg border border-[var(--border-weak)] bg-[var(--bg-secondary)] p-6">
      <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
        Access denied
      </h1>
      <p className="mt-2 text-sm text-[var(--text-secondary)]">{description}</p>
      <Link
        href={`/${workspaceSlug}/settings`}
        className="mt-4 inline-block text-sm font-medium text-[var(--text-primary)] underline"
      >
        Back to settings
      </Link>
    </div>
  );
}
