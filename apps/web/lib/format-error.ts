export function formatTrpcError(
  error: { message?: string | null } | null | undefined,
  fallback = 'Something went wrong'
): string {
  const raw = error?.message?.trim();
  if (!raw) return fallback;

  if (raw.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const messages: string[] = [];
        const seen = new Set<string>();
        for (const item of parsed) {
          if (
            item &&
            typeof item === 'object' &&
            'message' in item &&
            typeof (item as { message?: unknown }).message === 'string'
          ) {
            const msg = (item as { message: string }).message.trim();
            if (msg && !seen.has(msg)) {
              seen.add(msg);
              messages.push(msg);
            }
          }
        }
        if (messages.length > 0) {
          return messages.join('; ');
        }
      }
    } catch {
      // Fall through to raw message
    }
  }

  return raw;
}
