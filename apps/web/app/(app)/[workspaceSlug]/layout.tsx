import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { and, eq } from 'drizzle-orm';
import { auth } from '@nogaps/auth';
import { adminDb, workspaces, workspaceMembers } from '@nogaps/db';
import { WorkspaceShell } from '@/components/workspace-shell';
import { RememberWorkspace } from './remember-workspace';

function getSafeCallbackUrl(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[\r\n\0]/g, '');
  if (!cleaned.startsWith('/') || cleaned.startsWith('//')) {
    return null;
  }
  return cleaned;
}

export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ workspaceSlug: string }>;
}) {
  const session = await auth();
  const userId = session?.user?.id;

  if (!userId) {
    const reqHeaders = await headers();
    const callbackUrl = getSafeCallbackUrl(reqHeaders.get('x-callback-url'));
    if (callbackUrl) {
      redirect(`/login?callbackUrl=${encodeURIComponent(callbackUrl)}`);
    }
    redirect('/login');
  }

  const { workspaceSlug } = await params;

  const workspace = await adminDb.query.workspaces.findFirst({
    where: eq(workspaces.slug, workspaceSlug),
    columns: { id: true },
  });

  if (!workspace) {
    notFound();
  }

  const membership = await adminDb.query.workspaceMembers.findFirst({
    where: and(
      eq(workspaceMembers.workspaceId, workspace.id),
      eq(workspaceMembers.userId, userId)
    ),
    columns: { role: true },
  });

  if (!membership) {
    notFound();
  }

  return (
    <WorkspaceShell workspaceSlug={workspaceSlug}>
      <RememberWorkspace slug={workspaceSlug} />
      {children}
    </WorkspaceShell>
  );
}
