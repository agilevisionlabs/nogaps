import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTH_ERROR_MESSAGES,
  RESEND_COOLDOWN_SECONDS,
  getAuthErrorMessage,
  getSafeCallbackUrl,
  isEmailAuthError,
  resolveAuthError,
} from '../../apps/web/app/(auth)/login/login-helpers';

describe('login-helpers', () => {
  it('sets resend cooldown to 30 seconds', () => {
    assert.equal(RESEND_COOLDOWN_SECONDS, 30);
  });

  it('sanitizes callback URLs to relative same-origin paths', () => {
    assert.equal(getSafeCallbackUrl('/dashboard'), '/dashboard');
    assert.equal(getSafeCallbackUrl('/demo?tab=docs'), '/demo?tab=docs');
    assert.equal(getSafeCallbackUrl(''), '/');
    assert.equal(getSafeCallbackUrl('//evil.com'), '/');
    assert.equal(getSafeCallbackUrl('https://evil.com/phish'), '/');
    assert.equal(
      getSafeCallbackUrl('/dashboard\r\nSet-Cookie: a=b'),
      '/dashboardSet-Cookie: a=b'
    );
    assert.equal(getSafeCallbackUrl('/demo\0?tab=docs'), '/demo?tab=docs');
    assert.equal(getSafeCallbackUrl('/\r/evil.com'), '/');
    assert.equal(getSafeCallbackUrl('\r\n\0'), '/');
  });

  it('marks only email-related errors as email field errors', () => {
    assert.equal(isEmailAuthError(null, null), false);
    assert.equal(isEmailAuthError(null, 'OAuthCallbackError'), false);
    assert.equal(isEmailAuthError(null, 'OAuthSignin'), false);
    assert.equal(isEmailAuthError(null, 'OAuthAccountNotLinked'), false);
    assert.equal(isEmailAuthError(null, 'AccessDenied'), false);

    assert.equal(isEmailAuthError(null, 'EmailSignin'), true);
    assert.equal(isEmailAuthError(null, 'Verification'), true);

    assert.equal(
      isEmailAuthError(
        { source: 'email', message: 'Could not send sign-in link.' },
        null
      ),
      true
    );
    assert.equal(
      isEmailAuthError(
        { source: 'google', message: 'Could not start Google sign-in.' },
        'Verification'
      ),
      false
    );
  });

  it('resolves local errors ahead of URL error codes', () => {
    assert.equal(resolveAuthError(null, null), null);
    assert.equal(
      resolveAuthError(null, 'OAuthCallbackError'),
      AUTH_ERROR_MESSAGES.OAuthCallbackError
    );
    assert.equal(
      resolveAuthError(null, 'UnknownCode'),
      'Sign-in failed. Please try again.'
    );
    assert.equal(
      resolveAuthError(
        { source: 'google', message: 'Custom Google error' },
        'EmailSignin'
      ),
      'Custom Google error'
    );
  });

  it('ignores prototype keys in error code lookups', () => {
    for (const key of [
      '__proto__',
      'constructor',
      'toString',
      'valueOf',
      'hasOwnProperty',
    ]) {
      assert.equal(getAuthErrorMessage(key), undefined);
      assert.equal(
        resolveAuthError(null, key),
        'Sign-in failed. Please try again.'
      );
    }
  });
});
