import { NextResponse } from 'next/server';
import { forbidden, getCurrentUser, unauthorized } from '@/lib/auth';
import { createMember, getMember, inviteMember, listMembers, removeMember, updateMember } from '@/lib/team';
import { inviteLink, sendInvite } from '@/lib/inviteMail';

export const dynamic = 'force-dynamic';

async function admin() {
  const user = await getCurrentUser();
  if (!user) return { denied: unauthorized() };
  if (!user.superAdmin) return { denied: forbidden('Only the super admin can manage the team.') };
  return { user };
}

function failed(error) {
  if (!error?.status) console.error('Team request failed', error?.message);
  return NextResponse.json({ error: error?.status ? error.message : 'Could not update the team.' }, { status: error?.status || 500 });
}

export async function GET() {
  const { denied } = await admin();
  if (denied) return denied;
  try {
    return NextResponse.json({ members: await listMembers() });
  } catch (error) {
    return failed(error);
  }
}

export async function POST(request) {
  const { user, denied } = await admin();
  if (denied) return denied;
  const body = await request.json().catch(() => ({}));
  try {
    let member;
    let mail = null;
    let link = '';
    if (body.action === 'create') {
      member = await createMember(body, user.email);
      if (member.requireEmailVerification) {
        mail = { sent: true, verification: true };
      } else if (body.sendEmail && member.email && !member.email.endsWith('@users.stores.althakeel.com')) {
        link = inviteLink(request, member.email);
        mail = await sendInvite(member, link, user.email);
      }
    } else if (body.action === 'invite') {
      member = await inviteMember(body, user.email);
      link = inviteLink(request, member.email);
      if (body.sendEmail !== false) mail = await sendInvite(member, link, user.email);
    } else if (body.action === 'resend') {
      member = await getMember(body.email);
      if (!member || member.superAdmin) return NextResponse.json({ error: 'Team member not found.' }, { status: 404 });
      link = inviteLink(request, member.email);
      mail = await sendInvite(member, link, user.email);
    } else if (body.action === 'update') {
      member = await updateMember(body);
    } else if (body.action === 'remove') {
      await removeMember(body.email);
    } else {
      return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
    }
    return NextResponse.json({ member, mail, link, members: await listMembers() });
  } catch (error) {
    return failed(error);
  }
}
