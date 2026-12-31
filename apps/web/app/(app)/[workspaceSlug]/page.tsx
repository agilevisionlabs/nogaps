import { notFound, redirect } from 'next/navigation';
import { auth } from '@nogaps/auth';
import { withWorkspace } from '@nogaps/db';
import { getUserAccessScope, listAccessibleSpaces } from '@/server/access';
import {
  getAuthorizedWorkspaceBySlug,
  getFirstAccessiblePageInSpace,
  toPageUrlPath,
} from '@/server/sidebar-bootstrap';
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
      <div className="flex h-full items-center justify-center">
        <div className="w-full max-w-sm text-center">
          <h2
            className="text-lg font-semibold"
            style={{ color: 'var(--text-primary)' }}
          >
            No spaces shared with you yet
          </h2>
          <p
            className="mt-1 text-sm"
            style={{ color: 'var(--text-secondary)' }}
          >
            Ask a workspace admin to add you to a space or share a page with
            you.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full items-center justify-center">
      <div className="w-full max-w-sm text-center">
        <h2
          className="text-lg font-semibold"
          style={{ color: 'var(--text-primary)' }}
        >
          No spaces available yet
        </h2>
        <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
          Ask a workspace admin to create a space or add you to a private space.
        </p>
      </div>
    </div>
  );
}
