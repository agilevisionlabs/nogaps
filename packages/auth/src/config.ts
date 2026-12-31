import NextAuth from 'next-auth';
import Google from 'next-auth/providers/google';
import { DrizzleAdapter } from '@auth/drizzle-adapter';
import type { Adapter, AdapterAccount } from 'next-auth/adapters';
import {
  adminDb,
  users,
  accounts,
  sessions,
  verificationTokens,
} from '@nogaps/db';
import { encryptSecret, decryptSecret } from '@nogaps/shared';
import { sendMagicLinkEmail } from './email';

const emailFrom = process.env.AUTH_EMAIL_FROM || 'NoGaps <login@nogaps.app>';

// Build providers list based on available env vars
const providers: any[] = [];

// Google OAuth — only if credentials are provided
if (process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET) {
  providers.push(
    Google({
      clientId: process.env.AUTH_GOOGLE_ID,
      clientSecret: process.env.AUTH_GOOGLE_SECRET,
    })
  );
}

// Email magic link — configurable via EMAIL_PROVIDER (ses | smtp | console).
// Defaults to SES in production (AWS), SMTP if SMTP_URL/SMTP_HOST is set,
// or console output in development.
providers.push({
  id: 'email',
  name: 'Email',
  type: 'email',
  from: emailFrom,
  sendVerificationRequest: async ({
    identifier,
    url,
  }: {
    identifier: string;
    url: string;
  }) => {
    await sendMagicLinkEmail({
      to: identifier,
      url,
      from: emailFrom,
    });
  },
});

export function decryptAccountToken(
  token: string,
  provider: string,
  providerAccountId: string
): string {
  return decryptSecret(token, `${provider}:${providerAccountId}`);
}

const baseAdapter = DrizzleAdapter(adminDb, {
  usersTable: users,
  accountsTable: accounts,
  sessionsTable: sessions,
  verificationTokensTable: verificationTokens,
} as any) as Adapter;

const adapter: Adapter = {
  ...baseAdapter,
  async linkAccount(account: AdapterAccount) {
    const hasEncryptionKey = Boolean(
      process.env.INTEGRATION_ENCRYPTION_KEY?.trim()
    );
    if (!hasEncryptionKey) {
      const res = await baseAdapter.linkAccount?.(account);
      return res ?? undefined;
    }

    const aad = `${account.provider}:${account.providerAccountId}`;
    const encryptedAccount: AdapterAccount = {
      ...account,
      ...(typeof account.access_token === 'string' &&
      account.access_token.length > 0
        ? { access_token: encryptSecret(account.access_token, aad) }
        : {}),
      ...(typeof account.refresh_token === 'string' &&
      account.refresh_token.length > 0
        ? { refresh_token: encryptSecret(account.refresh_token, aad) }
        : {}),
    };

    const res = await baseAdapter.linkAccount?.(encryptedAccount);
    return res ?? undefined;
  },
};

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter,
  providers,
  session: {
    strategy: 'database',
  },
  pages: {
    signIn: '/login',
    verifyRequest: '/verify',
  },
  callbacks: {
    async session({ session, user }) {
      if (user) {
        session.user.id = user.id;
      }
      return session;
    },
  },
});
