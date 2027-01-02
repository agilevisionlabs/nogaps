/**
 * Deterministic Playwright screenshot capture script for product documentation.
 *
 * Captures 17 PNG screenshots of the seeded `demo` workspace into
 * `docs/assets/screenshots/`:
 *   1.  login.png                — /login (unauthenticated sign-in page)
 *   2.  dashboard.png            — /dashboard (workspace list & switcher)
 *   3.  editor.png               — /demo/engineering/system-architecture
 *   4.  slash-commands.png       — Slash command menu (`/`) open in the editor
 *   5.  command-palette.png      — Command palette (`Cmd+K`) open over workspace
 *   6.  full-search.png          — /demo/search?q=Architecture
 *   7.  comments-panel.png       — Docked Comments panel (?view=comments)
 *   8.  revision-history.png     — Docked Version history panel (?view=history)
 *   9.  share-dialog.png         — Share dialog (Share tab)
 *   10. share-public-tab.png     — Share dialog (Make public tab on published page)
 *   11. published-page.png       — /pub/demo/company/team-handbook (unauthenticated)
 *   12. workspace-settings.png   — /demo/settings (General & Export)
 *   13. spaces-settings.png      — /demo/settings/spaces
 *   14. members-settings.png     — /demo/settings/members
 *   15. api-keys.png             — /demo/settings/api-keys
 *   16. webhooks-settings.png    — /demo/settings/webhooks
 *   17. github-sync-settings.png — /demo/settings/github
 *
 * Prerequisites:
 *   1. Local services running and seeded (`bash scripts/dev-local.sh --seed-only`).
 *   2. Web app running with `ALLOW_E2E_LOGIN=true` (e.g. `ALLOW_E2E_LOGIN=true pnpm dev`).
 *
 * Usage:
 *   pnpm docs:screenshots
 */

import { mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { chromium, type BrowserContext, type Page } from '@playwright/test';

const BASE_URL = (
  process.env.SCREENSHOT_BASE_URL ??
  process.env.E2E_BASE_URL ??
  'http://localhost:4000'
).replace(/\/+$/, '');

const LOGIN_EMAIL = process.env.SCREENSHOT_EMAIL ?? 'owner@demo.local';

const OUTPUT_DIR = path.resolve(process.cwd(), 'docs/assets/screenshots');

const VIEWPORT = { width: 1440, height: 900 } as const;

async function waitForPageReady(page: Page) {
  await page.waitForLoadState('networkidle');
  await page.evaluate(async () => {
    if ('fonts' in document) {
      await document.fonts.ready;
    }
  });
  // Allow layout & Mermaid/editor painting to settle deterministically.
  await page.waitForTimeout(400);
}

async function waitForSpinnersToClear(page: Page) {
  const spinners = page.locator('svg.animate-spin');
  const count = await spinners.count();
  if (count > 0) {
    await spinners
      .first()
      .waitFor({ state: 'hidden', timeout: 10_000 })
      .catch(() => {});
  }
}

async function saveScreenshot(page: Page, filename: string) {
  await page.evaluate(() => {
    const styleId = '__nogaps_screenshot_clean__';
    if (!document.getElementById(styleId)) {
      const style = document.createElement('style');
      style.id = styleId;
      style.textContent =
        'nextjs-portal, #__next-build-watcher { display: none !important; }';
      document.head.appendChild(style);
    }
  });
  const outPath = path.join(OUTPUT_DIR, filename);
  await page.screenshot({
    path: outPath,
    animations: 'disabled',
  });
  const info = await stat(outPath);
  if (info.size === 0) {
    throw new Error(`Captured screenshot is empty: ${outPath}`);
  }
  const kb = (info.size / 1024).toFixed(1);
  console.log(`  [ok] docs/assets/screenshots/${filename} (${kb} KB)`);
}

async function createDesktopContext(
  browser: Awaited<ReturnType<typeof chromium.launch>>
): Promise<BrowserContext> {
  return browser.newContext({
    baseURL: BASE_URL,
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
    colorScheme: 'light',
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'UTC',
  });
}

async function authenticateAsDemoOwner(context: BrowserContext) {
  const res = await context.request.post('/api/dev/login', {
    data: { email: LOGIN_EMAIL },
  });
  if (!res.ok()) {
    const body = await res.text();
    throw new Error(
      `Failed to authenticate via POST ${BASE_URL}/api/dev/login (${res.status()}): ${body}\n` +
        'Ensure the local app is running in non-production mode with ALLOW_E2E_LOGIN=true ' +
        'and seeded via `pnpm db:seed`.'
    );
  }
}

async function main() {
  await mkdir(OUTPUT_DIR, { recursive: true });

  const executablePath =
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim() || undefined;

  console.log(`Capturing NoGaps screenshots from ${BASE_URL}...`);

  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
  });

  try {
    // 1. Unauthenticated views: /login and /pub/demo/company/team-handbook
    const publicContext = await createDesktopContext(browser);
    const publicPage = await publicContext.newPage();

    await publicPage.goto('/login', { waitUntil: 'domcontentloaded' });
    await publicPage
      .locator('input[type="email"], form')
      .first()
      .waitFor({ state: 'visible', timeout: 15_000 });
    await waitForSpinnersToClear(publicPage);
    await waitForPageReady(publicPage);
    await saveScreenshot(publicPage, 'login.png');

    await publicPage.goto('/pub/demo/company/team-handbook', {
      waitUntil: 'domcontentloaded',
    });
    await publicPage
      .locator('main, article')
      .first()
      .waitFor({ state: 'visible', timeout: 15_000 });
    await waitForSpinnersToClear(publicPage);
    await waitForPageReady(publicPage);
    await saveScreenshot(publicPage, 'published-page.png');

    await publicContext.close();

    // 2. Authenticated workspace views as owner@demo.local
    const authedContext = await createDesktopContext(browser);
    await authenticateAsDemoOwner(authedContext);

    const page = await authedContext.newPage();

    // Dashboard (/dashboard)
    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
    await page
      .getByRole('heading', { name: /workspaces/i })
      .first()
      .waitFor({ state: 'visible', timeout: 15_000 });
    await waitForSpinnersToClear(page);
    await waitForPageReady(page);
    await saveScreenshot(page, 'dashboard.png');

    // Editor view on /demo/engineering/system-architecture
    await page.goto('/demo/engineering/system-architecture', {
      waitUntil: 'domcontentloaded',
    });
    await page
      .locator('.milkdown .ProseMirror')
      .first()
      .waitFor({ state: 'visible', timeout: 20_000 });
    await waitForSpinnersToClear(page);
    await waitForPageReady(page);
    await saveScreenshot(page, 'editor.png');

    // Command palette open over the workspace
    const quickSearchBtn = page.getByRole('button', { name: 'Quick search' });
    await quickSearchBtn.waitFor({ state: 'visible', timeout: 10_000 });
    await quickSearchBtn.click();
    const paletteInput = page
      .locator('[role="dialog"] input, input[placeholder*="Search"]')
      .first();
    await paletteInput.waitFor({ state: 'visible', timeout: 10_000 });
    await paletteInput.fill('Architecture');
    await waitForSpinnersToClear(page);
    await waitForPageReady(page);
    await saveScreenshot(page, 'command-palette.png');

    // Close command palette before opening Share dialog
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);

    // Share dialog (Share tab) on a seeded page
    const shareBtn = page.getByRole('button', { name: 'Share', exact: true });
    await shareBtn.waitFor({ state: 'visible', timeout: 10_000 });
    await shareBtn.click();
    await page
      .getByRole('heading', { name: 'Share page' })
      .waitFor({ state: 'visible', timeout: 10_000 });
    await waitForSpinnersToClear(page);
    await waitForPageReady(page);
    await saveScreenshot(page, 'share-dialog.png');

    // Close share dialog
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);

    // Docked Comments panel (?view=comments)
    await page.goto('/demo/engineering/system-architecture?view=comments', {
      waitUntil: 'domcontentloaded',
    });
    await page
      .getByRole('tab', { name: /Comments/i, selected: true })
      .waitFor({ state: 'visible', timeout: 15_000 });
    await waitForSpinnersToClear(page);
    await waitForPageReady(page);
    await saveScreenshot(page, 'comments-panel.png');

    // Docked Version history panel (?view=history)
    await page.goto('/demo/engineering/system-architecture?view=history', {
      waitUntil: 'domcontentloaded',
    });
    await page
      .getByRole('tab', { name: 'History', selected: true })
      .waitFor({ state: 'visible', timeout: 15_000 });
    await waitForSpinnersToClear(page);
    await waitForPageReady(page);
    await saveScreenshot(page, 'revision-history.png');

    // Slash commands menu (`/`) open in editor — revert cleanly immediately after capture
    await page.goto('/demo/engineering/system-architecture', {
      waitUntil: 'domcontentloaded',
    });
    const editorBody = page.locator('.milkdown .ProseMirror').first();
    await editorBody.waitFor({ state: 'visible', timeout: 20_000 });
    await waitForSpinnersToClear(page);
    await waitForPageReady(page);
    const firstParagraph = editorBody.locator('p').first();
    await firstParagraph.click();
    await firstParagraph.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    });
    await page.keyboard.press('Enter');
    await page.keyboard.type('/');
    await page
      .locator('.milkdown-slash-menu[data-show="true"]')
      .waitFor({ state: 'visible', timeout: 10_000 });
    await page.waitForTimeout(250);
    await saveScreenshot(page, 'slash-commands.png');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    await page.waitForTimeout(300);

    // Share dialog — Make public tab on the already-published Team Handbook page
    await page.goto('/demo/company/team-handbook', {
      waitUntil: 'domcontentloaded',
    });
    await page
      .locator('.milkdown .ProseMirror')
      .first()
      .waitFor({ state: 'visible', timeout: 20_000 });
    await waitForSpinnersToClear(page);
    await waitForPageReady(page);
    const teamShareBtn = page.getByRole('button', {
      name: 'Share',
      exact: true,
    });
    await teamShareBtn.click();
    await page
      .getByRole('heading', { name: 'Share page' })
      .waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByRole('button', { name: /Make public/i }).click();
    await waitForSpinnersToClear(page);
    await waitForPageReady(page);
    await saveScreenshot(page, 'share-public-tab.png');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);

    // Full search page (/demo/search?q=Architecture)
    await page.goto('/demo/search?q=Architecture', {
      waitUntil: 'domcontentloaded',
    });
    await page
      .locator('a[href*="/demo/engineering/system-architecture"]')
      .first()
      .waitFor({ state: 'visible', timeout: 15_000 });
    await waitForSpinnersToClear(page);
    await waitForPageReady(page);
    await saveScreenshot(page, 'full-search.png');

    // Settings: General & Export (/demo/settings)
    await page.goto('/demo/settings', { waitUntil: 'domcontentloaded' });
    await page
      .getByRole('heading', { name: 'General', exact: true })
      .waitFor({ state: 'visible', timeout: 15_000 });
    await waitForSpinnersToClear(page);
    await waitForPageReady(page);
    await saveScreenshot(page, 'workspace-settings.png');

    // Settings: Spaces (/demo/settings/spaces)
    await page.goto('/demo/settings/spaces', { waitUntil: 'domcontentloaded' });
    await page
      .getByRole('heading', { name: 'Spaces', exact: true })
      .waitFor({ state: 'visible', timeout: 15_000 });
    await waitForSpinnersToClear(page);
    await waitForPageReady(page);
    await saveScreenshot(page, 'spaces-settings.png');

    // Settings: Members (/demo/settings/members)
    await page.goto('/demo/settings/members', {
      waitUntil: 'domcontentloaded',
    });
    await page
      .getByRole('heading', { name: 'Members', exact: true })
      .waitFor({ state: 'visible', timeout: 15_000 });
    await waitForSpinnersToClear(page);
    await waitForPageReady(page);
    await saveScreenshot(page, 'members-settings.png');

    // Settings: API Keys & MCP (/demo/settings/api-keys)
    await page.goto('/demo/settings/api-keys', {
      waitUntil: 'domcontentloaded',
    });
    await page
      .getByRole('heading', { name: 'API Keys', exact: true })
      .waitFor({ state: 'visible', timeout: 15_000 });
    await waitForSpinnersToClear(page);
    await waitForPageReady(page);
    await saveScreenshot(page, 'api-keys.png');

    // Settings: Webhooks (/demo/settings/webhooks)
    await page.goto('/demo/settings/webhooks', {
      waitUntil: 'domcontentloaded',
    });
    await page
      .getByRole('heading', { name: 'Webhooks', exact: true })
      .waitFor({ state: 'visible', timeout: 15_000 });
    await waitForSpinnersToClear(page);
    await waitForPageReady(page);
    await saveScreenshot(page, 'webhooks-settings.png');

    // Settings: GitHub Sync (/demo/settings/github)
    await page.goto('/demo/settings/github', { waitUntil: 'domcontentloaded' });
    await page
      .getByRole('heading', { name: 'GitHub Sync', exact: true })
      .waitFor({ state: 'visible', timeout: 15_000 });
    await waitForSpinnersToClear(page);
    await waitForPageReady(page);
    await saveScreenshot(page, 'github-sync-settings.png');

    await authedContext.close();

    console.log('All 17 screenshots captured successfully.');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('[capture-screenshots] Failed:', err);
  process.exit(1);
});
