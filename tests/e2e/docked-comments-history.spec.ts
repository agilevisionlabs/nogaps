import { test, expect } from '@playwright/test';
import { seedTestWorkspace, loginAs } from './fixtures';

test.describe('Docked Comments & History Panel', () => {
  test('keeps editor mounted across Edit/Comments/History with zero WS reconnects, supports arbitrary revision diffing, and uses a mobile slide-over drawer', async ({
    browser,
  }) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const wsSlug = `docked-${id}`;
    const ownerEmail = `owner-${id}@e2e.local`;

    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const page = await ctx.newPage();

    try {
      const seeded = await seedTestWorkspace(ctx.request, {
        slug: wsSlug,
        name: `Docked Panel ${id}`,
        members: [{ email: ownerEmail, name: 'Elena Chen', role: 'owner' }],
        spaces: [{ name: 'Engineering', slug: 'engineering' }],
        pages: [
          {
            spaceSlug: 'engineering',
            slug: 'api-auth-guide',
            title: 'API Auth Guide',
            content:
              'All requests to the Acme API must be authenticated using a short-lived Bearer token.\n\n## Token Rotation\n\nAccess tokens expire after `3600s`. Refresh tokens must be rotated before expiration.\n\n## Error Handling\n\nExpired tokens return `401 Unauthorized` with a `WWW-Authenticate` header.',
          },
        ],
      });

      await loginAs(ctx.request, ownerEmail);
      const pageObj = seeded.pages[0]!;
      const pageUrl = `/${wsSlug}/engineering/api-auth-guide`;

      // Seed a couple of comments so the docked Comments panel has threaded cards
      const comment1Res = await ctx.request.post(
        '/api/trpc/comment.create?batch=1',
        {
          data: {
            '0': {
              json: {
                workspaceId: seeded.workspace.id,
                pageId: pageObj.id,
                body: 'Should we mention that refresh tokens are single-use once rotated?',
              },
            },
          },
        }
      );
      expect(comment1Res.ok()).toBeTruthy();
      const comment1Json = (await comment1Res.json()) as Array<{
        result?: { data?: { json?: { id: string } } };
      }>;
      const parentId = comment1Json[0]?.result?.data?.json?.id;
      if (parentId) {
        await ctx.request.post('/api/trpc/comment.create?batch=1', {
          data: {
            '0': {
              json: {
                workspaceId: seeded.workspace.id,
                pageId: pageObj.id,
                parentId,
                body: 'Good call—I will add a note under Token Rotation about single-use enforcement.',
              },
            },
          },
        });
      }

      // Create two additional revisions via tRPC page.update so History has 3 revisions
      await ctx.request.post('/api/trpc/page.update?batch=1', {
        data: {
          '0': {
            json: {
              workspaceId: seeded.workspace.id,
              pageId: pageObj.id,
              title: 'API Auth Guide',
              content:
                'All requests to the Acme API must be authenticated using a short-lived Bearer token.\n\n## Token Rotation\n\nAccess tokens expire after `3600s`. Refresh tokens are single-use once rotated.\n\n## Error Handling\n\nExpired tokens return `401 Unauthorized` with a `WWW-Authenticate` header.',
            },
          },
        },
      });
      await ctx.request.post('/api/trpc/page.update?batch=1', {
        data: {
          '0': {
            json: {
              workspaceId: seeded.workspace.id,
              pageId: pageObj.id,
              title: 'API Auth Guide',
              content:
                'All requests to the Acme API must be authenticated using a short-lived Bearer token issued by OAuth 2.1.\n\n## Token Rotation\n\nAccess tokens expire after `3600s`. Refresh tokens are single-use once rotated.\n\n## Error Handling\n\nExpired tokens return `401 Unauthorized` and rate-limited requests return `429 Too Many Requests`.',
            },
          },
        },
      });

      // Track WebSocket connections to the collab server
      let collabWsCount = 0;
      page.on('websocket', (ws) => {
        if (ws.url().includes('3001')) {
          collabWsCount += 1;
        }
      });

      await page.goto(pageUrl);
      const editor = page.locator('.milkdown .ProseMirror').first();
      await expect(editor).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText('Live', { exact: true })).toBeVisible({
        timeout: 10_000,
      });

      const initialWsCount = collabWsCount;
      expect(initialWsCount).toBeGreaterThanOrEqual(1);

      // Tag the mounted ProseMirror DOM node to verify it is never unmounted
      await editor.evaluate((el) => {
        (el as HTMLElement & { __mountSentinel?: string }).__mountSentinel =
          'kept-mounted';
      });

      const tablist = page.getByRole('tablist', { name: 'Document view' });

      // 1. Switch to Comments -> editor stays visible & mounted, zero WS reconnects
      await tablist.getByRole('tab', { name: /Comments/ }).click();
      await expect(page).toHaveURL(/\?view=comments$/);
      const commentsPanel = page.getByRole('complementary', {
        name: 'Comments panel',
      });
      await expect(commentsPanel).toBeVisible();
      await expect(editor).toBeVisible();
      await expect(
        commentsPanel.getByPlaceholder('Add a comment...')
      ).toBeVisible();
      await expect(
        commentsPanel.getByRole('button', { name: 'Comment', exact: true })
      ).toBeVisible();
      await expect(
        commentsPanel.getByText('Should we mention that refresh tokens')
      ).toBeVisible();

      expect(
        await editor.evaluate(
          (el) =>
            (el as HTMLElement & { __mountSentinel?: string }).__mountSentinel
        )
      ).toBe('kept-mounted');
      expect(collabWsCount).toBe(initialWsCount);

      // Verify desktop panel width is capped in 380-420px range
      const panelBox = await commentsPanel.boundingBox();
      expect(panelBox).not.toBeNull();
      expect(panelBox!.width).toBeGreaterThanOrEqual(380);
      expect(panelBox!.width).toBeLessThanOrEqual(420);

      if (process.env.CAPTURE_SCREENSHOTS === '1') {
        await page.screenshot({ path: '/tmp/docked-comments-desktop.png' });
      }

      // 2. Switch to History -> editor stays mounted, base-revision selector works
      await tablist.getByRole('tab', { name: 'History' }).click();
      await expect(page).toHaveURL(/\?view=history$/);
      const historyPanel = page.getByRole('complementary', {
        name: 'Version history panel',
      });
      await expect(historyPanel).toBeVisible();
      await expect(editor).toBeVisible();
      await expect(historyPanel.getByText('Versions')).toBeVisible();

      const compareSelect = historyPanel.getByLabel('Compare against');
      await expect(compareSelect).toBeVisible();
      const optionValues = await compareSelect
        .locator('option')
        .evaluateAll((opts) => opts.map((o) => (o as HTMLOptionElement).value));
      // Should have __live__ plus at least 2 other revisions
      expect(optionValues).toContain('__live__');
      expect(optionValues.length).toBeGreaterThanOrEqual(3);

      // Compare latest revision against the oldest revision (arbitrary revision diff)
      const oldestRevisionId = optionValues[optionValues.length - 1]!;
      await compareSelect.selectOption(oldestRevisionId);
      await expect(
        historyPanel.getByText('Changes from selected base version')
      ).toBeVisible();
      await expect(
        historyPanel.getByText(/429 Too Many Requests/)
      ).toBeVisible();

      if (process.env.CAPTURE_SCREENSHOTS === '1') {
        await page.screenshot({ path: '/tmp/docked-history-desktop.png' });
      }

      // Still the exact same mounted ProseMirror instance with zero WS reconnects
      expect(
        await editor.evaluate(
          (el) =>
            (el as HTMLElement & { __mountSentinel?: string }).__mountSentinel
        )
      ).toBe('kept-mounted');
      expect(collabWsCount).toBe(initialWsCount);

      // 3. Close panel via Close button -> returns to Edit view without unmounting editor
      await historyPanel.getByRole('button', { name: 'Close panel' }).click();
      await expect(page).toHaveURL(new RegExp(`${pageUrl}$`));
      await expect(historyPanel).toHaveCount(0);
      expect(
        await editor.evaluate(
          (el) =>
            (el as HTMLElement & { __mountSentinel?: string }).__mountSentinel
        )
      ).toBe('kept-mounted');
      expect(collabWsCount).toBe(initialWsCount);

      // 4. Mobile viewport (<768px): slide-over drawer while editor stays mounted behind it
      await page.setViewportSize({ width: 390, height: 844 });
      await tablist.getByRole('tab', { name: /Comments/ }).click();
      await expect(commentsPanel).toBeVisible();
      const mobilePosition = await commentsPanel.evaluate(
        (el) => window.getComputedStyle(el).position
      );
      expect(mobilePosition).toBe('fixed');
      expect(
        await editor.evaluate(
          (el) =>
            (el as HTMLElement & { __mountSentinel?: string }).__mountSentinel
        )
      ).toBe('kept-mounted');

      if (process.env.CAPTURE_SCREENSHOTS === '1') {
        await page.screenshot({ path: '/tmp/docked-comments-mobile.png' });
      }

      await commentsPanel.getByRole('button', { name: 'Close panel' }).click();
      await expect(commentsPanel).toHaveCount(0);
      await expect(editor).toBeVisible();
      expect(
        await editor.evaluate(
          (el) =>
            (el as HTMLElement & { __mountSentinel?: string }).__mountSentinel
        )
      ).toBe('kept-mounted');
      expect(collabWsCount).toBe(initialWsCount);
    } finally {
      await ctx.close();
    }
  });
});
