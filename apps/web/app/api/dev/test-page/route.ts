import { type NextRequest, NextResponse } from 'next/server';
import { and, eq, sql } from 'drizzle-orm';
import {
  adminDb,
  pages,
  spaces,
  workspaces,
  workspaceMembers,
} from '@nogaps/db';
import { auth } from '@nogaps/auth';
import { serializePage, stripMarkdownForExcerpt } from '@nogaps/markdown';
import { createWorkspaceStorageBackend } from '@/server/storage-backend';

function isE2EEnabled() {
  return (
    process.env.NODE_ENV !== 'production' &&
    process.env.ALLOW_E2E_LOGIN === 'true'
  );
}

export async function POST(request: NextRequest) {
  if (!isE2EEnabled()) {
    return NextResponse.json({ error: 'Not enabled' }, { status: 404 });
  }

  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  }
  const userId = session.user.id;

  const body = (await request.json().catch(() => ({}))) as {
    workspaceSlug?: string;
    spaceSlug?: string;
    title?: string;
    content?: string;
  };

  const workspaceSlug = body.workspaceSlug ?? 'demo-workspace';
  const spaceSlug = body.spaceSlug ?? 'examples';
  const title = body.title ?? `E2E Test ${Date.now()}`;
  const content = body.content ?? '';

  const [workspace] = await adminDb
    .select()
    .from(workspaces)
    .where(eq(workspaces.slug, workspaceSlug))
    .limit(1);
  if (!workspace) {
    return NextResponse.json({ error: 'workspace not found' }, { status: 404 });
  }

  const [member] = await adminDb
    .select()
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspace.id),
        eq(workspaceMembers.userId, userId)
      )
    )
    .limit(1);
  if (!member) {
    await adminDb.insert(workspaceMembers).values({
      workspaceId: workspace.id,
      userId,
      role: 'owner',
    });
  }

  const [space] = await adminDb
    .select()
    .from(spaces)
    .where(
      and(eq(spaces.workspaceId, workspace.id), eq(spaces.slug, spaceSlug))
    )
    .limit(1);
  if (!space) {
    return NextResponse.json({ error: 'space not found' }, { status: 404 });
  }

  const slug =
    title
      .toLowerCase()
      .trim()
      .replace(/[^\w\s-]/g, '')
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '') || 'untitled';
  const uniqueSlug = `${slug}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const filePath = `${space.gitPath}/${uniqueSlug}.md`;

  const backend = createWorkspaceStorageBackend(workspace);
  const serialized = serializePage({ title, authors: [] }, content);

  const revision = await backend.writeFile(
    filePath,
    Buffer.from(serialized, 'utf-8'),
    {
      authorId: userId,
      authorName: 'E2E',
      authorEmail: 'e2e@local',
      message: `E2E create: ${title}`,
    }
  );

  const [page] = await adminDb
    .insert(pages)
    .values({
      workspaceId: workspace.id,
      spaceId: space.id,
      filePath,
      title,
      lastRevisionId: revision.id,
      lastModifiedAt: new Date(),
      lastModifiedBy: userId,
      contentTsv: sql`to_tsvector('english', ${title} || ' ' || ${content})`,
      contentPlain: stripMarkdownForExcerpt(content),
    })
    .returning();

  const pagePath = filePath
    .replace(`${space.gitPath}/`, '')
    .replace(/\.md$/, '');
  const url = `/${workspace.slug}/${space.slug}/${pagePath}`;

  return NextResponse.json({
    id: page.id,
    url,
    workspaceSlug: workspace.slug,
    spaceSlug: space.slug,
    filePath,
  });
}

export async function GET(request: NextRequest) {
  if (!isE2EEnabled()) {
    return NextResponse.json({ error: 'Not enabled' }, { status: 404 });
  }
  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  if (!id) {
    return NextResponse.json({ error: 'id required' }, { status: 400 });
  }

  const [page] = await adminDb
    .select()
    .from(pages)
    .where(eq(pages.id, id))
    .limit(1);
  if (!page) {
    return NextResponse.json({ error: 'not found' }, { status: 404 });
  }

  const [workspace] = await adminDb
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, page.workspaceId))
    .limit(1);
  if (!workspace) {
    return NextResponse.json({ error: 'workspace gone' }, { status: 404 });
  }

  const backend = createWorkspaceStorageBackend(workspace);
  const buf = await backend.readFile(page.filePath);
  const raw = buf.toString('utf-8');
  return NextResponse.json({ filePath: page.filePath, raw });
}
