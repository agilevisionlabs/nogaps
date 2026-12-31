import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { AlertCircle } from 'lucide-react';
import { auth } from '@nogaps/auth';
import { withWorkspace } from '@nogaps/db';
import {
  getAuthorizedWorkspaceBySlug,
  loadSpaceIndexState,
  toPageUrlPath,
} from '@/server/sidebar-bootstrap';
import { EmptySpace } from './empty-space';

/**
 * Space home — redirects on the server to the first accessible page if one
 * exists. Renders empty-state UI only when the space has no accessible pages.
 */
export default async function SpaceHomePage({
  params,
}: {
  params: Promise<{ workspaceSlug: string; spaceSlug: string }>;
}) {
  const session = await auth();
  const userId = session?.user?.id;

  if (!userId) {
    redirect('/login');
  }

  const { workspaceSlug, spaceSlug } = await params;
  const authorized = await getAuthorizedWorkspaceBySlug(workspaceSlug, userId);

  if (!authorized) {
    notFound();
  }

  const { workspace, role } = authorized;

  const state = await withWorkspace(workspace.id, async (db) =>
    loadSpaceIndexState(db, {
      workspaceId: workspace.id,
      userId,
      userRole: role,
      spaceSlug,
    })
  );

  if (!state.found) {
    return <SpaceNotFoundCard workspaceSlug={workspaceSlug} />;
  }

  if (state.firstPage) {
    const pagePath = toPageUrlPath(state.firstPage.filePath, spaceSlug);
    redirect(`/${workspaceSlug}/${spaceSlug}/${pagePath}`);
  }

  return (
    <EmptySpace
      workspaceId={workspace.id}
      workspaceSlug={workspaceSlug}
      spaceId={state.space.id}
      spaceSlug={spaceSlug}
      canEdit={state.canEdit}
    />
  );
}

function SpaceNotFoundCard({ workspaceSlug }: { workspaceSlug: string }) {
  return (
    <div className="flex h-full items-center justify-center px-4">
      <div
        className="w-full max-w-sm p-6 text-center"
        style={{
          background: 'var(--bg-secondary)',
          border: '0.5px solid var(--border-weak)',
          borderRadius: 'var(--radius-lg)',
        }}
      >
        <AlertCircle
          className="mx-auto h-7 w-7"
          style={{ color: 'var(--text-tertiary)' }}
        />
        <h1
          className="mt-3 text-base font-semibold"
          style={{ color: 'var(--text-primary)' }}
        >
          Space not found
        </h1>
        <p
          className="mt-1.5 text-sm"
          style={{ color: 'var(--text-secondary)' }}
        >
          You don&apos;t have access to this space or it does not exist.
        </p>
        <Link
          href={`/${workspaceSlug}`}
          className="mt-5 inline-flex items-center justify-center px-4 py-2 text-sm font-medium text-white transition-colors"
          style={{
            backgroundColor: 'var(--accent)',
            borderRadius: 'var(--radius-md)',
            textDecoration: 'none',
          }}
        >
          Return to workspace
        </Link>
      </div>
    </div>
  );
}
