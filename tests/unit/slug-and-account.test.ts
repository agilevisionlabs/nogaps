import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSpaceSchema,
  INVALID_SPACE_SLUG_ERROR,
  MAX_SLUG_LENGTH,
  resolveSpaceSlug,
  slugify,
  toValidSlug,
} from '../../packages/shared/src/index';

describe('shared slug helpers', () => {
  it('converts standard names into valid lowercase slugs matching createSpaceSchema', () => {
    const cases: Array<[string, string]> = [
      ['Engineering', 'engineering'],
      ['Design Systems & Ops', 'design-systems-ops'],
      ['  Q1_2027 Roadmap!  ', 'q1-2027-roadmap'],
      ['---Leading & Trailing---', 'leading-trailing'],
    ];

    for (const [input, expected] of cases) {
      assert.equal(slugify(input), expected);
      assert.equal(toValidSlug(input), expected);
      const resolved = resolveSpaceSlug(input);
      assert.equal(resolved.slug, expected);
      assert.equal(resolved.error, null);
      assert.equal(
        createSpaceSchema.safeParse({ name: input.trim(), slug: resolved.slug })
          .success,
        true
      );
    }
  });

  it('rejects punctuation-only and emoji-only space names with a plain-language message', () => {
    for (const invalid of ['!!!', '---', '___', '🚀✨', '   @@@   ']) {
      assert.equal(toValidSlug(invalid), '');
      const resolved = resolveSpaceSlug(invalid);
      assert.equal(resolved.slug, '');
      assert.equal(resolved.error, INVALID_SPACE_SLUG_ERROR);
      assert.match(resolved.error ?? '', /letter or number/i);
    }
  });

  it('returns empty slug without an error for empty or whitespace-only input', () => {
    for (const empty of ['', '   ', '\t\n']) {
      const resolved = resolveSpaceSlug(empty);
      assert.equal(resolved.slug, '');
      assert.equal(resolved.error, null);
    }
  });

  it('caps slug length to MAX_SLUG_LENGTH and strips trailing hyphens so createSpaceSchema accepts it', () => {
    const longName = `${'a'.repeat(49)} ${'b'.repeat(20)}`;
    const resolved = resolveSpaceSlug(longName);
    assert.ok(resolved.slug.length > 0);
    assert.ok(resolved.slug.length <= MAX_SLUG_LENGTH);
    assert.ok(!resolved.slug.endsWith('-'));
    assert.equal(resolved.error, null);
    assert.equal(
      createSpaceSchema.safeParse({ name: longName, slug: resolved.slug })
        .success,
      true
    );
  });

  it('handles very long hyphen sequences without polynomial backtracking', () => {
    const manyHyphens = '-'.repeat(50_000);
    assert.equal(slugify(`${manyHyphens}hello${manyHyphens}`), 'hello');
    assert.equal(slugify(manyHyphens), '');
    assert.equal(toValidSlug(manyHyphens), '');
  });
});
