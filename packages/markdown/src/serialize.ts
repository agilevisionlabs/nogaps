import matter from 'gray-matter';
import type { PageFrontmatter } from './parse';

export function serializePage(
  frontmatter: PageFrontmatter,
  content: string
): string {
  // Strip undefined values — js-yaml v4+ rejects them
  const clean = Object.fromEntries(
    Object.entries(frontmatter).filter(([, v]) => v !== undefined)
  );
  return matter.stringify(content, clean);
}
