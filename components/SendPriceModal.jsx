'use client';

import { money } from '@/lib/format';
import { applySalePrice, priceRuleLabel } from '@/lib/priceRule';
import { DEFAULT_COPY_OPTIONS, otherStoreId } from '@/lib/copyOptions';

const STORE_NAMES = {
  store1920: 'Store1920',
  hamody: 'Hamody',
};

const COPY_TOGGLES = [
  { key: 'includeDetails', label: 'Entire product details' },
  { key: 'includeImages', label: 'All images' },
  { key: 'includeCategories', label: 'Categories' },
  { key: 'includeSupplier', label: 'Supplier details' },
  { key: 'includeBrand', label: 'Brand' },
  { key: 'includeCost', label: 'Product cost' },
  { key: 'includeVariants', label: 'Variants' },
  { key: 'includeSku', label: 'SKU' },
];

export default function SendPriceModal({
  title,
  items,
  count,
  rule,
  onRuleChange,
  copyOptions,
  onCopyOptionsChange,
  fromStore,
  toStore,
  onFromStoreChange,
  lockFromStore = false,
  showSkuField = false,
  alreadyOnTarget = 0,
  progressText = '',
  sending,
  onCancel,
  onConfirm,
}) {
  const first = items[0];
  const total = count || items.length;
  const previewItems = items.slice(0, 4);
  const options = copyOptions || DEFAULT_COPY_OPTIONS;
  const sourceStore = fromStore || first?.fromStore;
  const targetStore = toStore || first?.toStore || (sourceStore ? otherStoreId(sourceStore) : '');
  const canSend = (rule.mode === 'keep' || (rule.value !== '' && Number(rule.value) >= 0))
    && (!showSkuField || String(options.targetSku || first?.sku || '').trim());

  function setField(patch) {
    onRuleChange({ ...rule, ...patch });
  }

  function setCopy(patch) {
    onCopyOptionsChange({ ...options, ...patch });
  }

  function chooseFromStore(storeId) {
    if (lockFromStore || !onFromStoreChange) return;
    onFromStoreChange(storeId);
  }

  return (
    <div className="send-overlay" onClick={() => { if (!sending) onCancel(); }}>
      <div className="send-card send-card-wide" role="dialog" aria-modal="true" aria-labelledby="send-title" onClick={(event) => event.stopPropagation()}>
        <p className="send-kicker">Copy product</p>
        <h2 id="send-title">{title}</h2>

        <div className="send-stores">
          <div>
            <span>From store</span>
            <div className="tabs filter-chips">
              {['store1920', 'hamody'].map((storeId) => (
                <button
                  key={storeId}
                  type="button"
                  className={sourceStore === storeId ? 'active' : ''}
                  disabled={lockFromStore && sourceStore !== storeId}
                  onClick={() => chooseFromStore(storeId)}
                >
                  {STORE_NAMES[storeId]}
                </button>
              ))}
            </div>
          </div>
          <div>
            <span>To store</span>
            <div className="tabs filter-chips">
              {['store1920', 'hamody'].map((storeId) => (
                <button
                  key={storeId}
                  type="button"
                  className={targetStore === storeId ? 'active' : ''}
                  disabled
                >
                  {STORE_NAMES[storeId]}
                </button>
              ))}
            </div>
          </div>
        </div>

        {sourceStore && targetStore ? (
          <div className="send-route">
            <span className={`pill ${sourceStore}`}>{STORE_NAMES[sourceStore]}</span>
            <span className="send-arrow">to</span>
            <span className={`pill ${targetStore}`}>{STORE_NAMES[targetStore]}</span>
          </div>
        ) : null}

        <p className="send-note">
          {total === 1
            ? `${first?.name || first?.sku} will be copied with the options below.`
            : `${total} products will be copied. Products already on the other store are skipped.`}
          {alreadyOnTarget ? ` ${alreadyOnTarget} already exist on ${STORE_NAMES[targetStore]}.` : ''}
        </p>

        {showSkuField ? (
          <label className="send-sku">
            SKU for {STORE_NAMES[targetStore] || 'the other store'}
            <input
              value={options.targetSku}
              onChange={(event) => setCopy({ targetSku: event.target.value, includeSku: true })}
              placeholder="SKU"
            />
          </label>
        ) : null}

        <div className="send-options">
          {COPY_TOGGLES.map((option) => (
            <label key={option.key} className="bulk-check">
              <input
                type="checkbox"
                checked={Boolean(options[option.key])}
                onChange={(event) => setCopy({ [option.key]: event.target.checked })}
              />
              {option.label}
            </label>
          ))}
        </div>
        <p className="send-note">
          All images copies the gallery, extra photos, A+ images, and variant photos.
          Supplier details copies the supplier record to the other store.
          Brand copies the brand name, brand page, and brand images.
          Product cost copies the cost price. Variants copies every variant.
          Categories also copies category images when the other store is missing them.
        </p>

        <div className="price-rule">
          <div className="tabs filter-chips">
            <button type="button" className={rule.mode === 'keep' ? 'active' : ''} onClick={() => setField({ mode: 'keep' })}>Keep price</button>
            <button type="button" className={rule.mode === 'increase' ? 'active' : ''} onClick={() => setField({ mode: 'increase' })}>Increase</button>
            <button type="button" className={rule.mode === 'decrease' ? 'active' : ''} onClick={() => setField({ mode: 'decrease' })}>Decrease</button>
          </div>
          {rule.mode !== 'keep' ? (
            <div className="price-rule-row">
              <div className="tabs filter-chips">
                <button type="button" className={rule.unit === 'percent' ? 'active' : ''} onClick={() => setField({ unit: 'percent' })}>By %</button>
                <button type="button" className={rule.unit === 'amount' ? 'active' : ''} onClick={() => setField({ unit: 'amount' })}>By AED</button>
              </div>
              <input
                type="number"
                min="0"
                step="0.01"
                value={rule.value}
                onChange={(event) => setField({ value: event.target.value })}
                placeholder={rule.unit === 'percent' ? 'Percent' : 'Amount'}
              />
            </div>
          ) : null}
        </div>

        <div className="bulk-samples">
          {previewItems.map((item) => {
            let nextPrice = item.price;
            try {
              nextPrice = applySalePrice(item.price, rule);
            } catch {
              nextPrice = item.price;
            }
            return (
              <div key={`${item.fromStore}-${item.sku}`}>
                <span>{options.includeSku === false && showSkuField ? (options.targetSku || item.sku) : item.sku}</span>
                <span>
                  {money(item.price)} → {money(nextPrice)}
                  {item.imageCount != null ? ` · ${item.imageCount} images` : ''}
                  {item.supplierName ? ` · ${item.supplierName}` : ''}
                  {item.brand ? ` · ${item.brand}` : ''}
                  {item.costPrice ? ` · cost ${money(item.costPrice)}` : ''}
                  {item.variantCount ? ` · ${item.variantCount} variants` : ''}
                </span>
              </div>
            );
          })}
        </div>
        <p className="send-note">{priceRuleLabel(rule)}</p>
        {progressText ? <p className="send-note">{progressText}</p> : null}
        <div className="send-actions">
          <button className="btn ghost" type="button" disabled={sending} onClick={onCancel}>Cancel</button>
          <button className="btn send" type="button" disabled={sending || !canSend || total < 1} onClick={onConfirm}>
            {sending ? (progressText || 'Sending…') : total === 1 ? 'Send product' : `Send ${total} products`}
          </button>
        </div>
      </div>
    </div>
  );
}
