export const SLUG_PATTERN = /^[a-z0-9-]+$/;
export const MAX_SLUG_LENGTH = 50;
export const INVALID_SPACE_SLUG_ERROR =
  'Space name must include at least one letter or number.';

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function toValidSlug(text: string): string {
  const candidate = slugify(text).slice(0, MAX_SLUG_LENGTH).replace(/-+$/, '');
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
