import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { auth } from '@nogaps/auth';
import { RuntimeConfigProvider } from '@/components/runtime-config';

function getSafeCallbackUrl(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[\r\n\0]/g, '');
  if (!cleaned.startsWith('/') || cleaned.startsWith('//')) {
    return null;
  }
  return cleaned;
}

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();

  if (!session) {
    const reqHeaders = await headers();
    const callbackUrl = getSafeCallbackUrl(reqHeaders.get('x-callback-url'));
    if (callbackUrl) {
      redirect(`/login?callbackUrl=${encodeURIComponent(callbackUrl)}`);
    }
    redirect('/login');
  }

  const collabUrl =
    process.env.COLLAB_PUBLIC_URL?.trim() ||
    process.env.NEXT_PUBLIC_COLLAB_URL?.trim() ||
    '';

  return (
    <RuntimeConfigProvider collabUrl={collabUrl}>
      {children}
    </RuntimeConfigProvider>
  );
}
