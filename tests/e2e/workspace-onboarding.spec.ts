import { test, expect, getEditor } from './fixtures';

test.describe('Workspace first-run onboarding', () => {
  test('zero-workspace user creates a workspace in one step and lands on the editable Welcome page, and can customize URL via Edit URL', async ({
    browser,
  }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const email = `onboarding-${suffix}@example.com`;
    const workspaceName = `Acme Product ${suffix}`;
    const expectedSlug = `acme-product-${suffix}`;
    const customSlug = `custom-team-${suffix}`;

    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await ctx.newPage();

    try {
      const loginRes = await page.request.post('/api/dev/login', {
        data: {
          email,
          name: 'Onboarding Owner',
          createIfMissing: true,
        },
      });
      expect(loginRes.ok()).toBe(true);

      // 1. Zero workspaces -> single-field creation card rendered directly (no "No workspaces yet" gate)
      await page.goto('/dashboard');
      await expect(page.getByText('No workspaces yet')).toHaveCount(0);
      await expect(page.locator('#ws-name')).toBeVisible();
      await expect(page.locator('#ws-slug')).toHaveCount(0);
      await expect(
        page.getByRole('button', { name: 'Edit URL' })
      ).toBeVisible();

      // 2. Enter only the workspace name and submit -> navigates directly to /{slug}/general/welcome
      await page.locator('#ws-name').fill(workspaceName);
      await expect(page.getByText(`/${expectedSlug}`)).toBeVisible();
      await page.getByRole('button', { name: /^Create$/ }).click();

      await page.waitForURL(new RegExp(`/${expectedSlug}/general/welcome$`), {
        timeout: 15_000,
      });

      // Sidebar shows General space and Welcome page; editor opens with editable Welcome document
      await expect(
        page.locator('aside').getByText('General').first()
      ).toBeVisible({ timeout: 10_000 });
      await expect(
        page.locator('aside').getByText('Welcome').first()
      ).toBeVisible({ timeout: 10_000 });
      await expect(
        page.locator('input[placeholder="Untitled"]').first()
      ).toHaveValue('Welcome');

      const editor = await getEditor(page);
      await expect(editor).toContainText(
        `Your ${workspaceName} workspace is ready.`
      );
      await expect(editor).toContainText(
        'Press / to insert headings, checklists, or code blocks'
      );

      // 3. Return to /dashboard and create a second workspace with a custom slug via Edit URL
      await page.goto('/dashboard');
      await page.getByRole('button', { name: 'New workspace' }).click();
      await page.locator('#ws-name').fill('Custom Team');
      await expect(page.locator('#ws-slug')).toHaveCount(0);

      await page.getByRole('button', { name: 'Edit URL' }).click();
      await expect(page.locator('#ws-slug')).toBeVisible();
      await page.locator('#ws-slug').fill(customSlug);
      await page.getByRole('button', { name: /^Create$/ }).click();

      await page.waitForURL(new RegExp(`/${customSlug}/general/welcome$`), {
        timeout: 15_000,
      });
      await expect(
        page.locator('input[placeholder="Untitled"]').first()
      ).toHaveValue('Welcome');
    } finally {
      await ctx.close();
    }
  });
});
