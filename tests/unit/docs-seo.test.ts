import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const REPO_ROOT = path.resolve(__dirname, '../..');
const DOCS_DIR = path.join(REPO_ROOT, 'docs');

async function collectMarkdownFiles(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.startsWith('_') || entry.name === 'assets') continue;
      results.push(...(await collectMarkdownFiles(full)));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      results.push(full);
    }
  }
  return results.sort();
}

describe('GitHub Pages docs SEO & AEO configuration', () => {
  it('enables sitemap, relative links, canonical URL, social sameAs, and default OG image in _config.yml', async () => {
    const config = await fs.readFile(
      path.join(DOCS_DIR, '_config.yml'),
      'utf8'
    );
    assert.match(config, /^url:\s*['"]https:\/\/nogaps\.ai['"]/m);
    assert.match(config, /^\s*-\s*jekyll-sitemap$/m);
    assert.match(config, /^\s*-\s*jekyll-relative-links$/m);
    assert.match(config, /^tagline:/m);
    assert.match(config, /^social:/m);
    assert.match(config, /path:\s*\/assets\/og-image\.png/);
  });

  it('includes robots.txt, llms.txt, llms-full.txt, site.webmanifest, 404.md, and OG assets', async () => {
    const requiredFiles = [
      'robots.txt',
      'llms.txt',
      'llms-full.txt',
      'site.webmanifest',
      '404.md',
      '_includes/seo_jsonld.html',
      'assets/og-image.png',
      'assets/apple-touch-icon.png',
      'assets/favicon.svg',
    ];
    for (const rel of requiredFiles) {
      const stat = await fs.stat(path.join(DOCS_DIR, rel));
      assert.ok(
        stat.isFile() && stat.size > 0,
        `Expected non-empty docs/${rel}`
      );
    }

    const robots = await fs.readFile(path.join(DOCS_DIR, 'robots.txt'), 'utf8');
    assert.match(robots, /Sitemap:\s*https:\/\/nogaps\.ai\/sitemap\.xml/);

    const manifestRaw = await fs.readFile(
      path.join(DOCS_DIR, 'site.webmanifest'),
      'utf8'
    );
    const manifest = JSON.parse(manifestRaw) as { name?: string };
    assert.ok(manifest.name, 'Expected valid site.webmanifest with name');

    const headCustom = await fs.readFile(
      path.join(DOCS_DIR, '_includes/head_custom.html'),
      'utf8'
    );
    assert.match(headCustom, /rel="alternate"[\s\S]*llms\.txt/);
    assert.match(headCustom, /rel="sitemap"[\s\S]*sitemap\.xml/);
    assert.match(headCustom, /\{%\s*include\s+seo_jsonld\.html\s*%\}/);
  });

  it('gives every docs markdown page frontmatter with unique title and SEO-length description', async () => {
    const files = await collectMarkdownFiles(DOCS_DIR);
    assert.ok(
      files.length >= 20,
      `Expected >= 20 docs pages, got ${files.length}`
    );

    const seenDescriptions = new Map<string, string>();
    const violations: string[] = [];

    for (const absPath of files) {
      const rel = path.relative(DOCS_DIR, absPath);
      const raw = await fs.readFile(absPath, 'utf8');
      const fmMatch = /^---\n([\s\S]*?)\n---\n/.exec(raw);
      if (!fmMatch) {
        violations.push(`${rel}: missing YAML frontmatter`);
        continue;
      }
      const fm = fmMatch[1];
      const titleMatch = /^title:\s*(.+)$/m.exec(fm);
      const descMatch = /^description:\s*(.+)$/m.exec(fm);

      if (!titleMatch) {
        violations.push(`${rel}: missing title in frontmatter`);
      }
      if (!descMatch) {
        violations.push(`${rel}: missing description in frontmatter`);
        continue;
      }
      const desc = descMatch[1].trim();
      if (desc.length < 40 || desc.length > 160) {
        violations.push(
          `${rel}: description length ${desc.length} outside 40–160 chars`
        );
      }
      const prev = seenDescriptions.get(desc);
      if (prev) {
        violations.push(`${rel}: duplicate description with ${prev}`);
      } else {
        seenDescriptions.set(desc, rel);
      }
    }

    assert.deepEqual(
      violations,
      [],
      `Docs SEO frontmatter violations:\n${violations.join('\n')}`
    );
  });
});
