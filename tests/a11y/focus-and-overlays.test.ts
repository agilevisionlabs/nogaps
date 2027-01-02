import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  MOBILE_NAV_DRAWER_ID,
  openMobileNav,
  closeMobileNav,
  consumeMobileNavTrigger,
  subscribeMobileNav,
} from '../../apps/web/lib/mobile-nav';

const REPO_ROOT = path.resolve(__dirname, '../..');

async function readRepoFile(relPath: string): Promise<string> {
  return fs.readFile(path.join(REPO_ROOT, relPath), 'utf8');
}

describe('Mobile navigation state & trigger tracking', () => {
  it('syncs open/close state and consumes trigger element once', () => {
    assert.equal(typeof MOBILE_NAV_DRAWER_ID, 'string');
    assert.ok(MOBILE_NAV_DRAWER_ID.length > 0);

    const states: boolean[] = [];
    const unsubscribe = subscribeMobileNav((open) => states.push(open));
    try {
      const fakeTrigger = { isConnected: true } as unknown as HTMLElement;
      openMobileNav(fakeTrigger);
      assert.equal(states.at(-1), true);
      assert.equal(consumeMobileNavTrigger(), fakeTrigger);
      assert.equal(consumeMobileNavTrigger(), null);

      closeMobileNav();
      assert.equal(states.at(-1), false);
    } finally {
      closeMobileNav();
      consumeMobileNavTrigger();
      unsubscribe();
    }
  });
});

describe('WCAG 2.2 overlay, ConfirmAction, and focus-visible contracts', () => {
  it('uses Radix Dialog for the mobile drawer with synced trigger ARIA attributes', async () => {
    const shell = await readRepoFile('apps/web/components/workspace-shell.tsx');
    assert.match(shell, /@radix-ui\/react-dialog/);
    assert.match(shell, /<Dialog\.Root/);
    assert.match(shell, /<Dialog\.Portal>/);
    assert.match(shell, /<Dialog\.Overlay[^>]*z-30[^>]*md:hidden/);
    assert.match(shell, /<Dialog\.Content[^>]*id=\{MOBILE_NAV_DRAWER_ID\}/);
    assert.match(shell, /z-40[^"]*md:hidden/);
    assert.match(
      shell,
      /<Dialog\.Title className="sr-only">\s*Workspace navigation\s*<\/Dialog\.Title>/
    );
    assert.match(shell, /<Dialog\.Close asChild>/);
    assert.match(shell, /aria-expanded=\{mobileOpen\}/);
    assert.match(shell, /aria-controls=\{MOBILE_NAV_DRAWER_ID\}/);

    const page = await readRepoFile(
      'apps/web/app/(app)/[workspaceSlug]/[spaceSlug]/[...pagePath]/page.tsx'
    );
    assert.match(page, /subscribeMobileNav/);
    assert.match(page, /aria-expanded=\{mobileNavOpen\}/);
    assert.match(page, /aria-controls=\{MOBILE_NAV_DRAWER_ID\}/);
  });

  it('uses ConfirmAction across all 9 inline Settings confirmations', async () => {
    const confirmAction = await readRepoFile(
      'apps/web/components/ui/confirm-action.tsx'
    );
    assert.match(confirmAction, /cancelRef\.current\?\.focus\(\)/);
    assert.match(confirmAction, /triggerRef\.current\?\.focus\(\)/);
    assert.match(confirmAction, /event\.key === 'Escape'/);

    const settingsExpectations: Array<{ file: string; count: number }> = [
      {
        file: 'apps/web/app/(app)/[workspaceSlug]/settings/members/page.tsx',
        count: 2,
      },
      {
        file: 'apps/web/app/(app)/[workspaceSlug]/settings/spaces/page.tsx',
        count: 2,
      },
      {
        file: 'apps/web/app/(app)/[workspaceSlug]/settings/api-keys/page.tsx',
        count: 2,
      },
      {
        file: 'apps/web/app/(app)/[workspaceSlug]/settings/github/page.tsx',
        count: 1,
      },
      {
        file: 'apps/web/app/(app)/[workspaceSlug]/settings/webhooks/page.tsx',
        count: 2,
      },
    ];

    let total = 0;
    for (const { file, count } of settingsExpectations) {
      const content = await readRepoFile(file);
      const matches = content.match(/<ConfirmAction\b/g) ?? [];
      assert.equal(
        matches.length,
        count,
        `Expected ${count} <ConfirmAction> usages in ${file}, found ${matches.length}`
      );
      total += matches.length;
    }
    assert.equal(total, 9);
  });

  it('uses Radix Popover for the editor link popover and preserves focus-visible on page title', async () => {
    const page = await readRepoFile(
      'apps/web/app/(app)/[workspaceSlug]/[spaceSlug]/[...pagePath]/page.tsx'
    );
    assert.match(page, /@radix-ui\/react-popover/);
    assert.match(page, /<Popover\.Root/);
    assert.match(page, /<Popover\.Trigger asChild>/);
    assert.match(page, /<Popover\.Content/);
    assert.match(page, /<Popover\.Close asChild>/);
    assert.match(page, /onOpenAutoFocus=/);
    assert.match(page, /onCloseAutoFocus=/);
    assert.doesNotMatch(
      page,
      /outline:\s*'none'/,
      'Expected no inline outline: none overrides in page.tsx'
    );
  });

  it('removes outline: none from sidebar inputs and uses data-[highlighted] in page-tree dropdown', async () => {
    const pageTree = await readRepoFile(
      'apps/web/components/sidebar/page-tree.tsx'
    );
    assert.doesNotMatch(
      pageTree,
      /outline:\s*'none'/,
      'Expected no inline outline: none overrides in page-tree.tsx'
    );
    assert.match(pageTree, /data-\[highlighted\]:bg-\[var\(--bg-secondary\)\]/);
    assert.match(
      pageTree,
      /data-\[highlighted\]:outline-2 data-\[highlighted\]:outline-\[var\(--accent\)\]/
    );

    const sidebar = await readRepoFile('apps/web/components/sidebar/index.tsx');
    assert.doesNotMatch(
      sidebar,
      /outline:\s*'none'/,
      'Expected no inline outline: none overrides in sidebar/index.tsx'
    );
  });

  it('defines .milkdown .editor:focus-visible instead of stripping focus outline', async () => {
    const css = await readRepoFile(
      'apps/web/components/editor/editor-styles.css'
    );
    assert.doesNotMatch(
      css,
      /\.milkdown \.editor:focus\s*\{\s*outline:\s*none;\s*\}/
    );
    assert.match(
      css,
      /\.milkdown \.editor:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--accent\)/
    );
  });
});
