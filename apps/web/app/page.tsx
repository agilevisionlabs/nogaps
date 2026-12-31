import { redirect } from 'next/navigation';
import { auth } from '@nogaps/auth';

export default async function HomePage() {
  const session = await auth();

  // Authenticated users go to the dashboard
  if (session) {
    redirect('/dashboard');
  }

  // Unauthenticated users see the landing page
  return (
    <main className="flex min-h-screen items-center justify-center">
      <div className="text-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/logo-icon.svg"
          alt=""
          style={{ width: 48, height: 48, margin: '0 auto 16px' }}
        />
        <h1 className="text-4xl font-bold tracking-tight">NoGaps</h1>
        <p className="mt-2 text-lg" style={{ color: 'var(--text-secondary)' }}>
          Modern knowledge base for teams
        </p>
        <a
          href="/login"
          className="mt-6 inline-block rounded-md px-6 py-2.5 text-sm font-medium text-white"
          style={{ backgroundColor: 'var(--accent)' }}
        >
          Sign in
        </a>
      </div>
    </main>
  );
}
