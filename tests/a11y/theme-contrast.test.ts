import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

interface ContrastPair {
  label: string;
  fg: string;
  bg: string;
  minRatio: number;
}

const REPO_ROOT = path.resolve(__dirname, '../..');
const GLOBALS_CSS_PATH = path.join(REPO_ROOT, 'apps/web/app/globals.css');

const AUDITED_COMPONENT_FILES = [
  'apps/web/app/(app)/[workspaceSlug]/search/page.tsx',
  'apps/web/components/comments/comment-thread.tsx',
  'apps/web/components/comments/comment-section.tsx',
  'apps/web/components/sharing/share-dialog.tsx',
  'apps/web/app/pub/[workspaceSlug]/[...pagePath]/password-gate.tsx',
  'apps/web/app/pub/link/[token]/share-link-client.tsx',
  'apps/web/app/pub/link/[token]/page.tsx',
  'apps/web/app/pub/[workspaceSlug]/[...pagePath]/page.tsx',
  'apps/web/app/pub/[workspaceSlug]/[...pagePath]/published-page-view.tsx',
  'apps/web/components/ui/form-field.tsx',
  'apps/web/components/sidebar/index.tsx',
  'apps/web/components/sidebar/page-tree.tsx',
  'apps/web/components/search-dialog.tsx',
];

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function extractCustomProperties(blockBody: string): Record<string, string> {
  const tokens: Record<string, string> = {};
  const regex = /(--[a-zA-Z0-9-]+)\s*:\s*([^;]+);/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(blockBody)) !== null) {
    tokens[match[1]] = match[2].trim();
  }
  return tokens;
}

function extractBraceBlock(source: string, openBraceIndex: number): string {
  let depth = 0;
  for (let i = openBraceIndex; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) {
        return source.slice(openBraceIndex + 1, i);
      }
    }
  }
  throw new Error('Unmatched brace in globals.css');
}

function parseThemeTokens(css: string): {
  light: Record<string, string>;
  dark: Record<string, string>;
} {
  const clean = stripCssComments(css);

  const darkMediaMatch =
    /@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)\s*\{/.exec(clean);
  assert.ok(
    darkMediaMatch,
    'Expected @media (prefers-color-scheme: dark) block'
  );

  const darkMediaOpen = darkMediaMatch.index + darkMediaMatch[0].length - 1;
  const darkMediaBody = extractBraceBlock(clean, darkMediaOpen);
  const darkRootMatch = /:root\s*\{/.exec(darkMediaBody);
  assert.ok(darkRootMatch, 'Expected :root block inside dark media query');
  const darkRootBody = extractBraceBlock(
    darkMediaBody,
    darkRootMatch.index + darkRootMatch[0].length - 1
  );

  // Extract light :root block outside the dark media query
  const withoutDarkMedia =
    clean.slice(0, darkMediaMatch.index) +
    clean.slice(darkMediaOpen + darkMediaBody.length + 2);
  const lightRootMatch = /:root\s*\{/.exec(withoutDarkMedia);
  assert.ok(lightRootMatch, 'Expected top-level :root block for light theme');
  const lightRootBody = extractBraceBlock(
    withoutDarkMedia,
    lightRootMatch.index + lightRootMatch[0].length - 1
  );

  const light = extractCustomProperties(lightRootBody);
  const dark = { ...light, ...extractCustomProperties(darkRootBody) };
  return { light, dark };
}

function parseColor(value: string): RgbaColor {
  const trimmed = value.trim().toLowerCase();

  const hex6 = /^#([0-9a-f]{6})$/.exec(trimmed);
  if (hex6) {
    const n = parseInt(hex6[1], 16);
    return {
      r: (n >> 16) & 255,
      g: (n >> 8) & 255,
      b: n & 255,
      a: 1,
    };
  }

  const hex3 = /^#([0-9a-f]{3})$/.exec(trimmed);
  if (hex3) {
    const [r, g, b] = hex3[1].split('').map((c) => parseInt(c + c, 16));
    return { r, g, b, a: 1 };
  }

  const rgba =
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/.exec(
      trimmed
    );
  if (rgba) {
    return {
      r: Number(rgba[1]),
      g: Number(rgba[2]),
      b: Number(rgba[3]),
      a: rgba[4] !== undefined ? Number(rgba[4]) : 1,
    };
  }

  throw new Error(`Unsupported color format: "${value}"`);
}

function compositeOver(fg: RgbaColor, bg: RgbaColor): RgbaColor {
  if (fg.a >= 1) return fg;
  return {
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  };
}

function relativeLuminance(color: RgbaColor): number {
  const linearize = (channel: number): number => {
    const srgb = channel / 255;
    return srgb <= 0.04045
      ? srgb / 12.92
      : Math.pow((srgb + 0.055) / 1.055, 2.4);
  };
  return (
    0.2126 * linearize(color.r) +
    0.7152 * linearize(color.g) +
    0.0722 * linearize(color.b)
  );
}

function contrastRatio(fgRaw: string, bgRaw: string): number {
  const bg = parseColor(bgRaw);
  assert.equal(bg.a, 1, `Background color must be opaque, got "${bgRaw}"`);
  const fg = compositeOver(parseColor(fgRaw), bg);
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function resolveColor(
  tokens: Record<string, string>,
  tokenOrColor: string
): string {
  if (tokenOrColor.startsWith('--')) {
    const val = tokens[tokenOrColor];
    assert.ok(val, `Missing CSS custom property ${tokenOrColor}`);
    return val;
  }
  return tokenOrColor;
}

const TOKEN_CONTRAST_PAIRS: ContrastPair[] = [
  // Normal text (>= 4.5:1, WCAG 2.2 SC 1.4.3 / Technique G18)
  {
    label: 'text-primary on bg-primary',
    fg: '--text-primary',
    bg: '--bg-primary',
    minRatio: 4.5,
  },
  {
    label: 'text-primary on bg-secondary',
    fg: '--text-primary',
    bg: '--bg-secondary',
    minRatio: 4.5,
  },
  {
    label: 'text-primary on bg-tertiary',
    fg: '--text-primary',
    bg: '--bg-tertiary',
    minRatio: 4.5,
  },
  {
    label: 'text-secondary on bg-primary',
    fg: '--text-secondary',
    bg: '--bg-primary',
    minRatio: 4.5,
  },
  {
    label: 'text-secondary on bg-secondary',
    fg: '--text-secondary',
    bg: '--bg-secondary',
    minRatio: 4.5,
  },
  {
    label: 'text-secondary on bg-tertiary',
    fg: '--text-secondary',
    bg: '--bg-tertiary',
    minRatio: 4.5,
  },
  {
    label: 'text-tertiary on bg-primary',
    fg: '--text-tertiary',
    bg: '--bg-primary',
    minRatio: 4.5,
  },
  {
    label: 'text-tertiary on bg-secondary',
    fg: '--text-tertiary',
    bg: '--bg-secondary',
    minRatio: 4.5,
  },
  {
    label: 'text-tertiary on bg-tertiary',
    fg: '--text-tertiary',
    bg: '--bg-tertiary',
    minRatio: 4.5,
  },
  {
    label: 'text-danger on bg-primary',
    fg: '--text-danger',
    bg: '--bg-primary',
    minRatio: 4.5,
  },
  {
    label: 'text-danger on bg-secondary',
    fg: '--text-danger',
    bg: '--bg-secondary',
    minRatio: 4.5,
  },
  {
    label: 'text-danger on bg-tertiary',
    fg: '--text-danger',
    bg: '--bg-tertiary',
    minRatio: 4.5,
  },
  {
    label: 'text-info on bg-info',
    fg: '--text-info',
    bg: '--bg-info',
    minRatio: 4.5,
  },
  {
    label: 'purple-text on purple-bg',
    fg: '--purple-text',
    bg: '--purple-bg',
    minRatio: 4.5,
  },
  {
    label: 'teal-text on teal-bg',
    fg: '--teal-text',
    bg: '--teal-bg',
    minRatio: 4.5,
  },
  {
    label: 'amber-text on amber-bg',
    fg: '--amber-text',
    bg: '--amber-bg',
    minRatio: 4.5,
  },
  {
    label: 'accent-text on bg-primary',
    fg: '--accent-text',
    bg: '--bg-primary',
    minRatio: 4.5,
  },
  {
    label: 'accent-text on bg-secondary',
    fg: '--accent-text',
    bg: '--bg-secondary',
    minRatio: 4.5,
  },
  {
    label: 'accent-text on accent-light',
    fg: '--accent-text',
    bg: '--accent-light',
    minRatio: 4.5,
  },
  {
    label: 'editor-text on editor-bg',
    fg: '--editor-text',
    bg: '--editor-bg',
    minRatio: 4.5,
  },
  {
    label: 'editor-text on editor-surface',
    fg: '--editor-text',
    bg: '--editor-surface',
    minRatio: 4.5,
  },
  {
    label: 'editor-text on editor-muted',
    fg: '--editor-text',
    bg: '--editor-muted',
    minRatio: 4.5,
  },
  {
    label: 'editor-text-strong on editor-bg',
    fg: '--editor-text-strong',
    bg: '--editor-bg',
    minRatio: 4.5,
  },
  {
    label: 'editor-text-strong on editor-muted',
    fg: '--editor-text-strong',
    bg: '--editor-muted',
    minRatio: 4.5,
  },
  {
    label: 'editor-text-muted on editor-bg',
    fg: '--editor-text-muted',
    bg: '--editor-bg',
    minRatio: 4.5,
  },
  {
    label: 'editor-text-muted on editor-muted',
    fg: '--editor-text-muted',
    bg: '--editor-muted',
    minRatio: 4.5,
  },

  // Button text (>= 4.5:1, WCAG 2.2 SC 1.4.3 / Technique G18)
  {
    label: 'white text on accent button',
    fg: '#ffffff',
    bg: '--accent',
    minRatio: 4.5,
  },
  {
    label: 'white text on accent-hover button',
    fg: '#ffffff',
    bg: '--accent-hover',
    minRatio: 4.5,
  },

  // Focus ring (>= 3.0:1, WCAG 2.2 SC 1.4.11 / Technique G195)
  {
    label: 'focus-visible accent-text on bg-primary',
    fg: '--accent-text',
    bg: '--bg-primary',
    minRatio: 3.0,
  },
  {
    label: 'focus-visible accent-text on bg-secondary',
    fg: '--accent-text',
    bg: '--bg-secondary',
    minRatio: 3.0,
  },
  {
    label: 'focus-visible accent-text on bg-tertiary',
    fg: '--accent-text',
    bg: '--bg-tertiary',
    minRatio: 3.0,
  },

  // UI borders & non-text contrast (>= 3.0:1, WCAG 2.2 SC 1.4.11 / Techniques G207, G209)
  {
    label: 'border-weak on bg-primary',
    fg: '--border-weak',
    bg: '--bg-primary',
    minRatio: 3.0,
  },
  {
    label: 'border-weak on bg-secondary',
    fg: '--border-weak',
    bg: '--bg-secondary',
    minRatio: 3.0,
  },
  {
    label: 'border-weak on bg-tertiary',
    fg: '--border-weak',
    bg: '--bg-tertiary',
    minRatio: 3.0,
  },
  {
    label: 'border-mid on bg-primary',
    fg: '--border-mid',
    bg: '--bg-primary',
    minRatio: 3.0,
  },
  {
    label: 'border-mid on bg-secondary',
    fg: '--border-mid',
    bg: '--bg-secondary',
    minRatio: 3.0,
  },
  {
    label: 'border-mid on bg-tertiary',
    fg: '--border-mid',
    bg: '--bg-tertiary',
    minRatio: 3.0,
  },
  {
    label: 'border-strong on bg-primary',
    fg: '--border-strong',
    bg: '--bg-primary',
    minRatio: 3.0,
  },
  {
    label: 'border-strong on bg-secondary',
    fg: '--border-strong',
    bg: '--bg-secondary',
    minRatio: 3.0,
  },
  {
    label: 'border-strong on bg-tertiary',
    fg: '--border-strong',
    bg: '--bg-tertiary',
    minRatio: 3.0,
  },
  {
    label: 'border-info on bg-info',
    fg: '--border-info',
    bg: '--bg-info',
    minRatio: 3.0,
  },
  {
    label: 'text-danger border on bg-primary',
    fg: '--text-danger',
    bg: '--bg-primary',
    minRatio: 3.0,
  },
  {
    label: 'text-danger border on bg-secondary',
    fg: '--text-danger',
    bg: '--bg-secondary',
    minRatio: 3.0,
  },
];

describe('WCAG 2.2 AA theme token contrast (globals.css)', () => {
  it('passes all light-theme token contrast pairs', async () => {
    const css = await fs.readFile(GLOBALS_CSS_PATH, 'utf8');
    const { light } = parseThemeTokens(css);

    const failures: string[] = [];
    for (const pair of TOKEN_CONTRAST_PAIRS) {
      const fgVal = resolveColor(light, pair.fg);
      const bgVal = resolveColor(light, pair.bg);
      const ratio = contrastRatio(fgVal, bgVal);
      if (ratio < pair.minRatio) {
        failures.push(
          `[light] ${pair.label} (${pair.fg}=${fgVal} on ${pair.bg}=${bgVal}): ${ratio.toFixed(2)}:1 < ${pair.minRatio}:1`
        );
      }
    }

    assert.deepEqual(
      failures,
      [],
      `Light-theme contrast failures:\n${failures.join('\n')}`
    );
  });

  it('passes all dark-theme token contrast pairs', async () => {
    const css = await fs.readFile(GLOBALS_CSS_PATH, 'utf8');
    const { dark } = parseThemeTokens(css);

    const failures: string[] = [];
    for (const pair of TOKEN_CONTRAST_PAIRS) {
      const fgVal = resolveColor(dark, pair.fg);
      const bgVal = resolveColor(dark, pair.bg);
      const ratio = contrastRatio(fgVal, bgVal);
      if (ratio < pair.minRatio) {
        failures.push(
          `[dark] ${pair.label} (${pair.fg}=${fgVal} on ${pair.bg}=${bgVal}): ${ratio.toFixed(2)}:1 < ${pair.minRatio}:1`
        );
      }
    }

    assert.deepEqual(
      failures,
      [],
      `Dark-theme contrast failures:\n${failures.join('\n')}`
    );
  });

  it('passes WCAG 2.2 AA contrast for semantic diff tokens in light and dark themes', async () => {
    const css = await fs.readFile(GLOBALS_CSS_PATH, 'utf8');
    const themes = parseThemeTokens(css);

    const failures: string[] = [];
    for (const [mode, tokens] of Object.entries(themes)) {
      const editorMuted = parseColor(resolveColor(tokens, '--editor-muted'));
      const addedBg = compositeOver(
        parseColor(resolveColor(tokens, '--diff-added-bg')),
        editorMuted
      );
      const removedBg = compositeOver(
        parseColor(resolveColor(tokens, '--diff-removed-bg')),
        editorMuted
      );
      const toRgb = (c: RgbaColor) =>
        `rgb(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)})`;

      const diffPairs: ContrastPair[] = [
        {
          label: 'diff-added-text on diff-added-bg (over editor-muted)',
          fg: resolveColor(tokens, '--diff-added-text'),
          bg: toRgb(addedBg),
          minRatio: 4.5,
        },
        {
          label: 'diff-removed-text on diff-removed-bg (over editor-muted)',
          fg: resolveColor(tokens, '--diff-removed-text'),
          bg: toRgb(removedBg),
          minRatio: 4.5,
        },
        {
          label: 'text-secondary on diff-hunk-bg',
          fg: resolveColor(tokens, '--text-secondary'),
          bg: resolveColor(tokens, '--diff-hunk-bg'),
          minRatio: 4.5,
        },
        {
          label: 'text-secondary on diff-hunk-hover-bg',
          fg: resolveColor(tokens, '--text-secondary'),
          bg: resolveColor(tokens, '--diff-hunk-hover-bg'),
          minRatio: 4.5,
        },
      ];

      for (const pair of diffPairs) {
        const ratio = contrastRatio(pair.fg, pair.bg);
        if (ratio < pair.minRatio) {
          failures.push(
            `[${mode}] ${pair.label}: ${ratio.toFixed(2)}:1 < ${pair.minRatio}:1`
          );
        }
      }
    }

    assert.deepEqual(
      failures,
      [],
      `Diff token contrast failures:\n${failures.join('\n')}`
    );
  });

  it('uses var(--accent-text) for :focus-visible outline in globals.css', async () => {
    const css = await fs.readFile(GLOBALS_CSS_PATH, 'utf8');
    const clean = stripCssComments(css);
    const focusMatch = /:focus-visible\s*\{([^}]+)\}/.exec(clean);
    assert.ok(focusMatch, 'Expected :focus-visible rule in globals.css');
    assert.match(
      focusMatch[1],
      /outline\s*:\s*2px\s+solid\s+var\(--accent-text\)/,
      'Expected :focus-visible to use 2px solid var(--accent-text)'
    );
  });

  it('has no un-themed text-red-600 or #d85a30 declarations in audited views', async () => {
    const violations: string[] = [];
    for (const relPath of AUDITED_COMPONENT_FILES) {
      const absPath = path.join(REPO_ROOT, relPath);
      const content = await fs.readFile(absPath, 'utf8');
      const lines = content.split('\n');
      lines.forEach((line, idx) => {
        if (/\btext-red-600\b/.test(line)) {
          violations.push(`${relPath}:${idx + 1}: bare text-red-600`);
        }
        if (/#d85a30/i.test(line)) {
          violations.push(`${relPath}:${idx + 1}: hardcoded #d85a30`);
        }
      });
    }

    assert.deepEqual(
      violations,
      [],
      `Un-themed danger color violations found:\n${violations.join('\n')}`
    );
  });
});
