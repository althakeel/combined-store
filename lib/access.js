export const SECTIONS = [
  { id: 'overview', label: 'Overview', href: '/', edit: false },
  { id: 'orders', label: 'Orders', href: '/orders', edit: true, editHint: 'Send orders to couriers' },
  { id: 'manifest', label: 'Manifest', href: '/manifest', edit: false },
  { id: 'reports', label: 'Reports', href: '/reports', edit: false },
  { id: 'products', label: 'Products', href: '/products', edit: true, editHint: 'Add and edit products' },
  { id: 'compare', label: 'Compare products', href: '/compare', edit: true, editHint: 'Edit and send products' },
  { id: 'cost', label: 'Product cost', href: '/product-cost', edit: true, editHint: 'Change product costs' },
  { id: 'inventory', label: 'Inventory', href: '/inventory', edit: true, editHint: 'Update stock' },
  { id: 'suppliers', label: 'Suppliers', href: '/suppliers', edit: true, editHint: 'Add and edit suppliers' },
];

export const LEVELS = ['none', 'view', 'edit'];

export function sectionFor(pathname) {
  const path = String(pathname || '/');
  if (path === '/team' || path.startsWith('/team/')) return 'team';
  if (path === '/') return 'overview';
  return SECTIONS.find((item) => item.href !== '/' && (path === item.href || path.startsWith(`${item.href}/`)))?.id || '';
}

export function cleanPermissions(input = {}) {
  const out = {};
  for (const section of SECTIONS) {
    const value = LEVELS.includes(input?.[section.id]) ? input[section.id] : 'none';
    out[section.id] = value === 'edit' && !section.edit ? 'view' : value;
  }
  return out;
}

export function allPermissions(level) {
  return cleanPermissions(Object.fromEntries(SECTIONS.map((section) => [section.id, level])));
}

export function canView(user, section) {
  if (!user) return false;
  if (user.superAdmin) return true;
  if (section === 'team') return false;
  const level = user.permissions?.[section];
  return level === 'view' || level === 'edit';
}

export function canEdit(user, section) {
  if (!user) return false;
  if (user.superAdmin) return true;
  if (section === 'team') return false;
  return user.permissions?.[section] === 'edit';
}

export function homeFor(user) {
  return SECTIONS.find((section) => canView(user, section.id))?.href || '';
}

export function accessSummary(permissions = {}) {
  const edits = SECTIONS.filter((s) => permissions[s.id] === 'edit').length;
  const views = SECTIONS.filter((s) => permissions[s.id] === 'view').length;
  if (!edits && !views) return 'No access';
  if (edits === SECTIONS.filter((s) => s.edit).length && edits + views === SECTIONS.length) return 'Full access';
  if (!edits && views === SECTIONS.length) return 'View only';
  return [edits ? `Edit ${edits}` : '', views ? `View ${views}` : ''].filter(Boolean).join(' · ');
}
