import { NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { adminDb } from '@nogaps/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await adminDb.execute(sql`SELECT 1`);
    return NextResponse.json(
      { status: 'ok' },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return NextResponse.json(
      { status: 'error' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
