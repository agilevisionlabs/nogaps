import { type NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { adminDb, sessions, users } from '@nogaps/db';

const SESSION_TTL_DAYS = 7;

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

  let body: { email?: string; name?: string; createIfMissing?: boolean };
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const email = body.email?.trim().toLowerCase();
  if (!email) {
    return NextResponse.json({ error: 'email required' }, { status: 400 });
  }

  let [user] = await adminDb
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (!user) {
    if (!body.createIfMissing) {
      return NextResponse.json({ error: 'user not found' }, { status: 404 });
    }
    const [created] = await adminDb
      .insert(users)
      .values({
        email,
        name: body.name?.trim() || email.split('@')[0] || 'Test User',
        emailVerified: new Date(),
      })
      .returning({ id: users.id });
    user = created;
  }

  const token = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

  await adminDb.insert(sessions).values({
    userId: user.id,
    sessionToken: token,
    expires,
  });

  const response = NextResponse.json({ ok: true, userId: user.id });
  response.cookies.set('authjs.session-token', token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    expires,
  });
  return response;
}
