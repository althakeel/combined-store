import { NextResponse } from 'next/server';
import { SESSION_COOKIE, createSessionToken, isValidPassword } from '@/lib/auth';

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  if (!isValidPassword(body?.password)) {
    return NextResponse.json({ error: 'Wrong password' }, { status: 401 });
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE, createSessionToken(), {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 14,
  });
  return response;
}
