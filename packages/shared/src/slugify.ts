export const SLUG_PATTERN = /^[a-z0-9-]+$/;
export const MAX_SLUG_LENGTH = 50;
export const INVALID_SPACE_SLUG_ERROR =
  'Space name must include at least one letter or number.';

function trimHyphens(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) === 45) {
    start++;
  }
  while (end > start && value.charCodeAt(end - 1) === 45) {
    end--;
  }
  return value.slice(start, end);
}

export function slugify(text: string): string {
  const normalized = text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-');
  return trimHyphens(normalized);
}

export function toValidSlug(text: string): string {
  const candidate = trimHyphens(slugify(text).slice(0, MAX_SLUG_LENGTH));
  return SLUG_PATTERN.test(candidate) ? candidate : '';
}

export function resolveSpaceSlug(name: string): {
  slug: string;
  error: string | null;
} {
  const trimmed = name.trim();
  if (!trimmed) {
    return { slug: '', error: null };
  }
  const slug = toValidSlug(trimmed);
  if (!slug) {
    return { slug: '', error: INVALID_SPACE_SLUG_ERROR };
  }
  return { slug, error: null };
}
