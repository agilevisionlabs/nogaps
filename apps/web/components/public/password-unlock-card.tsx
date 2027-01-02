'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Eye, EyeOff, Loader2, Lock } from 'lucide-react';
import { FormField } from '@/components/ui/form-field';

interface PasswordUnlockCardProps {
  password: string;
  onPasswordChange: (value: string) => void;
  onSubmit: () => void;
  isPending: boolean;
  error: string | null;
}

export function PasswordUnlockCard({
  password,
  onPasswordChange,
  onSubmit,
  isPending,
  error,
}: PasswordUnlockCardProps) {
  const [showPassword, setShowPassword] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Focus the password input on initial mount and restore focus after a failed
  // submission once `disabled` clears.
  useEffect(() => {
    if (!isPending) {
      inputRef.current?.focus();
    }
  }, [isPending, error]);

  return (
    <div
      className="flex min-h-screen flex-col"
      style={{ background: 'var(--bg-primary)' }}
    >
      <main className="flex flex-1 items-center justify-center px-4 py-8">
        <div
          className="w-full max-w-[400px] rounded-xl p-6 sm:p-8"
          style={{
            background: 'var(--bg-secondary)',
            border: '0.5px solid var(--border-weak)',
          }}
        >
          <div className="flex flex-col items-center text-center">
            <div
              className="mb-4 flex h-10 w-10 items-center justify-center rounded-full"
              style={{
                background: 'var(--bg-primary)',
                border: '0.5px solid var(--border-weak)',
              }}
            >
              <Lock
                className="h-5 w-5"
                style={{ color: 'var(--text-secondary)' }}
                aria-hidden="true"
              />
            </div>
            <h1
              className="text-lg font-semibold tracking-tight"
              style={{ color: 'var(--text-primary)' }}
            >
              This page is password protected
            </h1>
            <p
              className="mt-1 text-sm"
              style={{ color: 'var(--text-secondary)' }}
            >
              Enter the password to view this page.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!password.trim() || isPending) return;
              onSubmit();
            }}
            className="mt-6"
          >
            <FormField label="Password" required error={error}>
              {(controlProps) => (
                <div className="relative">
                  <input
                    {...controlProps}
                    ref={inputRef}
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => onPasswordChange(e.target.value)}
                    disabled={isPending}
                    placeholder="Enter password"
                    className="block w-full rounded-lg py-2.5 pl-3.5 pr-10 text-sm focus:outline-none focus:ring-1 disabled:opacity-60"
                    style={{
                      background: 'var(--bg-primary)',
                      color: 'var(--text-primary)',
                      border: error
                        ? '1px solid var(--danger)'
                        : '0.5px solid var(--border-mid)',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    disabled={isPending}
                    aria-label={
                      showPassword ? 'Hide password' : 'Show password'
                    }
                    aria-pressed={showPassword}
                    className="absolute inset-y-0 right-0 flex items-center px-3 transition-colors disabled:opacity-50"
                    style={{
                      color: 'var(--text-tertiary)',
                      background: 'transparent',
                      border: 'none',
                      cursor: isPending ? 'not-allowed' : 'pointer',
                    }}
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              )}
            </FormField>

            <button
              type="submit"
              disabled={!password.trim() || isPending}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium text-white transition-colors disabled:opacity-50"
              style={{
                background: 'var(--accent)',
                border: 'none',
                cursor:
                  !password.trim() || isPending ? 'not-allowed' : 'pointer',
              }}
            >
              {isPending && (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              )}
              <span>Unlock</span>
            </button>
          </form>

          <div className="mt-6 flex items-center justify-center gap-3 text-sm font-medium">
            <Link
              href="/"
              className="underline-offset-2 hover:underline"
              style={{ color: 'var(--accent-text)' }}
            >
              Go home
            </Link>
            <span aria-hidden="true" style={{ color: 'var(--border-mid)' }}>
              &middot;
            </span>
            <Link
              href="/login"
              className="underline-offset-2 hover:underline"
              style={{ color: 'var(--text-secondary)' }}
            >
              Sign in
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
