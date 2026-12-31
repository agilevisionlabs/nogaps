import {
  test,
  expect,
  seedTestWorkspace,
  loginAs,
  trpcQuery,
  trpcMutation,
  createApiKeyForWorkspace,
  mcpCallTool,
  createE2ES3Client,
  parseZipEntries,
  getEditor,
} from './fixtures';

const VALID_PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

test.describe('Private Spaces, Restricted Guests & S3 Emulator E2E', () => {
  test('S3-backed workspace E2E against aws/aws-emulator: spaces, pages, attachments, move, delete, and ZIP export', async ({
    browser,
  }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const ownerEmail = `s3-owner-${suffix}@example.com`;
    const wsSlug = `s3-e2e-${suffix}`;

    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    try {
      const seeded = await seedTestWorkspace(page.request, {
        name: `S3 E2E ${suffix}`,
        slug: wsSlug,
        storageBackend: 's3',
        ownerEmail,
        spaces: [
          { name: 'Open Docs', slug: 'open-docs', visibility: 'open' },
          { name: 'Secret Docs', slug: 'secret-docs', visibility: 'private' },
        ],
      });

      const s3 = createE2ES3Client();
      await s3.headBucket();
      const prefix = seeded.workspace.s3Prefix!;
      const initKeys = await s3.listKeys(prefix);
      expect(initKeys.some((k) => k.endsWith('.nogaps/workspace.yaml'))).toBe(
        true
      );

      await loginAs(page.request, ownerEmail);

      // Create active page + page to move + page to soft-delete
      const pActiveRes = await trpcMutation<{
        id: string;
        filePath: string;
        title: string;
      }>(page.request, 'page.create', {
        workspaceId: seeded.workspace.id,
        spaceId: seeded.spaces['open-docs'].id,
        title: 'S3 Active Page',
        content: 'Initial S3 active body',
      });
      expect(pActiveRes.status).toBe(200);
      const activePage = pActiveRes.data!;

      const pMoveRes = await trpcMutation<{
        id: string;
        filePath: string;
      }>(page.request, 'page.create', {
        workspaceId: seeded.workspace.id,
        spaceId: seeded.spaces['open-docs'].id,
        title: 'S3 Movable Page',
        content: 'Movable body',
      });
      expect(pMoveRes.status).toBe(200);
      const movablePage = pMoveRes.data!;

      const pDelRes = await trpcMutation<{ id: string; filePath: string }>(
        page.request,
        'page.create',
        {
          workspaceId: seeded.workspace.id,
          spaceId: seeded.spaces['open-docs'].id,
          title: 'S3 Deleted Page',
          content: 'Should not appear in export',
        }
      );
      expect(pDelRes.status).toBe(200);
      const deletedPage = pDelRes.data!;

      // Upload valid PNG attachment to activePage
      const pngUpload = await page.request.post('/api/attachments/upload', {
        multipart: {
          workspaceId: seeded.workspace.id,
          pageId: activePage.id,
          file: {
            name: 'diagram.png',
            mimeType: 'image/png',
            buffer: VALID_PNG_1X1,
          },
        },
      });
      expect(pngUpload.status()).toBe(200);
      const pngMeta = (await pngUpload.json()) as {
        id: string;
        url: string;
        filePath: string;
      };

      // Verify inline serving with nosniff + restrictive image CSP
      const pngFetch = await page.request.get(pngMeta.url);
      expect(pngFetch.status()).toBe(200);
      expect(pngFetch.headers()['content-type']).toBe('image/png');
      expect(pngFetch.headers()['x-content-type-options']).toBe('nosniff');
      expect(pngFetch.headers()['content-disposition']).toContain('inline');
      expect(pngFetch.headers()['content-security-policy']).toContain(
        "default-src 'none'"
      );

      // Upload PNG to deletedPage as well, then soft-delete deletedPage
      const delPngUpload = await page.request.post('/api/attachments/upload', {
        multipart: {
          workspaceId: seeded.workspace.id,
          pageId: deletedPage.id,
          file: {
            name: 'secret-deleted.png',
            mimeType: 'image/png',
            buffer: VALID_PNG_1X1,
          },
        },
      });
      expect(delPngUpload.status()).toBe(200);
      const delPngMeta = (await delPngUpload.json()) as { filePath: string };

      // Reject SVG and HTML uploads with 415
      const svgUpload = await page.request.post('/api/attachments/upload', {
        multipart: {
          workspaceId: seeded.workspace.id,
          pageId: activePage.id,
          file: {
            name: 'xss.svg',
            mimeType: 'image/svg+xml',
            buffer: Buffer.from(
              '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
            ),
          },
        },
      });
      expect(svgUpload.status()).toBe(415);

      const htmlUpload = await page.request.post('/api/attachments/upload', {
        multipart: {
          workspaceId: seeded.workspace.id,
          pageId: activePage.id,
          file: {
            name: 'xss.html',
            mimeType: 'text/html',
            buffer: Buffer.from('<!doctype html><script>alert(1)</script>'),
          },
        },
      });
      expect(htmlUpload.status()).toBe(415);

      // Edit/rename activePage via UI Milkdown editor
      await page.goto(
        `/${wsSlug}/open-docs/${activePage.filePath.replace('open-docs/', '').replace(/\.md$/, '')}`
      );
      const editor = await getEditor(page);
      await editor.click();
      await page.keyboard.type(' + edited in UI', { delay: 10 });
      await page.waitForTimeout(2_000);

      // Move movablePage into secret-docs
      const movedRes = await trpcMutation<{
        filePath: string;
        spaceId: string;
      }>(page.request, 'page.move', {
        workspaceId: seeded.workspace.id,
        pageId: movablePage.id,
        spaceId: seeded.spaces['secret-docs'].id,
        parentPageId: null,
      });
      expect(movedRes.status).toBe(200);
      expect(movedRes.data!.spaceId).toBe(seeded.spaces['secret-docs'].id);

      // Soft-delete deletedPage
      const delRes = await trpcMutation(page.request, 'page.delete', {
        workspaceId: seeded.workspace.id,
        pageId: deletedPage.id,
      });
      expect(delRes.status).toBe(200);

      // Verify objects directly in aws/aws-emulator
      const s3Keys = await s3.listKeys(prefix);
      expect(s3Keys).toContain(`${prefix}/${activePage.filePath}`);
      expect(s3Keys).toContain(`${prefix}/${pngMeta.filePath}`);
      expect(s3Keys).toContain(`${prefix}/${movedRes.data!.filePath}`);
      expect(s3Keys).not.toContain(`${prefix}/${movablePage.filePath}`);

      // Export open-docs space ZIP and workspace ZIP: soft-deleted page & its attachment must be excluded
      const spaceExport = await page.request.get(
        `/api/export/space/${seeded.spaces['open-docs'].id}`
      );
      expect(spaceExport.status()).toBe(200);
      const spaceZipEntries = await parseZipEntries(
        Buffer.from(await spaceExport.body())
      );
      expect(spaceZipEntries.some((e) => e.endsWith('s3-active-page.md'))).toBe(
        true
      );
      expect(
        spaceZipEntries.some(
          (e) => e.includes(activePage.id) && e.endsWith('.png')
        )
      ).toBe(true);
      expect(spaceZipEntries.some((e) => e.includes('s3-deleted-page'))).toBe(
        false
      );
      expect(spaceZipEntries.some((e) => e.includes(deletedPage.id))).toBe(
        false
      );

      const wsExport = await page.request.get(
        `/api/export/workspace/${seeded.workspace.id}`
      );
      expect(wsExport.status()).toBe(200);
      const wsZipEntries = await parseZipEntries(
        Buffer.from(await wsExport.body())
      );
      expect(wsZipEntries).toContain(activePage.filePath);
      expect(wsZipEntries).toContain(movedRes.data!.filePath);
      expect(wsZipEntries).not.toContain(deletedPage.filePath);
      expect(wsZipEntries).not.toContain(delPngMeta.filePath);
    } finally {
      await ctx.close();
    }
  });

  test('Guest with zero grants is blocked across UI, tRPC, REST v1, MCP, and exports; guest with viewer grant sees read-only UI and can comment only', async ({
    browser,
  }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const ownerEmail = `guest-owner-${suffix}@example.com`;
    const zeroGuestEmail = `guest-zero-${suffix}@example.com`;
    const viewerGuestEmail = `guest-viewer-${suffix}@example.com`;
    const wsSlug = `guest-e2e-${suffix}`;

    const ownerCtx = await browser.newContext();
    const zeroGuestCtx = await browser.newContext();
    const viewerGuestCtx = await browser.newContext();

    try {
      const ownerPage = await ownerCtx.newPage();
      const zeroPage = await zeroGuestCtx.newPage();
      const viewerPage = await viewerGuestCtx.newPage();

      const seeded = await seedTestWorkspace(ownerPage.request, {
        name: `Guest E2E ${suffix}`,
        slug: wsSlug,
        storageBackend: 'git',
        ownerEmail,
        members: [
          { email: zeroGuestEmail, name: 'Zero Guest', role: 'guest' },
          { email: viewerGuestEmail, name: 'Viewer Guest', role: 'guest' },
        ],
        spaces: [
          {
            name: 'Open Space',
            slug: 'open-space',
            visibility: 'open',
            members: [{ email: viewerGuestEmail, role: 'viewer' }],
          },
          {
            name: 'Private Space',
            slug: 'private-space',
            visibility: 'private',
          },
        ],
        pages: [
          {
            spaceSlug: 'open-space',
            title: 'Shared Open Page',
            content: 'Readable by viewer guest',
          },
          {
            spaceSlug: 'private-space',
            title: 'Hidden Private Page',
            content: 'Top secret private content',
          },
        ],
      });

      const openPageObj = seeded.pages.find(
        (p) => p.title === 'Shared Open Page'
      )!;
      const privatePageObj = seeded.pages.find(
        (p) => p.title === 'Hidden Private Page'
      )!;

      // Create API keys for zeroGuest and viewerGuest (seeded via owner? Wait: apiKeys.create is admin-only; let's create API key by temporarily creating or via owner? No, owner creates key for owner, what about guest API key? Wait: let's check if apiKeys.create is admin-only - yes, guests cannot create API keys! How could a guest have an API key? Or member downgraded to guest? Let's test member -> API key -> downgraded or test REST/MCP with member->guest if needed, AND test session-based UI/tRPC/export!)
      // Actually: create a member-then-downgrade? No, workspaceMembers doesn't have updateRole, wait: test-workspace upserts role!
      // If we first seed user as 'owner' (or 'admin'), log in as them, create an API key, and then re-seed via test-workspace setting their role to 'guest', that gives us an active guest API key to test REST v1 + MCP guest enforcement!
      await seedTestWorkspace(ownerPage.request, {
        slug: wsSlug,
        members: [
          { email: zeroGuestEmail, role: 'admin' },
          { email: viewerGuestEmail, role: 'admin' },
        ],
      });
      await loginAs(zeroPage.request, zeroGuestEmail);
      const zeroGuestKey = await createApiKeyForWorkspace(
        zeroPage.request,
        seeded.workspace.id,
        'Zero Guest Key'
      );
      await loginAs(viewerPage.request, viewerGuestEmail);
      const viewerGuestKey = await createApiKeyForWorkspace(
        viewerPage.request,
        seeded.workspace.id,
        'Viewer Guest Key'
      );
      // Downgrade both back to guest
      await seedTestWorkspace(ownerPage.request, {
        slug: wsSlug,
        members: [
          { email: zeroGuestEmail, role: 'guest' },
          { email: viewerGuestEmail, role: 'guest' },
        ],
      });

      // ── 1. Zero-grant guest checks ────────────────────────────────────────
      await loginAs(zeroPage.request, zeroGuestEmail);
      await zeroPage.goto(`/${wsSlug}`);
      await expect(
        zeroPage.getByText('No spaces shared with you yet')
      ).toBeVisible();

      // Direct navigation to unshared open/private pages shows not found
      // (allow >5s for React Query's default 3 retries on NOT_FOUND)
      await zeroPage.goto(`/${wsSlug}/open-space/shared-open-page`);
      await expect(
        zeroPage.getByText('Page not found. It may have been moved or deleted.')
      ).toBeVisible({ timeout: 15_000 });

      // tRPC returns 404 NOT_FOUND
      const zSpaceList = await trpcQuery<unknown[]>(
        zeroPage.request,
        'space.list',
        {
          workspaceId: seeded.workspace.id,
        }
      );
      expect(zSpaceList.data).toEqual([]);
      const zOpenSpace = await trpcQuery(zeroPage.request, 'space.getBySlug', {
        workspaceId: seeded.workspace.id,
        slug: 'open-space',
      });
      expect(zOpenSpace.status).toBe(404);
      const zPrivPage = await trpcQuery(zeroPage.request, 'page.get', {
        workspaceId: seeded.workspace.id,
        pageId: privatePageObj.id,
      });
      expect(zPrivPage.status).toBe(404);

      // REST v1 checks for zero-grant guest
      const zRestSpaces = await zeroPage.request.get('/api/v1/spaces', {
        headers: { Authorization: `Bearer ${zeroGuestKey.raw}` },
      });
      expect(zRestSpaces.status()).toBe(200);
      expect(await zRestSpaces.json()).toEqual([]);

      const zRestPages = await zeroPage.request.get('/api/v1/pages', {
        headers: { Authorization: `Bearer ${zeroGuestKey.raw}` },
      });
      expect(zRestPages.status()).toBe(200);
      expect(await zRestPages.json()).toEqual([]);

      const zRestSearch = await zeroPage.request.get(
        '/api/v1/search?q=Readable',
        { headers: { Authorization: `Bearer ${zeroGuestKey.raw}` } }
      );
      expect(zRestSearch.status()).toBe(200);
      expect(await zRestSearch.json()).toEqual([]);

      const zRestComments = await zeroPage.request.get(
        `/api/v1/comments?pageId=${openPageObj.id}`,
        { headers: { Authorization: `Bearer ${zeroGuestKey.raw}` } }
      );
      expect(zRestComments.status()).toBe(404);

      const zRestMembers = await zeroPage.request.get('/api/v1/members', {
        headers: { Authorization: `Bearer ${zeroGuestKey.raw}` },
      });
      expect(zRestMembers.status()).toBe(403);

      // MCP checks for zero-grant guest
      const zMcpSpaces = await mcpCallTool(
        zeroPage.request,
        zeroGuestKey.raw,
        'list_spaces'
      );
      expect(zMcpSpaces.status).toBe(200);
      expect(zMcpSpaces.json).toEqual([]);

      const zMcpGetPage = await mcpCallTool(
        zeroPage.request,
        zeroGuestKey.raw,
        'get_page',
        { id: openPageObj.id }
      );
      expect(zMcpGetPage.isError).toBe(true);

      // Export checks for zero-grant guest
      const zSpaceExport = await zeroPage.request.get(
        `/api/export/space/${seeded.spaces['open-space'].id}`
      );
      expect(zSpaceExport.status()).toBe(404);
      const zWsExport = await zeroPage.request.get(
        `/api/export/workspace/${seeded.workspace.id}`
      );
      expect(zWsExport.status()).toBe(403);

      // ── 2. Viewer-grant guest checks ──────────────────────────────────────
      await loginAs(viewerPage.request, viewerGuestEmail);
      await viewerPage.goto(`/${wsSlug}/open-space/shared-open-page`);

      // Read-only Milkdown, no format toolbar, no share button
      const pm = viewerPage.locator('.milkdown .ProseMirror').first();
      await pm.waitFor({ state: 'visible' });
      await expect(pm).toHaveAttribute('contenteditable', 'false');
      await expect(viewerPage.locator('button[title="Bold"]')).toHaveCount(0);
      await expect(
        viewerPage.getByRole('button', { name: 'Share', exact: true })
      ).toHaveCount(0);

      // History view hides "Restore this version"
      await viewerPage.goto(
        `/${wsSlug}/open-space/shared-open-page?view=history`
      );
      await expect(
        viewerPage.getByRole('button', { name: 'Restore this version' })
      ).toHaveCount(0);

      // Comments view works for viewer guest
      await viewerPage.goto(
        `/${wsSlug}/open-space/shared-open-page?view=comments`
      );
      await viewerPage
        .getByPlaceholder('Add a comment...')
        .fill('Viewer UI comment');
      await viewerPage.getByRole('button', { name: 'Comment' }).click();
      await expect(viewerPage.getByText('Viewer UI comment')).toBeVisible();

      // REST v1 comment succeeds (201), edit/delete rejected (403)
      const vCommentRes = await viewerPage.request.post('/api/v1/comments', {
        headers: { Authorization: `Bearer ${viewerGuestKey.raw}` },
        data: { pageId: openPageObj.id, body: 'Viewer REST comment' },
      });
      expect(vCommentRes.status()).toBe(201);

      const vPatchRes = await viewerPage.request.patch(
        `/api/v1/pages/${openPageObj.id}`,
        {
          headers: { Authorization: `Bearer ${viewerGuestKey.raw}` },
          data: { content: 'Unauthorized overwrite' },
        }
      );
      expect(vPatchRes.status()).toBe(403);

      const vDelRes = await viewerPage.request.delete(
        `/api/v1/pages/${openPageObj.id}`,
        {
          headers: { Authorization: `Bearer ${viewerGuestKey.raw}` },
        }
      );
      expect(vDelRes.status()).toBe(403);

      // tRPC publish & edit rejected with 403
      const vTrpcUpdate = await trpcMutation(
        viewerPage.request,
        'page.update',
        {
          workspaceId: seeded.workspace.id,
          pageId: openPageObj.id,
          content: 'nope',
        }
      );
      expect(vTrpcUpdate.status).toBe(403);

      const vTrpcPublish = await trpcMutation(
        viewerPage.request,
        'sharing.createLink',
        {
          workspaceId: seeded.workspace.id,
          pageId: openPageObj.id,
          mode: 'published',
          scope: 'page',
        }
      );
      expect(vTrpcPublish.status).toBe(403);

      // Settings page shows restricted notice to guest
      await viewerPage.goto(`/${wsSlug}/settings`);
      await expect(
        viewerPage.getByText('Settings are restricted to members and admins.')
      ).toBeVisible();
    } finally {
      await ownerCtx.close();
      await zeroGuestCtx.close();
      await viewerGuestCtx.close();
    }
  });

  test('Non-member member cannot access private space until explicitly granted via Settings -> Spaces & Access; M-1 invite consent flow', async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const ownerEmail = `priv-owner-${suffix}@example.com`;
    const memberEmail = `priv-member-${suffix}@example.com`;
    const inviteeEmail = `priv-invitee-${suffix}@example.com`;
    const wsSlug = `priv-e2e-${suffix}`;

    const ownerCtx = await browser.newContext();
    const memberCtx = await browser.newContext();
    const inviteeCtx = await browser.newContext();

    try {
      const ownerPage = await ownerCtx.newPage();
      const memberPage = await memberCtx.newPage();
      const inviteePage = await inviteeCtx.newPage();

      const seeded = await seedTestWorkspace(ownerPage.request, {
        name: `Private E2E ${suffix}`,
        slug: wsSlug,
        storageBackend: 'git',
        ownerEmail,
        members: [
          { email: memberEmail, name: 'Regular Member', role: 'member' },
        ],
        spaces: [
          { name: 'Public Area', slug: 'public-area', visibility: 'open' },
          { name: 'Vault', slug: 'vault', visibility: 'private' },
        ],
        pages: [
          {
            spaceSlug: 'public-area',
            title: 'Public Welcome',
            content: 'Welcome everyone',
          },
          {
            spaceSlug: 'vault',
            title: 'Vault Secret',
            content: 'TopSecretVaultTokenXYZ',
          },
        ],
      });

      const vaultPage = seeded.pages.find((p) => p.title === 'Vault Secret')!;

      // Create API key for member (temporarily admin -> create key -> member)
      await seedTestWorkspace(ownerPage.request, {
        slug: wsSlug,
        members: [{ email: memberEmail, role: 'admin' }],
      });
      await loginAs(memberPage.request, memberEmail);
      const memberKey = await createApiKeyForWorkspace(
        memberPage.request,
        seeded.workspace.id,
        'Member Key'
      );
      await seedTestWorkspace(ownerPage.request, {
        slug: wsSlug,
        members: [{ email: memberEmail, role: 'member' }],
      });

      // Member does not see Vault in sidebar, search, tRPC, REST, MCP, or export
      await loginAs(memberPage.request, memberEmail);
      await memberPage.goto(`/${wsSlug}`);
      await expect(memberPage.getByText('Public Area')).toBeVisible();
      await expect(memberPage.getByText('Vault')).toHaveCount(0);

      // Cmd+K search excludes Vault Secret
      await memberPage.keyboard.press('Meta+k');
      await memberPage
        .getByPlaceholder('Search pages…')
        .fill('TopSecretVaultTokenXYZ');
      await memberPage.waitForTimeout(500);
      await expect(memberPage.getByText('Vault Secret')).toHaveCount(0);
      await memberPage.keyboard.press('Escape');

      // tRPC, REST, MCP, export deny Vault
      const mPrivSpace = await trpcQuery(
        memberPage.request,
        'space.getBySlug',
        {
          workspaceId: seeded.workspace.id,
          slug: 'vault',
        }
      );
      expect(mPrivSpace.status).toBe(404);

      const mRestPages = await memberPage.request.get(
        `/api/v1/pages?spaceId=${seeded.spaces['vault'].id}`,
        { headers: { Authorization: `Bearer ${memberKey.raw}` } }
      );
      expect(mRestPages.status()).toBe(404);

      const mMcpGet = await mcpCallTool(
        memberPage.request,
        memberKey.raw,
        'get_page',
        { id: vaultPage.id }
      );
      expect(mMcpGet.isError).toBe(true);

      const mSpaceExport = await memberPage.request.get(
        `/api/export/space/${seeded.spaces['vault'].id}`
      );
      expect(mSpaceExport.status()).toBe(404);

      // Admin grants member 'viewer' on Vault via Settings -> Spaces & Access UI
      await loginAs(ownerPage.request, ownerEmail);
      await ownerPage.goto(`/${wsSlug}/settings`);
      const vaultRow = ownerPage
        .locator('main li', { hasText: 'Vault' })
        .first();
      await vaultRow.getByRole('button', { name: 'Access' }).click();
      await vaultRow
        .locator('select')
        .first()
        .selectOption(seeded.users[memberEmail].id);
      await vaultRow.locator('select').nth(1).selectOption('viewer');
      await vaultRow.getByRole('button', { name: 'Grant' }).click();
      await expect(vaultRow.getByText(memberEmail)).toBeVisible();

      // Member can now view Vault Secret in read-only mode
      await memberPage.goto(`/${wsSlug}/vault/vault-secret`);
      const pm = memberPage.locator('.milkdown .ProseMirror').first();
      await pm.waitFor({ state: 'visible' });
      await expect(pm).toHaveAttribute('contenteditable', 'false');
      await expect(pm).toContainText('TopSecretVaultTokenXYZ');

      // M-1: Invitation consent flow (invite existing verified user -> pending until /invite/<token>)
      await seedTestWorkspace(inviteePage.request, {
        name: `Invitee Personal ${suffix}`,
        slug: `inv-personal-${suffix}`,
        ownerEmail: inviteeEmail,
      });
      await loginAs(inviteePage.request, inviteeEmail);

      // Before acceptance, invitee gets 404 on workspace.getBySlug
      const preInviteGet = await trpcQuery(
        inviteePage.request,
        'workspace.getBySlug',
        { slug: wsSlug }
      );
      expect(preInviteGet.status).toBe(404);

      // Owner invites invitee via tRPC
      const invRes = await trpcMutation<{ token: string }>(
        ownerPage.request,
        'workspace.invite',
        {
          workspaceId: seeded.workspace.id,
          email: inviteeEmail,
          role: 'member',
        }
      );
      expect(invRes.status).toBe(200);
      const token = invRes.data!.token;

      // Still NOT a member until consent
      const midInviteGet = await trpcQuery(
        inviteePage.request,
        'workspace.getBySlug',
        { slug: wsSlug }
      );
      expect(midInviteGet.status).toBe(404);

      // Invitee visits /invite/<token> and is redirected to /${wsSlug}
      await inviteePage.goto(`/invite/${token}`);
      await inviteePage.waitForURL(new RegExp(`/${wsSlug}`));
      const postInviteGet = await trpcQuery(
        inviteePage.request,
        'workspace.getBySlug',
        { slug: wsSlug }
      );
      expect(postInviteGet.status).toBe(200);
    } finally {
      await ownerCtx.close();
      await memberCtx.close();
      await inviteeCtx.close();
    }
  });
});
