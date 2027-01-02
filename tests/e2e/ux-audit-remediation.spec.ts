import {
  test,
  expect,
  seedTestWorkspace,
  loginAs,
  trpcQuery,
  trpcMutation,
  parseZipEntries,
  getEditor,
} from './fixtures';
import type { Page, ConsoleMessage } from '@playwright/test';

const VALID_PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

interface ErrorTracker {
  assertZeroErrors: () => void;
}

/**
 * Captures console.error messages, Radix accessibility warnings, and uncaught
 * page errors so every E2E scenario asserts clean runtime behavior.
 */
function trackRuntimeErrors(
  page: Page,
  opts: { allowConsolePatterns?: RegExp[] } = {}
): ErrorTracker {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  const onConsole = (msg: ConsoleMessage) => {
    const text = msg.text();
    const isRadixWarning =
      /DialogContent|DialogTitle|Missing `Description`|aria-describedby|Radix/i.test(
        text
      );
    if (msg.type() === 'error' || isRadixWarning) {
      if (opts.allowConsolePatterns?.some((re) => re.test(text))) {
        return;
      }
      consoleErrors.push(`[${msg.type()}] ${text}`);
    }
  };

  const onPageError = (err: Error) => {
    pageErrors.push(err.message || String(err));
  };

  page.on('console', onConsole);
  page.on('pageerror', onPageError);

  return {
    assertZeroErrors() {
      page.off('console', onConsole);
      page.off('pageerror', onPageError);
      expect(
        consoleErrors,
        `Unexpected console/Radix errors:\n${consoleErrors.join('\n')}`
      ).toEqual([]);
      expect(
        pageErrors,
        `Unexpected uncaught page errors:\n${pageErrors.join('\n')}`
      ).toEqual([]);
    },
  };
}

async function assertNoHorizontalOverflow(page: Page, contextLabel: string) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    overflow.scrollWidth,
    `Horizontal overflow on ${contextLabel}: scrollWidth=${overflow.scrollWidth} > innerWidth=${overflow.innerWidth}`
  ).toBeLessThanOrEqual(overflow.innerWidth);
}

test.describe('UX Audit Remediation E2E Suite (F-01 through F-30)', () => {
  test('F-01, F-05..F-08, F-17, F-21, F-23, F-25, F-28..F-30: empty space create, pending flush, ViewTabBar, PageTree lifecycle, slug history, error cards & hierarchical export', async ({
    browser,
  }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const ownerEmail = `ux-f01-owner-${suffix}@example.com`;
    const wsSlug = `ux-f01-${suffix}`;

    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await ctx.newPage();
    const errors = trackRuntimeErrors(page, {
      // Test intentionally navigates to nonexistent space/page (404) for F-01/F-23 error cards
      allowConsolePatterns: [/status of 404 \(Not Found\)/i],
    });

    try {
      const seeded = await seedTestWorkspace(page.request, {
        name: `UX F01 ${suffix}`,
        slug: wsSlug,
        storageBackend: 'git',
        ownerEmail,
        spaces: [
          { name: 'Docs', slug: 'docs', visibility: 'open' },
          { name: 'Archive', slug: 'archive', visibility: 'open' },
        ],
      });

      await loginAs(page.request, ownerEmail);

      const docsSpaceId = seeded.spaces['docs'].id;

      // F-08: Empty space shows "Create first page" -> title autofocus -> blur -> immediate "+ New page" retains first page title & slug
      await page.goto(`/${wsSlug}/docs`);
      await expect(page.getByText('This space is empty')).toBeVisible();
      await page.getByRole('button', { name: 'Create first page' }).click();
      await page.waitForURL(new RegExp(`/${wsSlug}/docs/untitled`), {
        timeout: 10_000,
      });

      const titleInput = page.locator('input[placeholder="Untitled"]').first();
      await expect(titleInput).toBeFocused();
      await titleInput.fill('First Space Guide');
      await titleInput.blur();
      await page.waitForURL(new RegExp(`/${wsSlug}/docs/first-space-guide`), {
        timeout: 10_000,
      });

      // Edit body, wait for editor listener debounce to queue pending autosave (3 words),
      // and immediately click "+ New page" before the 1s autosave timer fires (F-05/F-08)
      const editor = await getEditor(page);
      await editor.click();
      await page.keyboard.type('First body FLUSHED_ON_NEW_PAGE', { delay: 5 });
      await expect(page.getByText('3 words')).toBeVisible({ timeout: 5_000 });

      const spaceRow = page.locator('aside').getByText('Docs').first();
      await spaceRow.hover();
      await page.getByRole('button', { name: 'New page in Docs' }).click();
      await page.waitForURL(new RegExp(`/${wsSlug}/docs/untitled`), {
        timeout: 10_000,
      });

      // Reload and navigate back to First Space Guide -> retained title, slug, and flushed content
      await page.reload();
      await page.goto(`/${wsSlug}/docs/first-space-guide`);
      await expect(
        page.locator('input[placeholder="Untitled"]').first()
      ).toHaveValue('First Space Guide');
      await expect(await getEditor(page)).toContainText('FLUSHED_ON_NEW_PAGE');

      // F-06 & F-25 & F-30: ViewTabBar visible on Edit view (no duplicate History button), Copy link -> Copied, ?view=invalid normalized
      const tablist = page.getByRole('tablist', { name: 'Document view' });
      await expect(tablist).toBeVisible();
      await expect(tablist.getByRole('tab', { name: 'Edit' })).toHaveAttribute(
        'aria-selected',
        'true'
      );
      await expect(tablist.getByRole('tab', { name: 'History' })).toBeVisible();
      await expect(
        tablist.getByRole('tab', { name: /Comments \(0\)/ })
      ).toBeVisible();
      // Only the single History tab in ViewTabBar (no duplicate History link in TopBar)
      await expect(
        page.locator('header a', { hasText: /^History$/ })
      ).toHaveCount(1);

      await page.getByRole('button', { name: 'Copy link' }).click();
      await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();

      await page.goto(`/${wsSlug}/docs/first-space-guide?view=invalid`);
      await expect(page).toHaveURL(
        new RegExp(`/${wsSlug}/docs/first-space-guide$`)
      );

      // F-28: Quick search is a real <button> and PageTree <li> nodes use tabIndex={-1}
      const quickSearchBtn = page.getByRole('button', { name: 'Quick search' });
      expect(
        await quickSearchBtn.evaluate((el) => el.tagName.toLowerCase())
      ).toBe('button');
      const firstTreeLi = page.locator('aside nav ul li').first();
      await expect(firstTreeLi).toHaveAttribute('tabindex', '-1');

      // F-21 & F-07: PageTree "+ New child page" creates child, renders breadcrumbs, and active-page Rename/Delete sync URL
      await page
        .getByRole('button', { name: 'Page actions for First Space Guide' })
        .click();
      await page.getByRole('menuitem', { name: '+ New child page' }).click();
      await page.waitForURL(new RegExp(`/${wsSlug}/docs/untitled`), {
        timeout: 10_000,
      });

      const childTitleInput = page
        .locator('input[placeholder="Untitled"]')
        .first();
      await childTitleInput.fill('Nested Child Topic');
      await childTitleInput.blur();
      await page.waitForURL(new RegExp(`/${wsSlug}/docs/nested-child-topic`), {
        timeout: 10_000,
      });

      // Wait for page list / breadcrumb refresh
      await page.goto(`/${wsSlug}/docs/first-space-guide/nested-child-topic`);
      const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' });
      await expect(breadcrumb).toContainText('Docs');
      await expect(breadcrumb).toContainText('First Space Guide');
      await expect(breadcrumb).toContainText('Nested Child Topic');
      await assertNoHorizontalOverflow(page, 'desktop hierarchical page');

      // Get child ID for attachment upload (F-29)
      const listRes = await trpcQuery<Array<{ id: string; title: string }>>(
        page.request,
        'page.list',
        { workspaceId: seeded.workspace.id, spaceId: docsSpaceId }
      );
      const childPage = listRes.data!.find(
        (p) => p.title === 'Nested Child Topic'
      )!;
      const uploadRes = await page.request.post('/api/attachments/upload', {
        multipart: {
          workspaceId: seeded.workspace.id,
          pageId: childPage.id,
          file: {
            name: 'nested-diagram.png',
            mimeType: 'image/png',
            buffer: VALID_PNG_1X1,
          },
        },
      });
      expect(uploadRes.status()).toBe(200);

      // F-07: PageTree active-page Rename updates URL & stale old path resolves (F-01)
      await page.goto(`/${wsSlug}/docs/first-space-guide`);
      await page
        .getByRole('button', { name: 'Page actions for First Space Guide' })
        .click();
      await page.getByRole('menuitem', { name: 'Rename' }).click();
      const treeRenameInput = page
        .locator('aside input[aria-label="Page title"]')
        .first();
      await treeRenameInput.fill('Renamed Space Guide');
      await treeRenameInput.press('Enter');
      await page.waitForURL(new RegExp(`/${wsSlug}/docs/renamed-space-guide`), {
        timeout: 10_000,
      });

      // Stale path redirects to canonical URL
      await page.goto(`/${wsSlug}/docs/first-space-guide`);
      await page.waitForURL(new RegExp(`/${wsSlug}/docs/renamed-space-guide`), {
        timeout: 10_000,
      });

      // F-17 & F-30: SearchDialog (aria-modal="true", Escape closes) & Move to space…
      await quickSearchBtn.click();
      const searchDialog = page.getByRole('dialog');
      await expect(searchDialog).toBeVisible();
      await expect(searchDialog).toHaveAttribute('aria-modal', 'true');
      await searchDialog.locator('input').fill('Nested Child');
      await expect(searchDialog.getByText('Nested Child Topic')).toBeVisible({
        timeout: 5_000,
      });
      await page.keyboard.press('Escape');
      await expect(searchDialog).toBeHidden();

      // Move Untitled page to Archive via PageTree "Move…"
      await page.goto(`/${wsSlug}/docs/untitled`);
      await page
        .getByRole('button', { name: 'Page actions for Untitled' })
        .click();
      await page.getByRole('menuitem', { name: /^Move…$/ }).click();
      const moveDialog = page.getByRole('dialog');
      await expect(moveDialog).toBeVisible();
      await expect(moveDialog).toHaveAttribute('aria-modal', 'true');
      await moveDialog.getByText('Archive').click();
      await page.waitForURL(new RegExp(`/${wsSlug}/archive/untitled`), {
        timeout: 10_000,
      });

      // F-07: PageTree active-page Delete modal redirects away cleanly
      await page
        .getByRole('button', { name: 'Page actions for Untitled' })
        .click();
      await page.getByRole('menuitem', { name: 'Delete' }).click();
      const deletePageDialog = page.getByRole('dialog');
      await expect(deletePageDialog).toBeVisible();
      await deletePageDialog
        .getByRole('button', { name: 'Delete page' })
        .click();
      await page.waitForURL(new RegExp(`/${wsSlug}/archive$`), {
        timeout: 10_000,
      });

      // F-29: Hierarchical ZIP export nests child & attachment under parent slug folder
      const spaceExport = await page.request.get(
        `/api/export/space/${docsSpaceId}`
      );
      expect(spaceExport.status()).toBe(200);
      const spaceZip = await parseZipEntries(
        Buffer.from(await spaceExport.body())
      );
      expect(spaceZip).toContain('renamed-space-guide.md');
      expect(spaceZip).toContain('renamed-space-guide/nested-child-topic.md');
      expect(
        spaceZip.some(
          (e) =>
            e.startsWith('renamed-space-guide/.attachments/') &&
            e.includes('nested-diagram') &&
            e.endsWith('.png')
        )
      ).toBe(true);

      const wsExport = await page.request.get(
        `/api/export/workspace/${seeded.workspace.id}`
      );
      expect(wsExport.status()).toBe(200);
      const wsZip = await parseZipEntries(Buffer.from(await wsExport.body()));
      expect(wsZip).toContain('docs/renamed-space-guide.md');
      expect(wsZip).toContain('docs/renamed-space-guide/nested-child-topic.md');

      // F-01 & F-23: Terminal error cards for missing space & missing page
      await page.goto(`/${wsSlug}/nonexistent-space-xyz`);
      await expect(page.getByText('Space not found')).toBeVisible();
      await expect(
        page.getByRole('link', { name: 'Return to workspace' })
      ).toBeVisible();

      await page.goto(`/${wsSlug}/docs/nonexistent-page-xyz`);
      await expect(
        page.getByText('Page not found. It may have been moved or deleted.')
      ).toBeVisible();
      await expect(
        page.getByRole('link', { name: 'Return to workspace' })
      ).toBeVisible();

      // Sidebar collapse persistence across reload
      await page.getByRole('button', { name: 'Collapse sidebar' }).click();
      await expect(
        page.getByRole('button', { name: 'Expand sidebar' })
      ).toBeVisible();
      await page.reload();
      await expect(
        page.getByRole('button', { name: 'Expand sidebar' })
      ).toBeVisible();
      await page.getByRole('button', { name: 'Expand sidebar' }).click();

      errors.assertZeroErrors();
    } finally {
      await ctx.close();
    }
  });

  test('F-03, F-04, F-19: multi-tab WS collaboration on :3001, StatusBar Live + presence + offline/retry, 2-step History Restore + 4205 multi-tab reset', async ({
    browser,
  }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const ownerEmail = `ux-collab-owner-${suffix}@example.com`;
    const memberEmail = `ux-collab-member-${suffix}@example.com`;
    const guestEmail = `ux-collab-guest-${suffix}@example.com`;
    const wsSlug = `ux-collab-${suffix}`;

    const ownerCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const memberCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const guestCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });

    const ownerPage = await ownerCtx.newPage();
    const memberPage = await memberCtx.newPage();
    const guestPage = await guestCtx.newPage();

    const ownerErrors = trackRuntimeErrors(ownerPage, {
      // Offline simulation intentionally logs network/autosave errors
      allowConsolePatterns: [/ERR_INTERNET_DISCONNECTED|Failed to save/i],
    });
    const memberErrors = trackRuntimeErrors(memberPage);
    const guestErrors = trackRuntimeErrors(guestPage);

    try {
      const seeded = await seedTestWorkspace(ownerPage.request, {
        name: `Collab ${suffix}`,
        slug: wsSlug,
        storageBackend: 'git',
        ownerEmail,
        members: [
          { email: memberEmail, name: 'Collab Member', role: 'member' },
          { email: guestEmail, name: 'Collab Viewer', role: 'guest' },
        ],
        spaces: [{ name: 'Shared', slug: 'shared', visibility: 'open' }],
        pages: [
          {
            spaceSlug: 'shared',
            title: 'Live Collab Doc',
            content: 'VersionOneBaseline',
            permissions: [{ email: guestEmail, level: 'viewer' }],
          },
        ],
      });

      const docPath = `/${wsSlug}/shared/live-collab-doc`;
      const pageObj = seeded.pages[0]!;

      await loginAs(ownerPage.request, ownerEmail);
      await loginAs(memberPage.request, memberEmail);
      await loginAs(guestPage.request, guestEmail);

      // Create second revision (v2) so History has 2 distinct versions to diff/restore
      const v2Res = await trpcMutation(ownerPage.request, 'page.update', {
        workspaceId: seeded.workspace.id,
        pageId: pageObj.id,
        content: 'VersionTwoContent',
      });
      expect(v2Res.status).toBe(200);

      // Unconditional WS handshake tracking on :3001
      let ownerWsConnected = false;
      let memberWsConnected = false;
      ownerPage.on('websocket', (ws) => {
        if (ws.url().includes(':3001')) {
          ownerWsConnected = true;
        }
      });
      memberPage.on('websocket', (ws) => {
        if (ws.url().includes(':3001')) {
          memberWsConnected = true;
        }
      });

      await ownerPage.goto(docPath);
      await memberPage.goto(docPath);

      const ownerEditor = await getEditor(ownerPage);
      const memberEditor = await getEditor(memberPage);

      // Unconditional StatusBar Live + presence + WS connection checks
      await expect(ownerPage.getByText('Live', { exact: true })).toBeVisible({
        timeout: 10_000,
      });
      await expect(memberPage.getByText('Live', { exact: true })).toBeVisible({
        timeout: 10_000,
      });
      expect(ownerWsConnected).toBe(true);
      expect(memberWsConnected).toBe(true);
      await expect(ownerPage.getByText('1 collaborator')).toBeVisible({
        timeout: 10_000,
      });
      await expect(memberPage.getByText('1 collaborator')).toBeVisible({
        timeout: 10_000,
      });

      // Live typing in Tab 1 syncs to Tab 2 in real time and persists via StatusBar
      const syncMarker = `SYNC_${suffix}`;
      await ownerEditor.click();
      await ownerPage.keyboard.press('End');
      await ownerPage.keyboard.type(` ${syncMarker}`, { delay: 15 });

      await expect(memberEditor).toContainText(syncMarker, { timeout: 10_000 });
      await expect(ownerPage.getByText(/Saved just now/)).toBeVisible({
        timeout: 10_000,
      });

      // F-03 + F-04: History 2-step Restore ("Restore this version" -> "Confirm restore") + immediate Edit re-hydration + 4205 multi-tab reset
      await ownerPage
        .getByRole('tablist', { name: 'Document view' })
        .getByRole('tab', { name: 'History' })
        .click();
      const historyPanel = ownerPage.getByRole('complementary', {
        name: 'Version history panel',
      });
      await expect(historyPanel).toBeVisible();
      await expect(historyPanel.getByText('Versions')).toBeVisible();

      // Click the oldest (v1) revision ("E2E seed page: Live Collab Doc")
      const revisionBtns = ownerPage
        .locator('button')
        .filter({ hasText: /E2E seed page:/i });
      await expect(revisionBtns.last()).toBeVisible();
      await revisionBtns.last().click();

      await ownerPage
        .getByRole('button', { name: 'Restore this version' })
        .click();
      await ownerPage.getByRole('button', { name: 'Confirm restore' }).click();

      // Immediately back on Edit view without reload, showing "Restored revision" notice and v1 content
      await expect(
        ownerPage.getByRole('status').filter({ hasText: 'Restored revision' })
      ).toContainText('Restored revision', { timeout: 10_000 });
      const restoredEditor = await getEditor(ownerPage);
      await expect(restoredEditor).toContainText('VersionOneBaseline');
      await expect(restoredEditor).not.toContainText(syncMarker);

      // Tab 2 (memberPage) receives 4205 doc reset and re-hydrates to v1 without overwriting restored content
      await expect(
        memberPage.getByRole('status').filter({ hasText: 'Restored revision' })
      ).toContainText('Restored revision', { timeout: 10_000 });
      await expect(await getEditor(memberPage)).toContainText(
        'VersionOneBaseline',
        { timeout: 10_000 }
      );
      await memberPage.waitForTimeout(1_500);
      await expect(await getEditor(memberPage)).not.toContainText(syncMarker);

      // F-19: Offline & Retry recovery in StatusBar
      await ownerCtx.setOffline(true);
      await ownerPage.evaluate(() =>
        window.dispatchEvent(new Event('offline'))
      );
      await restoredEditor.click();
      await ownerPage.keyboard.press('End');
      await ownerPage.keyboard.type(' OFFLINE_EDIT', { delay: 10 });
      await expect(
        ownerPage.getByText('Offline — changes pending').first()
      ).toBeVisible({ timeout: 5_000 });
      await expect(
        ownerPage.getByRole('button', { name: 'Retry' })
      ).toBeVisible();

      await ownerCtx.setOffline(false);
      await ownerPage.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect(ownerPage.getByText(/Saved just now/)).toBeVisible({
        timeout: 10_000,
      });

      // Guest viewer sees read-only editor
      await guestPage.goto(docPath);
      const guestEditor = await getEditor(guestPage);
      await expect(guestEditor).toHaveAttribute('contenteditable', 'false');

      ownerErrors.assertZeroErrors();
      memberErrors.assertZeroErrors();
      guestErrors.assertZeroErrors();
    } finally {
      await ownerCtx.close();
      await memberCtx.close();
      await guestCtx.close();
    }
  });

  test('F-16, F-18, F-20, F-22: editor ergonomics (title Enter, inline link popover, code language, /mermaid, blockquote exit, [[ PageLinkPicker), image toolbar & search highlights/limits', async ({
    browser,
  }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const ownerEmail = `ux-ed-owner-${suffix}@example.com`;
    const wsSlug = `ux-ed-${suffix}`;

    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await ctx.newPage();
    const errors = trackRuntimeErrors(page);

    let promptOrDialogFired = false;
    page.on('dialog', async (dialog) => {
      promptOrDialogFired = true;
      await dialog.dismiss();
    });

    try {
      const seeded = await seedTestWorkspace(page.request, {
        name: `Editor Ergonomics ${suffix}`,
        slug: wsSlug,
        storageBackend: 'git',
        ownerEmail,
        spaces: [{ name: 'Studio', slug: 'studio', visibility: 'open' }],
        pages: [
          {
            spaceSlug: 'studio',
            title: 'Reference Target Page',
            content: 'SearchableUniqueKeywordXYZ target body',
          },
        ],
      });

      await loginAs(page.request, ownerEmail);

      // Create a fresh blank page via UI to verify title autofocus + Enter -> .ProseMirror
      await page.goto(`/${wsSlug}/studio/reference-target-page`);
      await getEditor(page);
      await page.locator('aside').getByText('Studio').first().hover();
      await page.getByRole('button', { name: 'New page in Studio' }).click();
      await page.waitForURL(new RegExp(`/${wsSlug}/studio/untitled`), {
        timeout: 10_000,
      });

      const titleInput = page.locator('input[placeholder="Untitled"]').first();
      await expect(titleInput).toBeFocused();
      await titleInput.fill('Ergonomics Lab');
      await titleInput.press('Enter');

      // Enter from title focuses .milkdown .ProseMirror
      const editor = await getEditor(page);
      await expect(editor).toBeFocused();

      // F-20: Inline link popover (no window.prompt)
      await page.keyboard.type('ClickHere');
      await page.keyboard.press('Shift+Home');
      await page.getByRole('button', { name: 'Insert link' }).click();
      const linkUrlInput = page.getByLabel('Link URL');
      await expect(linkUrlInput).toBeVisible();
      await linkUrlInput.fill('https://example.com/docs');
      await page.getByRole('button', { name: 'Apply' }).click();
      expect(promptOrDialogFired).toBe(false);
      await expect(
        editor.locator('a[href="https://example.com/docs"]')
      ).toBeVisible();

      // F-20: Double-Enter blockquote exit
      await page.keyboard.press('End');
      await page.keyboard.press('Enter');
      await page.keyboard.type('> Inside quote');
      await expect(editor.locator('blockquote')).toContainText('Inside quote');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      await page.keyboard.type('OutsideParagraph');
      await expect(
        editor.locator('p', { hasText: 'OutsideParagraph' })
      ).toBeVisible();

      // F-20: `[[` triggers PageLinkPicker (in paragraph context)
      await page.keyboard.press('Enter');
      await page.keyboard.type('[[');
      const picker = page.getByRole('dialog', { name: 'Insert page link' });
      await expect(picker).toBeVisible();
      await picker.getByText('Reference Target Page').click();
      await expect(picker).toBeHidden();
      await expect(
        editor.locator('a', { hasText: 'Reference Target Page' })
      ).toBeVisible();

      // F-20: /mermaid slash command inserts non-empty diagram block
      await editor.locator('p').last().click();
      await page.keyboard.press('End');
      await page.keyboard.press('Enter');
      await expect(editor).toBeFocused();
      await page.keyboard.type('/mermaid', { delay: 15 });
      const mermaidOption = page.getByRole('option', {
        name: /Mermaid Diagram/i,
      });
      await expect(mermaidOption).toBeVisible();
      await expect(mermaidOption).toHaveAttribute('aria-selected', 'true');
      await page.keyboard.press('Enter');
      await expect(editor.locator('.milkdown-mermaid-block')).toBeVisible({
        timeout: 5_000,
      });

      // F-20: Code block + language <select>
      await editor.locator('p', { hasText: 'OutsideParagraph' }).click();
      await page.keyboard.press('End');
      await page.keyboard.press('Enter');
      await page.getByRole('button', { name: 'Code block' }).click();
      const langSelect = editor.getByLabel('Code language').last();
      await expect(langSelect).toBeVisible();
      await langSelect.selectOption('typescript');
      await expect(langSelect).toHaveValue('typescript');

      // F-18: Image upload via hidden file input + .milkdown-image-toolbar-panel size & alignment
      const fileInput = page.locator('input[type="file"][accept="image/*"]');
      await fileInput.setInputFiles({
        name: 'sample.png',
        mimeType: 'image/png',
        buffer: VALID_PNG_1X1,
      });
      const uploadedImg = editor.locator('img').first();
      await expect(uploadedImg).toBeVisible({ timeout: 10_000 });
      await uploadedImg.click();
      const imageToolbar = page.locator('.milkdown-image-toolbar-panel');
      await expect(imageToolbar).toBeVisible();
      await imageToolbar.getByRole('button', { name: 'Small' }).click();
      await expect(uploadedImg).toHaveClass(/milkdown-img-small|small/i);
      if (!(await imageToolbar.isVisible())) {
        await uploadedImg.click();
        await expect(imageToolbar).toBeVisible();
      }
      await imageToolbar.getByRole('button', { name: 'Right' }).click();
      await expect(uploadedImg).toHaveClass(/right/i);

      // F-16 & F-22: Search page <mark> highlights & >200-char query error banner
      await page.goto(`/${wsSlug}/search?q=SearchableUniqueKeywordXYZ`);
      await expect(
        page.locator('mark', { hasText: /SearchableUniqueKeywordXYZ/i })
      ).toBeVisible();

      const tooLong = 'a'.repeat(201);
      await page.goto(`/${wsSlug}/search?q=${tooLong}`);
      await expect(
        page.locator('[role="alert"]:not(#__next-route-announcer__)')
      ).toContainText('Search query must be 200 characters or fewer');

      // Sanity check seeded workspace still accessible
      expect(seeded.workspace.slug).toBe(wsSlug);
      errors.assertZeroErrors();
    } finally {
      await ctx.close();
    }
  });

  test('F-05, F-09..F-15, F-21, F-26, F-27: dashboard non-redirect & Zod slug error, login/verify guards, mobile 375x812 drawer & 0px overflow, settings multi-role, webhooks, apiKeys & github schedule', async ({
    browser,
  }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const ownerEmail = `ux-adm-owner-${suffix}@example.com`;
    const adminEmail = `ux-adm-admin-${suffix}@example.com`;
    const memberEmail = `ux-adm-member-${suffix}@example.com`;
    const guestEmail = `ux-adm-guest-${suffix}@example.com`;
    const inviteeEmail = `ux-adm-invitee-${suffix}@example.com`;
    const wsSlug = `ux-adm-${suffix}`;

    const ownerCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const adminCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const memberCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const guestCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const inviteeCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const mobileCtx = await browser.newContext({
      viewport: { width: 375, height: 812 },
    });
    const anonCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });

    const ownerPage = await ownerCtx.newPage();
    const adminPage = await adminCtx.newPage();
    const memberPage = await memberCtx.newPage();
    const guestPage = await guestCtx.newPage();
    const inviteePage = await inviteeCtx.newPage();
    const mobilePage = await mobileCtx.newPage();
    const anonPage = await anonCtx.newPage();

    const ownerErrors = trackRuntimeErrors(ownerPage, {
      // Intentional 409 duplicate-invite CONFLICT (F-12) & 400 http:// webhook rejection (F-15)
      allowConsolePatterns: [
        /status of 409 \(Conflict\)|status of 400 \(Bad Request\)/i,
      ],
    });
    const adminErrors = trackRuntimeErrors(adminPage);
    const memberErrors = trackRuntimeErrors(memberPage);
    const guestErrors = trackRuntimeErrors(guestPage);
    const inviteeErrors = trackRuntimeErrors(inviteePage);
    const mobileErrors = trackRuntimeErrors(mobilePage);
    const anonErrors = trackRuntimeErrors(anonPage);

    try {
      const seeded = await seedTestWorkspace(ownerPage.request, {
        name: `Settings ${suffix}`,
        slug: wsSlug,
        storageBackend: 'git',
        ownerEmail,
        members: [
          { email: adminEmail, name: 'Admin User', role: 'admin' },
          { email: memberEmail, name: 'Member User', role: 'member' },
          { email: guestEmail, name: 'Guest User', role: 'guest' },
        ],
        spaces: [{ name: 'General', slug: 'general', visibility: 'open' }],
        pages: [
          {
            spaceSlug: 'general',
            title: 'Mobile Layout Doc',
            content: 'Mobile body paragraph for 375px check.',
            permissions: [{ email: guestEmail, level: 'viewer' }],
          },
        ],
      });

      await seedTestWorkspace(inviteePage.request, {
        name: `Invitee Personal ${suffix}`,
        slug: `inv-personal-${suffix}`,
        ownerEmail: inviteeEmail,
      });

      await loginAs(ownerPage.request, ownerEmail);
      await loginAs(adminPage.request, adminEmail);
      await loginAs(memberPage.request, memberEmail);
      await loginAs(guestPage.request, guestEmail);
      await loginAs(inviteePage.request, inviteeEmail);
      await loginAs(mobilePage.request, ownerEmail);

      // F-09 & F-10: /login Google hidden, ?error= alerts, ?callbackUrl preserved & //evil.com rejected, /verify Back to sign in
      await anonPage.goto('/login?error=OAuthAccountNotLinked');
      await expect(
        anonPage.locator('[role="alert"]:not(#__next-route-announcer__)')
      ).toContainText(/already exists/i);
      await expect(
        anonPage.getByRole('button', { name: 'Continue with Google' })
      ).toHaveCount(0);

      await anonPage.goto('/login?error=Verification&callbackUrl=%2Fdemo');
      await expect(
        anonPage.locator('[role="alert"]:not(#__next-route-announcer__)')
      ).toContainText(/expired/i);
      await expect(anonPage).toHaveURL(/callbackUrl=%2Fdemo/);

      await anonPage.goto('/login?callbackUrl=%2F%2Fevil.com');
      await expect(
        anonPage.getByRole('heading', { name: 'Sign in to NoGaps' })
      ).toBeVisible();

      await anonPage.goto('/verify?email=check%40example.com');
      await expect(
        anonPage.getByRole('link', { name: 'Back to sign in' })
      ).toHaveAttribute('href', '/login');

      // F-05 & F-11: /dashboard does NOT auto-redirect, shows Workspace Switcher, and formats Zod slug errors cleanly
      await ownerPage.goto('/dashboard');
      await ownerPage.waitForLoadState('networkidle');
      await expect(ownerPage).toHaveURL(/\/dashboard$/);
      await expect(
        ownerPage.getByRole('heading', { name: 'Your Workspaces' })
      ).toBeVisible();

      await ownerPage.getByRole('button', { name: 'New workspace' }).click();
      await ownerPage.locator('#ws-name').fill('Bad Slug WS');
      await ownerPage.getByRole('button', { name: 'Edit URL' }).click();
      await ownerPage.locator('#ws-slug').fill('Invalid_Slug!');
      await ownerPage
        .locator('form')
        .filter({ has: ownerPage.locator('#ws-slug') })
        .getByRole('button', { name: /Create/i })
        .click();
      await expect(
        ownerPage.getByText(/Slug must be lowercase alphanumeric/i)
      ).toBeVisible();

      // Workspace Switcher in sidebar
      await ownerPage.goto(`/${wsSlug}/general/mobile-layout-doc`);
      await ownerPage.getByRole('button', { name: 'Switch workspace' }).click();
      const switcherMenu = ownerPage.getByRole('menu');
      await expect(switcherMenu).toBeVisible();
      await expect(
        switcherMenu.getByRole('menuitem', { name: 'All workspaces' })
      ).toBeVisible();
      await expect(
        switcherMenu.getByRole('menuitem', { name: 'Create workspace' })
      ).toBeVisible();
      await ownerPage.keyboard.press('Escape');

      // F-21: Guest has Settings hidden in sidebar & restricted settings message; member sees "Back to settings" on /settings/api-keys
      await guestPage.goto(`/${wsSlug}/general/mobile-layout-doc`);
      await getEditor(guestPage);
      await expect(
        guestPage.getByRole('link', { name: 'Workspace settings' })
      ).toHaveCount(0);
      await guestPage.goto(`/${wsSlug}/settings`);
      await expect(
        guestPage.getByText('Settings are restricted to members and admins.')
      ).toBeVisible();

      await memberPage.goto(`/${wsSlug}/settings`);
      await expect(
        memberPage.getByRole('button', { name: 'Export workspace' })
      ).toBeVisible();
      await expect(memberPage.getByText('Developer')).toBeHidden();
      await memberPage.goto(`/${wsSlug}/settings/api-keys`);
      await expect(memberPage.getByText('Access denied')).toBeVisible();
      await expect(
        memberPage.getByRole('link', { name: 'Back to settings' })
      ).toBeVisible();

      // F-13: Admin cannot assign/modify admin role
      await adminPage.goto(`/${wsSlug}/settings/members`);
      const memberRoleSelectByAdmin = adminPage.getByLabel(
        'Role for Member User'
      );
      await expect(memberRoleSelectByAdmin).toBeVisible();
      await expect(
        memberRoleSelectByAdmin.locator('option[value="admin"]')
      ).toHaveCount(0);
      await expect(adminPage.getByLabel('Role for Admin User')).toHaveCount(0);

      // F-12, F-13, F-14: Owner settings self-guards + invite conflict/replace/accept
      await ownerPage.goto(`/${wsSlug}/settings/members`);
      await expect(ownerPage.getByLabel('Role for owner')).toHaveCount(0);
      await expect(ownerPage.getByLabel('Remove Admin User')).toBeVisible();

      const memberRoleSelectByOwner = ownerPage.getByLabel(
        'Role for Member User'
      );
      await memberRoleSelectByOwner.selectOption('guest');
      await expect(memberRoleSelectByOwner).toHaveValue('guest');
      await memberRoleSelectByOwner.selectOption('member');
      await expect(memberRoleSelectByOwner).toHaveValue('member');

      await ownerPage
        .getByRole('button', { name: 'Invite', exact: true })
        .first()
        .click();
      await ownerPage.getByLabel('Invitee email address').fill(inviteeEmail);
      await ownerPage.getByLabel('Invitation role').selectOption('member');
      await ownerPage
        .locator('form')
        .filter({ has: ownerPage.getByLabel('Invitee email address') })
        .getByRole('button', { name: 'Invite', exact: true })
        .click();
      await expect(
        ownerPage.getByText(
          'Invitation created. Share this link with the invitee:'
        )
      ).toBeVisible();

      await ownerPage.getByRole('button', { name: 'Done' }).click();
      await ownerPage
        .getByRole('button', { name: 'Invite', exact: true })
        .first()
        .click();
      await ownerPage.getByLabel('Invitee email address').fill(inviteeEmail);
      await ownerPage.getByLabel('Invitation role').selectOption('guest');
      await ownerPage
        .locator('form')
        .filter({ has: ownerPage.getByLabel('Invitee email address') })
        .getByRole('button', { name: 'Invite', exact: true })
        .click();

      const conflictAlert = ownerPage.locator(
        '[role="alert"]:not(#__next-route-announcer__)'
      );
      await expect(conflictAlert).toContainText(/pending invitation/i);
      await conflictAlert
        .getByRole('button', { name: 'Replace existing invite' })
        .click();

      await expect(
        ownerPage.getByText(
          'Invitation created. Share this link with the invitee:'
        )
      ).toBeVisible();
      const inviteUrlText = (
        await ownerPage
          .locator('code', { hasText: '/invite/' })
          .first()
          .textContent()
      )?.trim();
      expect(inviteUrlText).toBeTruthy();

      await expect(
        ownerPage.getByRole('button', { name: 'Copy link' }).first()
      ).toBeVisible();

      await inviteePage.goto(new URL(inviteUrlText!).pathname);
      await inviteePage.waitForURL(new RegExp(`/${wsSlug}`), {
        timeout: 10_000,
      });

      // F-15 & F-27: Webhooks Select all / Deselect all, HTTPS & SSRF, Deliveries, Rotate secret
      await ownerPage.goto(`/${wsSlug}/settings/webhooks`);
      await ownerPage.getByRole('button', { name: 'Deselect all' }).click();
      await expect(
        ownerPage.getByRole('button', { name: 'Select all' })
      ).toBeVisible();
      await ownerPage.getByRole('button', { name: 'Select all' }).click();

      const whUrlInput = ownerPage.getByLabel('Webhook URL');
      await whUrlInput.fill('http://example.com/hook');
      await ownerPage.getByRole('button', { name: 'Create Webhook' }).click();
      await expect(
        ownerPage.getByText('Webhook URL must use https://.')
      ).toBeVisible();

      await whUrlInput.fill('https://127.0.0.1/hook');
      await ownerPage.getByRole('button', { name: 'Create Webhook' }).click();
      await expect(
        ownerPage.getByText(/private|reserved|local/i)
      ).toBeVisible();

      await whUrlInput.fill('https://example.com/valid-hook');
      await ownerPage.getByRole('button', { name: 'Create Webhook' }).click();
      await expect(
        ownerPage.getByText('https://example.com/valid-hook')
      ).toBeVisible();

      await ownerPage
        .getByRole('button', { name: 'Deliveries' })
        .first()
        .click();
      await expect(
        ownerPage.getByText(/No deliveries yet|Recent deliveries/i)
      ).toBeVisible();
      await ownerPage
        .getByRole('button', { name: 'Rotate secret' })
        .first()
        .click();
      await ownerPage
        .getByRole('button', { name: 'Confirm rotate?' })
        .first()
        .click();
      await expect(
        ownerPage.getByText(/Signing secret rotated/i)
      ).toBeVisible();

      // F-26: API Keys Create -> Revoke -> Delete
      await ownerPage.goto(`/${wsSlug}/settings/api-keys`);
      await ownerPage.getByLabel('API key name').fill('Delete Test Key');
      await ownerPage
        .getByRole('button', { name: 'Create', exact: true })
        .click();
      await expect(ownerPage.getByText(/API key created/i)).toBeVisible();
      await ownerPage.getByRole('button', { name: 'Dismiss' }).click();

      const keyRow = ownerPage.locator('tr', { hasText: 'Delete Test Key' });
      await keyRow.getByRole('button', { name: 'Revoke' }).click();
      await keyRow.getByRole('button', { name: 'Confirm revoke?' }).click();
      await expect(keyRow.getByText('Revoked')).toBeVisible();
      await keyRow.getByRole('button', { name: 'Delete' }).click();
      await keyRow.getByRole('button', { name: 'Confirm delete?' }).click();
      await expect(ownerPage.getByText('Delete Test Key')).toHaveCount(0);

      // F-27: GitHub Sync Schedule cadence selector
      let mockedCadence = 'hourly';
      await ownerPage.route(
        '**/api/trpc/*githubIntegrations*',
        async (route) => {
          const url = new URL(route.request().url());
          const procPart = url.pathname.split('/api/trpc/')[1] ?? '';
          const procs = procPart.split(',').filter(Boolean);
          const buildMockForProc = (proc: string) => {
            if (proc === 'githubIntegrations.get') {
              return {
                result: {
                  data: {
                    json: {
                      id: '00000000-0000-4000-8000-000000000999',
                      repoOwner: 'acme',
                      repoName: 'docs',
                      repoUrl: 'https://github.com/acme/docs',
                      branch: 'main',
                      tokenLastFour: '1234',
                      tokenScopes: ['repo'],
                      enabled: true,
                      cadence: mockedCadence,
                      lastSyncedAt: null,
                      lastSyncStatus: 'success',
                      lastSyncError: null,
                      lastPushedSha: null,
                      createdAt: new Date().toISOString(),
                      updatedAt: new Date().toISOString(),
                    },
                    meta: {
                      values: { createdAt: ['Date'], updatedAt: ['Date'] },
                    },
                  },
                },
              };
            }
            if (proc === 'githubIntegrations.recentRuns') {
              return { result: { data: { json: [] } } };
            }
            if (proc === 'githubIntegrations.update') {
              mockedCadence = 'daily';
              return { result: { data: { json: { success: true } } } };
            }
            return null;
          };

          if (procs.some((p) => !p.startsWith('githubIntegrations.'))) {
            const realRes = await route.fetch();
            const realJson = (await realRes.json()) as unknown[];
            if (Array.isArray(realJson)) {
              const patched = procs.map((proc, idx) => {
                const mock = buildMockForProc(proc);
                return mock ?? realJson[idx];
              });
              return route.fulfill({
                status: realRes.status(),
                contentType: 'application/json',
                body: JSON.stringify(patched),
              });
            }
            return route.fulfill({ response: realRes });
          }

          const results = procs.map(
            (proc) =>
              buildMockForProc(proc) ?? { result: { data: { json: null } } }
          );
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(
              url.searchParams.get('batch') ? results : results[0]
            ),
          });
        }
      );

      await ownerPage.goto(`/${wsSlug}/settings/github`);
      const scheduleSelect = ownerPage.getByLabel('Sync schedule cadence');
      await expect(scheduleSelect).toBeVisible();
      await expect(
        ownerPage.getByText('Schedule', { exact: true })
      ).toBeVisible();
      await scheduleSelect.selectOption('daily');
      await expect(scheduleSelect).toHaveValue('daily');
      await ownerPage.unrouteAll({ behavior: 'ignoreErrors' });

      // Mobile 375x812: drawer open/Escape/route-close + 0px horizontal overflow across page, settings, search
      await mobilePage.goto(`/${wsSlug}/general/mobile-layout-doc`);
      await getEditor(mobilePage);
      await assertNoHorizontalOverflow(mobilePage, 'mobile 375px page view');

      const openNavBtn = mobilePage.getByRole('button', {
        name: 'Open navigation',
      });
      await expect(openNavBtn).toBeVisible();
      await openNavBtn.click();

      const navDialog = mobilePage.getByRole('dialog', {
        name: 'Workspace navigation',
      });
      await expect(navDialog).toBeVisible();
      await expect(navDialog).toHaveAttribute('aria-modal', 'true');

      await mobilePage.keyboard.press('Escape');
      await expect(navDialog).toBeHidden();

      await openNavBtn.click();
      await expect(navDialog).toBeVisible();
      await navDialog.getByRole('link', { name: 'Workspace settings' }).click();
      await mobilePage.waitForURL(new RegExp(`/${wsSlug}/settings`));
      await expect(navDialog).toBeHidden();
      await assertNoHorizontalOverflow(
        mobilePage,
        'mobile 375px settings view'
      );

      await mobilePage.goto(`/${wsSlug}/search?q=Mobile`);
      await assertNoHorizontalOverflow(mobilePage, 'mobile 375px search view');

      expect(seeded.workspace.slug).toBe(wsSlug);
      ownerErrors.assertZeroErrors();
      adminErrors.assertZeroErrors();
      memberErrors.assertZeroErrors();
      guestErrors.assertZeroErrors();
      inviteeErrors.assertZeroErrors();
      mobileErrors.assertZeroErrors();
      anonErrors.assertZeroErrors();
    } finally {
      await ownerCtx.close();
      await adminCtx.close();
      await memberCtx.close();
      await guestCtx.close();
      await inviteeCtx.close();
      await mobileCtx.close();
      await anonCtx.close();
    }
  });

  test('F-14, F-17, F-23, F-24, F-25: ShareDialog password/expiry & aria-modal, public 404 & unlock cookie persistence, unconditional comment Edit/Resolve/Reopen/React & 2-step Delete tombstone, and Sign out', async ({
    browser,
  }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const ownerEmail = `ux-share-owner-${suffix}@example.com`;
    const memberEmail = `ux-share-member-${suffix}@example.com`;
    const wsSlug = `ux-share-${suffix}`;

    const ownerCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const memberCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const anonCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });

    const ownerPage = await ownerCtx.newPage();
    const memberPage = await memberCtx.newPage();
    const anonPage = await anonCtx.newPage();

    const ownerErrors = trackRuntimeErrors(ownerPage, {
      // Test intentionally navigates to /this-route-does-not-exist-xyz (404) for F-23 verification
      allowConsolePatterns: [/status of 404 \(Not Found\)/i],
    });
    const memberErrors = trackRuntimeErrors(memberPage);
    const anonErrors = trackRuntimeErrors(anonPage, {
      // Test intentionally navigates to 404 routes (F-23) and submits wrong share password 401 (F-24)
      allowConsolePatterns: [
        /status of 404 \(Not Found\)|status of 401 \(Unauthorized\)/i,
      ],
    });

    try {
      const seeded = await seedTestWorkspace(ownerPage.request, {
        name: `Share & Comments ${suffix}`,
        slug: wsSlug,
        storageBackend: 'git',
        ownerEmail,
        members: [
          { email: memberEmail, name: 'Thread Member', role: 'member' },
        ],
        spaces: [{ name: 'PubSpace', slug: 'pubspace', visibility: 'open' }],
        pages: [
          {
            spaceSlug: 'pubspace',
            title: 'Public & Comments Page',
            content: 'Protected share body content.',
          },
        ],
      });

      const targetPage = seeded.pages[0]!;
      await loginAs(ownerPage.request, ownerEmail);
      await loginAs(memberPage.request, memberEmail);

      // F-17 & F-25: Open ShareDialog, verify aria-modal="true" & 0 console errors, create protected link with password & expiry
      const pageUrlPath = `/${wsSlug}/${targetPage.filePath.replace(/\.md$/, '')}`;
      await ownerPage.goto(pageUrlPath);
      await ownerPage.getByRole('button', { name: 'Share' }).click();
      const shareDialog = ownerPage.getByRole('dialog', { name: 'Share page' });
      await expect(shareDialog).toBeVisible();
      await expect(shareDialog).toHaveAttribute('aria-modal', 'true');

      const sharePass = 'share-secret-pass-123';
      await shareDialog.getByLabel('Optional password').fill(sharePass);
      await shareDialog.getByLabel('Expiration').selectOption('7d');
      await shareDialog
        .getByRole('button', { name: 'Create protected link' })
        .click();

      await expect(
        shareDialog.getByText('Active share links (1)')
      ).toBeVisible();
      await expect(
        shareDialog.getByText('Password', { exact: true })
      ).toBeVisible();
      await expect(shareDialog.getByText(/Exp /)).toBeVisible();

      const linksRes = await trpcQuery<Array<{ token: string }>>(
        ownerPage.request,
        'sharing.listLinks',
        { workspaceId: seeded.workspace.id, pageId: targetPage.id }
      );
      expect(linksRes.status).toBe(200);
      const shareToken = linksRes.data![0]!.token;
      expect(shareToken).toBeTruthy();

      await ownerPage.keyboard.press('Escape');
      await expect(shareDialog).toBeHidden();

      // F-23: Invalid share token -> HTTP 404; published/authenticated unknown routes -> branded 404;
      // anonymous /this-route-does-not-exist-xyz redirects to /login?callbackUrl=... without slug enumeration
      const badTokenRes = await anonPage.goto('/pub/link/invalid-token-xyz');
      expect(badTokenRes?.status()).toBe(404);

      const pubNotFoundRes = await anonPage.goto(
        '/pub/demo/company/does-not-exist-xyz'
      );
      expect(pubNotFoundRes?.status()).toBe(404);
      await expect(
        anonPage.getByRole('heading', { name: 'Page not found' })
      ).toBeVisible();
      await expect(
        anonPage.getByRole('link', { name: 'Go to dashboard' })
      ).toBeVisible();

      const anonUnknownRes = await anonPage.goto(
        '/this-route-does-not-exist-xyz'
      );
      expect(anonUnknownRes?.status()).toBe(200);
      await expect(anonPage).toHaveURL(
        /\/login\?callbackUrl=%2Fthis-route-does-not-exist-xyz/
      );

      const authNotFoundRes = await ownerPage.goto(
        '/this-route-does-not-exist-xyz'
      );
      expect(authNotFoundRes?.status()).toBe(404);
      await expect(
        ownerPage.getByRole('heading', { name: 'Page not found' })
      ).toBeVisible();
      await expect(
        ownerPage.getByRole('link', { name: 'Go to dashboard' })
      ).toBeVisible();

      // F-24: Anonymous visitor hits password gate -> wrong password -> correct password -> reload stays unlocked
      await anonPage.goto(`/pub/link/${shareToken}`);
      await expect(
        anonPage.getByText('This page is password protected')
      ).toBeVisible();
      await anonPage.getByLabel('Password').fill('wrong-password');
      await anonPage.getByRole('button', { name: 'Unlock' }).click();
      await expect(
        anonPage.getByText('Incorrect password. Please try again.')
      ).toBeVisible();

      await anonPage.getByLabel('Password').fill(sharePass);
      await anonPage.getByRole('button', { name: 'Unlock' }).click();
      await expect(
        anonPage.getByText('Protected share body content.')
      ).toBeVisible();

      await anonPage.reload();
      await expect(
        anonPage.getByText('Protected share body content.')
      ).toBeVisible();
      await expect(
        anonPage.getByText('This page is password protected')
      ).toHaveCount(0);

      // F-25 & F-14: Unconditional Comments create -> Edit -> Save -> Resolve -> Reopen -> React (count 1->2) -> Reply -> 2-step Delete Tombstone
      await ownerPage.goto(`${pageUrlPath}?view=comments`);
      await ownerPage
        .getByPlaceholder('Add a comment...')
        .fill('Parent comment v1');
      await ownerPage
        .getByRole('button', { name: 'Comment', exact: true })
        .click();
      await expect(ownerPage.getByText('Parent comment v1')).toBeVisible();

      // Unconditional Edit
      const editBtn = ownerPage
        .getByRole('button', { name: 'Edit comment' })
        .first();
      await expect(editBtn).toBeVisible();
      await editBtn.click();
      const editTextarea = ownerPage.getByLabel('Edit comment').first();
      await editTextarea.fill('Parent comment v2');
      await ownerPage.getByRole('button', { name: 'Save' }).click();
      await expect(ownerPage.getByText('Parent comment v2')).toBeVisible();

      // Unconditional Resolve & Reopen
      await ownerPage
        .getByRole('button', { name: 'Resolve comment thread' })
        .first()
        .click();
      await expect(
        ownerPage.locator('main').getByText('Resolved', { exact: true })
      ).toBeVisible();

      const reopenBtn = ownerPage
        .getByRole('button', { name: 'Reopen comment thread' })
        .first();
      await expect(reopenBtn).toBeVisible();
      await reopenBtn.click();
      await expect(
        ownerPage.locator('main').getByText('Resolved', { exact: true })
      ).toHaveCount(0);
      await expect(
        ownerPage
          .getByRole('button', { name: 'Resolve comment thread' })
          .first()
      ).toBeVisible();
      await expect(
        ownerPage.getByRole('button', { name: 'Reopen comment thread' })
      ).toHaveCount(0);

      // Owner likes comment -> reaction count 1
      await ownerPage
        .getByRole('button', { name: 'Like comment' })
        .first()
        .click();
      const ownerLikedBtn = ownerPage
        .getByRole('button', { name: 'Remove like reaction' })
        .first();
      await expect(ownerLikedBtn).toHaveAttribute('aria-pressed', 'true');
      await expect(ownerLikedBtn).toContainText('1');

      // Member likes comment -> reaction count 2, and replies
      await memberPage.goto(`${pageUrlPath}?view=comments`);
      await memberPage
        .getByRole('button', { name: 'Like comment' })
        .first()
        .click();
      await expect(
        memberPage.getByRole('button', { name: 'Remove like reaction' }).first()
      ).toContainText('2');

      await memberPage
        .getByRole('button', { name: 'Reply to comment' })
        .first()
        .click();
      await memberPage
        .getByPlaceholder('Write a reply...')
        .fill('Child reply survives tombstone');
      await memberPage
        .locator('form')
        .filter({ has: memberPage.getByPlaceholder('Write a reply...') })
        .getByRole('button', { name: 'Reply', exact: true })
        .click();
      await expect(
        memberPage.getByText('Child reply survives tombstone')
      ).toBeVisible();

      // F-14: 2-step comment delete ("Delete" -> "Confirm delete") -> "[Deleted comment]" tombstone while reply remains
      await ownerPage.reload();
      await ownerPage
        .getByRole('button', { name: 'Delete comment' })
        .first()
        .click();
      await ownerPage
        .getByRole('button', { name: 'Confirm delete' })
        .first()
        .click();
      await expect(ownerPage.getByText('[Deleted comment]')).toBeVisible();
      await expect(
        ownerPage.getByText('Child reply survives tombstone')
      ).toBeVisible();

      // Sign out via footer account menu redirects to /login
      await ownerPage.getByRole('button', { name: 'Account menu' }).click();
      await ownerPage.getByRole('menuitem', { name: 'Sign out' }).click();
      await ownerPage.waitForURL(/\/login/, { timeout: 10_000 });

      ownerErrors.assertZeroErrors();
      memberErrors.assertZeroErrors();
      anonErrors.assertZeroErrors();
    } finally {
      await ownerCtx.close();
      await memberCtx.close();
      await anonCtx.close();
    }
  });
});
