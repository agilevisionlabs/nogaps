import './_env';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { RE2JS } from 're2js';

import { parsePage } from '../../packages/markdown/src/index';
import { encryptSecret, decryptSecret } from '../../packages/shared/src/index';
import { GitBackend } from '../../packages/storage/src/index';
import { hashPassword, verifyPassword } from '@/server/lib/password';
import {
  signAttachmentShareToken,
  verifyAttachmentShareToken,
} from '@/server/attachment-share-token';
import { resolveWorkspaceGitRepoPath } from '@/server/storage-backend';
import {
  parseRepoUrl,
  isValidGitBranchName,
} from '@/server/github-sync/client';
import { getClientIp, enforceRateLimit } from '@/server/rate-limit';
import {
  validateAttachmentUpload,
  sniffInlineRasterImage,
} from '@/lib/attachment-urls';
import { sanitizeLinkHref } from '@/components/editor/markdown-input-rules';
import { getEnv } from '@/lib/env';
import { getSiteUrl } from '@/lib/site-url';

describe('Crypto, Markdown, Storage, Headers & GitHub Security Regression Suite', () => {
  it('C-5: validateAttachmentUpload & sniffInlineRasterImage enforce magic bytes, extensions, and block active web formats', () => {
    // Valid 1x1 PNG header
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const validPng = validateAttachmentUpload({
      buffer: pngBytes,
      filename: 'diagram.png',
      declaredMimeType: 'image/png',
    });
    assert.deepEqual(validPng, {
      ok: true,
      mimeType: 'image/png',
      isInlineRaster: true,
    });
    assert.equal(sniffInlineRasterImage(pngBytes, 'image/png'), 'image/png');
    assert.equal(sniffInlineRasterImage(pngBytes, 'image/jpeg'), null);

    // Valid PDF
    const pdfBytes = Buffer.from('%PDF-1.7\n%test\n');
    const validPdf = validateAttachmentUpload({
      buffer: pdfBytes,
      filename: 'spec.pdf',
      declaredMimeType: 'application/pdf',
    });
    assert.deepEqual(validPdf, {
      ok: true,
      mimeType: 'application/pdf',
      isInlineRaster: false,
    });
    assert.equal(sniffInlineRasterImage(pdfBytes, 'application/pdf'), null);

    // Blocked active XSS types
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
    );
    assert.equal(
      validateAttachmentUpload({
        buffer: svg,
        filename: 'evil.svg',
        declaredMimeType: 'image/svg+xml',
      }).ok,
      false
    );
    const html = Buffer.from('<!doctype html><script>alert(1)</script>');
    assert.equal(
      validateAttachmentUpload({
        buffer: html,
        filename: 'evil.html',
        declaredMimeType: 'text/html',
      }).ok,
      false
    );
    // Spoofed PNG extension on HTML payload
    assert.equal(
      validateAttachmentUpload({
        buffer: html,
        filename: 'fake.png',
        declaredMimeType: 'image/png',
      }).ok,
      false
    );
    // Null byte in .txt rejected
    assert.equal(
      validateAttachmentUpload({
        buffer: Buffer.from('hello\x00world'),
        filename: 'bad.txt',
        declaredMimeType: 'text/plain',
      }).ok,
      false
    );
  });

  it('C-6: published page JSON-LD serialization escapes HTML breakout sequences', async () => {
    const pubPageSrc = await fs.readFile(
      path.resolve(
        process.cwd(),
        'apps/web/app/pub/[workspaceSlug]/[...pagePath]/page.tsx'
      ),
      'utf-8'
    );
    assert.match(pubPageSrc, /replace\(\/<\/g,\s*'\\\\u003c'\)/);
    assert.match(pubPageSrc, /replace\(\/>\/g,\s*'\\\\u003e'\)/);
    assert.match(pubPageSrc, /replace\(\/&\/g,\s*'\\\\u0026'\)/);

    const payload = {
      headline: '</script><script>alert(1)</script>',
      publisher: { name: 'WS & Co <evil>' },
    };
    const escaped = JSON.stringify(payload)
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
    assert.equal(escaped.includes('</script>'), false);
    assert.equal(escaped.includes('\\u003c/script\\u003e'), true);
  });

  it('C-7: gray-matter JS/JavaScript frontmatter engines are disabled', () => {
    assert.throws(
      () => parsePage('---js\nprocess.exit(1)\n---\nbody'),
      /JavaScript frontmatter is disabled/
    );
    assert.throws(
      () =>
        parsePage(
          '---javascript\n(() => { throw new Error("boom"); })()\n---\nbody'
        ),
      /JavaScript frontmatter is disabled/
    );

    const yamlParsed = parsePage('---\ntitle: Safe Title\n---\nHello world');
    assert.equal(yamlParsed.frontmatter.title, 'Safe Title');
    assert.equal(yamlParsed.content, 'Hello world');
  });

  it('C-8: .env.local.bak is untracked in git and ignored by .gitignore', () => {
    const tracked = execFileSync('git', ['ls-files', '.env.local.bak'], {
      cwd: process.cwd(),
      encoding: 'utf-8',
    }).trim();
    assert.equal(tracked, '');

    const ignored = execFileSync('git', ['check-ignore', '.env.local.bak'], {
      cwd: process.cwd(),
      encoding: 'utf-8',
    }).trim();
    assert.equal(ignored, '.env.local.bak');
  });

  it('H-1: sanitizeLinkHref blocks javascript:, data:, vbscript:, control chars, and protocol-relative //', () => {
    const blocked = [
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      '  javascript:alert(1) ',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'java\nscript:alert(1)',
      '//evil.com/phish',
      'https:\\\\evil.com',
      '',
      '   ',
    ];
    for (const href of blocked) {
      assert.equal(
        sanitizeLinkHref(href),
        null,
        `Expected ${href} to be blocked`
      );
    }

    const allowed = [
      'https://example.com/docs',
      'http://example.com',
      'mailto:team@example.com',
      '#section-1',
      '/workspace/space/page',
      './other-page.md',
      '../parent.md',
      'sibling.md',
    ];
    for (const href of allowed) {
      assert.equal(
        sanitizeLinkHref(href),
        href,
        `Expected ${href} to be allowed`
      );
    }
  });

  it('H-2: getClientIp parses X-Forwarded-For from the RIGHT (resistant to spoofing) and rate-limit enforces limits', async () => {
    const origHops = process.env.TRUSTED_PROXY_HOPS;
    try {
      process.env.TRUSTED_PROXY_HOPS = '1';
      const req = new Request('http://localhost/test', {
        headers: {
          'x-forwarded-for': '1.2.3.4, 203.0.113.99',
        },
      });
      assert.equal(getClientIp(req), '203.0.113.99');

      process.env.TRUSTED_PROXY_HOPS = '2';
      const req2 = new Request('http://localhost/test', {
        headers: {
          'x-forwarded-for': '9.9.9.9, 198.51.100.10, 10.0.0.5',
        },
      });
      assert.equal(getClientIp(req2), '198.51.100.10');

      const rlKey = `sec-test-rl-${randomUUID()}`;
      assert.equal(
        await enforceRateLimit({ key: rlKey, limit: 2, windowMs: 10_000 }),
        true
      );
      assert.equal(
        await enforceRateLimit({ key: rlKey, limit: 2, windowMs: 10_000 }),
        true
      );
      assert.equal(
        await enforceRateLimit({ key: rlKey, limit: 2, windowMs: 10_000 }),
        false
      );
    } finally {
      process.env.TRUSTED_PROXY_HOPS = origHops;
    }
  });

  it('H-5: RE2JS avoids catastrophic backtracking on (a+)+$ in linear time', () => {
    const re = RE2JS.compile('(a+)+$', RE2JS.CASE_INSENSITIVE);
    // Warm up JIT/matcher before timing to avoid cold-start variance on shared CI runners.
    assert.equal(re.matcher('aaaX').find(), false);

    // 28 and 64 'a's would cause exponential O(2^n) hang in a backtracking engine.
    const start = performance.now();
    const matchedShort = re.matcher(`${'a'.repeat(28)}X`).find();
    const matchedLong = re.matcher(`${'a'.repeat(64)}X`).find();
    const elapsedMs = performance.now() - start;

    assert.equal(matchedShort, false);
    assert.equal(matchedLong, false);
    assert.ok(elapsedMs < 250, `RE2JS took ${elapsedMs.toFixed(2)}ms`);
  });

  it('M-4: attachment shareToken uses HKDF-derived HS256 keys and enforces claims', async () => {
    const token = await signAttachmentShareToken({
      pageId: randomUUID(),
      shareLinkId: randomUUID(),
      workspaceId: randomUUID(),
      allowedAttachmentIds: [randomUUID()],
    });
    const verified = await verifyAttachmentShareToken(token);
    assert.ok(verified);
    assert.equal(verified.allowedAttachmentIds?.length, 1);

    // Tampered token or wrong-secret JWT must be rejected
    const webRequire = createRequire(
      path.resolve(process.cwd(), 'apps/web/package.json')
    );
    const { SignJWT } = webRequire('jose') as typeof import('jose');
    const rawSecretToken = await new SignJWT({
      pageId: randomUUID(),
      shareLinkId: randomUUID(),
      workspaceId: randomUUID(),
      purpose: 'attachment-share',
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('nogaps-web')
      .setAudience('nogaps-attachments')
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(process.env.AUTH_SECRET));
    assert.equal(await verifyAttachmentShareToken(rawSecretToken), null);
  });

  it('M-6: GitBackend rejects .git/, .nogaps/, traversal, and symlinks; resolveWorkspaceGitRepoPath fails closed', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'nogaps-git-sec-'));
    const outsideFile = path.join(os.tmpdir(), `outside-${randomUUID()}.txt`);
    await fs.writeFile(outsideFile, 'secret-outside', 'utf-8');

    try {
      const repoDir = path.join(tmpRoot, 'repo');
      const backend = new GitBackend({ repoPath: repoDir });
      await backend.initialize();

      await assert.rejects(backend.readFile('.git/HEAD'));
      await assert.rejects(backend.readFile('.nogaps/workspace.yaml'));
      await assert.rejects(
        backend.writeFile('.git/hooks/pre-commit', Buffer.from('x'), {
          authorId: 'u1',
          authorName: 'u1',
          authorEmail: 'u1@example.com',
          message: 'evil',
        })
      );
      await assert.rejects(backend.readFile('../etc/passwd'));

      // Create symlink inside repo pointing outside
      await fs.symlink(outsideFile, path.join(repoDir, 'escape.md'));
      await assert.rejects(backend.readFile('escape.md'), /Symlink/);

      // Fail-closed repository path resolver
      assert.throws(() => resolveWorkspaceGitRepoPath('/etc/passwd'));
      assert.throws(() => resolveWorkspaceGitRepoPath('/tmp/arbitrary-dir'));
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
      await fs.rm(outsideFile, { force: true }).catch(() => {});
    }
  });

  it('M-9: parseRepoUrl & isValidGitBranchName reject URL path injection and unsafe git refs', () => {
    assert.deepEqual(parseRepoUrl('acme/docs-repo'), {
      owner: 'acme',
      name: 'docs-repo',
      url: 'https://github.com/acme/docs-repo',
    });
    assert.throws(() => parseRepoUrl('https://github.com/../evil'));
    assert.throws(() => parseRepoUrl('http://github.com/acme/docs'));
    assert.throws(() => parseRepoUrl('https://evil.com/acme/docs'));
    assert.throws(() => parseRepoUrl('https://token@github.com/acme/docs'));

    assert.equal(isValidGitBranchName('main'), true);
    assert.equal(isValidGitBranchName('docs/release-v1.0'), true);
    assert.equal(isValidGitBranchName('../../HEAD'), false);
    assert.equal(isValidGitBranchName('-c'), false);
    assert.equal(isValidGitBranchName('branch@{1}'), false);
    assert.equal(isValidGitBranchName('bad.lock'), false);
  });

  it('M-11: secret-box AAD binding & rotation and password scrypt hardening', async () => {
    const k1 = randomBytes(32).toString('base64');
    const k2 = randomBytes(32).toString('base64');
    const origKey = process.env.INTEGRATION_ENCRYPTION_KEY;
    const origPrev = process.env.INTEGRATION_ENCRYPTION_KEY_PREVIOUS;

    try {
      process.env.INTEGRATION_ENCRYPTION_KEY = k1;
      delete process.env.INTEGRATION_ENCRYPTION_KEY_PREVIOUS;

      const ct = encryptSecret('top-secret-token', 'ws-1:ep-1');
      assert.ok(ct.startsWith('v1:'));
      assert.equal(decryptSecret(ct, 'ws-1:ep-1'), 'top-secret-token');
      assert.throws(() => decryptSecret(ct, 'ws-2:ep-1'));
      assert.throws(() => decryptSecret('v1:not!valid!base64'));

      // Rotate key
      process.env.INTEGRATION_ENCRYPTION_KEY = k2;
      process.env.INTEGRATION_ENCRYPTION_KEY_PREVIOUS = k1;
      assert.equal(decryptSecret(ct, 'ws-1:ep-1'), 'top-secret-token');
    } finally {
      process.env.INTEGRATION_ENCRYPTION_KEY = origKey;
      process.env.INTEGRATION_ENCRYPTION_KEY_PREVIOUS = origPrev;
    }

    const hashed = await hashPassword('correct-horse-battery-staple');
    assert.ok(hashed.startsWith('scrypt$32768$8$1$'));
    assert.equal(
      await verifyPassword('correct-horse-battery-staple', hashed),
      true
    );
    assert.equal(await verifyPassword('wrong-password', hashed), false);
    // Malformed hash must return false without throwing RangeError
    assert.equal(await verifyPassword('anything', 'salt:abcd'), false);
    assert.equal(await verifyPassword('anything', 'scrypt$bad'), false);
  });

  it('M-12: withWorkspace releases poisoned client with destroyClient=true when ROLLBACK fails', async () => {
    const dbRequire = createRequire(
      path.resolve(process.cwd(), 'packages/db/package.json')
    );
    const pgMod = dbRequire('pg') as typeof import('pg');
    const { withWorkspace } = await import('../../packages/db/src/index');
    const origConnect = pgMod.Pool.prototype.connect;
    let releasedDestroyArg: boolean | undefined;

    pgMod.Pool.prototype.connect = (async () => ({
      query: async (sqlText: string) => {
        if (sqlText === 'ROLLBACK') {
          throw new Error('rollback socket died');
        }
        return { rows: [] };
      },
      release: (destroy?: boolean) => {
        releasedDestroyArg = destroy;
      },
    })) as unknown as typeof pgMod.Pool.prototype.connect;

    try {
      await assert.rejects(
        withWorkspace(randomUUID(), async () => {
          throw new Error('query boom');
        }),
        /query boom/
      );
      assert.equal(releasedDestroyArg, true);
    } finally {
      pgMod.Pool.prototype.connect = origConnect;
    }
  });

  it('L-8: production env validation rejects weak AUTH_SECRET and missing site URL', () => {
    const origNodeEnv = process.env.NODE_ENV;
    const origSecret = process.env.AUTH_SECRET;
    const origSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;
    const origAuthUrl = process.env.AUTH_URL;
    const origNextPhase = process.env.NEXT_PHASE;

    try {
      (process.env as Record<string, string | undefined>).NODE_ENV =
        'production';
      process.env.AUTH_SECRET = 'x';
      assert.throws(() => getEnv(), /AUTH_SECRET/);

      delete process.env.NEXT_PUBLIC_SITE_URL;
      delete process.env.AUTH_URL;
      delete process.env.NEXT_PHASE;
      assert.throws(() => getSiteUrl(), /NEXT_PUBLIC_SITE_URL or AUTH_URL/);
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV =
        origNodeEnv;
      process.env.AUTH_SECRET = origSecret;
      process.env.NEXT_PUBLIC_SITE_URL = origSiteUrl;
      process.env.AUTH_URL = origAuthUrl;
      process.env.NEXT_PHASE = origNextPhase;
    }
  });
});
