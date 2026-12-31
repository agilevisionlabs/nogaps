import './_env';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

import {
  resolveEmailProvider,
  sendMagicLinkEmail,
} from '../../packages/auth/src/email';
import { resolveClientCollabUrl } from '../../apps/web/components/runtime-config';

describe('VPS & AWS dual-hosting helpers', () => {
  it('defaults to AWS SES in production when no SMTP or EMAIL_PROVIDER override is set', () => {
    assert.equal(resolveEmailProvider({ NODE_ENV: 'production' }), 'ses');
  });

  it('defaults to console in non-production when no SMTP or EMAIL_PROVIDER override is set', () => {
    assert.equal(resolveEmailProvider({ NODE_ENV: 'development' }), 'console');
    assert.equal(resolveEmailProvider({}), 'console');
  });

  it('auto-selects smtp when SMTP_URL or SMTP_HOST is set without explicit EMAIL_PROVIDER', () => {
    assert.equal(
      resolveEmailProvider({
        NODE_ENV: 'production',
        SMTP_URL: 'smtps://user:pass@smtp.example.com:465',
      }),
      'smtp'
    );
    assert.equal(
      resolveEmailProvider({
        NODE_ENV: 'production',
        SMTP_HOST: 'smtp.example.com',
      }),
      'smtp'
    );
  });

  it('honors explicit EMAIL_PROVIDER overrides and rejects invalid values', () => {
    assert.equal(
      resolveEmailProvider({
        NODE_ENV: 'production',
        EMAIL_PROVIDER: 'console',
      }),
      'console'
    );
    assert.equal(
      resolveEmailProvider({
        NODE_ENV: 'development',
        EMAIL_PROVIDER: 'ses',
      }),
      'ses'
    );
    assert.equal(
      resolveEmailProvider({
        NODE_ENV: 'production',
        EMAIL_PROVIDER: 'SMTP',
      }),
      'smtp'
    );
    assert.throws(
      () => resolveEmailProvider({ EMAIL_PROVIDER: 'mailgun' }),
      /Invalid EMAIL_PROVIDER/
    );
  });

  it('prints magic link when EMAIL_PROVIDER=console without calling AWS SES', async () => {
    const logged: string[] = [];
    const origLog = console.log;
    console.log = (...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    };
    try {
      await sendMagicLinkEmail({
        to: 'user@example.com',
        url: 'https://nogaps.tailnet.ts.net/api/auth/callback/email?token=abc',
        from: 'NoGaps <login@nogaps.local>',
        env: { NODE_ENV: 'production', EMAIL_PROVIDER: 'console' },
      });
    } finally {
      console.log = origLog;
    }

    const output = logged.join('\n');
    assert.match(output, /user@example\.com/);
    assert.match(output, /https:\/\/nogaps\.tailnet\.ts\.net/);
  });

  it('resolves absolute and relative collab URLs safely', () => {
    assert.equal(resolveClientCollabUrl(''), '');
    assert.equal(resolveClientCollabUrl('   '), '');
    assert.equal(
      resolveClientCollabUrl('wss://collab.wiki.example.com'),
      'wss://collab.wiki.example.com'
    );
    assert.equal(
      resolveClientCollabUrl('ws://localhost:3001'),
      'ws://localhost:3001'
    );
    // Without window (SSR), relative paths stay non-empty to avoid hydration mismatch
    assert.equal(resolveClientCollabUrl('/collab'), '/collab');

    // With browser window.location, relative paths resolve to wss:// or ws://
    const origWindow = (globalThis as Record<string, unknown>).window;
    try {
      (globalThis as Record<string, unknown>).window = {
        location: { protocol: 'https:', host: 'nogaps.tail1234.ts.net' },
      };
      assert.equal(
        resolveClientCollabUrl('/collab'),
        'wss://nogaps.tail1234.ts.net/collab'
      );

      (globalThis as Record<string, unknown>).window = {
        location: { protocol: 'http:', host: 'localhost:4000' },
      };
      assert.equal(
        resolveClientCollabUrl('/collab'),
        'ws://localhost:4000/collab'
      );
    } finally {
      if (origWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = origWindow;
      }
    }
  });

  it('keeps Tailscale Serve private to tailnet (AllowFunnel=false, loopback proxies only)', async () => {
    const servePath = path.resolve(
      process.cwd(),
      'docker/tailscale-serve.json'
    );
    const raw = await fs.readFile(servePath, 'utf8');
    const config = JSON.parse(raw) as {
      AllowFunnel: Record<string, boolean>;
      Web: Record<string, { Handlers: Record<string, { Proxy: string }> }>;
    };

    assert.equal(config.AllowFunnel['${TS_CERT_DOMAIN}:443'], false);
    const handlers = config.Web['${TS_CERT_DOMAIN}:443']?.Handlers;
    assert.ok(handlers);
    assert.equal(handlers['/']?.Proxy, 'http://127.0.0.1:3000');
    assert.equal(handlers['/collab']?.Proxy, 'http://127.0.0.1:3001');
  });
});
