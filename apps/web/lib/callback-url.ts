/**
 * Edge-safe callback URL sanitization helpers to prevent open redirects and
 * header injection across middleware, Server Components, and client code.
 */

export function sanitizeCallbackUrlOrNull(
  raw: string | string[] | null | undefined
): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) {
    return null;
  }
  const cleaned = value.replace(/[\r\n\0]/g, '');
  if (!cleaned.startsWith('/') || cleaned.startsWith('//')) {
    return null;
  }
  return cleaned;
}

export function sanitizeCallbackUrl(
  raw: string | string[] | null | undefined,
  fallback = '/'
): string {
  return sanitizeCallbackUrlOrNull(raw) ?? fallback;
}
