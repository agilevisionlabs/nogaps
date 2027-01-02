import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import nextPlugin from '@next/eslint-plugin-next';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import prettier from 'eslint-config-prettier';

const FOREGROUND_ACCENT_CLASS_RE =
  /(?:^|[\s:'"`])(?:[a-z0-9-]+:)*(?:text|outline|border(?:-[trblxyse])?|ring|divide|decoration|stroke|fill|caret|accent)-\[var\(--accent\)\]/;
const FOREGROUND_ACCENT_SHORTHAND_RE =
  /(?:^|[\s;])(?:\d+(?:\.\d+)?(?:px|rem|em)\s+(?:solid|dashed|dotted|double|0)\s+)var\(--accent\)/;
const ACCENT_VAR_RE = /var\(--accent\)/;
const FOREGROUND_STYLE_PROPS = new Set([
  'color',
  'border',
  'borderTop',
  'borderRight',
  'borderBottom',
  'borderLeft',
  'borderColor',
  'borderTopColor',
  'borderRightColor',
  'borderBottomColor',
  'borderLeftColor',
  'outline',
  'outlineColor',
  'boxShadow',
  'textDecorationColor',
  'stroke',
  'fill',
  'caretColor',
]);

function exprContainsAccentVar(node) {
  if (!node) return false;
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return ACCENT_VAR_RE.test(node.value);
  }
  if (node.type === 'TemplateLiteral') {
    return node.quasis.some((q) => ACCENT_VAR_RE.test(q.value.raw));
  }
  if (node.type === 'ConditionalExpression') {
    return (
      exprContainsAccentVar(node.consequent) ||
      exprContainsAccentVar(node.alternate)
    );
  }
  if (node.type === 'LogicalExpression') {
    return (
      exprContainsAccentVar(node.left) || exprContainsAccentVar(node.right)
    );
  }
  return false;
}

const nogapsContrastPlugin = {
  rules: {
    'no-accent-foreground': {
      meta: {
        type: 'problem',
        docs: {
          description:
            'Disallow var(--accent) on foreground text, icons, borders, and focus outlines; use var(--accent-text) instead.',
        },
        messages: {
          useAccentText:
            'Do not use var(--accent) for foreground text, icons, borders, or focus outlines (fails WCAG 2.2 AA contrast in dark mode). Reserve --accent for solid button fills with white text and use var(--accent-text) instead.',
        },
        schema: [],
      },
      create(context) {
        function checkStringValue(node, value) {
          if (
            FOREGROUND_ACCENT_CLASS_RE.test(value) ||
            FOREGROUND_ACCENT_SHORTHAND_RE.test(value)
          ) {
            context.report({ node, messageId: 'useAccentText' });
          }
        }

        return {
          Literal(node) {
            if (typeof node.value === 'string') {
              checkStringValue(node, node.value);
            }
          },
          TemplateElement(node) {
            checkStringValue(node, node.value.raw);
          },
          Property(node) {
            const keyName =
              node.key.type === 'Identifier'
                ? node.key.name
                : node.key.type === 'Literal' &&
                    typeof node.key.value === 'string'
                  ? node.key.value
                  : null;
            if (
              keyName &&
              FOREGROUND_STYLE_PROPS.has(keyName) &&
              exprContainsAccentVar(node.value)
            ) {
              context.report({ node, messageId: 'useAccentText' });
            }
          },
          AssignmentExpression(node) {
            if (
              node.left.type === 'MemberExpression' &&
              !node.left.computed &&
              node.left.property.type === 'Identifier' &&
              FOREGROUND_STYLE_PROPS.has(node.left.property.name) &&
              exprContainsAccentVar(node.right)
            ) {
              context.report({ node, messageId: 'useAccentText' });
            }
          },
        };
      },
    },
  },
};

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.next/**',
      '**/.turbo/**',
      '**/coverage/**',
      '**/*.tsbuildinfo',
      'playwright-report/**',
      'test-results/**',
      'apps/web/next-env.d.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-control-regex': 'warn',
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    plugins: {
      react,
      'react-hooks': reactHooks,
      '@next/next': nextPlugin,
      'jsx-a11y': jsxA11y,
      nogaps: nogapsContrastPlugin,
    },
    rules: {
      ...react.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs['core-web-vitals'].rules,
      ...jsxA11y.flatConfigs.recommended.rules,
      'jsx-a11y/label-has-associated-control': 'error',
      'jsx-a11y/no-autofocus': 'error',
      'jsx-a11y/no-static-element-interactions': 'warn',
      'nogaps/no-accent-foreground': 'error',
      'react/react-in-jsx-scope': 'off',
      'react/no-unescaped-entities': 'warn',
      'react/prop-types': 'off',
      'react-hooks/refs': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/set-state-in-render': 'warn',
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/immutability': 'warn',
      '@next/next/no-html-link-for-pages': 'off',
      '@next/next/no-img-element': 'warn',
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'TSQualifiedName[left.name="React"][right.name="FormEvent"]',
          message:
            'React.FormEvent is deprecated in @types/react 19. Use React.SubmitEvent<HTMLFormElement> for form onSubmit handlers, or React.ChangeEvent / React.InputEvent / React.SyntheticEvent depending on the event.',
        },
        {
          selector:
            'TSQualifiedName[left.name="React"][right.name="MutableRefObject"]',
          message:
            'React.MutableRefObject is deprecated in @types/react 19. Use React.RefObject instead.',
        },
      ],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'react',
              importNames: ['FormEvent'],
              message:
                'FormEvent is deprecated in @types/react 19. Use SubmitEvent<HTMLFormElement> for form onSubmit handlers, or ChangeEvent / InputEvent / SyntheticEvent depending on the event.',
            },
            {
              name: 'react',
              importNames: ['MutableRefObject'],
              message:
                'MutableRefObject is deprecated in @types/react 19. Use RefObject instead.',
            },
          ],
        },
      ],
    },
    settings: { react: { version: '19.2' } },
  },
  prettier,
];
