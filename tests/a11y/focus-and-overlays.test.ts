import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import ts from 'typescript';
import {
  MOBILE_NAV_DRAWER_ID,
  DESKTOP_NAV_MEDIA_QUERY,
  openMobileNav,
  closeMobileNav,
  consumeMobileNavTrigger,
  subscribeMobileNav,
  bindMobileNavDesktopClose,
  type MediaQueryListLike,
} from '../../apps/web/lib/mobile-nav';
import {
  ConfirmAction,
  handleConfirmActionCancel,
  handleConfirmActionKeyDown,
  runConfirmAction,
} from '../../apps/web/components/ui/confirm-action';

const webRequire = createRequire(
  path.resolve(__dirname, '../../apps/web/package.json')
);
const { createElement } = webRequire('react') as {
  createElement: (
    type: unknown,
    props: Record<string, unknown> | null,
    ...children: unknown[]
  ) => unknown;
};
const { renderToStaticMarkup } = webRequire('react-dom/server') as {
  renderToStaticMarkup: (element: unknown) => string;
};

function createMockMediaQueryList(initialMatches: boolean) {
  const listeners = new Set<(event: { matches: boolean }) => void>();
  const mql: MediaQueryListLike & {
    dispatchChange: (matches: boolean) => void;
    listenerCount: () => number;
  } = {
    matches: initialMatches,
    addEventListener(_type, listener) {
      listeners.add(listener);
    },
    removeEventListener(_type, listener) {
      listeners.delete(listener);
    },
    dispatchChange(matches: boolean) {
      mql.matches = matches;
      for (const listener of [...listeners]) {
        listener({ matches });
      }
    },
    listenerCount() {
      return listeners.size;
    },
  };
  return mql;
}

describe('Mobile navigation state, trigger tracking, and desktop auto-close', () => {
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

  it('auto-closes the mobile drawer when viewport crosses >= 768px and cleans up listeners', () => {
    let observedQuery = '';
    const mql = createMockMediaQueryList(false);
    const states: boolean[] = [];
    let autoCloseCount = 0;

    const unsubNav = subscribeMobileNav((open) => states.push(open));
    const unsubDesktop = bindMobileNavDesktopClose(
      () => {
        autoCloseCount += 1;
      },
      (query) => {
        observedQuery = query;
        return mql;
      }
    );

    try {
      assert.equal(observedQuery, DESKTOP_NAV_MEDIA_QUERY);
      assert.equal(mql.listenerCount(), 1);

      // Open drawer on mobile (< 768px)
      openMobileNav();
      assert.equal(states.at(-1), true);
      assert.equal(autoCloseCount, 0);

      // Cross into desktop (>= 768px): drawer must close so modal overlay does not trap desktop UI
      mql.dispatchChange(true);
      assert.equal(states.at(-1), false);
      assert.equal(autoCloseCount, 1);

      // Crossing back to mobile should not reopen the drawer
      mql.dispatchChange(false);
      assert.equal(states.at(-1), false);
      assert.equal(autoCloseCount, 1);

      // Crossing to desktop while already closed should not fire onAutoClose
      mql.dispatchChange(true);
      assert.equal(autoCloseCount, 1);

      // Attempting to open while already at desktop immediately closes
      openMobileNav();
      assert.equal(states.at(-1), false);
      assert.equal(autoCloseCount, 2);
    } finally {
      unsubDesktop();
      assert.equal(mql.listenerCount(), 0);
      closeMobileNav();
      consumeMobileNavTrigger();
      unsubNav();
    }
  });
});

describe('ConfirmAction rendering and interaction handlers', () => {
  it('renders an accessible trigger button initially without showing the confirmation group', () => {
    const html = renderToStaticMarkup(
      createElement(ConfirmAction, {
        trigger: 'Delete space',
        triggerAriaLabel: 'Delete space Docs',
        triggerTitle: 'Delete space',
        confirmLabel: 'Confirm delete',
        onConfirm: () => {},
      })
    );

    assert.match(html, /^<button\b/);
    assert.match(html, /type="button"/);
    assert.match(html, /aria-label="Delete space Docs"/);
    assert.match(html, /title="Delete space"/);
    assert.match(html, />Delete space<\/button>$/);
    assert.doesNotMatch(html, /role="group"/);
    assert.doesNotMatch(html, /Confirm delete/);
  });

  it('disables the trigger button when disabled or isPending is true', () => {
    const disabledHtml = renderToStaticMarkup(
      createElement(ConfirmAction, {
        trigger: 'Revoke',
        confirmLabel: 'Confirm',
        disabled: true,
        onConfirm: () => {},
      })
    );
    assert.match(disabledHtml, /\bdisabled=""/);

    const pendingHtml = renderToStaticMarkup(
      createElement(ConfirmAction, {
        trigger: 'Revoke',
        confirmLabel: 'Confirm',
        isPending: true,
        onConfirm: () => {},
      })
    );
    assert.match(pendingHtml, /\bdisabled=""/);
  });

  it('cancels and restores focus on Cancel click and Escape key, ignoring other keys', () => {
    let confirming = true;
    let restoreFocusCalls = 0;

    const deps = {
      isPending: false,
      setConfirming: (next: boolean) => {
        confirming = next;
      },
      markRestoreFocus: () => {
        restoreFocusCalls += 1;
      },
    };

    // Non-Escape key does not dismiss
    let prevented = false;
    let stopped = false;
    handleConfirmActionKeyDown(
      {
        key: 'Enter',
        preventDefault: () => {
          prevented = true;
        },
        stopPropagation: () => {
          stopped = true;
        },
      },
      deps
    );
    assert.equal(confirming, true);
    assert.equal(restoreFocusCalls, 0);
    assert.equal(prevented, false);
    assert.equal(stopped, false);

    // Escape key stops propagation, prevents default, closes confirmation, and marks focus restore
    handleConfirmActionKeyDown(
      {
        key: 'Escape',
        preventDefault: () => {
          prevented = true;
        },
        stopPropagation: () => {
          stopped = true;
        },
      },
      deps
    );
    assert.equal(prevented, true);
    assert.equal(stopped, true);
    assert.equal(confirming, false);
    assert.equal(restoreFocusCalls, 1);

    // Direct Cancel click closes confirmation and marks focus restore
    confirming = true;
    handleConfirmActionCancel(deps);
    assert.equal(confirming, false);
    assert.equal(restoreFocusCalls, 2);
  });

  it('ignores cancel and Escape while isPending is true', () => {
    let confirming = true;
    let restoreFocusCalls = 0;

    const deps = {
      isPending: true,
      setConfirming: (next: boolean) => {
        confirming = next;
      },
      markRestoreFocus: () => {
        restoreFocusCalls += 1;
      },
    };

    handleConfirmActionCancel(deps);
    assert.equal(confirming, true);
    assert.equal(restoreFocusCalls, 0);

    handleConfirmActionKeyDown(
      {
        key: 'Escape',
        preventDefault: () => {},
        stopPropagation: () => {},
      },
      deps
    );
    assert.equal(confirming, true);
    assert.equal(restoreFocusCalls, 0);
  });

  it('closes and restores focus when onConfirm resolves, and stays open when it rejects', async () => {
    let confirming = true;
    let restoreFocusCalls = 0;
    let confirmCalls = 0;

    await runConfirmAction({
      onConfirm: async () => {
        confirmCalls += 1;
      },
      setConfirming: (next) => {
        confirming = next;
      },
      markRestoreFocus: () => {
        restoreFocusCalls += 1;
      },
    });
    assert.equal(confirmCalls, 1);
    assert.equal(confirming, false);
    assert.equal(restoreFocusCalls, 1);

    confirming = true;
    restoreFocusCalls = 0;
    await runConfirmAction({
      onConfirm: async () => {
        throw new Error('network error');
      },
      setConfirming: (next) => {
        confirming = next;
      },
      markRestoreFocus: () => {
        restoreFocusCalls += 1;
      },
    });
    assert.equal(confirming, true);
    assert.equal(restoreFocusCalls, 0);
  });
});

const REPO_ROOT = path.resolve(__dirname, '../..');
const WEB_ROOT = path.join(REPO_ROOT, 'apps/web');
const GLOBALS_CSS_PATH = path.join(WEB_ROOT, 'app/globals.css');
const DROPDOWN_MENU_UI_PATH = path.join(
  WEB_ROOT,
  'components/ui/dropdown-menu.tsx'
);

const INTERACTIVE_TAGS = new Set([
  'input',
  'textarea',
  'select',
  'button',
  'a',
  'Link',
  'DropdownMenu.Item',
  'MenuItem',
]);

async function collectTsxFiles(dir: string): Promise<string[]> {
  const results: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.next') {
      continue;
    }
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectTsxFiles(fullPath)));
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      results.push(fullPath);
    }
  }
  return results;
}

function getPropertyNameText(name: ts.PropertyName): string | null {
  if (
    ts.isIdentifier(name) ||
    ts.isStringLiteral(name) ||
    ts.isNumericLiteral(name)
  ) {
    return name.text;
  }
  return null;
}

function hasInlineOutlineNone(styleAttr: ts.JsxAttribute): boolean {
  const init = styleAttr.initializer;
  if (!init || !ts.isJsxExpression(init) || !init.expression) {
    return false;
  }

  let found = false;
  function visitStyleExpr(node: ts.Node) {
    if (found) return;
    if (ts.isPropertyAssignment(node)) {
      const propName = getPropertyNameText(node.name);
      if (propName === 'outline') {
        const value = node.initializer;
        if (
          ts.isStringLiteral(value) ||
          ts.isNoSubstitutionTemplateLiteral(value)
        ) {
          const normalized = value.text.trim().toLowerCase();
          if (normalized === 'none' || normalized === '0') {
            found = true;
            return;
          }
        } else if (ts.isNumericLiteral(value) && value.text === '0') {
          found = true;
          return;
        }
      }
    }
    ts.forEachChild(node, visitStyleExpr);
  }

  visitStyleExpr(init.expression);
  return found;
}

function extractClassNameStrings(classAttr: ts.JsxAttribute): string[] {
  const init = classAttr.initializer;
  if (!init) return [];
  if (ts.isStringLiteral(init)) {
    return [init.text];
  }
  if (!ts.isJsxExpression(init) || !init.expression) {
    return [];
  }

  const chunks: string[] = [];
  function visitClassExpr(node: ts.Node) {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      chunks.push(node.text);
    }
    ts.forEachChild(node, visitClassExpr);
  }

  visitClassExpr(init.expression);
  return chunks;
}

function findFocusIndicatorViolations(
  source: string,
  relPath: string
): string[] {
  const sourceFile = ts.createSourceFile(
    relPath,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const violations: string[] = [];

  function inspectElement(
    node: ts.JsxOpeningElement | ts.JsxSelfClosingElement
  ) {
    const tagName = node.tagName.getText(sourceFile);
    if (!INTERACTIVE_TAGS.has(tagName)) {
      return;
    }

    const line =
      sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line +
      1;
    let combinedClassName = '';

    for (const prop of node.attributes.properties) {
      if (!ts.isJsxAttribute(prop)) continue;
      const attrName = prop.name.getText(sourceFile);

      if (attrName === 'style' && hasInlineOutlineNone(prop)) {
        violations.push(
          `${relPath}:${line}: <${tagName}> uses inline style outline: 'none'`
        );
      }

      if (attrName === 'className') {
        combinedClassName = extractClassNameStrings(prop).join(' ');
      }
    }

    if (combinedClassName) {
      const hasLowContrastRing =
        /\bfocus(?:-visible)?:ring-\[var\(--(?:accent-light|bg-secondary|danger-bg-subtle)\)\]/.test(
          combinedClassName
        );
      if (hasLowContrastRing) {
        violations.push(
          `${relPath}:${line}: <${tagName}> uses low-contrast focus ring token`
        );
      }

      const hasOutlineNone = /\b(?:focus:|focus-visible:)?outline-none\b/.test(
        combinedClassName
      );
      const hasCompliantOutline =
        /\bfocus-ring-(?:control|menu-item)\b/.test(combinedClassName) ||
        /outline-\[var\(--accent-text\)\]/.test(combinedClassName);

      if (hasOutlineNone && !hasCompliantOutline) {
        violations.push(
          `${relPath}:${line}: <${tagName}> suppresses outline with outline-none without a compliant --accent-text outline`
        );
      }
    }

    if (
      tagName === 'DropdownMenu.Item' &&
      !combinedClassName.includes('focus-ring-menu-item') &&
      !/outline-\[var\(--accent-text\)\]/.test(combinedClassName)
    ) {
      violations.push(
        `${relPath}:${line}: <DropdownMenu.Item> must use shared MenuItem or .focus-ring-menu-item`
      );
    }
  }

  function walk(node: ts.Node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      inspectElement(node);
    }
    ts.forEachChild(node, walk);
  }

  walk(sourceFile);
  return violations;
}

describe('Focus-ring utilities, shared MenuItem, and static outline-suppression guards', () => {
  it('defines .focus-ring-control and .focus-ring-menu-item in globals.css with 2px solid var(--accent-text)', async () => {
    const css = await fs.readFile(GLOBALS_CSS_PATH, 'utf8');
    const controlMatch =
      /\.focus-ring-control:focus-visible\s*\{([^}]+)\}/.exec(css);
    assert.ok(
      controlMatch,
      'Expected .focus-ring-control:focus-visible rule in globals.css'
    );
    assert.match(
      controlMatch[1],
      /outline\s*:\s*2px\s+solid\s+var\(--accent-text\)/
    );
    assert.match(controlMatch[1], /outline-offset\s*:\s*2px/);

    const menuMatch =
      /\.focus-ring-menu-item\[data-highlighted\],\s*\.focus-ring-menu-item:focus-visible\s*\{([^}]+)\}/.exec(
        css
      );
    assert.ok(
      menuMatch,
      'Expected .focus-ring-menu-item[data-highlighted], .focus-ring-menu-item:focus-visible rule in globals.css'
    );
    assert.match(
      menuMatch[1],
      /outline\s*:\s*2px\s+solid\s+var\(--accent-text\)/
    );
    assert.match(menuMatch[1], /outline-offset\s*:\s*-2px/);
  });

  it('exports MenuItem in apps/web/components/ui/dropdown-menu.tsx using .focus-ring-menu-item', async () => {
    const source = await fs.readFile(DROPDOWN_MENU_UI_PATH, 'utf8');
    assert.match(source, /export const MenuItem\b/);
    assert.match(source, /focus-ring-menu-item/);
    assert.doesNotMatch(source, /outline:\s*['"]none['"]/);
    assert.doesNotMatch(source, /\boutline-none\b/);
  });

  it('has zero outline-suppression or low-contrast focus ring violations across apps/web/ TSX files', async () => {
    const files = await collectTsxFiles(WEB_ROOT);
    assert.ok(files.length > 20, 'Expected full-tree TSX scan of apps/web/');

    const violations: string[] = [];
    for (const absPath of files) {
      const relPath = path.relative(REPO_ROOT, absPath);
      const source = await fs.readFile(absPath, 'utf8');
      violations.push(...findFocusIndicatorViolations(source, relPath));
    }

    assert.deepEqual(
      violations,
      [],
      `Focus visibility violations found:\n${violations.join('\n')}`
    );
  });

  it('rejects outline suppression and low-contrast focus ring fixtures while allowing Dialog.Content roots', () => {
    const badFixtures = [
      `export const A = () => <DropdownMenu.Item style={{ outline: 'none' }}>Star</DropdownMenu.Item>;`,
      `export const B = () => <DropdownMenu.Item className="outline-none data-[highlighted]:bg-[var(--bg-secondary)]">Sign out</DropdownMenu.Item>;`,
      `export const C = () => <textarea className="focus:outline-none focus:ring-2 focus:ring-[var(--accent-light)]" />;`,
      `export const D = () => <select className="focus:outline-none focus:ring-1" />;`,
      `export const E = () => <input className="focus:ring-2 focus:ring-[var(--bg-secondary)]" />;`,
      `export const F = () => <button className="focus:ring-2 focus:ring-[var(--danger-bg-subtle)]">Delete</button>;`,
      `export const G = () => <input style={{ outline: 'none' }} />;`,
    ];

    for (const fixture of badFixtures) {
      const found = findFocusIndicatorViolations(fixture, 'synthetic-bad.tsx');
      assert.ok(
        found.length > 0,
        `Expected static focus guard to reject fixture: ${fixture}`
      );
    }

    const goodFixtures = [
      `export const Modal = () => <Dialog.Content className="focus:outline-none">Body</Dialog.Content>;`,
      `export const Control = () => <input className="focus-ring-control rounded-md border px-2 py-1" />;`,
      `export const SharedItem = () => <MenuItem variant="danger">Delete</MenuItem>;`,
      `export const ExplicitOutline = () => <button className="outline-none focus-visible:outline-2 focus-visible:outline-[var(--accent-text)]">Go</button>;`,
    ];

    for (const fixture of goodFixtures) {
      const found = findFocusIndicatorViolations(fixture, 'synthetic-good.tsx');
      assert.deepEqual(
        found,
        [],
        `Expected static focus guard to allow fixture: ${fixture}`
      );
    }
  });
});
