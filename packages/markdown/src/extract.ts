// Extract the first heading or first line as a title fallback
export function extractTitle(content: string): string {
  const headingMatch = content.match(/^#\s+(.+)$/m);
  if (headingMatch) return headingMatch[1].trim();
  const firstLine = content.split('\n').find((line) => line.trim().length > 0);
  return firstLine?.trim().slice(0, 200) || 'Untitled';
}

// Extract a plain text excerpt for search results / meta description
export function extractExcerpt(content: string, maxLength = 200): string {
  const withoutFrontmatter = content.replace(/^---[\s\S]*?---\n?/, '');
  const withoutHeadings = withoutFrontmatter.replace(/^#+\s+.+$/gm, '');
  const withoutMarkdown = withoutHeadings
    .replace(/!\[.*?\]\(.*?\)/g, '') // images
    .replace(/\[(.+?)\]\(.*?\)/g, '$1') // links
    .replace(/[*_`~]/g, '') // emphasis
    .replace(/\n+/g, ' ')
    .trim();
  return (
    withoutMarkdown.slice(0, maxLength) +
    (withoutMarkdown.length > maxLength ? '...' : '')
  );
}
