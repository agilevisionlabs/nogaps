import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInviteDestination,
  buildSwitchAccountCallbackUrl,
} from '../../apps/web/lib/invite-redirect';

describe('buildInviteDestination', () => {
  it('routes to target page path when present', () => {
    assert.equal(
      buildInviteDestination('acme', 'docs/q3-architecture-spec'),
      '/acme/docs/q3-architecture-spec'
    );
  });

  it('routes to nested target page paths', () => {
    assert.equal(
      buildInviteDestination('acme', 'engineering/rfc/2026-plan'),
      '/acme/engineering/rfc/2026-plan'
    );
  });

  it('falls back to workspace root when targetPagePath is null or empty', () => {
    assert.equal(buildInviteDestination('acme', null), '/acme');
    assert.equal(buildInviteDestination('acme', undefined), '/acme');
    assert.equal(buildInviteDestination('acme', ''), '/acme');
    assert.equal(buildInviteDestination('acme', '   '), '/acme');
  });

  it('falls back to workspace root for unsafe or traversal targetPagePath values', () => {
    assert.equal(buildInviteDestination('acme', '//evil.com/phish'), '/acme');
    assert.equal(
      buildInviteDestination('acme', 'https://evil.com/phish'),
      '/acme'
    );
    assert.equal(buildInviteDestination('acme', '../other-ws/page'), '/acme');
    assert.equal(buildInviteDestination('acme', 'docs/../secret'), '/acme');
    assert.equal(buildInviteDestination('acme', '/leading-slash'), '/acme');
    assert.equal(buildInviteDestination('acme', '\\backslash'), '/acme');
    assert.equal(buildInviteDestination('acme', 'docs/page\r\n'), '/acme');
  });
});

describe('buildSwitchAccountCallbackUrl', () => {
  it('builds a same-origin /login callbackUrl preserving /invite/<token>', () => {
    assert.equal(
      buildSwitchAccountCallbackUrl('tok_abc123'),
      '/login?callbackUrl=%2Finvite%2Ftok_abc123'
    );
  });

  it('URL-encodes special characters in token so it cannot break out of /invite/', () => {
    const result = buildSwitchAccountCallbackUrl('//evil.com?x=1');
    assert.equal(
      result,
      '/login?callbackUrl=%2Finvite%2F%252F%252Fevil.com%253Fx%253D1'
    );
    const parsed = new URL(result, 'http://localhost');
    const cb = parsed.searchParams.get('callbackUrl');
    assert.ok(cb?.startsWith('/invite/'));
    assert.ok(!cb?.startsWith('//'));
  });

  it('falls back to /login when token is missing, empty, or contains control characters', () => {
    assert.equal(buildSwitchAccountCallbackUrl(undefined), '/login');
    assert.equal(buildSwitchAccountCallbackUrl(''), '/login');
    assert.equal(buildSwitchAccountCallbackUrl('   '), '/login');
    assert.equal(buildSwitchAccountCallbackUrl('abc\r\ndef'), '/login');
    assert.equal(buildSwitchAccountCallbackUrl('abc\0def'), '/login');
  });
});
