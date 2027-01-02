import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { auth } from '@nogaps/auth';
import {
  getAuthorizedWorkspaceBySlug,
  type SidebarWorkspaceSummary,
} from '@/server/sidebar-bootstrap';
import { WorkspaceShell } from '@/components/workspace-shell';
import { sanitizeCallbackUrlOrNull } from '@/lib/callback-url';
import { RememberWorkspace } from './remember-workspace';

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
    const callbackUrl = sanitizeCallbackUrlOrNull(
      reqHeaders.get('x-callback-url')
    );
    if (callbackUrl) {
      redirect(`/login?callbackUrl=${encodeURIComponent(callbackUrl)}`);
    }
    redirect('/login');
  }

  const { workspaceSlug } = await params;
  const authorized = await getAuthorizedWorkspaceBySlug(workspaceSlug, userId);

  if (!authorized) {
    notFound();
  }

  const initialWorkspace: SidebarWorkspaceSummary = {
    id: authorized.workspace.id,
    name: authorized.workspace.name,
    slug: authorized.workspace.slug,
    storageBackend: authorized.workspace.storageBackend,
    role: authorized.role,
    currentUserId: userId,
    currentUser: {
      id: userId,
      name: session.user?.name ?? null,
      email: session.user?.email ?? '',
    },
  };

  return (
    <WorkspaceShell workspaceSlug={workspaceSlug} workspace={initialWorkspace}>
      <RememberWorkspace slug={workspaceSlug} />
      {children}
    </WorkspaceShell>
  );
}
