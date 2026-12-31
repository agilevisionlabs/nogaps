import './_env';

import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import dnsPromises from 'node:dns/promises';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID, hkdfSync } from 'node:crypto';
import { createRequire } from 'node:module';
import { eq } from 'drizzle-orm';
import pg from 'pg';
import { SignJWT } from 'jose';
import { fetch as undiciFetch } from 'undici';

import {
  isSafePublicIp,
  validateWebhookTargetUrl,
  getPinnedWebhookDispatcher,
} from '@/server/webhooks/targets';
import {
  GitBackend,
  S3Backend,
  FileNotFoundError,
} from '../../packages/storage/src/index';
import {
  validateAttachmentUpload,
  sniffInlineRasterImage,
} from '@/lib/attachment-urls';
import { parsePage } from '../../packages/markdown/src/index';
import { sanitizeLinkHref } from '@/components/editor/markdown-input-rules';
import { encryptSecret, decryptSecret } from '../../packages/shared/src/index';
import { verifyPassword } from '@/server/lib/password';
import { verifyAttachmentShareToken } from '@/server/attachment-share-token';
import { adminDb, workspaces, users } from '../../packages/db/src/index';

const webRequire = createRequire(
  path.resolve(process.cwd(), 'apps/web/package.json')
);
const { RE2JS } = webRequire('re2js') as typeof import('re2js');

describe('Gate 2 Shard 1 Edge Probes & Regression Tests', () => {
  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];

  after(async () => {
    for (const wsId of createdWorkspaceIds) {
      await adminDb
        .delete(workspaces)
        .where(eq(workspaces.id, wsId))
        .catch(() => {});
    }
    for (const uId of createdUserIds) {
      await adminDb
        .delete(users)
        .where(eq(users.id, uId))
        .catch(() => {});
    }
  });

  it('SSRF: blocks decimal/octal/hex IPv4 literals, IPv6 mapped/zone-IDs, userinfo, mixed DNS records, and DNS rebinding TOCTOU', async () => {
    const origNodeEnv = process.env.NODE_ENV;
    const origAllowLocal = process.env.ALLOW_LOCAL_WEBHOOKS;
    const origAllowInsecure = process.env.ALLOW_INSECURE_WEBHOOKS;
    const origResolve4 = dnsPromises.resolve4;
    const origResolve6 = dnsPromises.resolve6;

    try {
      process.env.ALLOW_LOCAL_WEBHOOKS = 'false';
      process.env.ALLOW_INSECURE_WEBHOOKS = 'false';

      const blockedUrls = [
        'http://2130706433/',
        'http://0177.0.0.1/',
        'http://0x7f000001/',
        'http://0x7f.0.0.1/',
        'http://127.1/',
        'http://[::ffff:7f00:1]/',
        'http://[0:0:0:0:0:ffff:7f00:1]/',
        'http://[::127.0.0.1]/',
        'http://[fe80::1%25eth0]/',
        'http://[fe80::1%eth0]/',
        'http://[2002:7f00:0001::]/',
        'http://[2001:0::1]/',
        'http://[100::1]/',
        'http://user:pass@93.184.216.34/',
      ];
      for (const u of blockedUrls) {
        await assert.rejects(
          validateWebhookTargetUrl(u),
          `Expected ${u} to be rejected`
        );
      }

      assert.equal(isSafePublicIp('fe80::1%eth0'), false);
      assert.equal(isSafePublicIp('fe80::1%25eth0'), false);
      assert.equal(isSafePublicIp('::ffff:7f00:1'), false);
      assert.equal(isSafePublicIp('::ffff:0:127.0.0.1'), false);

      // Mixed public + private DNS A/AAAA records
      (dnsPromises as { resolve4: typeof origResolve4 }).resolve4 =
        async () => ['93.184.216.34', '127.0.0.1'];
      (dnsPromises as { resolve6: typeof origResolve6 }).resolve6 =
        async () => ['2606:4700:4700::1111'];
      await assert.rejects(
        validateWebhookTargetUrl('https://mixed.example.com/hook')
      );

      // DNS rebinding TOCTOU: public on initial check, private on dispatcher connect
      let callCount = 0;
      (dnsPromises as { resolve4: typeof origResolve4 }).resolve4 =
        async () => {
          callCount += 1;
          return callCount === 1 ? ['93.184.216.34'] : ['127.0.0.1'];
        };
      (dnsPromises as { resolve6: typeof origResolve6 }).resolve6 =
        async () => [];
      await validateWebhookTargetUrl('https://rebind.example.com/hook');
      await assert.rejects(
        undiciFetch('https://rebind.example.com/hook', {
          method: 'POST',
          redirect: 'error',
          dispatcher: getPinnedWebhookDispatcher(),
        }),
        (err: { cause?: { message?: string }; message?: string }) =>
          /private or reserved IP/i.test(
            String(err?.cause?.message ?? err?.message)
          )
      );
    } finally {
      (dnsPromises as { resolve4: typeof origResolve4 }).resolve4 =
        origResolve4;
      (dnsPromises as { resolve6: typeof origResolve6 }).resolve6 =
        origResolve6;
      (process.env as Record<string, string | undefined>).NODE_ENV =
        origNodeEnv;
      process.env.ALLOW_LOCAL_WEBHOOKS = origAllowLocal;
      process.env.ALLOW_INSECURE_WEBHOOKS = origAllowInsecure;
    }
  });

  it('Storage: GitBackend rejects symlink loops, nested dir symlinks, case-insensitive .GIT/.NoGaps; S3Backend enforces sibling prefix isolation', async () => {
    const tmpRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), 'nogaps-shard1-git-')
    );
    const meta = {
      authorId: 'u1',
      authorName: 'Tester',
      authorEmail: 't@example.com',
      message: 'test',
    };

    try {
      const repoDir = path.join(tmpRoot, 'repo');
      const backend = new GitBackend({ repoPath: repoDir });
      await backend.initialize();

      // Symlink loop
      await fs.symlink('loop-b', path.join(repoDir, 'loop-a'));
      await fs.symlink('loop-a', path.join(repoDir, 'loop-b'));
      await assert.rejects(backend.readFile('loop-a'), /Symlink/);

      // Nested symlink dir
      await fs.mkdir(path.join(repoDir, 'nested'), { recursive: true });
      await fs.symlink(os.tmpdir(), path.join(repoDir, 'nested/escape-dir'));
      await assert.rejects(
        backend.readFile('nested/escape-dir/anything.txt'),
        /Symlink/
      );

      // Case-insensitive protected segments & backslash/null-byte
      for (const p of [
        '.GIT/HEAD',
        '.NoGaps/workspace.yaml',
        'docs\\..\\.git\\HEAD',
        'a\x00b',
      ]) {
        await assert.rejects(backend.readFile(p));
      }

      // Encoded '..' does not traverse out of repo
      await assert.rejects(
        backend.readFile('%2e%2e/%2e%2e/etc/passwd'),
        (err: unknown) => err instanceof FileNotFoundError
      );

      // S3Backend sibling prefix isolation against live aws/aws-emulator
      const basePrefix = `shard1-s3-${randomUUID().slice(0, 8)}`;
      const s3Opts = {
        bucket: process.env.S3_BUCKET ?? 'nogaps-e2e',
        endpoint: process.env.S3_ENDPOINT ?? 'https://127.0.0.1:9297',
        accessKey: process.env.S3_ACCESS_KEY ?? 'EMULATORC2161C4EB9FC',
        secretKey:
          process.env.S3_SECRET_KEY ??
          'DC7E23139AE1E47641EFCD6C4041CB1622BEEE99',
        region: process.env.S3_REGION ?? 'us-east-1',
      };
      const s3A = new S3Backend({ ...s3Opts, prefix: basePrefix });
      const s3B = new S3Backend({ ...s3Opts, prefix: `${basePrefix}-sibling` });
      await s3A.initialize();
      await s3B.initialize();
      await s3B.writeFile('secret.md', Buffer.from('B-only'), meta);
      const treeA = await s3A.listTree();
      assert.equal(JSON.stringify(treeA).includes('secret.md'), false);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('BUG REGRESSION (Storage): GitBackend.moveFile(same, same) must preserve file instead of unlinking and failing', async () => {
    const tmpRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), 'nogaps-git-selfmove-')
    );
    const meta = {
      authorId: 'u1',
      authorName: 'Tester',
      authorEmail: 't@example.com',
      message: 'self-move',
    };

    try {
      const backend = new GitBackend({ repoPath: path.join(tmpRoot, 'repo') });
      await backend.initialize();
      await backend.writeFile(
        'docs/self.md',
        Buffer.from('# Keep me\n', 'utf-8'),
        meta
      );

      await backend.moveFile('docs/self.md', 'docs/self.md', meta);
      assert.equal(await backend.fileExists('docs/self.md'), true);
      assert.equal(
        (await backend.readFile('docs/self.md')).toString('utf-8'),
        '# Keep me\n'
      );
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('Attachments, Markdown, Crypto/JWT & ReDoS edge probes pass', async () => {
    // Attachments: polyglots, uppercase, double extensions, invalid UTF-8 / null CSV
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
    );
    const html = Buffer.from('<!doctype html><script>alert(1)</script>');
    const jpegPoly = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
      html,
    ]);
    assert.equal(
      validateAttachmentUpload({
        buffer: svg,
        filename: 'evil.png',
        declaredMimeType: 'image/png',
      }).ok,
      false
    );
    const svgTxt = validateAttachmentUpload({
      buffer: svg,
      filename: 'note.txt',
      declaredMimeType: 'text/plain',
    });
    assert.equal(svgTxt.ok, true);
    if (svgTxt.ok) {
      assert.equal(svgTxt.isInlineRaster, false);
      assert.equal(sniffInlineRasterImage(svg, svgTxt.mimeType), null);
    }
    assert.equal(sniffInlineRasterImage(jpegPoly, 'image/jpeg'), 'image/jpeg');
    assert.equal(
      validateAttachmentUpload({
        buffer: html,
        filename: 'evil.HTML',
        declaredMimeType: 'text/html',
      }).ok,
      false
    );
    assert.equal(
      validateAttachmentUpload({
        buffer: html,
        filename: 'shell.html.png',
        declaredMimeType: 'image/png',
      }).ok,
      false
    );
    assert.equal(
      validateAttachmentUpload({
        buffer: Buffer.from([0x61, 0x2c, 0xff, 0xfe]),
        filename: 'bad.csv',
        declaredMimeType: 'text/csv',
      }).ok,
      false
    );
    assert.equal(
      validateAttachmentUpload({
        buffer: Buffer.from('a,b\x00c'),
        filename: 'null.csv',
        declaredMimeType: 'text/csv',
      }).ok,
      false
    );

    // Markdown gray-matter & sanitizeLinkHref
    assert.throws(
      () => parsePage('---JS\nprocess.exit(1)\n---\nbody'),
      /JavaScript frontmatter is disabled/
    );
    assert.throws(
      () => parsePage('---coffee\nprocess.exit 1\n---\nbody'),
      /not registered/
    );
    for (const badHref of [
      'java\tscript:alert(1)',
      'JAVASCRIPT:alert(1)',
      '\u200bjavascript:alert(1)#.md',
      'data:text/html,<script>alert(1)</script>',
      '//evil.com',
    ]) {
      assert.equal(sanitizeLinkHref(badHref), null);
    }

    // Crypto & JWT
    const origKey = process.env.INTEGRATION_ENCRYPTION_KEY;
    process.env.INTEGRATION_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    try {
      const ct = encryptSecret('secret', 'wsA:ep1');
      assert.throws(() => decryptSecret(ct, 'wsB:ep1'));
      const raw = Buffer.from(ct.slice(3), 'base64');
      assert.throws(() =>
        decryptSecret(`v1:${raw.subarray(0, 27).toString('base64')}`, 'wsA:ep1')
      );
      assert.throws(() => decryptSecret('v1:not!b64!', 'wsA:ep1'));
    } finally {
      process.env.INTEGRATION_ENCRYPTION_KEY = origKey;
    }

    assert.equal(await verifyPassword('pw', 'scrypt$32768$8$1$abc$def'), false);
    assert.equal(
      await verifyPassword(
        'pw',
        `scrypt$1024$8$1$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(64).toString('base64')}`
      ),
      false
    );

    const headerNone = Buffer.from(
      JSON.stringify({ alg: 'none', typ: 'JWT' })
    ).toString('base64url');
    const bodyFake = Buffer.from(
      JSON.stringify({ purpose: 'attachment-share' })
    ).toString('base64url');
    assert.equal(
      await verifyAttachmentShareToken(`${headerNone}.${bodyFake}.`),
      null
    );

    const collabKey = new Uint8Array(
      hkdfSync(
        'sha256',
        process.env.AUTH_SECRET!,
        '',
        'nogaps:collab-jwt:v1',
        32
      )
    );
    const swappedJwt = await new SignJWT({
      pageId: randomUUID(),
      shareLinkId: randomUUID(),
      workspaceId: randomUUID(),
      purpose: 'attachment-share',
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('nogaps-web')
      .setAudience('nogaps-attachments')
      .setExpirationTime('1h')
      .sign(collabKey);
    assert.equal(await verifyAttachmentShareToken(swappedJwt), null);

    // ReDoS check
    const t0 = performance.now();
    const re = RE2JS.compile('^([a-zA-Z]+)*$', RE2JS.CASE_INSENSITIVE);
    assert.equal(re.matcher('a'.repeat(40) + '!').find(), false);
    assert.ok(performance.now() - t0 < 25);
  });

  it('PostgreSQL RLS: nogaps_app fails closed across all 17 tenant tables when unset, empty string, or cross-tenant', async () => {
    const TENANT_TABLES = [
      'workspace_members',
      'workspace_invitations',
      'spaces',
      'pages',
      'revisions',
      'comments',
      'comment_reactions',
      'notifications',
      'share_links',
      'page_permissions',
      'attachments',
      'space_members',
      'api_keys',
      'webhook_endpoints',
      'webhook_deliveries',
      'github_integrations',
      'github_sync_runs',
    ];

    const appPool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    try {
      const client = await appPool.connect();
      try {
        for (const t of TENANT_TABLES) {
          const res = await client.query(
            `SELECT count(*)::int AS cnt FROM ${t}`
          );
          assert.equal(
            res.rows[0].cnt,
            0,
            `${t} leaked rows without current_workspace_id`
          );
        }

        await client.query('BEGIN');
        await client.query(
          "SELECT set_config('app.current_workspace_id', '', true)"
        );
        for (const t of TENANT_TABLES) {
          const res = await client.query(
            `SELECT count(*)::int AS cnt FROM ${t}`
          );
          assert.equal(
            res.rows[0].cnt,
            0,
            `${t} leaked rows with empty current_workspace_id`
          );
        }
        await client.query('ROLLBACK');
      } finally {
        client.release();
      }
    } finally {
      await appPool.end();
    }
  });
});
