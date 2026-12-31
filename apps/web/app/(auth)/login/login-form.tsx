'use client';

import { useId, useState } from 'react';
import { signIn } from 'next-auth/react';
import { AlertCircle } from 'lucide-react';
import { FormField } from '@/components/ui/form-field';

const AUTH_ERROR_MESSAGES: Record<string, string> = {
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

function getSafeCallbackUrl(raw: string): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) {
    return '/';
  }
  return raw;
}

export function LoginForm({
  googleEnabled,
  callbackUrl,
  errorCode,
}: {
  googleEnabled: boolean;
  callbackUrl: string;
  errorCode: string | null;
}) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const errorBannerId = useId();

  const safeCallbackUrl = getSafeCallbackUrl(callbackUrl);
  const activeError =
    localError ??
    (errorCode
      ? (AUTH_ERROR_MESSAGES[errorCode] ?? 'Sign-in failed. Please try again.')
      : null);

  async function handleMagicLink(e: React.FormEvent) {
    e.preventDefault();
    setLocalError(null);
    setSubmitting(true);
    try {
      await signIn('email', {
        email,
        callbackUrl: safeCallbackUrl,
      });
      setSent(true);
    } catch {
      setLocalError('Could not send sign-in link. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGoogle() {
    setLocalError(null);
    await signIn('google', { callbackUrl: safeCallbackUrl });
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div
        className="w-full max-w-sm space-y-6 p-8"
        style={{
          background: 'var(--bg-primary)',
          border: '0.5px solid var(--border-weak)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: '0 2px 12px rgba(0,0,0,0.06)',
        }}
      >
        <div className="text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo-icon.svg"
            alt=""
            style={{ width: 40, height: 40, margin: '0 auto 12px' }}
          />
          <h1
            className="text-2xl font-bold"
            style={{ color: 'var(--text-primary)' }}
          >
            Sign in to NoGaps
          </h1>
          <p
            className="mt-1 text-sm"
            style={{ color: 'var(--text-secondary)' }}
          >
            Your team&apos;s knowledge base
          </p>
        </div>

        {activeError && (
          <div
            id={errorBannerId}
            role="alert"
            className="flex items-start gap-2 rounded-md p-3 text-sm"
            style={{
              background: 'rgba(216, 90, 48, 0.1)',
              border: '0.5px solid rgba(216, 90, 48, 0.3)',
              color: '#b42318',
            }}
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{activeError}</span>
          </div>
        )}

        {googleEnabled && (
          <>
            <button
              type="button"
              onClick={handleGoogle}
              className="flex w-full items-center justify-center gap-2 px-4 py-2 text-sm font-medium"
              style={{
                border: '0.5px solid var(--border-mid)',
                borderRadius: 'var(--radius-md)',
                background: 'var(--bg-primary)',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
              }}
            >
              <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 01-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
                  fill="#4285F4"
                />
                <path
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  fill="#34A853"
                />
                <path
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  fill="#FBBC05"
                />
                <path
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  fill="#EA4335"
                />
              </svg>
              Continue with Google
            </button>

            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <div
                  className="w-full"
                  style={{ borderTop: '0.5px solid var(--border-weak)' }}
                />
              </div>
              <div className="relative flex justify-center text-sm">
                <span
                  className="px-2"
                  style={{
                    background: 'var(--bg-primary)',
                    color: 'var(--text-tertiary)',
                  }}
                >
                  or
                </span>
              </div>
            </div>
          </>
        )}

        {sent ? (
          <div
            className="p-4 text-center text-sm"
            style={{
              borderRadius: 'var(--radius-md)',
              background: 'var(--teal-bg)',
              color: 'var(--teal-text)',
            }}
          >
            Check your email for a sign-in link.
          </div>
        ) : (
          <form onSubmit={handleMagicLink} className="space-y-3">
            <FormField
              label="Email address"
              required
              invalid={Boolean(activeError)}
              describedBy={activeError ? errorBannerId : undefined}
            >
              {(controlProps) => (
                <input
                  {...controlProps}
                  type="email"
                  autoComplete="email"
                  placeholder="you@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm"
                  style={{
                    border: '0.5px solid var(--border-mid)',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--bg-primary)',
                    color: 'var(--text-primary)',
                    outline: 'none',
                  }}
                />
              )}
            </FormField>
            <button
              type="submit"
              disabled={submitting}
              className="w-full px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              style={{
                background: 'var(--accent)',
                borderRadius: 'var(--radius-md)',
                border: 'none',
                cursor: 'pointer',
              }}
            >
              {submitting ? 'Sending…' : 'Send magic link'}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
