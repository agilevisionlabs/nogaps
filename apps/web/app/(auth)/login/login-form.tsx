'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { signIn } from 'next-auth/react';
import { AlertCircle, Mail } from 'lucide-react';
import { FormField } from '@/components/ui/form-field';
import {
  RESEND_COOLDOWN_SECONDS,
  getAuthErrorMessage,
  getSafeCallbackUrl,
  isEmailAuthError,
  resolveAuthError,
  type LocalAuthError,
  type PendingMethod,
} from './login-helpers';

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
  const [sentEmail, setSentEmail] = useState<string | null>(null);
  const [pendingMethod, setPendingMethod] = useState<PendingMethod>('idle');
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [localError, setLocalError] = useState<LocalAuthError | null>(null);
  const [statusAnnouncement, setStatusAnnouncement] = useState('');
  const errorBannerId = useId();
  const confirmationHeadingRef = useRef<HTMLHeadingElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const wasSentRef = useRef(false);

  const safeCallbackUrl = getSafeCallbackUrl(callbackUrl);
  const activeError = resolveAuthError(localError, errorCode);
  const isEmailError = isEmailAuthError(localError, errorCode);
  const isPending = pendingMethod !== 'idle';

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setTimeout(() => {
      setCooldownSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [cooldownSeconds]);

  useEffect(() => {
    if (sentEmail) {
      wasSentRef.current = true;
      confirmationHeadingRef.current?.focus();
    } else if (wasSentRef.current) {
      wasSentRef.current = false;
      emailInputRef.current?.focus();
    }
  }, [sentEmail]);

  async function requestMagicLink(rawEmail: string) {
    if (pendingMethod !== 'idle') return;
    const trimmedEmail = rawEmail.trim();
    if (!trimmedEmail) return;

    const isResend = sentEmail !== null;
    setLocalError(null);
    setStatusAnnouncement('');
    setPendingMethod('email');
    try {
      const result = await signIn('email', {
        email: trimmedEmail,
        callbackUrl: safeCallbackUrl,
        redirect: false,
      });

      if (result?.error) {
        setLocalError({
          source: 'email',
          message:
            getAuthErrorMessage(result.error) ??
            'Could not send sign-in link. Please try again.',
        });
        return;
      }

      if (result && result.ok === false) {
        setLocalError({
          source: 'email',
          message: 'Could not send sign-in link. Please try again.',
        });
        return;
      }

      setEmail(trimmedEmail);
      setSentEmail(trimmedEmail);
      setCooldownSeconds(RESEND_COOLDOWN_SECONDS);
      setStatusAnnouncement(
        isResend
          ? `A new sign-in link was sent to ${trimmedEmail}.`
          : `Check your email. We sent a sign-in link to ${trimmedEmail}.`
      );
    } catch {
      setLocalError({
        source: 'email',
        message: 'Could not send sign-in link. Please try again.',
      });
    } finally {
      setPendingMethod('idle');
    }
  }

  async function handleMagicLink(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    await requestMagicLink(email);
  }

  async function handleResend() {
    if (!sentEmail || cooldownSeconds > 0) return;
    await requestMagicLink(sentEmail);
  }

  function handleChangeEmail() {
    if (isPending) return;
    setSentEmail(null);
    setLocalError(null);
    setStatusAnnouncement('');
  }

  async function handleGoogle() {
    if (pendingMethod !== 'idle') return;
    setLocalError(null);
    setPendingMethod('google');
    try {
      const result = (await signIn('google', {
        callbackUrl: safeCallbackUrl,
      })) as { error?: string; ok?: boolean } | undefined;
      if (result?.error) {
        setLocalError({
          source: 'google',
          message:
            getAuthErrorMessage(result.error) ??
            'Could not start Google sign-in. Please try again or use email.',
        });
        setPendingMethod('idle');
      } else if (result && result.ok === false) {
        setLocalError({
          source: 'google',
          message:
            'Could not start Google sign-in. Please try again or use email.',
        });
        setPendingMethod('idle');
      }
    } catch {
      setLocalError({
        source: 'google',
        message:
          'Could not start Google sign-in. Please try again or use email.',
      });
      setPendingMethod('idle');
    }
  }

  const resendButtonLabel =
    pendingMethod === 'email'
      ? 'Sending…'
      : cooldownSeconds > 0
        ? `Resend magic link (${cooldownSeconds}s)`
        : 'Resend magic link';

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-6">
      <div
        className="w-full max-w-[408px] space-y-6 p-8"
        style={{
          background: 'var(--bg-primary)',
          border: '0.5px solid var(--border-weak)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: '0 8px 30px rgba(0,0,0,0.06)',
        }}
      >
        <div className="text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo-icon.svg"
            alt=""
            style={{ width: 44, height: 44, margin: '0 auto 14px' }}
          />
          <h1
            className="text-[22px] font-bold tracking-[-0.02em]"
            style={{ color: 'var(--text-primary)' }}
          >
            Sign in to NoGaps
          </h1>
          <p
            className="mt-1.5 text-sm"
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
              background: 'var(--error-bg)',
              border: '0.5px solid var(--error-border)',
              color: 'var(--error-text)',
            }}
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0"
              aria-hidden="true"
            />
            <span>{activeError}</span>
          </div>
        )}

        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="sr-only"
        >
          {statusAnnouncement}
        </div>

        {sentEmail ? (
          <div className="space-y-4">
            <div
              className="rounded-xl p-4"
              style={{
                background: 'var(--accent-light)',
                border:
                  '1px solid color-mix(in srgb, var(--accent-text) 22%, transparent)',
              }}
            >
              <div className="flex items-start gap-3">
                <Mail
                  className="mt-0.5 h-[18px] w-[18px] shrink-0"
                  aria-hidden="true"
                  style={{ color: 'var(--accent-text)' }}
                />
                <div className="min-w-0">
                  <h2
                    ref={confirmationHeadingRef}
                    tabIndex={-1}
                    className="text-sm leading-snug font-semibold"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    Check your email
                  </h2>
                  <p
                    className="mt-1 text-[13.5px] leading-relaxed"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    We sent a sign-in link to{' '}
                    <span
                      className="font-medium break-words"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {sentEmail}
                    </span>
                    . Click the link to sign in.
                  </p>
                </div>
              </div>
            </div>

            <p
              className="text-center text-xs"
              style={{ color: 'var(--text-secondary)' }}
            >
              Do not see it? Check your spam or junk folder.
            </p>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={handleResend}
                disabled={isPending || cooldownSeconds > 0}
                className="flex h-10 w-full items-center justify-center px-4 text-sm font-medium text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-60"
                style={{
                  background: 'var(--accent)',
                  borderRadius: 'var(--radius-md)',
                  border: 'none',
                  cursor:
                    isPending || cooldownSeconds > 0
                      ? 'not-allowed'
                      : 'pointer',
                }}
              >
                {resendButtonLabel}
              </button>

              <button
                type="button"
                onClick={handleChangeEmail}
                disabled={isPending}
                className="flex h-9 w-full items-center justify-center px-3 text-[13.5px] font-medium transition-colors hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-50"
                style={{
                  color: 'var(--text-secondary)',
                  background: 'transparent',
                  border: 'none',
                  borderRadius: 'var(--radius-md)',
                  cursor: isPending ? 'not-allowed' : 'pointer',
                }}
              >
                Use a different email
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleMagicLink} className="space-y-3">
            <FormField
              label="Email address"
              required
              invalid={isEmailError}
              describedBy={isEmailError ? errorBannerId : undefined}
            >
              {(controlProps) => (
                <input
                  {...controlProps}
                  ref={emailInputRef}
                  type="email"
                  autoComplete="email"
                  placeholder="you@company.com"
                  value={email}
                  disabled={isPending}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-60"
                  style={{
                    border: '0.5px solid var(--border-mid)',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--bg-primary)',
                    color: 'var(--text-primary)',
                  }}
                />
              )}
            </FormField>
            <button
              type="submit"
              disabled={isPending}
              className="flex h-10 w-full items-center justify-center px-4 text-sm font-medium text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-60"
              style={{
                background: 'var(--accent)',
                borderRadius: 'var(--radius-md)',
                border: 'none',
                cursor: isPending ? 'not-allowed' : 'pointer',
              }}
            >
              {pendingMethod === 'email' ? 'Sending…' : 'Send magic link'}
            </button>
          </form>
        )}

        {googleEnabled && (
          <>
            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <div
                  className="w-full"
                  style={{ borderTop: '0.5px solid var(--border-weak)' }}
                />
              </div>
              <div className="relative flex justify-center text-xs">
                <span
                  className="px-3 font-medium tracking-wider uppercase"
                  style={{
                    background: 'var(--bg-primary)',
                    color: 'var(--text-tertiary)',
                  }}
                >
                  or
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleGoogle}
              disabled={isPending}
              className="flex h-10 w-full items-center justify-center gap-2.5 px-4 text-sm font-medium transition-opacity disabled:cursor-not-allowed disabled:opacity-60"
              style={{
                border: '0.5px solid var(--border-mid)',
                borderRadius: 'var(--radius-md)',
                background: 'var(--bg-primary)',
                color: 'var(--text-primary)',
                cursor: isPending ? 'not-allowed' : 'pointer',
              }}
            >
              <svg
                className="h-[18px] w-[18px]"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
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
              {pendingMethod === 'google'
                ? 'Redirecting to Google…'
                : 'Continue with Google'}
            </button>
          </>
        )}
      </div>
    </main>
  );
}
