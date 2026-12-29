import { NextResponse } from 'next/server';
import { getMember, isEmailLogin, normalizeEmail } from '@/lib/team';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const login = String(body?.login || body?.username || body?.email || '').trim();
  if (!login) return NextResponse.json({ error: 'Enter a username or email.' }, { status: 400 });

  if (isEmailLogin(login)) {
    return NextResponse.json({ email: normalizeEmail(login) });
  }

  const member = await getMember(login).catch(() => null);
  if (!member || member.status === 'disabled') {
    return NextResponse.json({ error: 'This username is not on the warehouse team.' }, { status: 404 });
  }
  return NextResponse.json({ email: member.email, username: member.username || login });
}
