import { authorize } from '@/lib/auth';
import { getOverview } from '@/lib/queries';
import { OVERVIEW_STEPS, progressResponse } from '@/lib/loadProgress';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const denied = await authorize('overview');
  if (denied) return denied;
  const store = new URL(request.url).searchParams.get('store') || 'all';
  return progressResponse(request, OVERVIEW_STEPS, (onProgress) => getOverview(store, onProgress));
}
