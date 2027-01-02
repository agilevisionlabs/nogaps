/**
 * Deterministic Playwright screenshot capture script for product documentation.
 *
 * Captures six PNG screenshots of the seeded `demo` workspace into
 * `docs/assets/screenshots/`:
 *   1. editor.png            — /demo/engineering/system-architecture
 *   2. command-palette.png   — Command palette open over the workspace
 *   3. share-dialog.png      — Share dialog open on a seeded page
 *   4. revision-history.png  — Revision history panel open on a seeded page
 *   5. api-keys.png          — /demo/settings/api-keys
 *   6. published-page.png    — /pub/demo/company/team-handbook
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
    // 1–5: Authenticated workspace views as owner@demo.local
    const authedContext = await createDesktopContext(browser);
    await authenticateAsDemoOwner(authedContext);

    const page = await authedContext.newPage();

    // 1. Editor view on /demo/engineering/system-architecture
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

    // 2. Command palette open over the workspace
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

    // 3. Share dialog open on a seeded page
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

    // 4. Revision history panel open on a seeded page
    await page.goto('/demo/engineering/system-architecture?view=history', {
      waitUntil: 'domcontentloaded',
    });
    await page
      .getByRole('tab', { name: 'History', selected: true })
      .waitFor({ state: 'visible', timeout: 15_000 });
    await waitForSpinnersToClear(page);
    await waitForPageReady(page);
    await saveScreenshot(page, 'revision-history.png');

    // 5. API keys settings page at /demo/settings/api-keys
    await page.goto('/demo/settings/api-keys', {
      waitUntil: 'domcontentloaded',
    });
    await page
      .getByRole('heading', { name: 'API Keys' })
      .waitFor({ state: 'visible', timeout: 15_000 });
    await waitForSpinnersToClear(page);
    await waitForPageReady(page);
    await saveScreenshot(page, 'api-keys.png');

    await authedContext.close();

    // 6. Published page at /pub/demo/company/team-handbook (unauthenticated view)
    const publicContext = await createDesktopContext(browser);
    const publicPage = await publicContext.newPage();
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

    console.log('All six screenshots captured successfully.');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('[capture-screenshots] Failed:', err);
  process.exit(1);
});
