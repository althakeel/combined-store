import { requirePageAuth } from '@/lib/guard';
import AccessProvider from '@/components/Access';

export default async function ProtectedLayout({ children }) {
  const user = await requirePageAuth();
  return (
    <AccessProvider user={{
      email: user.email,
      name: user.name,
      photo: user.photo,
      superAdmin: user.superAdmin,
      permissions: user.permissions,
    }}
    >
      {children}
    </AccessProvider>
  );
}
