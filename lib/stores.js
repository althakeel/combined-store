export const STORES = {
  store1920: {
    id: 'store1920',
    name: 'Store1920',
    domain: 'store1920.com',
    siteUrl: 'https://www.store1920.com',
    dashboardUrl: 'https://www.store1920.com/store',
    ordersUrl: 'https://www.store1920.com/store/orders',
    productsUrl: 'https://www.store1920.com/store/manage-product',
    accent: '#c45c26',
  },
  hamody: {
    id: 'hamody',
    name: 'Hamody',
    domain: 'hamody.com',
    siteUrl: 'https://www.hamody.com',
    dashboardUrl: 'https://www.hamody.com/store',
    ordersUrl: 'https://www.hamody.com/store/orders',
    productsUrl: 'https://www.hamody.com/store/manage-product',
    accent: '#0f766e',
  },
};

export const STORE_IDS = Object.keys(STORES);

export function resolveStoreIds(storeParam) {
  const value = String(storeParam || 'all').trim().toLowerCase();
  if (value === 'store1920' || value === 'hamody') return [value];
  return STORE_IDS;
}
