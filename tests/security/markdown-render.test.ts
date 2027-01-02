import './_env';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  estimateReadingTimeMinutes,
  renderMarkdown,
  renderMarkdownDocument,
  slugifyHeading,
} from '../../packages/markdown/src/index';
import { renderMarkdownWithAttachmentShareToken } from '@/server/published-page';
import { verifyAttachmentShareToken } from '@/server/attachment-share-token';

function extractShareTokens(html: string): string[] {
  const tokens: string[] = [];
  const re = /shareToken=([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    tokens.push(match[1]);
  }
  return tokens;
}

describe('Markdown frozen processor & single-pass attachment rendering', () => {
  it('renderMarkdown preserves image presentation, URL rewriting, and XSS sanitization', async () => {
    const markdown = [
      '# Hello',
      '',
      '![Diagram](https://cdn.example.com/a.png "nogaps:size=large;align=center|System Diagram")',
      '',
      '[Docs](https://example.com/docs)',
      '[Evil](javascript:alert(1))',
      '<script>alert(1)</script>',
    ].join('\n');

    const seen: Array<{ rawUrl: string; kind: 'image' | 'link' }> = [];
    const html = await renderMarkdown(markdown, {
      rewriteUrl: (rawUrl, kind) => {
        seen.push({ rawUrl, kind });
        return kind === 'image' ? `${rawUrl}?v=2` : rawUrl;
      },
    });

    assert.deepEqual(seen, [
      { rawUrl: 'https://cdn.example.com/a.png', kind: 'image' },
      { rawUrl: 'https://example.com/docs', kind: 'link' },
      { rawUrl: 'javascript:alert(1)', kind: 'link' },
    ]);
    assert.match(html, /src="https:\/\/cdn\.example\.com\/a\.png\?v=2"/);
    assert.match(
      html,
      /class="nogaps-image nogaps-image--size-large nogaps-image--align-center"/
    );
    assert.match(html, /title="System Diagram"/);
    assert.match(html, /href="https:\/\/example\.com\/docs"/);
    assert.equal(html.includes('javascript:'), false);
    assert.equal(html.includes('<script>'), false);
  });

  it('renderMarkdown isolates per-request VFile data across concurrent calls', async () => {
    const calls = Array.from({ length: 8 }, (_, idx) => {
      const md = `![img-${idx}](/img/${idx}.png) [link-${idx}](/doc/${idx})`;
      return renderMarkdown(md, {
        prepareUrlRewriter: async (urls) => {
          assert.equal(urls.length, 2);
          await new Promise((resolve) => setTimeout(resolve, (8 - idx) * 5));
          return (rawUrl, kind) => `${rawUrl}?req=${idx}&kind=${kind}`;
        },
      });
    });

    const results = await Promise.all(calls);
    for (let idx = 0; idx < results.length; idx++) {
      assert.match(
        results[idx],
        new RegExp(`src="/img/${idx}\\.png\\?req=${idx}&#x26;kind=image"`)
      );
      assert.match(
        results[idx],
        new RegExp(`href="/doc/${idx}\\?req=${idx}&#x26;kind=link"`)
      );
    }
  });

  it('renderMarkdownWithAttachmentShareToken returns identical HTML and skips token signing when no attachments exist', async () => {
    const markdown = [
      '# Plain Page',
      '',
      'Visit [Example](https://example.com/path?a=1) or jump to [Section](#section).',
      '',
      '![Logo](https://cdn.example.com/logo.png "nogaps:size=small;align=left|Logo")',
    ].join('\n');

    const [expectedHtml, actualHtml] = await Promise.all([
      renderMarkdown(markdown),
      renderMarkdownWithAttachmentShareToken({
        markdown,
        workspaceId: 'ws-1',
        pageId: 'page-1',
        pageFilePath: 'docs/guide.md',
        shareLinkId: 'share-1',
      }),
    ]);

    assert.equal(actualHtml, expectedHtml);
    assert.equal(actualHtml.includes('shareToken='), false);
    assert.match(actualHtml, /href="https:\/\/example\.com\/path\?a=1"/);
    assert.match(actualHtml, /src="https:\/\/cdn\.example\.com\/logo\.png"/);
  });

  it('renderMarkdownWithAttachmentShareToken rewrites UUID attachments with a single scoped share token', async () => {
    const uuid1 = '11111111-2222-4333-8444-555555555555';
    const uuid2 = 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE';
    const markdown = [
      `![Shot](/api/attachments/${uuid1})`,
      `[Download](/api/attachments/${uuid2}?download=1)`,
    ].join('\n\n');

    const html = await renderMarkdownWithAttachmentShareToken({
      markdown,
      workspaceId: 'ws-uuid',
      pageId: 'page-uuid',
      pageFilePath: 'docs/uuid.md',
      shareLinkId: 'share-uuid',
    });

    const tokens = extractShareTokens(html);
    assert.equal(tokens.length, 2);
    assert.equal(tokens[0], tokens[1]);

    const verified = await verifyAttachmentShareToken(tokens[0]);
    assert.ok(verified);
    assert.equal(verified.workspaceId, 'ws-uuid');
    assert.equal(verified.pageId, 'page-uuid');
    assert.equal(verified.shareLinkId, 'share-uuid');
    assert.deepEqual(verified.allowedAttachmentIds, [
      uuid1.toLowerCase(),
      uuid2.toLowerCase(),
    ]);
    assert.deepEqual(verified.allowedPaths, []);
    assert.match(html, new RegExp(`/api/attachments/${uuid1}\\?shareToken=`));
    assert.match(
      html,
      new RegExp(`/api/attachments/${uuid2}\\?download=1&#x26;shareToken=`)
    );
  });

  it('renderMarkdownWithAttachmentShareToken rewrites relative path attachments and leaves empty root-relative refs unchanged', async () => {
    const markdown = [
      '![Diagram](./.attachments/page-rel/diagram.png "nogaps:size=medium;align=center|Arch")',
      '[Spec](../shared/spec.pdf)',
      '[Root](../../)',
    ].join('\n\n');

    const html = await renderMarkdownWithAttachmentShareToken({
      markdown,
      workspaceId: 'ws-rel',
      pageId: 'page-rel',
      pageFilePath: 'spaces/eng/guide.md',
      shareLinkId: 'share-rel',
    });

    const tokens = extractShareTokens(html);
    assert.equal(tokens.length, 2);
    assert.equal(tokens[0], tokens[1]);

    const verified = await verifyAttachmentShareToken(tokens[0]);
    assert.ok(verified);
    assert.deepEqual(verified.allowedAttachmentIds, []);
    assert.deepEqual(verified.allowedPaths, [
      'spaces/eng/.attachments/page-rel/diagram.png',
      'spaces/shared/spec.pdf',
    ]);
    assert.match(
      html,
      /src="\/api\/attachments\/by-path\?workspaceId=ws-rel&#x26;path=spaces%2Feng%2F\.attachments%2Fpage-rel%2Fdiagram\.png&#x26;shareToken=/
    );
    assert.match(
      html,
      /href="\/api\/attachments\/by-path\?workspaceId=ws-rel&#x26;path=spaces%2Fshared%2Fspec\.pdf&#x26;shareToken=/
    );
    assert.match(html, /href="\.\.\/\.\.\/"/);
  });

  it('renderMarkdownWithAttachmentShareToken handles mixed links, sanitization, and concurrent requests', async () => {
    const uuidA = '12345678-1234-4123-8123-1234567890ab';
    const uuidB = '87654321-4321-4321-8321-ba0987654321';

    const mdA = [
      `![A](/api/attachments/${uuidA})`,
      '[RelA](./assets/a.png)',
      '[Ext](https://example.com/a)',
      '[XSS](javascript:alert(1))',
    ].join('\n\n');

    const mdB = [
      `![B](/api/attachments/${uuidB})`,
      '[RelB](./assets/b.png)',
      '[Ext](https://example.com/b)',
    ].join('\n\n');

    const [htmlA, htmlB] = await Promise.all([
      renderMarkdownWithAttachmentShareToken({
        markdown: mdA,
        workspaceId: 'ws-a',
        pageId: 'page-a',
        pageFilePath: 'space-a/doc.md',
        shareLinkId: 'share-a',
      }),
      renderMarkdownWithAttachmentShareToken({
        markdown: mdB,
        workspaceId: 'ws-b',
        pageId: 'page-b',
        pageFilePath: 'space-b/doc.md',
        shareLinkId: 'share-b',
      }),
    ]);

    const tokensA = extractShareTokens(htmlA);
    const tokensB = extractShareTokens(htmlB);
    assert.equal(tokensA.length, 2);
    assert.equal(tokensB.length, 2);
    assert.equal(tokensA[0], tokensA[1]);
    assert.equal(tokensB[0], tokensB[1]);
    assert.notEqual(tokensA[0], tokensB[0]);

    const verifiedA = await verifyAttachmentShareToken(tokensA[0]);
    const verifiedB = await verifyAttachmentShareToken(tokensB[0]);
    assert.deepEqual(verifiedA?.allowedAttachmentIds, [uuidA]);
    assert.deepEqual(verifiedA?.allowedPaths, ['space-a/assets/a.png']);
    assert.deepEqual(verifiedB?.allowedAttachmentIds, [uuidB]);
    assert.deepEqual(verifiedB?.allowedPaths, ['space-b/assets/b.png']);

    assert.match(htmlA, /href="https:\/\/example\.com\/a"/);
    assert.equal(htmlA.includes('javascript:'), false);
    assert.match(htmlB, /href="https:\/\/example\.com\/b"/);
  });

  it('renderMarkdownDocument generates deterministic heading IDs, extracts h2/h3 outline, and preserves hljs classes through sanitization', async () => {
    const markdown = [
      '# Document Title',
      '',
      '## Issuing Access Tokens',
      '',
      '### Token Payload',
      '',
      '```typescript',
      'const TOKEN_ENDPOINT = "https://api.acme.dev/v2/oauth/token";',
      'export function issueToken(id: string) { return id; }',
      '```',
      '',
      '## Issuing Access Tokens',
      '',
      '## location',
      '',
      '#### Deep Subheading',
      '',
      '<span class="evil-class hljs-fake" onclick="alert(1)">raw</span>',
    ].join('\n');

    const rendered = await renderMarkdownDocument(markdown);

    assert.deepEqual(rendered.headings, [
      { id: 'issuing-access-tokens', text: 'Issuing Access Tokens', level: 2 },
      { id: 'token-payload', text: 'Token Payload', level: 3 },
      {
        id: 'issuing-access-tokens-1',
        text: 'Issuing Access Tokens',
        level: 2,
      },
      { id: 'section-location', text: 'location', level: 2 },
    ]);

    assert.match(rendered.html, /<h2 id="issuing-access-tokens">/);
    assert.match(rendered.html, /<h3 id="token-payload">/);
    assert.match(rendered.html, /<h2 id="issuing-access-tokens-1">/);
    assert.match(rendered.html, /<h2 id="section-location">/);
    assert.match(rendered.html, /<h4 id="deep-subheading">/);

    // Code block retains language-* and hljs-* classes after rehypeSanitize
    assert.match(rendered.html, /<code class="hljs language-typescript">/);
    assert.match(rendered.html, /<span class="hljs-keyword">/);
    assert.match(rendered.html, /<span class="hljs-string">/);

    // Raw HTML and unsafe attributes/classes are still stripped
    assert.equal(rendered.html.includes('evil-class'), false);
    assert.equal(rendered.html.includes('onclick'), false);
    assert.equal(rendered.readingTimeMinutes, 1);
  });

  it('slugifyHeading and estimateReadingTimeMinutes handle edge cases deterministically', () => {
    assert.equal(
      slugifyHeading('API Authentication & Token Rotation'),
      'api-authentication-token-rotation'
    );
    assert.equal(slugifyHeading('location'), 'section-location');
    assert.equal(slugifyHeading('   ---   '), 'section');

    assert.equal(estimateReadingTimeMinutes(''), 1);
    const longBody = Array.from({ length: 450 }, () => 'word').join(' ');
    assert.equal(estimateReadingTimeMinutes(longBody), 3);
  });
});
