import { test, expect, getEditor, typeIntoEditor } from './fixtures';

/**
 * These tests verify that typing standard markdown shortcuts in the editor
 * converts them into the corresponding rendered DOM. They DO NOT use the
 * slash menu — they type raw markdown to catch the discrepancy between
 * "markdown the user types" and "markdown the editor recognizes".
 */
test.describe('markdown shortcut input rules', () => {
  let pageUrl: string;

  test.beforeEach(async ({ authedPage, createPage }) => {
    const created = await createPage(`md-shortcuts-${Date.now()}`, '');
    pageUrl = created.url;
    await authedPage.goto(pageUrl);
    await getEditor(authedPage);
  });

  test('# space -> H1', async ({ authedPage }) => {
    await typeIntoEditor(authedPage, '# Heading One\n');
    await expect(
      authedPage.locator('.milkdown .ProseMirror h1', {
        hasText: 'Heading One',
      })
    ).toBeVisible();
  });

  test('## space -> H2', async ({ authedPage }) => {
    await typeIntoEditor(authedPage, '## Heading Two\n');
    await expect(
      authedPage.locator('.milkdown .ProseMirror h2', {
        hasText: 'Heading Two',
      })
    ).toBeVisible();
  });

  test('### space -> H3', async ({ authedPage }) => {
    await typeIntoEditor(authedPage, '### Heading Three\n');
    await expect(
      authedPage.locator('.milkdown .ProseMirror h3', {
        hasText: 'Heading Three',
      })
    ).toBeVisible();
  });

  test('**text** -> bold', async ({ authedPage }) => {
    await typeIntoEditor(authedPage, 'this is **bold word** here');
    await expect(
      authedPage.locator('.milkdown .ProseMirror strong', {
        hasText: 'bold word',
      })
    ).toBeVisible();
  });

  test('*text* -> italic', async ({ authedPage }) => {
    await typeIntoEditor(authedPage, 'this is *italic word* here');
    await expect(
      authedPage.locator('.milkdown .ProseMirror em', {
        hasText: 'italic word',
      })
    ).toBeVisible();
  });

  test('`code` -> inline code', async ({ authedPage }) => {
    await typeIntoEditor(authedPage, 'use `inline code` here');
    await expect(
      authedPage.locator('.milkdown .ProseMirror code', {
        hasText: 'inline code',
      })
    ).toBeVisible();
  });

  test('- space -> bullet list', async ({ authedPage }) => {
    await typeIntoEditor(authedPage, '- first\n- second');
    const ul = authedPage.locator('.milkdown .ProseMirror ul').first();
    await expect(ul).toBeVisible();
    await expect(ul.locator('li')).toHaveCount(2);
    await expect(ul.locator('li').nth(0)).toContainText('first');
    await expect(ul.locator('li').nth(1)).toContainText('second');
  });

  test('1. space -> ordered list', async ({ authedPage }) => {
    await typeIntoEditor(authedPage, '1. one\n2. two');
    const ol = authedPage.locator('.milkdown .ProseMirror ol').first();
    await expect(ol).toBeVisible();
    await expect(ol.locator('li')).toHaveCount(2);
    await expect(ol.locator('li').nth(0)).toContainText('one');
    await expect(ol.locator('li').nth(1)).toContainText('two');
  });

  test('> space -> blockquote', async ({ authedPage }) => {
    await typeIntoEditor(authedPage, '> quoted line\n');
    await expect(
      authedPage.locator('.milkdown .ProseMirror blockquote')
    ).toBeVisible();
  });

  test('``` -> code block', async ({ authedPage }) => {
    await typeIntoEditor(authedPage, '```\nconst x = 1;\n');
    await expect(
      authedPage.locator(
        '.milkdown .ProseMirror pre, .milkdown .ProseMirror .code-block'
      )
    ).toBeVisible();
  });

  test('--- on new line -> horizontal rule', async ({ authedPage }) => {
    await typeIntoEditor(authedPage, 'before\n---\nafter');
    await expect(authedPage.locator('.milkdown .ProseMirror hr')).toBeVisible();
  });

  test('[text](url) -> link', async ({ authedPage }) => {
    await typeIntoEditor(
      authedPage,
      'visit [example](https://example.com) now'
    );
    const link = authedPage
      .locator('.milkdown .ProseMirror a', { hasText: 'example' })
      .first();
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', /example\.com/);
  });

  test('~~text~~ -> strikethrough (GFM)', async ({ authedPage }) => {
    await typeIntoEditor(authedPage, 'this is ~~struck~~ word');
    await expect(
      authedPage.locator(
        '.milkdown .ProseMirror del, .milkdown .ProseMirror s',
        { hasText: 'struck' }
      )
    ).toBeVisible();
  });
});
