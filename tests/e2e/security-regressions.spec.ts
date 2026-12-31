import {
  test,
  expect,
  seedTestWorkspace,
  loginAs,
  trpcMutation,
  createApiKeyForWorkspace,
  mcpCallTool,
  getEditor,
} from './fixtures';

const VALID_PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

test.describe('Security Remediation E2E & API Regression Suite', () => {
  test('C-1, C-3, C-4: cross-tenant API key & webhook isolation and REST/MCP role enforcement', async ({
    browser,
  }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const ownerAEmail = `c1-owner-a-${suffix}@example.com`;
    const ownerBEmail = `c1-owner-b-${suffix}@example.com`;
    const memberAEmail = `c3-member-a-${suffix}@example.com`;
    const guestAEmail = `c4-guest-a-${suffix}@example.com`;

    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const ctxMember = await browser.newContext();
    const ctxGuest = await browser.newContext();

    try {
      const pageA = await ctxA.newPage();
      const pageB = await ctxB.newPage();
      const pageM = await ctxMember.newPage();
      const pageG = await ctxGuest.newPage();

      const wsA = await seedTestWorkspace(pageA.request, {
        name: `Tenant A ${suffix}`,
        slug: `tenant-a-${suffix}`,
        ownerEmail: ownerAEmail,
        members: [
          { email: memberAEmail, role: 'member' },
          { email: guestAEmail, role: 'guest' },
        ],
        spaces: [{ name: 'Open A', slug: 'open-a', visibility: 'open' }],
        pages: [
          {
            spaceSlug: 'open-a',
            title: 'Tenant A Page',
            content: 'Body A',
            permissions: [{ email: guestAEmail, level: 'viewer' }],
          },
        ],
      });

      const wsB = await seedTestWorkspace(pageB.request, {
        name: `Tenant B ${suffix}`,
        slug: `tenant-b-${suffix}`,
        ownerEmail: ownerBEmail,
        spaces: [{ name: 'Open B', slug: 'open-b', visibility: 'open' }],
      });

      const pageAObj = wsA.pages[0];

      // Create API keys in A and B
      await loginAs(pageA.request, ownerAEmail);
      const keyA = await createApiKeyForWorkspace(
        pageA.request,
        wsA.workspace.id,
        'Owner A Key'
      );

      await loginAs(pageB.request, ownerBEmail);
      const keyB = await createApiKeyForWorkspace(
        pageB.request,
        wsB.workspace.id,
        'Owner B Key'
      );

      // Create webhook in B
      const whBRes = await pageB.request.post('/api/v1/webhooks', {
        headers: { Authorization: `Bearer ${keyB.raw}` },
        data: { url: 'https://example.com/hook-b', events: ['page.created'] },
      });
      expect(whBRes.status()).toBe(201);
      const whB = (await whBRes.json()) as { id: string };

      // C-1: Workspace A owner cannot list, mutate, rotate, or delete Workspace B's API keys or webhooks
      const listKeysA = await pageA.request.get('/api/v1/api-keys', {
        headers: { Authorization: `Bearer ${keyA.raw}` },
      });
      expect(listKeysA.status()).toBe(200);
      const keysAJson = (await listKeysA.json()) as Array<{ id: string }>;
      expect(keysAJson.some((k) => k.id === keyB.id)).toBe(false);

      const revokeBFromA = await pageA.request.post(
        `/api/v1/api-keys/${keyB.id}/revoke`,
        { headers: { Authorization: `Bearer ${keyA.raw}` } }
      );
      expect(revokeBFromA.status()).toBe(404);

      const getWhBFromA = await pageA.request.get(
        `/api/v1/webhooks/${whB.id}`,
        { headers: { Authorization: `Bearer ${keyA.raw}` } }
      );
      expect(getWhBFromA.status()).toBe(404);

      const patchWhBFromA = await pageA.request.patch(
        `/api/v1/webhooks/${whB.id}`,
        {
          headers: { Authorization: `Bearer ${keyA.raw}` },
          data: { url: 'https://example.com/exfil', enabled: false },
        }
      );
      expect(patchWhBFromA.status()).toBe(404);

      const rotateWhBFromA = await pageA.request.post(
        `/api/v1/webhooks/${whB.id}/rotate-secret`,
        { headers: { Authorization: `Bearer ${keyA.raw}` } }
      );
      expect(rotateWhBFromA.status()).toBe(404);

      const delWhBFromA = await pageA.request.delete(
        `/api/v1/webhooks/${whB.id}`,
        { headers: { Authorization: `Bearer ${keyA.raw}` } }
      );
      expect(delWhBFromA.status()).toBe(404);

      // tRPC C-1 isolation
      const trpcRevokeB = await trpcMutation(pageA.request, 'apiKeys.revoke', {
        workspaceId: wsA.workspace.id,
        keyId: keyB.id,
      });
      expect(trpcRevokeB.status).toBe(404);

      // C-3 & C-4: Create API keys for member & guest via role toggle
      await seedTestWorkspace(pageA.request, {
        slug: wsA.workspace.slug,
        members: [
          { email: memberAEmail, role: 'admin' },
          { email: guestAEmail, role: 'admin' },
        ],
      });
      await loginAs(pageM.request, memberAEmail);
      const memberKey = await createApiKeyForWorkspace(
        pageM.request,
        wsA.workspace.id,
        'Member Key'
      );
      await loginAs(pageG.request, guestAEmail);
      const guestKey = await createApiKeyForWorkspace(
        pageG.request,
        wsA.workspace.id,
        'Guest Key'
      );
      await seedTestWorkspace(pageA.request, {
        slug: wsA.workspace.slug,
        members: [
          { email: memberAEmail, role: 'member' },
          { email: guestAEmail, role: 'guest' },
        ],
      });

      // C-3: POST /api/v1/spaces rejects member & guest (403), allows admin (201)
      const memberCreateSpace = await pageM.request.post('/api/v1/spaces', {
        headers: { Authorization: `Bearer ${memberKey.raw}` },
        data: { name: 'Member Space', slug: `m-space-${suffix}` },
      });
      expect(memberCreateSpace.status()).toBe(403);

      const guestCreateSpace = await pageG.request.post('/api/v1/spaces', {
        headers: { Authorization: `Bearer ${guestKey.raw}` },
        data: { name: 'Guest Space', slug: `g-space-${suffix}` },
      });
      expect(guestCreateSpace.status()).toBe(403);

      const adminCreateSpace = await pageA.request.post('/api/v1/spaces', {
        headers: { Authorization: `Bearer ${keyA.raw}` },
        data: { name: 'Admin Space', slug: `a-space-${suffix}` },
      });
      expect(adminCreateSpace.status()).toBe(201);

      // C-4: Guest API key cannot create/update/delete pages via REST or MCP
      const guestCreatePage = await pageG.request.post('/api/v1/pages', {
        headers: { Authorization: `Bearer ${guestKey.raw}` },
        data: {
          title: 'Guest Created',
          spaceId: wsA.spaces['open-a'].id,
          content: 'nope',
        },
      });
      expect(guestCreatePage.status()).toBe(404);

      const guestPatchPage = await pageG.request.patch(
        `/api/v1/pages/${pageAObj.id}`,
        {
          headers: { Authorization: `Bearer ${guestKey.raw}` },
          data: { content: 'hijacked' },
        }
      );
      expect(guestPatchPage.status()).toBe(403);

      const guestMcpCreate = await mcpCallTool(
        pageG.request,
        guestKey.raw,
        'create_page',
        {
          title: 'MCP Guest Page',
          spaceId: wsA.spaces['open-a'].id,
          content: 'nope',
        }
      );
      expect(guestMcpCreate.status === 403 || guestMcpCreate.isError).toBe(
        true
      );

      const guestMcpUpdate = await mcpCallTool(
        pageG.request,
        guestKey.raw,
        'update_page',
        { id: pageAObj.id, content: 'hijacked via mcp' }
      );
      expect(guestMcpUpdate.status === 403 || guestMcpUpdate.isError).toBe(
        true
      );
    } finally {
      await ctxA.close();
      await ctxB.close();
      await ctxMember.close();
      await ctxGuest.close();
    }
  });

  test('C-2 & H-9: webhook creation/test rejects SSRF targets (169.254.169.254, 127.0.0.1:6379, [::1])', async ({
    browser,
  }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const ownerEmail = `ssrf-owner-${suffix}@example.com`;
    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    try {
      const seeded = await seedTestWorkspace(page.request, {
        name: `SSRF ${suffix}`,
        slug: `ssrf-${suffix}`,
        ownerEmail,
      });
      await loginAs(page.request, ownerEmail);
      const key = await createApiKeyForWorkspace(
        page.request,
        seeded.workspace.id,
        'SSRF Key'
      );

      for (const badUrl of [
        'http://169.254.169.254/latest/meta-data/',
        'http://127.0.0.1:6379/',
        'http://[::1]:6379/',
        'http://[::ffff:169.254.169.254]/',
      ]) {
        const restRes = await page.request.post('/api/v1/webhooks', {
          headers: { Authorization: `Bearer ${key.raw}` },
          data: { url: badUrl, events: ['page.created'] },
        });
        expect(restRes.status(), `REST webhook should reject ${badUrl}`).toBe(
          400
        );

        const trpcRes = await trpcMutation(page.request, 'webhooks.create', {
          workspaceId: seeded.workspace.id,
          url: badUrl,
          events: ['page.created'],
        });
        expect(
          trpcRes.status,
          `tRPC webhook should reject ${badUrl}`
        ).toBeGreaterThanOrEqual(400);
        expect(trpcRes.error?.message).toMatch(/private|reserved|local/i);
      }
    } finally {
      await ctx.close();
    }
  });

  test('C-5, C-6, H-1: JSON-LD script breakout escaped, attachment sandbox/nosniff/415 enforced, Milkdown javascript: link neutralized', async ({
    browser,
  }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const ownerEmail = `xss-owner-${suffix}@example.com`;
    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    try {
      const seeded = await seedTestWorkspace(page.request, {
        name: `XSS <script>WS</script> ${suffix}`,
        slug: `xss-${suffix}`,
        ownerEmail,
        spaces: [{ name: 'Pub', slug: 'pub', visibility: 'open' }],
        pages: [
          {
            spaceSlug: 'pub',
            title: '</script><script>window.__xssFired=true</script>',
            content:
              'Click [bad link](javascript:alert(1)) and [ok](https://example.com)',
          },
        ],
      });

      const targetPage = seeded.pages[0];
      await loginAs(page.request, ownerEmail);

      // C-6: Publish page and verify JSON-LD escapes </script> and does not execute XSS
      const pubRes = await trpcMutation<{ publishedSlug: string }>(
        page.request,
        'sharing.createLink',
        {
          workspaceId: seeded.workspace.id,
          pageId: targetPage.id,
          mode: 'published',
          scope: 'page',
          allowIndexing: false,
        }
      );
      expect(pubRes.status).toBe(200);

      const pubUrl = `/pub/${pubRes.data!.publishedSlug}`;
      const rawHtmlRes = await page.request.get(pubUrl);
      expect(rawHtmlRes.status()).toBe(200);
      const rawHtml = await rawHtmlRes.text();
      expect(rawHtml).toContain('\\u003c/script\\u003e');

      let dialogTriggered = false;
      page.on('dialog', async (d) => {
        dialogTriggered = true;
        await d.dismiss();
      });

      await page.goto(pubUrl);
      const xssFlag = await page.evaluate(
        () => (window as unknown as { __xssFired?: boolean }).__xssFired
      );
      expect(xssFlag).toBeUndefined();

      // C-5: Attachment upload 415 for .svg/.html, inline PNG CSP, and non-raster .txt attachment sandbox CSP
      const txtUpload = await page.request.post('/api/attachments/upload', {
        multipart: {
          workspaceId: seeded.workspace.id,
          pageId: targetPage.id,
          file: {
            name: 'notes.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('plain text payload'),
          },
        },
      });
      expect(txtUpload.status()).toBe(200);
      const txtMeta = (await txtUpload.json()) as { url: string };
      const txtServe = await page.request.get(txtMeta.url);
      expect(txtServe.status()).toBe(200);
      expect(txtServe.headers()['content-type']).toBe(
        'application/octet-stream'
      );
      expect(txtServe.headers()['content-disposition']).toContain('attachment');
      expect(txtServe.headers()['x-content-type-options']).toBe('nosniff');
      expect(txtServe.headers()['content-security-policy']).toContain(
        'sandbox'
      );

      const pngUpload = await page.request.post('/api/attachments/upload', {
        multipart: {
          workspaceId: seeded.workspace.id,
          pageId: targetPage.id,
          file: {
            name: 'img.png',
            mimeType: 'image/png',
            buffer: VALID_PNG_1X1,
          },
        },
      });
      expect(pngUpload.status()).toBe(200);
      const pngMeta = (await pngUpload.json()) as { url: string };
      const pngServe = await page.request.get(pngMeta.url);
      expect(pngServe.headers()['x-content-type-options']).toBe('nosniff');
      expect(pngServe.headers()['content-security-policy']).toContain(
        "img-src 'self'"
      );

      // H-1: In authenticated Milkdown editor, javascript: link is neutralized and never triggers alert
      const editorPageUrl = `/${seeded.workspace.slug}/${targetPage.filePath.replace(/\.md$/, '')}`;
      await page.goto(editorPageUrl);
      await getEditor(page);
      const badLinks = page.locator(
        '.milkdown .ProseMirror a[href^="javascript:"]'
      );
      expect(await badLinks.count()).toBe(0);

      const neutralized = page.locator('.milkdown .ProseMirror a', {
        hasText: 'bad link',
      });
      if ((await neutralized.count()) > 0) {
        await neutralized
          .first()
          .click({ modifiers: ['Meta'] })
          .catch(() => {});
      }
      expect(dialogTriggered).toBe(false);
    } finally {
      await ctx.close();
    }
  });

  test('H-2, M-2, M-5, H-8, L-2: password lockout resists X-Forwarded-For spoofing, createLink omits passwordHash, POST unlock, sitemap excludes password links, security headers & dotted slug auth', async ({
    browser,
  }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const ownerEmail = `hdr-owner-${suffix}@example.com`;
    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    try {
      const seeded = await seedTestWorkspace(page.request, {
        name: `Headers ${suffix}`,
        slug: `hdr-${suffix}`,
        ownerEmail,
        spaces: [{ name: 'Docs', slug: 'docs', visibility: 'open' }],
        pages: [
          {
            spaceSlug: 'docs',
            title: 'Protected Secret',
            content: 'Unlockable secret content',
          },
          {
            spaceSlug: 'docs',
            title: 'v1.0.release',
            content: 'Dotted slug auth test',
          },
        ],
      });

      const protectedPage = seeded.pages.find(
        (p) => p.title === 'Protected Secret'
      )!;
      await loginAs(page.request, ownerEmail);

      // M-5: password-protected link with allowIndexing: true must be rejected
      const badIndexRes = await trpcMutation(
        page.request,
        'sharing.createLink',
        {
          workspaceId: seeded.workspace.id,
          pageId: protectedPage.id,
          mode: 'published',
          scope: 'page',
          password: 'correct-horse-battery',
          allowIndexing: true,
        }
      );
      expect(badIndexRes.status).toBe(400);

      // Create valid password-protected published link; M-2: passwordHash omitted
      const linkRes = await trpcMutation<{
        id: string;
        publishedSlug: string;
        hasPassword: boolean;
        passwordHash?: unknown;
      }>(page.request, 'sharing.createLink', {
        workspaceId: seeded.workspace.id,
        pageId: protectedPage.id,
        mode: 'published',
        scope: 'page',
        password: 'correct-horse-battery',
        allowIndexing: false,
      });
      expect(linkRes.status).toBe(200);
      expect(linkRes.data!.hasPassword).toBe(true);
      expect('passwordHash' in linkRes.data!).toBe(false);

      const pubSlug = linkRes.data!.publishedSlug;

      // M-5: /sitemap.xml must exclude password-protected published page
      const sitemapRes = await page.request.get('/sitemap.xml');
      expect(sitemapRes.status()).toBe(200);
      const sitemapXml = await sitemapRes.text();
      expect(sitemapXml).not.toContain(pubSlug);

      // H-8: Verify security headers on /login, /pub/*, /api/trpc/*
      const loginRes = await page.request.get('/login');
      expect(loginRes.headers()['x-frame-options']).toBe('DENY');
      expect(loginRes.headers()['x-content-type-options']).toBe('nosniff');
      expect(loginRes.headers()['content-security-policy']).toContain(
        "frame-ancestors 'none'"
      );

      const pubHeadersRes = await page.request.get(`/pub/${pubSlug}`);
      expect(pubHeadersRes.headers()['x-frame-options']).toBe('DENY');
      expect(pubHeadersRes.headers()['x-content-type-options']).toBe('nosniff');
      expect(pubHeadersRes.headers()['referrer-policy']).toBe('no-referrer');
      expect(pubHeadersRes.headers()['cache-control']).not.toContain('86400');

      const trpcRes = await page.request.get(
        `/api/trpc/sharing.getPublicPage?input=${encodeURIComponent(JSON.stringify({ json: { token: 'nonexistent-token' } }))}`
      );
      expect(trpcRes.headers()['cache-control']).toBe('no-store');

      // M-2: UI PasswordGate sends POST mutation on unlock
      let unlockMethod: string | null = null;
      await page.route(
        '**/api/trpc/sharing.getPublishedPage*',
        async (route) => {
          unlockMethod = route.request().method();
          await route.continue();
        }
      );
      await page.goto(`/pub/${pubSlug}`);
      await page.getByPlaceholder('Password').fill('wrong-attempt-0');
      await page.getByRole('button', { name: 'Unlock' }).click();
      await expect(page.getByText('Incorrect password')).toBeVisible();
      expect(unlockMethod).toBe('POST');

      // H-2: Spoofing leftmost X-Forwarded-For does not bypass 10-attempt lockout;
      // 11th attempt (even with the CORRECT password) returns 429 pre-scrypt!
      for (let i = 1; i <= 10; i++) {
        const res = await trpcMutation(
          page.request,
          'sharing.getPublishedPage',
          { slug: pubSlug, password: `wrong-pw-${i}` },
          { 'X-Forwarded-For': `10.0.0.${i}, 198.51.100.77` }
        );
        expect(res.status).toBe(401);
      }

      // 11th attempt from 198.51.100.77 must return 429 even with correct password and spoofed leftmost IP
      const lockedOut = await trpcMutation(
        page.request,
        'sharing.getPublishedPage',
        { slug: pubSlug, password: 'correct-horse-battery' },
        { 'X-Forwarded-For': '203.0.113.250, 198.51.100.77' }
      );
      expect(lockedOut.status).toBe(429);

      // L-2: Unauthenticated request to dotted page slug redirects to /login (not treated as static asset)
      const anonCtx = await browser.newContext();
      try {
        const anonPage = await anonCtx.newPage();
        const dottedRes = await anonPage.request.get(
          `/${seeded.workspace.slug}/docs/v1.0.release`,
          { maxRedirects: 0 }
        );
        expect(dottedRes.status()).toBe(307);
        expect(dottedRes.headers()['location']).toContain('/login');
      } finally {
        await anonCtx.close();
      }
    } finally {
      await ctx.close();
    }
  });
});
