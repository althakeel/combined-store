import { requirePageAuth } from '@/lib/guard';

export default async function ProtectedLayout({ children }) {
  await requirePageAuth();
  return children;
}
