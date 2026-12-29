import { NextResponse } from 'next/server';
import { resolveWarehouseStore, resolveSellerAccess, verifyStoreFirebaseToken } from '@/lib/warehouseAuth';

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

    const access = await resolveSellerAccess(storeId, decoded);
    if (!access) {
      return NextResponse.json({
        isSeller: false,
        userId: decoded.uid,
        reason: 'not-seller-or-not-approved',
      });
    }

    return NextResponse.json({
      isSeller: true,
      isOwner: access.isOwner,
      userId: access.userId,
      email: access.email,
      accessRole: access.accessRole,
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
