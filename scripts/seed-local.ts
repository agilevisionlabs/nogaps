/**
 * Idempotent local development seed script.
 *
 * Seeds two workspaces (multi-tenant isolation), users across every role
 * (owner, admin, member, restricted guest, shared guest, pending invitee,
 * second-tenant owner), open + private spaces, nested pages, explicit space
 * and page grants, comments, a published page, a password-protected share
 * link, and a pending workspace invitation.
 *
 * Run via: pnpm db:seed  (or automatically via `pnpm dev:local`)
 */

import { config } from 'dotenv';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { and, eq, sql } from 'drizzle-orm';

import * as schema from '../packages/db/src/schema';
import { createStorageBackend } from '../packages/storage/src';
import { serializePage } from '../packages/markdown/src/serialize';
import { stripMarkdownForExcerpt } from '../packages/markdown/src/extract';
import { hashPassword } from '../apps/web/server/lib/password';

// Load env from apps/web/.env.local first, then repo root .env.local
config({
  path: path.resolve(process.cwd(), 'apps/web/.env.local'),
  quiet: true,
});
config({ path: path.resolve(process.cwd(), '.env.local'), quiet: true });

const DATABASE_ADMIN_URL =
  process.env.DATABASE_ADMIN_URL ??
  'postgresql://nogaps_admin:nogaps@127.0.0.1:5433/nogaps';

const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ??
  process.env.AUTH_URL ??
  'http://localhost:4000';

// ─── Deterministic IDs (safe & idempotent across repeated runs) ────────────

const USERS = {
  owner: {
    id: '10000000-0000-4000-8000-000000000001',
    email: 'owner@demo.local',
    name: 'Demo Owner',
  },
  admin: {
    id: '10000000-0000-4000-8000-000000000002',
    email: 'admin@demo.local',
    name: 'Demo Admin',
  },
  member: {
    id: '10000000-0000-4000-8000-000000000003',
    email: 'member@demo.local',
    name: 'Demo Member',
  },
  guest: {
    id: '10000000-0000-4000-8000-000000000004',
    email: 'guest@demo.local',
    name: 'Restricted Guest',
  },
  guestShared: {
    id: '10000000-0000-4000-8000-000000000005',
    email: 'guest-shared@demo.local',
    name: 'Shared Guest',
  },
  invitee: {
    id: '10000000-0000-4000-8000-000000000006',
    email: 'invitee@demo.local',
    name: 'Pending Invitee',
  },
  acmeOwner: {
    id: '10000000-0000-4000-8000-000000000007',
    email: 'owner@acme.local',
    name: 'Acme Owner',
  },
} as const;

const WORKSPACES = {
  demo: {
    id: '20000000-0000-4000-8000-000000000001',
    name: 'Demo Workspace',
    slug: 'demo',
    gitRepoPath: './data/repos/demo',
  },
  acme: {
    id: '20000000-0000-4000-8000-000000000002',
    name: 'Acme Corp',
    slug: 'acme',
    gitRepoPath: './data/repos/acme',
  },
} as const;

const SPACES = {
  engineering: {
    id: '30000000-0000-4000-8000-000000000001',
    workspaceId: WORKSPACES.demo.id,
    name: 'Engineering',
    slug: 'engineering',
    description: 'Architecture, APIs, and runbooks',
    visibility: 'open' as const,
    sortOrder: 0,
  },
  product: {
    id: '30000000-0000-4000-8000-000000000002',
    workspaceId: WORKSPACES.demo.id,
    name: 'Product',
    slug: 'product',
    description: 'Roadmap, specs, and customer research',
    visibility: 'open' as const,
    sortOrder: 1,
  },
  company: {
    id: '30000000-0000-4000-8000-000000000003',
    workspaceId: WORKSPACES.demo.id,
    name: 'Company',
    slug: 'company',
    description: 'Handbook, onboarding, and team rituals',
    visibility: 'open' as const,
    sortOrder: 2,
  },
  executivePrivate: {
    id: '30000000-0000-4000-8000-000000000004',
    workspaceId: WORKSPACES.demo.id,
    name: 'Executive (Private)',
    slug: 'executive-private',
    description:
      'Private leadership space — hidden from members & guests unless granted',
    visibility: 'private' as const,
    sortOrder: 3,
  },
  acmeGeneral: {
    id: '30000000-0000-4000-8000-000000000005',
    workspaceId: WORKSPACES.acme.id,
    name: 'General',
    slug: 'general',
    description: 'Isolated second tenant space',
    visibility: 'open' as const,
    sortOrder: 0,
  },
} as const;

const SHARE_TOKENS = {
  publishedHandbook: 'local-demo-published-handbook-token',
  passwordLink: 'local-demo-secret-link',
  passwordPlain: 'nogaps-demo-pass',
  inviteToken: 'local-demo-invite-token',
} as const;

interface PageSeed {
  id: string;
  workspaceKey: 'demo' | 'acme';
  spaceId: string;
  spaceSlug: string;
  slug: string;
  title: string;
  tags: string[];
  parentId?: string;
  sortOrder: number;
  content: string;
}

const PAGES: PageSeed[] = [
  {
    id: '40000000-0000-4000-8000-000000000001',
    workspaceKey: 'demo',
    spaceId: SPACES.engineering.id,
    spaceSlug: SPACES.engineering.slug,
    slug: 'system-architecture',
    title: 'System Architecture',
    tags: ['technical'],
    sortOrder: 0,
    content: `## Overview

NoGaps is built on **Next.js 16**, **PostgreSQL 17 with Row-Level Security**, **Valkey/Redis**, and **Git / S3** storage backends.

## Security & Permission Flows to Explore Locally

- **Open vs Private Spaces**: \`executive-private\` is hidden from \`member@demo.local\` and \`guest@demo.local\`, but visible to \`owner@demo.local\` and \`admin@demo.local\`.
- **Restricted Guests**: \`guest@demo.local\` has zero space/page grants and sees an empty state. \`guest-shared@demo.local\` has \`viewer\` on **Product** and \`editor\` on this page (and its child **API Reference**).
- **Multi-Tenant Isolation**: \`owner@acme.local\` owns the separate \`acme\` workspace.
- **Public & Password-Protected Links**: See **Team Handbook** (published) and the password-protected link printed in the console.`,
  },
  {
    id: '40000000-0000-4000-8000-000000000002',
    workspaceKey: 'demo',
    spaceId: SPACES.engineering.id,
    spaceSlug: SPACES.engineering.slug,
    slug: 'api-reference',
    title: 'API Reference',
    tags: ['technical', 'api'],
    parentId: '40000000-0000-4000-8000-000000000001',
    sortOrder: 1,
    content: `## Inherited Page Permissions

Because this page is a child of **System Architecture**, \`guest-shared@demo.local\` inherits \`editor\` access here without having access to the rest of the Engineering space.

## API Surfaces

- **tRPC**: \`/api/trpc/*\`
- **REST v1**: \`/api/v1/{spaces,pages,comments,search,members,api-keys,webhooks}\`
- **MCP**: \`/api/mcp\``,
  },
  {
    id: '40000000-0000-4000-8000-000000000003',
    workspaceKey: 'demo',
    spaceId: SPACES.engineering.id,
    spaceSlug: SPACES.engineering.slug,
    slug: 'deployment-guide',
    title: 'Deployment Guide',
    tags: ['devops'],
    sortOrder: 2,
    content: `## Local Development

Run everything in one command:

\`\`\`bash
pnpm dev:local
\`\`\`

Sign in at \`/login\` using any seeded email — the magic link prints straight to your terminal.`,
  },
  {
    id: '40000000-0000-4000-8000-000000000004',
    workspaceKey: 'demo',
    spaceId: SPACES.product.id,
    spaceSlug: SPACES.product.slug,
    slug: 'product-roadmap',
    title: 'Product Roadmap',
    tags: ['roadmap'],
    sortOrder: 0,
    content: `## Milestones

- [x] Private spaces & restricted guest access
- [x] PostgreSQL RLS across all 17 tenant tables
- [x] SSRF-hardened webhooks & encrypted secrets
- [x] Token-based workspace invitations`,
  },
  {
    id: '40000000-0000-4000-8000-000000000005',
    workspaceKey: 'demo',
    spaceId: SPACES.product.id,
    spaceSlug: SPACES.product.slug,
    slug: 'user-personas',
    title: 'User Personas',
    tags: ['research'],
    sortOrder: 1,
    content: `## External Stakeholder (Shared Guest)

\`guest-shared@demo.local\` has **viewer** access to the entire **Product** space — try signing in as that user to verify read-only UI and comment support.`,
  },
  {
    id: '40000000-0000-4000-8000-000000000006',
    workspaceKey: 'demo',
    spaceId: SPACES.company.id,
    spaceSlug: SPACES.company.slug,
    slug: 'team-handbook',
    title: 'Team Handbook',
    tags: ['handbook'],
    sortOrder: 0,
    content: `## Welcome to Demo Workspace

This page is **publicly published** at \`/pub/demo/company/team-handbook\` so you can test unauthenticated public rendering, SEO metadata, and JSON-LD output right away.`,
  },
  {
    id: '40000000-0000-4000-8000-000000000007',
    workspaceKey: 'demo',
    spaceId: SPACES.company.id,
    spaceSlug: SPACES.company.slug,
    slug: 'onboarding-checklist',
    title: 'Onboarding Checklist',
    tags: ['onboarding'],
    parentId: '40000000-0000-4000-8000-000000000006',
    sortOrder: 1,
    content: `## Day 1

- [x] Spin up local stack with \`pnpm dev:local\`
- [ ] Sign in as \`owner@demo.local\` via console magic link
- [ ] Test private space isolation as \`member@demo.local\`
- [ ] Test guest restrictions as \`guest@demo.local\` and \`guest-shared@demo.local\``,
  },
  {
    id: '40000000-0000-4000-8000-000000000008',
    workspaceKey: 'demo',
    spaceId: SPACES.executivePrivate.id,
    spaceSlug: SPACES.executivePrivate.slug,
    slug: 'q4-board-deck',
    title: 'Q4 Board Deck (Confidential)',
    tags: ['confidential'],
    sortOrder: 0,
    content: `## Confidential Leadership Notes

This page lives inside **Executive (Private)**.

- \`owner@demo.local\` and \`admin@demo.local\` can view and edit it.
- \`member@demo.local\` and \`guest@demo.local\` cannot see this space or find this page in search/exports/API unless an admin grants explicit access in **Settings → Spaces & Access**.`,
  },
  {
    id: '40000000-0000-4000-8000-000000000009',
    workspaceKey: 'acme',
    spaceId: SPACES.acmeGeneral.id,
    spaceSlug: SPACES.acmeGeneral.slug,
    slug: 'welcome-to-acme',
    title: 'Welcome to Acme Corp',
    tags: ['acme'],
    sortOrder: 0,
    content: `## Second Tenant Workspace

This workspace (\`acme\`) is completely isolated from \`demo\` via PostgreSQL Row-Level Security and application-level workspace scoping.`,
  },
];

function resolveLocalRepoDir(gitRepoPath: string): string {
  // apps/web resolves relative GIT_REPOS_PATH against apps/web/
  return path.resolve(process.cwd(), 'apps/web', gitRepoPath);
}

async function main() {
  const pool = new pg.Pool({ connectionString: DATABASE_ADMIN_URL });
  const db = drizzle(pool, { schema });

  try {
    console.log('Seeding local NoGaps workspaces (idempotent)...');

    // 1. Upsert users (emailVerified set so invitations & full auth flows work)
    const now = new Date();
    for (const user of Object.values(USERS)) {
      await db
        .insert(schema.users)
        .values({
          id: user.id,
          email: user.email,
          name: user.name,
          emailVerified: now,
        })
        .onConflictDoUpdate({
          target: schema.users.email,
          set: { name: user.name, emailVerified: now },
        });
    }

    // Resolve actual user IDs in case any email already existed with another ID
    const userIdByEmail = new Map<string, string>();
    const existingUsers = await db.select().from(schema.users);
    for (const u of existingUsers) {
      userIdByEmail.set(u.email.toLowerCase(), u.id);
    }
    const uid = (key: keyof typeof USERS): string =>
      userIdByEmail.get(USERS[key].email) ?? USERS[key].id;

    // 2. Upsert workspaces
    for (const ws of Object.values(WORKSPACES)) {
      await db
        .insert(schema.workspaces)
        .values({
          id: ws.id,
          name: ws.name,
          slug: ws.slug,
          storageBackend: 'git',
          gitRepoPath: ws.gitRepoPath,
        })
        .onConflictDoNothing({ target: schema.workspaces.slug });
    }

    const wsRows = await db.select().from(schema.workspaces);
    const wsIdBySlug = new Map(wsRows.map((w) => [w.slug, w.id]));
    const demoWsId = wsIdBySlug.get(WORKSPACES.demo.slug) ?? WORKSPACES.demo.id;
    const acmeWsId = wsIdBySlug.get(WORKSPACES.acme.slug) ?? WORKSPACES.acme.id;

    // 3. Upsert workspace memberships
    const memberships: Array<{
      workspaceId: string;
      userId: string;
      role: 'owner' | 'admin' | 'member' | 'guest';
    }> = [
      { workspaceId: demoWsId, userId: uid('owner'), role: 'owner' },
      { workspaceId: demoWsId, userId: uid('admin'), role: 'admin' },
      { workspaceId: demoWsId, userId: uid('member'), role: 'member' },
      { workspaceId: demoWsId, userId: uid('guest'), role: 'guest' },
      { workspaceId: demoWsId, userId: uid('guestShared'), role: 'guest' },
      { workspaceId: acmeWsId, userId: uid('acmeOwner'), role: 'owner' },
    ];

    for (const m of memberships) {
      await db.insert(schema.workspaceMembers).values(m).onConflictDoNothing();
    }

    // 4. Initialize Git storage backends
    const backends = {
      demo: createStorageBackend({
        type: 'git',
        repoPath: resolveLocalRepoDir(WORKSPACES.demo.gitRepoPath),
      }),
      acme: createStorageBackend({
        type: 'git',
        repoPath: resolveLocalRepoDir(WORKSPACES.acme.gitRepoPath),
      }),
    };
    await backends.demo.initialize?.();
    await backends.acme.initialize?.();

    // 5. Upsert spaces
    const spaceIdByKey = new Map<string, string>();
    for (const [key, sp] of Object.entries(SPACES)) {
      const wsId = sp.workspaceId === WORKSPACES.demo.id ? demoWsId : acmeWsId;
      const backend =
        sp.workspaceId === WORKSPACES.demo.id ? backends.demo : backends.acme;

      const [existing] = await db
        .select()
        .from(schema.spaces)
        .where(
          and(
            eq(schema.spaces.workspaceId, wsId),
            eq(schema.spaces.slug, sp.slug)
          )
        )
        .limit(1);

      if (existing) {
        spaceIdByKey.set(key, existing.id);
      } else {
        await backend.writeFile(
          `${sp.slug}/_space.yaml`,
          Buffer.from(
            `name: ${sp.name}\nslug: ${sp.slug}\nvisibility: ${sp.visibility}\n`
          ),
          {
            authorId: uid('owner'),
            authorName: USERS.owner.name,
            authorEmail: USERS.owner.email,
            message: `Seed space: ${sp.name}`,
          }
        );
        const [created] = await db
          .insert(schema.spaces)
          .values({
            id: sp.id,
            workspaceId: wsId,
            name: sp.name,
            slug: sp.slug,
            description: sp.description,
            visibility: sp.visibility,
            gitPath: sp.slug,
            sortOrder: sp.sortOrder,
          })
          .returning();
        spaceIdByKey.set(key, created.id);
      }
    }

    const spaceIdMap = new Map<string, string>([
      [SPACES.engineering.id, spaceIdByKey.get('engineering')!],
      [SPACES.product.id, spaceIdByKey.get('product')!],
      [SPACES.company.id, spaceIdByKey.get('company')!],
      [SPACES.executivePrivate.id, spaceIdByKey.get('executivePrivate')!],
      [SPACES.acmeGeneral.id, spaceIdByKey.get('acmeGeneral')!],
    ]);

    // 6. Upsert pages (root pages first, then children)
    const actualPageIds = new Map<string, string>();
    const orderedPages = [
      ...PAGES.filter((p) => !p.parentId),
      ...PAGES.filter((p) => Boolean(p.parentId)),
    ];

    for (const def of orderedPages) {
      const wsId = def.workspaceKey === 'demo' ? demoWsId : acmeWsId;
      const backend = backends[def.workspaceKey];
      const realSpaceId = spaceIdMap.get(def.spaceId) ?? def.spaceId;
      const filePath = `${def.spaceSlug}/${def.slug}.md`;
      const authorId =
        def.workspaceKey === 'demo' ? uid('owner') : uid('acmeOwner');
      const authorName =
        def.workspaceKey === 'demo' ? USERS.owner.name : USERS.acmeOwner.name;
      const authorEmail =
        def.workspaceKey === 'demo' ? USERS.owner.email : USERS.acmeOwner.email;

      const [existing] = await db
        .select()
        .from(schema.pages)
        .where(
          and(
            eq(schema.pages.workspaceId, wsId),
            eq(schema.pages.filePath, filePath)
          )
        )
        .limit(1);

      if (existing) {
        actualPageIds.set(def.id, existing.id);
        continue;
      }

      const serialized = serializePage(
        { title: def.title, authors: [authorName], tags: def.tags },
        def.content
      );
      const revision = await backend.writeFile(
        filePath,
        Buffer.from(serialized, 'utf-8'),
        {
          authorId,
          authorName,
          authorEmail,
          message: `Seed page: ${def.title}`,
        }
      );

      const parentPageId = def.parentId
        ? (actualPageIds.get(def.parentId) ?? null)
        : null;

      const [created] = await db
        .insert(schema.pages)
        .values({
          id: def.id,
          workspaceId: wsId,
          spaceId: realSpaceId,
          parentPageId,
          filePath,
          title: def.title,
          lastRevisionId: revision.id,
          lastModifiedAt: now,
          lastModifiedBy: authorId,
          sortOrder: def.sortOrder,
          contentTsv: sql`to_tsvector('english', ${def.title} || ' ' || ${def.content})`,
          contentPlain: stripMarkdownForExcerpt(def.content),
        })
        .returning();

      actualPageIds.set(def.id, created.id);
    }

    // 7. Explicit space_members & page_permissions for guest-shared@demo.local
    const productSpaceId = spaceIdMap.get(SPACES.product.id)!;
    const archPageId = actualPageIds.get(PAGES[0].id)!;
    const handbookPageId = actualPageIds.get(PAGES[5].id)!;

    await db
      .insert(schema.spaceMembers)
      .values({
        workspaceId: demoWsId,
        spaceId: productSpaceId,
        userId: uid('guestShared'),
        role: 'viewer',
      })
      .onConflictDoNothing();

    await db
      .insert(schema.pagePermissions)
      .values({
        workspaceId: demoWsId,
        pageId: archPageId,
        principalId: uid('guestShared'),
        principalType: 'user',
        level: 'editor',
      })
      .onConflictDoNothing();

    // 8. Sample comment on System Architecture
    const existingComments = await db
      .select({ id: schema.comments.id })
      .from(schema.comments)
      .where(
        and(
          eq(schema.comments.workspaceId, demoWsId),
          eq(schema.comments.pageId, archPageId)
        )
      )
      .limit(1);

    if (existingComments.length === 0) {
      await db.insert(schema.comments).values({
        workspaceId: demoWsId,
        pageId: archPageId,
        authorId: uid('admin'),
        body: 'Welcome! Try testing private space visibility and guest permissions with the seeded accounts.',
      });
    }

    // 9. Public published page + password-protected share link
    const companySpaceId = spaceIdMap.get(SPACES.company.id)!;

    await db
      .insert(schema.shareLinks)
      .values({
        workspaceId: demoWsId,
        pageId: handbookPageId,
        spaceId: companySpaceId,
        token: SHARE_TOKENS.publishedHandbook,
        mode: 'published',
        publishedSlug: `${WORKSPACES.demo.slug}/${SPACES.company.slug}/team-handbook`,
        scope: 'page',
        allowIndexing: true,
        createdBy: uid('owner'),
      })
      .onConflictDoNothing({ target: schema.shareLinks.token });

    const [existingSecretLink] = await db
      .select({ id: schema.shareLinks.id })
      .from(schema.shareLinks)
      .where(eq(schema.shareLinks.token, SHARE_TOKENS.passwordLink))
      .limit(1);

    if (!existingSecretLink) {
      const passwordHash = await hashPassword(SHARE_TOKENS.passwordPlain);
      await db.insert(schema.shareLinks).values({
        workspaceId: demoWsId,
        pageId: archPageId,
        spaceId: spaceIdMap.get(SPACES.engineering.id)!,
        token: SHARE_TOKENS.passwordLink,
        mode: 'link',
        scope: 'page',
        passwordHash,
        allowIndexing: false,
        createdBy: uid('owner'),
      });
    }

    // 10. Pending workspace invitation for invitee@demo.local
    const inviteTokenHash = createHash('sha256')
      .update(SHARE_TOKENS.inviteToken)
      .digest('hex');

    await db
      .insert(schema.workspaceInvitations)
      .values({
        workspaceId: demoWsId,
        email: USERS.invitee.email,
        role: 'member',
        tokenHash: inviteTokenHash,
        invitedBy: uid('owner'),
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      })
      .onConflictDoNothing({ target: schema.workspaceInvitations.tokenHash });

    console.log('');
    console.log(
      '=============================================================='
    );
    console.log('  Local NoGaps Seed Ready');
    console.log(
      '=============================================================='
    );
    console.log(`  App URL:        ${SITE_URL}/login`);
    console.log(
      '  Sign in with any email below — magic links print in console:'
    );
    console.log('');
    console.log(
      `  • ${USERS.owner.email.padEnd(25)} Owner of "demo" (full access + private space)`
    );
    console.log(
      `  • ${USERS.admin.email.padEnd(25)} Admin of "demo" (full access + private space)`
    );
    console.log(
      `  • ${USERS.member.email.padEnd(25)} Member of "demo" (open spaces only; private hidden)`
    );
    console.log(
      `  • ${USERS.guest.email.padEnd(25)} Guest in "demo" (0 grants — restricted empty state)`
    );
    console.log(
      `  • ${USERS.guestShared.email.padEnd(25)} Guest in "demo" (viewer: Product, editor: System Arch)`
    );
    console.log(
      `  • ${USERS.invitee.email.padEnd(25)} Pending invitee to "demo" (member)`
    );
    console.log(
      `  • ${USERS.acmeOwner.email.padEnd(25)} Owner of "acme" (separate tenant for RLS checks)`
    );
    console.log('');
    console.log('  Ready-to-test public & invitation links:');
    console.log(
      `  • Published page:    ${SITE_URL}/pub/demo/company/team-handbook`
    );
    console.log(
      `  • Password link:     ${SITE_URL}/pub/link/${SHARE_TOKENS.passwordLink}  (password: ${SHARE_TOKENS.passwordPlain})`
    );
    console.log(
      `  • Pending invite:    ${SITE_URL}/invite/${SHARE_TOKENS.inviteToken}  (sign in as ${USERS.invitee.email})`
    );
    console.log(
      '=============================================================='
    );
    console.log('');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Local seed failed:', err);
  process.exit(1);
});
