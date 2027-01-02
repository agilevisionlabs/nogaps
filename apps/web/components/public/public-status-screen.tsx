import Link from 'next/link';
import { FileX } from 'lucide-react';

interface PublicStatusScreenProps {
  title: string;
  body: string;
}

export function PublicStatusScreen({ title, body }: PublicStatusScreenProps) {
  return (
    <div
      className="flex min-h-screen flex-col items-center justify-center px-4 text-center"
      style={{ background: 'var(--bg-primary)' }}
    >
      <FileX
        className="h-10 w-10"
        style={{ color: 'var(--text-tertiary)' }}
        aria-hidden="true"
      />
      <h1
        className="mt-4 text-lg font-semibold"
        style={{ color: 'var(--text-primary)' }}
      >
        {title}
      </h1>
      <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
        {body}
      </p>
      <div className="mt-5 flex items-center gap-4 text-xs font-medium">
        <Link
          href="/"
          className="underline-offset-2 hover:underline"
          style={{ color: 'var(--accent-text)' }}
        >
          Go home
        </Link>
        <Link
          href="/login"
          className="underline-offset-2 hover:underline"
          style={{ color: 'var(--text-secondary)' }}
        >
          Sign in
        </Link>
      </div>
    </div>
  );
}
