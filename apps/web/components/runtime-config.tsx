'use client';

import { createContext, useContext } from 'react';

interface RuntimeConfig {
  collabUrl: string;
}

const RuntimeConfigContext = createContext<RuntimeConfig | null>(null);

export function resolveClientCollabUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/')) {
    if (typeof window === 'undefined') {
      return trimmed;
    }
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}${trimmed}`;
  }
  return trimmed;
}

export function RuntimeConfigProvider({
  collabUrl,
  children,
}: {
  collabUrl: string;
  children: React.ReactNode;
}) {
  return (
    <RuntimeConfigContext.Provider value={{ collabUrl }}>
      {children}
    </RuntimeConfigContext.Provider>
  );
}

export function useCollabUrl(): string {
  const ctx = useContext(RuntimeConfigContext);
  const raw = ctx?.collabUrl || process.env.NEXT_PUBLIC_COLLAB_URL || '';
  return resolveClientCollabUrl(raw);
}
