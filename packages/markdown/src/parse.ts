import matter from 'gray-matter';

export interface PageFrontmatter {
  title: string;
  created?: string;
  authors?: string[];
  tags?: string[];
}

export interface ParsedPage {
  frontmatter: PageFrontmatter;
  content: string; // markdown body without frontmatter
}

const disabledJsEngine = () => {
  throw new Error('JavaScript frontmatter is disabled');
};

export function parsePage(raw: string): ParsedPage {
  const { data, content } = matter(raw, {
    engines: {
      js: disabledJsEngine,
      javascript: disabledJsEngine,
    },
  });
  return {
    frontmatter: {
      title: data.title || 'Untitled',
      created: data.created,
      authors: data.authors || [],
      tags: data.tags || [],
    },
    content: content.trim(),
  };
}
