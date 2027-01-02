import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ESLint } from 'eslint';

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
  /** Optional opaque base surface under a semi-transparent bg token */
  baseBg?: string;
  minRatio: number;
}

const REPO_ROOT = path.resolve(__dirname, '../..');
const WEB_ROOT = path.join(REPO_ROOT, 'apps/web');
const GLOBALS_CSS_PATH = path.join(REPO_ROOT, 'apps/web/app/globals.css');
const DOCS_CUSTOM_SCSS_PATH = path.join(
  REPO_ROOT,
  'docs/_sass/custom/custom.scss'
);
const DOCS_HEAD_CUSTOM_PATH = path.join(
  REPO_ROOT,
  'docs/_includes/head_custom.html'
);

const IGNORED_DIRS = new Set(['node_modules', '.next', '.turbo', 'dist']);

async function collectWebSourceFiles(
  dir: string,
  extensions: Set<string>
): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      results.push(
        ...(await collectWebSourceFiles(path.join(dir, entry.name), extensions))
      );
    } else if (entry.isFile() && extensions.has(path.extname(entry.name))) {
      results.push(path.join(dir, entry.name));
    }
  }
  return results.sort();
}

const ACCENT_FOREGROUND_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  {
    label: 'Tailwind foreground/border/outline utility using var(--accent)',
    regex:
      /(?:^|[\s:'"`])(?:[a-z0-9-]+:)*(?:text|outline|border(?:-[trblxyse])?|ring|divide|decoration|stroke|fill|caret|accent)-\[var\(--accent\)\]/,
  },
  {
    label: 'Inline style property using var(--accent)',
    regex:
      /\b(?:color|border(?:Top|Right|Bottom|Left)?(?:Color)?|outline(?:Color)?|boxShadow|textDecorationColor|stroke|fill|caretColor)\s*[:=]\s*(?:[^;\n]*?)\bvar\(--accent\)/,
  },
  {
    label: 'CSS border/outline/shadow shorthand using var(--accent)',
    regex:
      /(?:\d+(?:\.\d+)?(?:px|rem|em)\s+(?:solid|dashed|dotted|double|0)\s+)var\(--accent\)/,
  },
  {
    label: 'CSS foreground/border/outline declaration using var(--accent)',
    regex:
      /(?:^|[\s;{])(?:color|border(?:-(?:top|right|bottom|left))?(?:-color)?|outline(?:-color)?|text-decoration-color|caret-color)\s*:\s*[^;\n]*var\(--accent\)/,
  },
];

function findAccentForegroundViolations(
  content: string,
  relPath: string
): string[] {
  const violations: string[] = [];
  const lines = content.split('\n');
  lines.forEach((line, idx) => {
    for (const { label, regex } of ACCENT_FOREGROUND_PATTERNS) {
      if (regex.test(line)) {
        violations.push(`${relPath}:${idx + 1}: ${label}`);
        break;
      }
    }
  });
  return violations;
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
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

function contrastRatio(
  fgRaw: string,
  bgRaw: string,
  baseBgRaw?: string
): number {
  let bg = parseColor(bgRaw);
  if (bg.a < 1) {
    assert.ok(
      baseBgRaw,
      `Semi-transparent background "${bgRaw}" requires a baseBg surface`
    );
    const base = parseColor(baseBgRaw);
    assert.equal(
      base.a,
      1,
      `Base background color must be opaque, got "${baseBgRaw}"`
    );
    bg = compositeOver(bg, base);
  }
  const fg = compositeOver(parseColor(fgRaw), bg);
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function resolveColor(
  tokens: Record<string, string>,
  tokenOrColor: string,
  seen = new Set<string>()
): string {
  let current = tokenOrColor.trim();

  if (current.startsWith('--')) {
    assert.ok(
      !seen.has(current),
      `Cyclic CSS custom property reference: ${current}`
    );
    seen.add(current);
    const val = tokens[current];
    assert.ok(val, `Missing CSS custom property ${current}`);
    current = val.trim();
  }

  const varRef = /^var\(\s*(--[a-zA-Z0-9-]+)(?:\s*,\s*([^)]+))?\s*\)$/.exec(
    current
  );
  if (varRef) {
    const targetToken = varRef[1];
    if (tokens[targetToken]) {
      return resolveColor(tokens, targetToken, seen);
    }
    if (varRef[2]) {
      return resolveColor(tokens, varRef[2], seen);
    }
    assert.fail(`Missing CSS custom property ${targetToken}`);
  }

  return current;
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

  // Destructive button fills (>= 4.5:1, WCAG 2.2 SC 1.4.3 / Technique G18)
  {
    label: 'white text on danger button',
    fg: '#ffffff',
    bg: '--danger',
    minRatio: 4.5,
  },
  {
    label: 'white text on danger-hover button',
    fg: '#ffffff',
    bg: '--danger-hover',
    minRatio: 4.5,
  },

  // Semantic status text (>= 4.5:1, WCAG 2.2 SC 1.4.3 / Technique G18)
  {
    label: 'danger-text on bg-primary',
    fg: '--danger-text',
    bg: '--bg-primary',
    minRatio: 4.5,
  },
  {
    label: 'danger-text on bg-secondary',
    fg: '--danger-text',
    bg: '--bg-secondary',
    minRatio: 4.5,
  },
  {
    label: 'danger-text on danger-bg (over bg-primary)',
    fg: '--danger-text',
    bg: '--danger-bg',
    baseBg: '--bg-primary',
    minRatio: 4.5,
  },
  {
    label: 'danger-text on danger-bg (over bg-secondary)',
    fg: '--danger-text',
    bg: '--danger-bg',
    baseBg: '--bg-secondary',
    minRatio: 4.5,
  },
  {
    label: 'danger-text on danger-bg-subtle (over bg-primary)',
    fg: '--danger-text',
    bg: '--danger-bg-subtle',
    baseBg: '--bg-primary',
    minRatio: 4.5,
  },
  {
    label: 'error-text on bg-primary',
    fg: '--error-text',
    bg: '--bg-primary',
    minRatio: 4.5,
  },
  {
    label: 'error-text on bg-secondary',
    fg: '--error-text',
    bg: '--bg-secondary',
    minRatio: 4.5,
  },
  {
    label: 'error-text on error-bg (over bg-primary)',
    fg: '--error-text',
    bg: '--error-bg',
    baseBg: '--bg-primary',
    minRatio: 4.5,
  },
  {
    label: 'error-text on error-bg (over bg-secondary)',
    fg: '--error-text',
    bg: '--error-bg',
    baseBg: '--bg-secondary',
    minRatio: 4.5,
  },
  {
    label: 'success-text on bg-primary',
    fg: '--success-text',
    bg: '--bg-primary',
    minRatio: 4.5,
  },
  {
    label: 'success-text on bg-secondary',
    fg: '--success-text',
    bg: '--bg-secondary',
    minRatio: 4.5,
  },
  {
    label: 'success-text on success-bg',
    fg: '--success-text',
    bg: '--success-bg',
    minRatio: 4.5,
  },
  {
    label: 'warning-text on bg-primary',
    fg: '--warning-text',
    bg: '--bg-primary',
    minRatio: 4.5,
  },
  {
    label: 'warning-text on bg-secondary',
    fg: '--warning-text',
    bg: '--bg-secondary',
    minRatio: 4.5,
  },
  {
    label: 'warning-text on warning-bg',
    fg: '--warning-text',
    bg: '--warning-bg',
    minRatio: 4.5,
  },

  // Semantic status borders (>= 3.0:1, WCAG 2.2 SC 1.4.11 / Technique G209)
  {
    label: 'danger-border on bg-primary',
    fg: '--danger-border',
    bg: '--bg-primary',
    minRatio: 3.0,
  },
  {
    label: 'danger-border on bg-secondary',
    fg: '--danger-border',
    bg: '--bg-secondary',
    minRatio: 3.0,
  },
  {
    label: 'danger-border on danger-bg (over bg-primary)',
    fg: '--danger-border',
    bg: '--danger-bg',
    baseBg: '--bg-primary',
    minRatio: 3.0,
  },
  {
    label: 'danger-border on danger-bg (over bg-secondary)',
    fg: '--danger-border',
    bg: '--danger-bg',
    baseBg: '--bg-secondary',
    minRatio: 3.0,
  },
  {
    label: 'error-border on bg-primary',
    fg: '--error-border',
    bg: '--bg-primary',
    minRatio: 3.0,
  },
  {
    label: 'error-border on bg-secondary',
    fg: '--error-border',
    bg: '--bg-secondary',
    minRatio: 3.0,
  },
  {
    label: 'error-border on error-bg (over bg-primary)',
    fg: '--error-border',
    bg: '--error-bg',
    baseBg: '--bg-primary',
    minRatio: 3.0,
  },
  {
    label: 'error-border on error-bg (over bg-secondary)',
    fg: '--error-border',
    bg: '--error-bg',
    baseBg: '--bg-secondary',
    minRatio: 3.0,
  },
  {
    label: 'success-border on bg-primary',
    fg: '--success-border',
    bg: '--bg-primary',
    minRatio: 3.0,
  },
  {
    label: 'success-border on bg-secondary',
    fg: '--success-border',
    bg: '--bg-secondary',
    minRatio: 3.0,
  },
  {
    label: 'success-border on success-bg',
    fg: '--success-border',
    bg: '--success-bg',
    minRatio: 3.0,
  },
  {
    label: 'warning-border on bg-primary',
    fg: '--warning-border',
    bg: '--bg-primary',
    minRatio: 3.0,
  },
  {
    label: 'warning-border on bg-secondary',
    fg: '--warning-border',
    bg: '--bg-secondary',
    minRatio: 3.0,
  },
  {
    label: 'warning-border on warning-bg',
    fg: '--warning-border',
    bg: '--warning-bg',
    minRatio: 3.0,
  },

  // Interactive editor controls & quote/link underlines (>= 3.0:1, SC 1.4.11)
  {
    label: 'editor-control-border on editor-bg',
    fg: '--editor-control-border',
    bg: '--editor-bg',
    minRatio: 3.0,
  },
  {
    label: 'editor-control-border on editor-muted',
    fg: '--editor-control-border',
    bg: '--editor-muted',
    minRatio: 3.0,
  },
  {
    label: 'editor-quote-border on editor-bg',
    fg: '--editor-quote-border',
    bg: '--editor-bg',
    minRatio: 3.0,
  },
  {
    label: 'editor-quote-border on editor-muted',
    fg: '--editor-quote-border',
    bg: '--editor-muted',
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
      const baseBgVal = pair.baseBg
        ? resolveColor(light, pair.baseBg)
        : undefined;
      const ratio = contrastRatio(fgVal, bgVal, baseBgVal);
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
      const baseBgVal = pair.baseBg
        ? resolveColor(dark, pair.baseBg)
        : undefined;
      const ratio = contrastRatio(fgVal, bgVal, baseBgVal);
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

  it('has no un-themed text-red-600 or #d85a30 declarations across apps/web/', async () => {
    const files = await collectWebSourceFiles(
      WEB_ROOT,
      new Set(['.ts', '.tsx'])
    );
    assert.ok(files.length > 13, 'Expected full-tree scan of apps/web/');

    const violations: string[] = [];
    for (const absPath of files) {
      const relPath = path.relative(REPO_ROOT, absPath);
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

  it('has no foreground, icon, border, or focus-outline var(--accent) usages across apps/web/', async () => {
    const files = await collectWebSourceFiles(
      WEB_ROOT,
      new Set(['.ts', '.tsx', '.css'])
    );
    assert.ok(files.length > 13, 'Expected full-tree scan of apps/web/');

    const violations: string[] = [];
    for (const absPath of files) {
      const relPath = path.relative(REPO_ROOT, absPath);
      const content = await fs.readFile(absPath, 'utf8');
      violations.push(...findAccentForegroundViolations(content, relPath));
    }

    assert.deepEqual(
      violations,
      [],
      `Foreground/border/outline var(--accent) violations found:\n${violations.join('\n')}`
    );
  });

  it('rejects foreground var(--accent) regressions in both static and ESLint guards', async () => {
    const badSamples = [
      `export const A = () => <span className="text-[var(--accent)]">Hi</span>;`,
      `export const B = () => <button className="focus-visible:outline-[var(--accent)]">Go</button>;`,
      `export const C = () => <input className="focus:border-[var(--accent)]" />;`,
      `export const D = () => <a style={{ color: 'var(--accent)' }}>Link</a>;`,
    ];

    for (const sample of badSamples) {
      assert.ok(
        findAccentForegroundViolations(sample, 'synthetic.tsx').length > 0,
        `Expected static guard to reject: ${sample}`
      );
    }

    const goodSamples = [
      `export const OkBtn = () => <button className="bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]">Save</button>;`,
      `export const OkLink = () => <a className="text-[var(--accent-text)]" style={{ backgroundColor: 'var(--accent)' }}>Save</a>;`,
    ];

    for (const sample of goodSamples) {
      assert.deepEqual(
        findAccentForegroundViolations(sample, 'synthetic.tsx'),
        [],
        `Expected static guard to allow: ${sample}`
      );
    }

    const eslint = new ESLint({ cwd: REPO_ROOT });
    for (const sample of badSamples) {
      const [result] = await eslint.lintText(sample, {
        filePath: path.join(REPO_ROOT, 'apps/web/components/__synthetic__.tsx'),
      });
      const accentErrors = result.messages.filter(
        (m) => m.ruleId === 'nogaps/no-accent-foreground'
      );
      assert.ok(
        accentErrors.length > 0,
        `Expected ESLint nogaps/no-accent-foreground to reject: ${sample}`
      );
    }

    for (const sample of goodSamples) {
      const [result] = await eslint.lintText(sample, {
        filePath: path.join(REPO_ROOT, 'apps/web/components/__synthetic__.tsx'),
      });
      const accentErrors = result.messages.filter(
        (m) => m.ruleId === 'nogaps/no-accent-foreground'
      );
      assert.deepEqual(
        accentErrors,
        [],
        `Expected ESLint nogaps/no-accent-foreground to allow: ${sample}`
      );
    }
  });
});

describe('Docs theme parity with NoGaps app (docs/_sass/custom/custom.scss)', () => {
  const SHARED_APP_TOKENS = [
    '--bg-primary',
    '--bg-secondary',
    '--bg-tertiary',
    '--text-primary',
    '--text-secondary',
    '--text-tertiary',
    '--border-weak',
    '--border-mid',
    '--border-strong',
    '--radius-sm',
    '--radius-md',
    '--radius-lg',
    '--font-mono',
    '--accent',
    '--accent-hover',
    '--accent-text',
    '--accent-light',
    '--editor-bg',
    '--editor-surface',
    '--editor-muted',
    '--editor-muted-strong',
    '--editor-border',
    '--editor-control-border',
    '--editor-quote-border',
    '--editor-text',
    '--editor-text-strong',
    '--editor-text-muted',
    '--editor-selection-bg',
    '--editor-selection-text',
  ];

  it('matches all core light theme tokens from globals.css', async () => {
    const [appCss, docsScss] = await Promise.all([
      fs.readFile(GLOBALS_CSS_PATH, 'utf8'),
      fs.readFile(DOCS_CUSTOM_SCSS_PATH, 'utf8'),
    ]);
    const appThemes = parseThemeTokens(appCss);
    const cleanDocs = stripCssComments(docsScss);
    const rootMatch = /:root\s*\{/.exec(cleanDocs);
    assert.ok(rootMatch, 'Expected top-level :root block in docs custom.scss');
    const rootBody = extractBraceBlock(
      cleanDocs,
      rootMatch.index + rootMatch[0].length - 1
    );
    const docsLight = extractCustomProperties(rootBody);

    const mismatches: string[] = [];
    for (const token of SHARED_APP_TOKENS) {
      const expected = appThemes.light[token];
      const actual = docsLight[token];
      if (actual !== expected) {
        mismatches.push(
          `[light] ${token}: docs="${actual ?? '<missing>'}" !== app="${expected}"`
        );
      }
    }

    assert.deepEqual(
      mismatches,
      [],
      `Docs theme token drift detected:\n${mismatches.join('\n')}`
    );
  });

  it('uses var(--accent-text) for :focus-visible and stays locked to light color-scheme', async () => {
    const [docsScss, headHtml] = await Promise.all([
      fs.readFile(DOCS_CUSTOM_SCSS_PATH, 'utf8'),
      fs.readFile(DOCS_HEAD_CUSTOM_PATH, 'utf8'),
    ]);

    assert.match(
      headHtml,
      /<meta\s+name="color-scheme"\s+content="light"/,
      'Expected docs/_includes/head_custom.html to declare light color-scheme meta tag'
    );
    assert.match(
      headHtml,
      /fonts\.googleapis\.com\/css2\?family=Inter/,
      'Expected docs/_includes/head_custom.html to load Inter font'
    );

    const clean = stripCssComments(docsScss);
    assert.match(
      clean,
      /color-scheme\s*:\s*light\s*;/,
      'Expected :root in docs/_sass/custom/custom.scss to set color-scheme: light'
    );
    assert.doesNotMatch(
      clean,
      /prefers-color-scheme\s*:\s*dark/,
      'Expected docs/_sass/custom/custom.scss to stay in light theme regardless of OS dark mode'
    );
    const focusMatch = /:focus-visible\s*\{([^}]+)\}/.exec(clean);
    assert.ok(focusMatch, 'Expected :focus-visible rule in docs custom.scss');
    assert.match(
      focusMatch[1],
      /outline\s*:\s*2px\s+solid\s+var\(--accent-text\)/,
      'Expected :focus-visible in docs to use 2px solid var(--accent-text)'
    );
  });
});
