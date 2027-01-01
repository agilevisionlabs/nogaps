import { type NextRequest, NextResponse } from 'next/server';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  adminDb,
  pagePermissions,
  pages,
  spaceMembers,
  spaces,
  users,
  workspaceMembers,
  workspaces,
} from '@nogaps/db';
import { auth } from '@nogaps/auth';
import { serializePage, stripMarkdownForExcerpt } from '@nogaps/markdown';
import {
  buildWorkspaceGitRepoPath,
  createWorkspaceStorageBackend,
} from '@/server/storage-backend';

function isE2EEnabled() {
  return (
    process.env.NODE_ENV !== 'production' &&
    process.env.ALLOW_E2E_LOGIN === 'true'
  );
}

const memberInputSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(100).optional(),
  role: z.enum(['owner', 'admin', 'member', 'guest']).default('member'),
});

const spaceInputSchema = z.object({
  name: z.string().min(1).max(100),
  slug: z
    .string()
    .min(1)
    .max(50)
    .regex(/^[a-z0-9-]+$/),
  visibility: z.enum(['open', 'private']).default('open'),
  icon: z.string().optional(),
  description: z.string().max(500).optional(),
  members: z
    .array(
      z.object({
        email: z.string().email(),
        role: z.enum(['editor', 'viewer']),
      })
    )
    .optional(),
});

const pageInputSchema = z.object({
  spaceSlug: z.string().min(1),
  title: z.string().min(1).max(200),
  content: z.string().default(''),
  deleted: z.boolean().default(false),
  permissions: z
    .array(
      z.object({
        email: z.string().email(),
        level: z.enum(['editor', 'viewer']),
      })
    )
    .optional(),
});

const createTestWorkspaceSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  slug: z
    .string()
    .min(1)
    .max(50)
    .regex(/^[a-z0-9-]+$/)
    .optional(),
  storageBackend: z.enum(['git', 's3']).default('git'),
  ownerEmail: z.string().email().optional(),
  members: z.array(memberInputSchema).optional(),
  spaces: z.array(spaceInputSchema).optional(),
  pages: z.array(pageInputSchema).optional(),
  pagePermissions: z
    .array(
      z.object({
        pageId: z.string().uuid(),
        email: z.string().email(),
        level: z.enum(['editor', 'viewer']),
      })
    )
    .optional(),
});

async function upsertVerifiedUser(emailRaw: string, name?: string) {
  const email = emailRaw.trim().toLowerCase();
  const [existing] = await adminDb
    .select()
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (existing) {
    if (!existing.emailVerified) {
      const [updated] = await adminDb
        .update(users)
        .set({ emailVerified: new Date() })
        .where(eq(users.id, existing.id))
        .returning();
      return updated;
    }
    return existing;
  }

  const [created] = await adminDb
    .insert(users)
    .values({
      email,
      name: name ?? email.split('@')[0],
      emailVerified: new Date(),
    })
    .returning();
  return created;
}

function slugifyTitle(title: string): string {
  return (
    title
      .toLowerCase()
      .trim()
      .replace(/[^\w\s-]/g, '')
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '') || 'untitled'
  );
}

export async function POST(request: NextRequest) {
  if (!isE2EEnabled()) {
    return NextResponse.json({ error: 'Not enabled' }, { status: 404 });
  }

  const body = await request.json().catch(() => null);
  const parsed = createTestWorkspaceSchema.safeParse(body ?? {});
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid input' },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const session = await auth();

  let ownerUserId: string | null = null;
  if (data.ownerEmail) {
    const owner = await upsertVerifiedUser(data.ownerEmail);
    ownerUserId = owner.id;
  } else if (session?.user?.id) {
    ownerUserId = session.user.id;
    await adminDb
      .update(users)
      .set({ emailVerified: new Date() })
      .where(eq(users.id, ownerUserId));
  }

  if (!ownerUserId && (!data.members || data.members.length === 0)) {
    return NextResponse.json(
      { error: 'ownerEmail, members, or authenticated session required' },
      { status: 400 }
    );
  }

  const slug = data.slug ?? `e2e-ws-${Date.now()}`;
  const name = data.name ?? slug;
  const storageBackend = data.storageBackend;
  const gitRepoPath =
    storageBackend === 'git' ? buildWorkspaceGitRepoPath(slug) : null;
  const s3Prefix = storageBackend === 's3' ? `workspaces/${slug}` : null;

  let [workspace] = await adminDb
    .select()
    .from(workspaces)
    .where(eq(workspaces.slug, slug))
    .limit(1);

  if (!workspace) {
    [workspace] = await adminDb
      .insert(workspaces)
      .values({
        name,
        slug,
        storageBackend,
        gitRepoPath,
        s3Prefix,
      })
      .returning();
    await createWorkspaceStorageBackend(workspace).initialize();
  }

  const userMap = new Map<string, typeof users.$inferSelect>();

  if (ownerUserId) {
    await adminDb
      .insert(workspaceMembers)
      .values({
        workspaceId: workspace.id,
        userId: ownerUserId,
        role: 'owner',
      })
      .onConflictDoUpdate({
        target: [workspaceMembers.workspaceId, workspaceMembers.userId],
        set: { role: 'owner' },
      });
  }

  for (const m of data.members ?? []) {
    const u = await upsertVerifiedUser(m.email, m.name);
    userMap.set(u.email, u);
    await adminDb
      .insert(workspaceMembers)
      .values({
        workspaceId: workspace.id,
        userId: u.id,
        role: m.role,
      })
      .onConflictDoUpdate({
        target: [workspaceMembers.workspaceId, workspaceMembers.userId],
        set: { role: m.role },
      });
  }

  const spaceMap = new Map<string, typeof spaces.$inferSelect>();
  for (const s of data.spaces ?? []) {
    let [space] = await adminDb
      .select()
      .from(spaces)
      .where(and(eq(spaces.workspaceId, workspace.id), eq(spaces.slug, s.slug)))
      .limit(1);

    if (!space) {
      [space] = await adminDb
        .insert(spaces)
        .values({
          workspaceId: workspace.id,
          name: s.name,
          slug: s.slug,
          visibility: s.visibility,
          icon: s.icon,
          description: s.description,
          gitPath: s.slug,
        })
        .returning();
    } else if (space.visibility !== s.visibility) {
      [space] = await adminDb
        .update(spaces)
        .set({ visibility: s.visibility })
        .where(eq(spaces.id, space.id))
        .returning();
    }

    spaceMap.set(space.slug, space);

    for (const sm of s.members ?? []) {
      const normalizedEmail = sm.email.trim().toLowerCase();
      const u =
        userMap.get(normalizedEmail) ??
        (await upsertVerifiedUser(normalizedEmail));
      userMap.set(u.email, u);

      await adminDb
        .insert(spaceMembers)
        .values({
          workspaceId: workspace.id,
          spaceId: space.id,
          userId: u.id,
          role: sm.role,
        })
        .onConflictDoUpdate({
          target: [spaceMembers.spaceId, spaceMembers.userId],
          set: { role: sm.role },
        });
    }
  }

  const createdPages: Array<typeof pages.$inferSelect> = [];
  if (data.pages && data.pages.length > 0) {
    const backend = createWorkspaceStorageBackend(workspace);
    const existingRows = await adminDb
      .select({ filePath: pages.filePath })
      .from(pages)
      .where(eq(pages.workspaceId, workspace.id));
    const existingPaths = new Set(existingRows.map((r) => r.filePath));
    const authorId = ownerUserId ?? [...userMap.values()][0]!.id;

    for (const p of data.pages) {
      let space = spaceMap.get(p.spaceSlug);
      if (!space) {
        [space] = await adminDb
          .select()
          .from(spaces)
          .where(
            and(
              eq(spaces.workspaceId, workspace.id),
              eq(spaces.slug, p.spaceSlug)
            )
          )
          .limit(1);
      }
      if (!space) {
        return NextResponse.json(
          { error: `Space not found: ${p.spaceSlug}` },
          { status: 404 }
        );
      }

      const baseSlug = slugifyTitle(p.title);
      let filePath = `${space.gitPath}/${baseSlug}.md`;
      if (existingPaths.has(filePath)) {
        let counter = 2;
        while (
          existingPaths.has(`${space.gitPath}/${baseSlug}-${counter}.md`)
        ) {
          counter++;
        }
        filePath = `${space.gitPath}/${baseSlug}-${counter}.md`;
      }
      existingPaths.add(filePath);

      const serialized = serializePage(
        { title: p.title, authors: [] },
        p.content
      );
      const revision = await backend.writeFile(
        filePath,
        Buffer.from(serialized, 'utf-8'),
        {
          authorId,
          authorName: 'E2E',
          authorEmail: 'e2e@local',
          message: `E2E seed page: ${p.title}`,
        }
      );

      const [page] = await adminDb
        .insert(pages)
        .values({
          workspaceId: workspace.id,
          spaceId: space.id,
          filePath,
          title: p.title,
          lastRevisionId: revision.id,
          lastModifiedAt: new Date(),
          lastModifiedBy: authorId,
          deletedAt: p.deleted ? new Date() : null,
          contentTsv: sql`to_tsvector('english', ${p.title} || ' ' || ${p.content})`,
          contentPlain: stripMarkdownForExcerpt(p.content),
        })
        .returning();

      createdPages.push(page);

      for (const perm of p.permissions ?? []) {
        const normalizedEmail = perm.email.trim().toLowerCase();
        const u =
          userMap.get(normalizedEmail) ??
          (await upsertVerifiedUser(normalizedEmail));
        userMap.set(u.email, u);

        await adminDb
          .insert(pagePermissions)
          .values({
            workspaceId: workspace.id,
            pageId: page.id,
            principalId: u.id,
            principalType: 'user',
            level: perm.level,
          })
          .onConflictDoUpdate({
            target: [
              pagePermissions.pageId,
              pagePermissions.principalId,
              pagePermissions.principalType,
            ],
            set: { level: perm.level },
          });
      }
    }
  }

  for (const perm of data.pagePermissions ?? []) {
    const normalizedEmail = perm.email.trim().toLowerCase();
    const u =
      userMap.get(normalizedEmail) ??
      (await upsertVerifiedUser(normalizedEmail));
    userMap.set(u.email, u);

    await adminDb
      .insert(pagePermissions)
      .values({
        workspaceId: workspace.id,
        pageId: perm.pageId,
        principalId: u.id,
        principalType: 'user',
        level: perm.level,
      })
      .onConflictDoUpdate({
        target: [
          pagePermissions.pageId,
          pagePermissions.principalId,
          pagePermissions.principalType,
        ],
        set: { level: perm.level },
      });
  }

  return NextResponse.json({
    workspace,
    users: Object.fromEntries(userMap.entries()),
    spaces: Object.fromEntries(spaceMap.entries()),
    pages: createdPages,
  });
}

export async function GET(request: NextRequest) {
  if (!isE2EEnabled()) {
    return NextResponse.json({ error: 'Not enabled' }, { status: 404 });
  }

  const { searchParams } = new URL(request.url);
  const slug = searchParams.get('slug');
  if (!slug) {
    return NextResponse.json({ error: 'slug required' }, { status: 400 });
  }

  const [workspace] = await adminDb
    .select()
    .from(workspaces)
    .where(eq(workspaces.slug, slug))
    .limit(1);
  if (!workspace) {
    return NextResponse.json({ error: 'workspace not found' }, { status: 404 });
  }

  const wsSpaces = await adminDb
    .select()
    .from(spaces)
    .where(eq(spaces.workspaceId, workspace.id));

  const wsPages = await adminDb
    .select()
    .from(pages)
    .where(eq(pages.workspaceId, workspace.id));

  return NextResponse.json({
    workspace,
    spaces: wsSpaces,
    pages: wsPages,
  });
}
