export type PendingMethod = 'idle' | 'email' | 'google';

export interface LocalAuthError {
  message: string;
  source: 'email' | 'google';
}

export const RESEND_COOLDOWN_SECONDS = 30;

export const AUTH_ERROR_MESSAGES: Record<string, string> = {
  OAuthAccountNotLinked:
    'An account with this email already exists. Please sign in with your magic link.',
  OAuthSignin: 'Could not start Google sign-in. Please try again or use email.',
  OAuthCallbackError:
    'Google sign-in did not complete. Please try again or use email.',
  OAuthCreateAccount: 'Could not create your account via Google sign-in.',
  EmailSignin: 'Could not send the sign-in email. Please check your address.',
  Verification:
    'Your sign-in link has expired or was already used. Request a new one below.',
  AccessDenied: 'Access was denied for this sign-in attempt.',
  Configuration:
    'This sign-in provider is not configured. Please sign in with email.',
};

const EMAIL_ERROR_CODES = new Set(['EmailSignin', 'Verification']);

export function getSafeCallbackUrl(raw: string): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) {
    return '/';
  }
  return raw;
}

export function getAuthErrorMessage(errorCode: string): string | undefined {
  return Object.hasOwn(AUTH_ERROR_MESSAGES, errorCode)
    ? AUTH_ERROR_MESSAGES[errorCode]
    : undefined;
}

export function resolveAuthError(
  localError: LocalAuthError | null,
  errorCode: string | null
): string | null {
  if (localError) {
    return localError.message;
  }
  if (!errorCode) {
    return null;
  }
  return getAuthErrorMessage(errorCode) ?? 'Sign-in failed. Please try again.';
}

export function isEmailAuthError(
  localError: LocalAuthError | null,
  errorCode: string | null
): boolean {
  if (localError) {
    return localError.source === 'email';
  }
  return Boolean(errorCode && EMAIL_ERROR_CODES.has(errorCode));
}
