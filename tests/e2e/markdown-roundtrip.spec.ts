import { test, expect, getEditor, typeIntoEditor } from './fixtures';

/**
 * Round-trip tests: type markdown shortcuts in the editor, wait for autosave,
 * then read the markdown back from storage and assert the expected tokens
 * are present in the persisted file. This catches cases where the editor
 * silently drops or mis-serializes markdown.
 *
 * Autosave is debounced (~3s in milkdown-editor.tsx). We wait long enough
 * for the change to land, then explicitly trigger a save by blurring/idling.
 */
test.describe('markdown round-trip (type -> save -> read storage)', () => {
  const cases = [
    { name: 'h2', input: '## Heading Two\n', match: /^## Heading Two/m },
    { name: 'h3', input: '### Heading Three\n', match: /^### Heading Three/m },
    { name: 'bold', input: 'a **bold** b', match: /\*\*bold\*\*/ },
    { name: 'italic', input: 'a *italic* b', match: /(?<!\*)\*italic\*(?!\*)/ },
    { name: 'inline-code', input: 'a `code` b', match: /`code`/ },
    {
      name: 'bullet-list',
      input: '- alpha\n- beta',
      match: /(^|\n)[-*] alpha\n[-*] beta/,
    },
    {
      name: 'ordered-list',
      input: '1. one\n2. two',
      match: /1\.\s+one\n2\.\s+two/,
    },
    { name: 'blockquote', input: '> quoted\n', match: /^>\s+quoted/m },
    {
      name: 'link',
      input: '[ex](https://example.com)',
      match: /\[ex\]\(https:\/\/example\.com\)/,
    },
  ];

  for (const c of cases) {
    test(`${c.name} survives save round-trip`, async ({
      authedPage,
      createPage,
      getPageRaw,
    }) => {
      const created = await createPage(`md-rt-${c.name}-${Date.now()}`, '');
      await authedPage.goto(created.url);
      await getEditor(authedPage);
      await typeIntoEditor(authedPage, c.input);

      // Click outside the editor to nudge blur + wait past the autosave debounce.
      await authedPage.locator('body').click({ position: { x: 5, y: 5 } });
      await authedPage.waitForTimeout(4_000);

      const raw = await getPageRaw(created.id);
      expect(raw, `persisted markdown for ${c.name}:\n${raw}`).toMatch(c.match);
    });
  }
});
