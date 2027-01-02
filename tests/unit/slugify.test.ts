import '../security/_env';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { slugify } from '@nogaps/shared';
import { slugifyTitle } from '../../apps/web/server/mcp/runtime';

describe('slugify', () => {
  it('lowercases and hyphenates normal text', () => {
    assert.equal(slugify('Hello World'), 'hello-world');
    assert.equal(slugify('  Getting Started Guide  '), 'getting-started-guide');
  });

  it('strips punctuation and special characters', () => {
    assert.equal(
      slugify('API v1.0: Auth & Permissions!'),
      'api-v10-auth-permissions'
    );
    assert.equal(slugify("What's New? (2026)"), 'whats-new-2026');
  });

  it('converts underscores and mixed whitespace into single hyphens', () => {
    assert.equal(slugify('foo_bar__baz\t\nqux'), 'foo-bar-baz-qux');
    assert.equal(slugify('hello _ world'), 'hello-world');
  });

  it('collapses repeated hyphens and trims leading/trailing hyphens', () => {
    assert.equal(slugify('---hello---world---'), 'hello-world');
    assert.equal(slugify('a - - - b'), 'a-b');
    assert.equal(slugify('___leading_and_trailing___'), 'leading-and-trailing');
  });

  it('returns empty string for empty, whitespace-only, hyphen-only, or punctuation-only inputs', () => {
    assert.equal(slugify(''), '');
    assert.equal(slugify('   \t\n  '), '');
    assert.equal(slugify('---'), '');
    assert.equal(slugify('___'), '');
    assert.equal(slugify('!@#$%^&*()'), '');
  });
});

describe('slugifyTitle', () => {
  it('delegates to shared slugify for non-empty slugs', () => {
    assert.equal(slugifyTitle('Hello, World!'), 'hello-world');
    assert.equal(slugifyTitle('  My_Page---Title  '), 'my-page-title');
    assert.equal(slugifyTitle('---Edge-Hyphens---'), 'edge-hyphens');
  });

  it('falls back to "untitled" when slugify produces an empty string', () => {
    assert.equal(slugifyTitle(''), 'untitled');
    assert.equal(slugifyTitle('   '), 'untitled');
    assert.equal(slugifyTitle('---'), 'untitled');
    assert.equal(slugifyTitle('!@#$%'), 'untitled');
  });
});
