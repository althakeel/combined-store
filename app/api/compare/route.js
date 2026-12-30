import { authorize } from '@/lib/auth';
import { getCompare } from '@/lib/queries';
import { COMPARE_STEPS, progressResponse } from '@/lib/loadProgress';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const denied = await authorize('compare');
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  return progressResponse(request, COMPARE_STEPS, (onProgress) => getCompare({
    q: params.get('q') || '',
    match: params.get('match') || 'all',
    page: params.get('page') || 1,
    limit: params.get('limit') || 20,
    refresh: params.get('refresh') || '',
    keys: params.get('keys') === '1',
    details: params.get('details') || '',
    onProgress,
  }));
}
