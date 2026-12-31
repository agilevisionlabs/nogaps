export type PendingSaveFlusher = () => Promise<void>;

const activeFlushers = new Set<PendingSaveFlusher>();

export function registerPendingSaveFlusher(
  flusher: PendingSaveFlusher
): () => void {
  activeFlushers.add(flusher);
  return () => {
    activeFlushers.delete(flusher);
  };
}

export async function flushPendingPageSaves(): Promise<void> {
  if (activeFlushers.size === 0) return;
  const snapshot = [...activeFlushers];
  await Promise.allSettled(snapshot.map((fn) => fn()));
}
