export function slugify(text: string): string {
  // Order matters: collapsing repeated hyphens first ensures /^-|-$/g strips all leading/trailing hyphens.
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}
