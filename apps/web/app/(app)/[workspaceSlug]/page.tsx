import { notFound, redirect } from 'next/navigation';
import { auth } from '@nogaps/auth';
import { withWorkspace } from '@nogaps/db';
import { getUserAccessScope, listAccessibleSpaces } from '@/server/access';
import {
  getAuthorizedWorkspaceBySlug,
  getFirstAccessiblePageInSpace,
  toPageUrlPath,
} from '@/server/sidebar-bootstrap';
import { EmptyStateShell } from '@/components/ui/empty-state-shell';
import { EmptyWorkspace } from './empty-workspace';

/**
 * Workspace home — redirects on the server to the first accessible page of the
 * first accessible space. Renders empty-state UI only when no spaces exist.
 */
export default async function WorkspaceHomePage({
  params,
}: {
  params: Promise<{ workspaceSlug: string }>;
}) {
  const session = await auth();
  const userId = session?.user?.id;

  if (!userId) {
    redirect('/login');
  }

  const { workspaceSlug } = await params;
  const authorized = await getAuthorizedWorkspaceBySlug(workspaceSlug, userId);

  if (!authorized) {
    notFound();
  }

  const { workspace, role } = authorized;

  const target = await withWorkspace(workspace.id, async (db) => {
    const scope = await getUserAccessScope(db, {
      workspaceId: workspace.id,
      userId,
      userRole: role,
    });
    const accessibleSpaces = await listAccessibleSpaces(
      db,
      {
        workspaceId: workspace.id,
        userId,
        userRole: role,
      },
      scope
    );

    const firstSpace = accessibleSpaces[0];
    if (!firstSpace) {
      return null;
    }

    const firstPage = await getFirstAccessiblePageInSpace(
      db,
      {
        workspaceId: workspace.id,
        userId,
        userRole: role,
        spaceId: firstSpace.id,
      },
      scope
    );

    return {
      spaceSlug: firstSpace.slug,
      firstPage,
    };
  });

  if (target) {
    if (target.firstPage) {
      const pagePath = toPageUrlPath(
        target.firstPage.filePath,
        target.spaceSlug
      );
      redirect(`/${workspaceSlug}/${target.spaceSlug}/${pagePath}`);
    }
    redirect(`/${workspaceSlug}/${target.spaceSlug}`);
  }

  if (role === 'owner' || role === 'admin') {
    return (
      <EmptyWorkspace
        workspaceId={workspace.id}
        workspaceSlug={workspaceSlug}
      />
    );
  }

  if (role === 'guest') {
    return (
      <EmptyStateShell
        title="No spaces shared with you yet"
        description="Ask a workspace admin to add you to a space or share a page with you."
      />
    );
  }

  return (
    <EmptyStateShell
      title="No spaces available yet"
      description="Ask a workspace admin to create a space or add you to a private space."
    />
  );
}
