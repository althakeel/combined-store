import { NextResponse } from 'next/server';
import { resolveWarehouseStore, resolveSellerAccess, verifyStoreFirebaseToken } from '@/lib/warehouseAuth';
import { getMember } from '@/lib/team';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const authHeader = request.headers.get('authorization') || '';
    if (!authHeader.startsWith('Bearer ')) {
      return NextResponse.json({ isSeller: false, reason: 'missing-auth-header' });
    }
    const token = authHeader.slice(7).trim();
    const resolved = resolveWarehouseStore(request);
    const storeId = resolved.storeId;
    if (!storeId || resolved.mismatch) {
      return NextResponse.json({ isSeller: false, reason: 'invalid-token' });
    }

    let decoded;
    try {
      decoded = await verifyStoreFirebaseToken(storeId, token);
    } catch (error) {
      return NextResponse.json({ isSeller: false, reason: 'invalid-token', error: error?.message || 'invalid-token' });
    }

    const member = decoded.email ? await getMember(decoded.email) : null;
    const access = await resolveSellerAccess(storeId, decoded);
    if (!access) {
      const reason = member?.status === 'disabled'
        ? 'team-disabled'
        : member?.requireEmailVerification && decoded.verified !== true
          ? 'email-not-verified'
          : 'not-seller-or-not-approved';
      return NextResponse.json({
        isSeller: false,
        userId: decoded.uid,
        reason,
      });
    }

    const teamMember = Boolean(member && member.status !== 'disabled');
    return NextResponse.json({
      isSeller: true,
      isOwner: access.isOwner,
      isTeamMember: teamMember,
      source: teamMember ? 'hub-team' : 'seller',
      userId: access.userId,
      email: access.email,
      accessRole: teamMember && !access.isOwner ? 'team' : access.accessRole,
      permissions: access.permissions,
      storeInfo: access.storeInfo,
      accountName: access.name,
    });
  } catch (error) {
    console.error('[is-seller]', error);
    return NextResponse.json({
      isSeller: false,
      reason: 'server-error',
      message: error?.message || 'Internal server error',
    }, { status: 503 });
  }
}
