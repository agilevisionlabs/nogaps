export interface LiveContentSource {
  getLatestContent: () => string;
  subscribe: (listener: () => void) => () => void;
}

export const LIVE_CONTENT_SYNC_DEBOUNCE_MS = 250;

/**
 * Pulls live Markdown from a shared editor source on demand, debouncing dirty
 * notifications so consumers (such as PageHistory) serialize at most once per
 * typing pause without triggering parent re-renders.
 */
export function subscribeLiveContentUpdates(
  source: LiveContentSource,
  onUpdate: (content: string) => void,
  debounceMs = LIVE_CONTENT_SYNC_DEBOUNCE_MS
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const unsubscribe = source.subscribe(() => {
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = null;
      onUpdate(source.getLatestContent());
    }, debounceMs);
  });

  return () => {
    unsubscribe();
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
}
