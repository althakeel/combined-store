export const DEFAULT_COPY_OPTIONS = {
  includeDetails: true,
  includeImages: true,
  includeCategories: true,
  includeSku: true,
  includeSupplier: true,
  includeBrand: true,
  includeCost: true,
  includeVariants: true,
  targetSku: '',
};

export function normalizeCopyOptions(options = {}) {
  return {
    includeDetails: options.includeDetails !== false,
    includeImages: options.includeImages !== false,
    includeCategories: options.includeCategories !== false,
    includeSku: options.includeSku !== false,
    includeSupplier: options.includeSupplier !== false,
    includeBrand: options.includeBrand !== false,
    includeCost: options.includeCost !== false,
    includeVariants: options.includeVariants !== false,
    targetSku: String(options.targetSku || '').trim(),
  };
}

export function otherStoreId(storeId) {
  return storeId === 'store1920' ? 'hamody' : 'store1920';
}
