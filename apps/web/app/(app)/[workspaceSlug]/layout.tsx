import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { auth } from '@nogaps/auth';
import {
  getAuthorizedWorkspaceBySlug,
  type SidebarWorkspaceSummary,
} from '@/server/sidebar-bootstrap';
import {
  SIDEBAR_COLLAPSED_COOKIE_NAME,
  parseSidebarCollapsedCookie,
} from '@/lib/sidebar-preferences';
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

  const cookieStore = await cookies();
  const initialSidebarCollapsed = parseSidebarCollapsedCookie(
    cookieStore.get(SIDEBAR_COLLAPSED_COOKIE_NAME)?.value
  );

  return (
    <WorkspaceShell
      workspaceSlug={workspaceSlug}
      workspace={initialWorkspace}
      initialSidebarCollapsed={initialSidebarCollapsed}
    >
      <RememberWorkspace slug={workspaceSlug} />
      {children}
    </WorkspaceShell>
  );
}
