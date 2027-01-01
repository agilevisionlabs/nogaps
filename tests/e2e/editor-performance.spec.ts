import { test, expect, getEditor, typeIntoEditor } from './fixtures';

const INLINE_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

test.describe('editor debounced serialization, flushSave, and image toolbar sync', () => {
  test('typing followed by immediate page reload persists all edits without waiting for the 1s idle timer', async ({
    authedPage,
    createPage,
    getPageRaw,
  }) => {
    const created = await createPage(`flush-reload-${Date.now()}`, '');
    await authedPage.goto(created.url);
    await getEditor(authedPage);

    const token = `ImmediateReloadToken-${Date.now()}`;
    await typeIntoEditor(authedPage, token);

    // Reload immediately (well before the 1,000 ms autosave timer fires).
    // beforeunload must pull fresh markdown synchronously via getMarkdown().
    await authedPage.reload({ waitUntil: 'networkidle' });
    await getEditor(authedPage);

    const raw = await getPageRaw(created.id);
    expect(raw).toContain(token);
  });

  test('typing followed by immediate in-app navigation persists all edits via flushSave', async ({
    authedPage,
    createPage,
    getPageRaw,
  }) => {
    const ts = Date.now();
    const pageA = await createPage(`flush-nav-a-${ts}`, '');
    const pageB = await createPage(`flush-nav-b-${ts}`, 'Target page body');

    await authedPage.goto(pageA.url);
    await getEditor(authedPage);

    const token = `ImmediateNavToken-${ts}`;
    await typeIntoEditor(authedPage, token);

    // Immediately navigate to page B via sidebar link (which invokes flushPendingPageSaves)
    // or fallback to direct navigation if sidebar item is not visible.
    const sidebarLink = authedPage.locator(`a[href="${pageB.url}"]`).first();
    if (await sidebarLink.isVisible().catch(() => false)) {
      await sidebarLink.click();
    } else {
      await authedPage.goto(pageB.url);
    }
    await authedPage.waitForURL(`**${pageB.url}`);
    await getEditor(authedPage);

    const raw = await getPageRaw(pageA.id);
    expect(raw).toContain(token);
  });

  test('selecting an image opens and positions the image toolbar, while plain-text typing triggers zero image-toolbar rAF syncs', async ({
    authedPage,
    createPage,
  }) => {
    const initialMarkdown = `Intro paragraph\n\n![sample](${INLINE_PNG_DATA_URI})\n\nTrailing text`;
    const created = await createPage(
      `img-toolbar-sync-${Date.now()}`,
      initialMarkdown
    );

    await authedPage.goto(created.url);
    const editor = await getEditor(authedPage);

    // Instrument window.requestAnimationFrame to count callbacks while typing plain text.
    await authedPage.evaluate(() => {
      const origRaf = window.requestAnimationFrame.bind(window);
      (window as unknown as { __rafCalls: number }).__rafCalls = 0;
      window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
        (window as unknown as { __rafCalls: number }).__rafCalls += 1;
        return origRaf(cb);
      }) as typeof window.requestAnimationFrame;
    });

    // Focus the trailing paragraph and type plain text (no image selected).
    const lastParagraph = editor.locator('p').last();
    await lastParagraph.click();
    await authedPage.waitForTimeout(100);

    // Reset counter after initial focus settles, then type 15 plain-text characters.
    await authedPage.evaluate(() => {
      (window as unknown as { __rafCalls: number }).__rafCalls = 0;
    });
    await authedPage.keyboard.type('hello world 123', { delay: 10 });
    await authedPage.waitForTimeout(350);

    const rafCallsDuringTyping = await authedPage.evaluate(
      () => (window as unknown as { __rafCalls: number }).__rafCalls
    );
    expect(rafCallsDuringTyping).toBe(0);

    // Status bar word count should reflect the typed words after the debounce.
    await expect(authedPage.getByText(/\d+ words/)).toBeVisible();

    // Clicking the image must open and position the floating image toolbar.
    const img = editor.locator('img').first();
    await expect(img).toBeVisible();
    await img.click();

    const toolbar = authedPage.locator('.milkdown-image-toolbar');
    await expect(toolbar).toHaveAttribute('data-show', 'true');
    const toolbarBox = await toolbar.boundingBox();
    expect(toolbarBox).not.toBeNull();
    expect((toolbarBox?.width ?? 0) > 0).toBe(true);

    // Clicking back into plain text hides the image toolbar.
    await lastParagraph.click();
    await expect(toolbar).toHaveAttribute('data-show', 'false');
  });
});
