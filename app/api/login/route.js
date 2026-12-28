import { NextResponse } from 'next/server';
import { SESSION_COOKIE, SESSION_SECONDS, createSessionToken } from '@/lib/auth';
import { firebaseConfig, verifyFirebaseToken } from '@/lib/firebase';
import { getMember, recordLogin } from '@/lib/team';
import { homeFor } from '@/lib/access';

export const dynamic = 'force-dynamic';

export async function GET() {
  const config = firebaseConfig();
  if (!config.apiKey || !config.projectId) {
    return NextResponse.json({ error: 'Firebase sign-in is not configured on this dashboard.' }, { status: 503 });
  }
  return NextResponse.json({ config });
}

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  if (body?.action === 'check-invite') {
    const member = await getMember(body.email).catch(() => null);
    if (!member || member.status === 'disabled') {
      return NextResponse.json({ error: 'This email has not been invited to this dashboard. Ask the super admin for an invite.' }, { status: 403 });
    }
    return NextResponse.json({ ok: true });
  }
  try {
    const account = await verifyFirebaseToken(body?.idToken);
    const member = await getMember(account.email);
    if (!member) return NextResponse.json({ error: `${account.email} has not been invited to this dashboard. Ask the super admin for an invite.` }, { status: 403 });
    if (member.status === 'disabled') return NextResponse.json({ error: 'Your access to this dashboard is turned off.' }, { status: 403 });
    if (!account.verified) {
      return NextResponse.json({ error: `Verify ${account.email} first. Open the link in your inbox, then sign in again.`, code: 'unverified' }, { status: 403 });
    }
    const user = await recordLogin(account);
    const response = NextResponse.json({ ok: true, home: homeFor(user) || '/' });
    const secure = request.headers.get('x-forwarded-proto') === 'https' || new URL(request.url).protocol === 'https:';
    response.cookies.set(SESSION_COOKIE, createSessionToken(account), {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: '/',
      maxAge: SESSION_SECONDS,
    });
    return response;
  } catch (error) {
    const status = error?.status || 500;
    if (status >= 500) console.error('Login failed', error?.message);
    return NextResponse.json({ error: error?.status ? error.message : 'Could not sign in. Try again.' }, { status });
  }
}
