import { redirect } from 'next/navigation';
import { isAuthenticated } from '@/lib/auth';

export async function requirePageAuth() {
  if (!(await isAuthenticated())) redirect('/login');
}
