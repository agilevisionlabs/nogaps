import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeCallbackUrl,
  sanitizeCallbackUrlOrNull,
} from '../../apps/web/lib/callback-url';

describe('sanitizeCallbackUrlOrNull', () => {
  it('accepts relative same-origin paths including query strings and fragments', () => {
    assert.equal(sanitizeCallbackUrlOrNull('/'), '/');
    assert.equal(sanitizeCallbackUrlOrNull('/dashboard'), '/dashboard');
    assert.equal(
      sanitizeCallbackUrlOrNull('/demo/docs?tab=pages&sort=asc'),
      '/demo/docs?tab=pages&sort=asc'
    );
    assert.equal(
      sanitizeCallbackUrlOrNull('/demo/page#heading'),
      '/demo/page#heading'
    );
  });

  it('returns null for empty, null, or undefined inputs', () => {
    assert.equal(sanitizeCallbackUrlOrNull(''), null);
    assert.equal(sanitizeCallbackUrlOrNull(null), null);
    assert.equal(sanitizeCallbackUrlOrNull(undefined), null);
  });

  it('unwraps string arrays by taking the first element', () => {
    assert.equal(
      sanitizeCallbackUrlOrNull(['/workspace?view=list', '/other']),
      '/workspace?view=list'
    );
    assert.equal(sanitizeCallbackUrlOrNull([]), null);
    assert.equal(sanitizeCallbackUrlOrNull(['//evil.com', '/safe']), null);
    assert.equal(sanitizeCallbackUrlOrNull(['', '/safe']), null);
  });

  it('rejects protocol-relative and external URLs', () => {
    assert.equal(sanitizeCallbackUrlOrNull('//evil.com'), null);
    assert.equal(sanitizeCallbackUrlOrNull('//evil.com/phish'), null);
    assert.equal(sanitizeCallbackUrlOrNull('https://evil.com/phish'), null);
    assert.equal(sanitizeCallbackUrlOrNull('http://evil.com'), null);
    assert.equal(sanitizeCallbackUrlOrNull('javascript:alert(1)'), null);
    assert.equal(sanitizeCallbackUrlOrNull('dashboard'), null);
  });

  it('strips carriage return, newline, and null-byte control characters', () => {
    assert.equal(
      sanitizeCallbackUrlOrNull('/dashboard\r\nSet-Cookie: a=b'),
      '/dashboardSet-Cookie: a=b'
    );
    assert.equal(
      sanitizeCallbackUrlOrNull('/demo\n?tab=docs\r'),
      '/demo?tab=docs'
    );
    assert.equal(
      sanitizeCallbackUrlOrNull('/demo\0/page?x=1\0'),
      '/demo/page?x=1'
    );
    assert.equal(sanitizeCallbackUrlOrNull('\r\n/dashboard'), '/dashboard');
  });

  it('rejects inputs that become invalid or protocol-relative after control-character stripping', () => {
    assert.equal(sanitizeCallbackUrlOrNull('\r\n\0'), null);
    assert.equal(sanitizeCallbackUrlOrNull('/\r/evil.com'), null);
    assert.equal(sanitizeCallbackUrlOrNull('/\n/evil.com'), null);
    assert.equal(sanitizeCallbackUrlOrNull('/\0/evil.com'), null);
    assert.equal(sanitizeCallbackUrlOrNull('https://evil.com\r\n/phish'), null);
  });
});

describe('sanitizeCallbackUrl', () => {
  it('returns valid sanitized relative paths unchanged', () => {
    assert.equal(sanitizeCallbackUrl('/dashboard'), '/dashboard');
    assert.equal(sanitizeCallbackUrl('/demo?tab=docs'), '/demo?tab=docs');
    assert.equal(
      sanitizeCallbackUrl(['/workspace/page?a=1', '/ignored']),
      '/workspace/page?a=1'
    );
    assert.equal(sanitizeCallbackUrl('/demo\r\n?tab=docs\0'), '/demo?tab=docs');
  });

  it('falls back to "/" by default for invalid, empty, or unsafe inputs', () => {
    assert.equal(sanitizeCallbackUrl(''), '/');
    assert.equal(sanitizeCallbackUrl(null), '/');
    assert.equal(sanitizeCallbackUrl(undefined), '/');
    assert.equal(sanitizeCallbackUrl([]), '/');
    assert.equal(sanitizeCallbackUrl('//evil.com'), '/');
    assert.equal(sanitizeCallbackUrl('https://evil.com/phish'), '/');
    assert.equal(sanitizeCallbackUrl('/\r\n/evil.com'), '/');
    assert.equal(sanitizeCallbackUrl('\r\n\0'), '/');
  });

  it('supports a custom fallback path', () => {
    assert.equal(sanitizeCallbackUrl(null, '/home'), '/home');
    assert.equal(sanitizeCallbackUrl('//evil.com', '/home'), '/home');
    assert.equal(sanitizeCallbackUrl('/settings', '/home'), '/settings');
  });
});
