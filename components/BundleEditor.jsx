'use client';

import { useEffect, useState } from 'react';
import DropDown from '@/components/DropDown';
import { money } from '@/lib/format';

const TAGS = [
  { value: '', label: 'No badge' },
  { value: 'MOST_POPULAR', label: 'Most popular' },
  { value: 'BEST_VALUE', label: 'Best value' },
];
const META = new Set(['image', 'imageSlot', 'bundleQty', 'optionLabel', 'tag', 'bundleTitle']);
const PACK_LABEL = /^(buy\s*)?\d+$|^(bundle(\s+of)?|qty)\s*\d+$/i;
const DISCOUNTS = [0, 5, 10, 15, 20];

function num(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : 0;
}

function round(value) {
  return Math.round(num(value) * 100) / 100;
}

export function isPack(variant) {
  const qty = variant?.options?.bundleQty;
  return qty != null && qty !== '';
}

function labelFor(qty) {
  return Number(qty) === 1 ? 'Buy 1' : `Bundle of ${qty}`;
}

export function selectionOf(options = {}) {
  return Object.entries(options || {}).filter(([key, raw]) => {
    const value = String(raw ?? '').trim();
    if (!value || META.has(key)) return false;
    return !(key === 'title' && (PACK_LABEL.test(value) || value === String(options.bundleTitle ?? '').trim()));
  }).map(([, value]) => String(value).trim()).join(' · ');
}

function packLabel(variant) {
  const options = variant?.options || {};
  const title = String(options.title || '').trim();
  return options.bundleTitle ?? (PACK_LABEL.test(title) ? title : variant?.title || '');
}

function relabel(text, from, to) {
  const value = String(text || '').trim();
  if (!value) return labelFor(to);
  if (!PACK_LABEL.test(value)) return value;
  if (/^bundle/i.test(value) && Number(to) === 1) return 'Buy 1';
  return value.replace(/\d+/, String(to));
}

function sameItem(a, b) {
  return (a.sku && a.sku === b.sku) || (a.id && a.id === b.id);
}

function Quantity({ value, onChange, label }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  return (
    <div className="pack-qty">
      <button type="button" aria-label="Decrease pack quantity" disabled={num(value) <= 1} onClick={() => onChange(Math.max(1, num(value) - 1))}>−</button>
      <input
        type="number"
        min="1"
        aria-label={label}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
          const next = Math.floor(num(event.target.value));
          if (next >= 1) onChange(next);
        }}
        onBlur={() => setDraft(String(value))}
      />
      <button type="button" aria-label="Increase pack quantity" onClick={() => onChange(Math.max(1, Math.floor(num(value))) + 1)}>+</button>
    </div>
  );
}

export default function BundleEditor({ form, setForm, storeId, storeName, productId, onError }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [iconFor, setIconFor] = useState('');
  const update = (changes) => setForm((current) => ({ ...current, ...changes }));

  const variantPacks = form.variants.map((variant, index) => ({ variant, index })).filter(({ variant }) => isPack(variant));
  const plainVariants = form.variants.length && !variantPacks.length;
  const packs = variantPacks.length
    ? variantPacks.map(({ variant, index }) => ({
      key: `v${index}`,
      index,
      qty: variant.options.bundleQty,
      label: packLabel(variant),
      price: variant.price,
      AED: variant.AED,
      tag: variant.options.tag || '',
      option: selectionOf(variant.options),
      image: variant.options.image || '',
      slot: String(variant.options.imageSlot || ''),
    }))
    : form.bulkPricing.map((pack, index) => ({
      key: `b${index}`,
      index: -1 - index,
      qty: pack.qty,
      label: pack.label || '',
      price: pack.price,
      AED: pack.AED,
      tag: pack.tag || '',
      option: '',
    }));

  const singlePrice = num(form.price);
  const singleRegular = num(form.compareAt) || singlePrice;
  const full = form.fbtProducts.length >= 10;
  const sellAsBundle = storeId === 'store1920';
  const bundleMode = sellAsBundle && form.fbtSyncMainPrice;

  useEffect(() => {
    const q = query.trim();
    if (!form.enableFBT || q.length < 2) {
      setResults([]);
      setSearching(false);
      return undefined;
    }
    const controller = new AbortController();
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/product/search?store=${storeId}&q=${encodeURIComponent(q)}&exclude=${productId || ''}`, { signal: controller.signal });
        const payload = await response.json().catch(() => ({}));
        setResults(response.ok ? payload.products || [] : []);
      } catch (error) {
        if (error.name !== 'AbortError') setResults([]);
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, storeId, productId, form.enableFBT]);

  function changePack(pack, changes) {
    setForm((current) => {
      const label = changes.label ?? (changes.qty ? relabel(pack.label, pack.qty, changes.qty) : undefined);
      if (pack.index < 0) {
        return {
          ...current,
          bulkPricing: current.bulkPricing.map((row, i) => (-1 - i === pack.index ? { ...row, ...changes, ...(label != null ? { label } : {}) } : row)),
        };
      }
      const variants = current.variants.map((variant, i) => {
        if (i !== pack.index) return variant;
        const options = { ...variant.options };
        const next = { ...variant, options };
        if (changes.qty) options.bundleQty = changes.qty;
        if (label != null) {
          const oldTitle = String(options.title ?? '');
          const oldLabel = String(options.bundleTitle ?? '');
          if (options.title != null && (PACK_LABEL.test(oldTitle.trim()) || oldTitle.trim() === oldLabel.trim())) options.title = label;
          options.bundleTitle = label;
          next.title = label;
        }
        if (changes.price != null) next.price = changes.price;
        if (changes.AED != null) next.AED = changes.AED;
        if (changes.tag != null) {
          if (changes.tag) options.tag = changes.tag;
          else delete options.tag;
        }
        if (changes.slot != null) {
          const image = current.images[Number(changes.slot) - 1];
          if (image) {
            options.imageSlot = changes.slot;
            options.image = image;
          } else {
            delete options.imageSlot;
            delete options.image;
          }
        }
        return next;
      });
      return { ...current, variants };
    });
  }

  function makePack(current, qty, discount, sample) {
    const base = sample?.options || {};
    const matrix = Boolean(selectionOf(base));
    const unit = matrix ? current.variants.find((variant) => isPack(variant) && Number(variant.options.bundleQty) === 1 && selectionOf(variant.options) === selectionOf(base)) : null;
    const unitPrice = num(unit?.price) || num(current.price);
    const unitRegular = num(unit?.AED) || num(current.compareAt) || unitPrice;
    const label = labelFor(qty);
    const options = matrix ? { ...base } : {};
    options.bundleQty = qty;
    options.bundleTitle = label;
    if (!matrix || (base.title != null && (PACK_LABEL.test(String(base.title)) || base.title === base.bundleTitle))) options.title = label;
    if (!matrix && base.image) {
      options.image = base.image;
      if (base.imageSlot) options.imageSlot = base.imageSlot;
    } else if (!matrix && !sample && current.images[0]) {
      options.image = current.images[0];
      options.imageSlot = '1';
    }
    const used = new Set(current.variants.map((variant) => variant.options?.tag).filter(Boolean));
    delete options.tag;
    if (qty === 2 && !used.has('MOST_POPULAR')) options.tag = 'MOST_POPULAR';
    if (qty >= 3 && !used.has('BEST_VALUE')) options.tag = 'BEST_VALUE';
    return {
      sku: matrix ? sample.sku : (sample?.sku || String(current.loadedSku || '').trim()),
      title: label,
      price: unitPrice ? round(unitPrice * qty * (1 - discount / 100)) : '',
      AED: unitRegular ? round(unitRegular * qty) : '',
      stock: sample?.stock ?? (num(current.stockQuantity)),
      barcode: '',
      options,
    };
  }

  function addPack() {
    setForm((current) => {
      const existing = current.variants.filter(isPack);
      if (!existing.length) {
        if (current.variants.length || current.bulkPricing.length) {
          const qty = Math.max(1, ...current.bulkPricing.map((pack) => num(pack.qty))) + 1;
          const pack = makePack(current, qty, 10);
          if (!current.variants.length) {
            const promoted = current.bulkPricing.map((row) => ({
              sku: String(current.sku || '').trim(),
              title: row.label || labelFor(row.qty),
              price: row.price,
              AED: row.AED,
              stock: num(current.stockQuantity),
              options: {
                bundleQty: num(row.qty) || 1,
                title: row.label || labelFor(row.qty),
                bundleTitle: row.label || labelFor(row.qty),
                ...(row.tag ? { tag: row.tag } : {}),
              },
            }));
            return { ...current, bulkPricing: [], variants: [...promoted, pack] };
          }
          return { ...current, bulkPricing: [...current.bulkPricing, { qty, price: pack.price, AED: pack.AED, label: pack.title, tag: pack.options.tag || '' }] };
        }
        const one = makePack(current, 1, 0);
        const two = makePack({ ...current, variants: [one] }, 2, 10, one);
        const three = makePack({ ...current, variants: [one, two] }, 3, 15, one);
        return { ...current, variants: [one, two, three] };
      }
      const qty = Math.max(...existing.map((variant) => num(variant.options.bundleQty))) + 1;
      const groups = new Map();
      for (const variant of existing) {
        const key = selectionOf(variant.options);
        if (!groups.has(key)) groups.set(key, variant);
      }
      const discount = Math.min(30, Math.max(5, (qty - 1) * 5 + 5));
      const added = [...groups.values()].map((sample) => makePack(current, qty, discount, sample));
      return { ...current, variants: [...current.variants, ...added] };
    });
  }

  function removePack(pack) {
    setForm((current) => {
      if (pack.index < 0) return { ...current, bulkPricing: current.bulkPricing.filter((_, i) => -1 - i !== pack.index) };
      const variants = current.variants.filter((_, i) => i !== pack.index);
      const remaining = variants.filter(isPack);
      if (!remaining.length) return { ...current, variants, bulkPricing: [] };
      if (remaining.length === 1 && variants.length === 1 && num(remaining[0].options.bundleQty) === 1 && !selectionOf(remaining[0].options)) {
        return { ...current, variants: [], bulkPricing: [] };
      }
      return { ...current, variants };
    });
  }

  function clearPacks() {
    update({ variants: form.variants.filter((variant) => !isPack(variant)), bulkPricing: [] });
  }

  const choices = results.filter((item) => !form.fbtProducts.some((row) => sameItem(row, item)));
  const separate = singlePrice + form.fbtProducts.reduce((sum, item) => sum + num(item.price), 0);
  const together = form.fbtPricingMode === 'fixed' && num(form.fbtBundlePrice) > 0
    ? num(form.fbtBundlePrice)
    : form.fbtPricingMode === 'percent' && num(form.fbtBundleDiscount) > 0
      ? separate * (1 - Math.min(100, num(form.fbtBundleDiscount)) / 100)
      : separate;

  function setProducts(change) {
    setForm((current) => ({ ...current, fbtProducts: change(current.fbtProducts) }));
  }

  async function uploadIcon(item, file) {
    if (!file) return;
    setIconFor(item.id || item.sku);
    try {
      const body = new FormData();
      body.append('storeId', storeId);
      body.append('file', file);
      const response = await fetch('/api/upload', { method: 'POST', body });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.url) throw new Error(payload.error || 'Could not upload icon');
      setProducts((rows) => rows.map((row) => (sameItem(row, item) ? { ...row, addonIcon: payload.displayUrl || payload.url } : row)));
    } catch (error) {
      onError?.(error.message || 'Could not upload icon');
    } finally {
      setIconFor('');
    }
  }

  const duplicate = (pack) => packs.some((other) => other !== pack && num(other.qty) === num(pack.qty) && other.option === pack.option);

  return (
    <div className="edit-section">
      <div className="pe-card">
        <div className="pe-card-head">
          <div>
            <h3>Multi-buy packs</h3>
            <p>Let customers pick how many pieces to buy, each at its own pack price.</p>
          </div>
          {packs.length ? (
            <div className="pe-inline">
              {packs.every((pack) => !pack.option) ? <button type="button" className="pe-link danger" onClick={clearPacks}>Remove all</button> : null}
              <button type="button" className="btn ghost tiny" onClick={addPack}>+ Add pack</button>
            </div>
          ) : null}
        </div>
        {!packs.length ? (
          <div className="pe-empty">
            <p>{plainVariants
              ? 'This product has colour or size variants. You can still add pack price tiers.'
              : singlePrice ? `Start with Buy 1, Bundle of 2 and Bundle of 3 based on your ${money(singlePrice)} price.` : 'Enter a sale price first so pack prices can be filled in for you.'}</p>
            <button type="button" className="btn ghost" onClick={addPack}>{plainVariants ? '+ Add a pack tier' : '+ Set up packs'}</button>
          </div>
        ) : (
          <div className="pack-list">
            {packs.map((pack) => {
              const qty = Math.max(1, num(pack.qty));
              const first = packs.find((other) => num(other.qty) === 1 && other.option === pack.option);
              const unit = num(first?.price) || singlePrice;
              const price = num(pack.price);
              const saving = unit > 0 && price > 0 ? Math.round((1 - price / (unit * qty)) * 100) : 0;
              const tags = !pack.tag || TAGS.some((tag) => tag.value === pack.tag) ? TAGS : [...TAGS, { value: pack.tag, label: pack.tag }];
              const thumb = pack.slot ? form.imageUrls[Number(pack.slot) - 1] : '';
              return (
                <div className={`pack-card${duplicate(pack) || !(price > 0) ? ' invalid' : ''}`} key={pack.key}>
                  <div className="pack-top">
                    {thumb ? <img className="pack-thumb" src={thumb} alt="" /> : null}
                    <Quantity label="Pack quantity" value={pack.qty} onChange={(next) => changePack(pack, { qty: next })} />
                    <input className="pack-title" aria-label="Pack label" placeholder={labelFor(qty)} value={pack.label} onChange={(event) => changePack(pack, { label: event.target.value })} />
                    {pack.option ? <span className="pe-tag">{pack.option}</span> : null}
                    <button type="button" className="pe-icon danger" aria-label={`Remove ${pack.label || labelFor(qty)}`} title="Remove pack" onClick={() => removePack(pack)}>×</button>
                  </div>
                  <div className={`pack-fields${pack.index >= 0 && form.images.length ? ' with-image' : ''}`}>
                    <label>Pack price
                      <input type="number" min="0" step="any" value={pack.price} onChange={(event) => changePack(pack, { price: event.target.value })} />
                    </label>
                    <label>Regular price
                      <input type="number" min="0" step="any" value={pack.AED} onChange={(event) => changePack(pack, { AED: event.target.value })} />
                    </label>
                    <label>Badge
                      <DropDown ariaLabel="Badge" value={pack.tag} onChange={(tag) => changePack(pack, { tag: tag || '' })} options={tags} />
                    </label>
                    {pack.index >= 0 && form.images.length ? (
                      <label>Image
                        <DropDown
                          ariaLabel="Pack image"
                          value={pack.slot}
                          onChange={(slot) => changePack(pack, { slot: slot || '' })}
                          options={[{ value: '', label: pack.image && !pack.slot ? 'Custom' : 'Default' }, ...form.images.map((_, i) => ({ value: String(i + 1), label: i === 0 ? 'Image 1 (main)' : `Image ${i + 1}` }))]}
                        />
                      </label>
                    ) : null}
                  </div>
                  <div className="pack-foot">
                    <span><b>{money(price / qty)}</b> per piece</span>
                    {qty > 1 && saving > 0 ? <span className="pe-good">Saves {saving}%</span> : null}
                    {duplicate(pack) ? <span className="pe-bad">Another pack has the same quantity</span> : null}
                    {!(price > 0) ? <span className="pe-bad">Enter a pack price</span> : null}
                    {qty > 1 && unit > 0 ? (
                      <span className="pack-quick" aria-label="Quick discount">
                        {DISCOUNTS.map((off) => (
                          <button
                            key={off}
                            type="button"
                            className={Math.abs(price - unit * qty * (1 - off / 100)) < 0.01 ? 'active' : ''}
                            onClick={() => changePack(pack, { price: round(unit * qty * (1 - off / 100)) })}
                          >{off ? `−${off}%` : 'Full'}</button>
                        ))}
                      </span>
                    ) : null}
                    {singleRegular > 0 && !pack.option && Math.abs(num(pack.AED) - singleRegular * qty) >= 0.01 ? (
                      <button type="button" className="pe-link" onClick={() => changePack(pack, { AED: round(singleRegular * qty) })}>Regular × {qty}</button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="pe-card">
        <div className="pe-card-head">
          <div>
            <h3>{sellAsBundle ? 'Bought together' : 'Frequently bought together'}</h3>
            <p>{bundleMode ? 'This product is always sold together with the items below.' : 'Suggest other products to buy along with this one.'}</p>
          </div>
          <label className="pe-switch">
            <input type="checkbox" role="switch" aria-label="Enable bought together" checked={form.enableFBT} onChange={(event) => update({ enableFBT: event.target.checked })} />
            <i aria-hidden="true" />
            <span>{form.enableFBT ? 'On' : 'Off'}</span>
          </label>
        </div>
        {form.enableFBT ? (
          <div className="fbt">
            {sellAsBundle ? (
              <div className="pe-choices">
                {[[false, 'Optional extras', 'Customers choose whether to add these items.'], [true, 'Sell as one bundle', 'Every item is added to the cart with this product.']].map(([value, title, hint]) => (
                  <button key={title} type="button" className={form.fbtSyncMainPrice === value ? 'active' : ''} aria-pressed={form.fbtSyncMainPrice === value} onClick={() => update({ fbtSyncMainPrice: value })}>
                    <b>{title}</b><small>{hint}</small>
                  </button>
                ))}
              </div>
            ) : null}

            <div className="pe-subhead">
              <b>{bundleMode ? 'Products in this bundle' : 'Selected products'}</b>
              <span className="pe-tag">{form.fbtProducts.length} / 10</span>
            </div>
            {form.fbtProducts.length ? (
              <div className="fbt-list">
                {form.fbtProducts.map((item, index) => (
                  <div key={item.id || item.sku} className="fbt-item">
                    {item.image ? <img src={item.image} alt="" loading="lazy" /> : <span className="fbt-thumb" />}
                    <div className="fbt-text">
                      <b title={item.name}>{item.name}</b>
                      <small>{item.sku || 'No SKU'} · {money(item.price)}</small>
                    </div>
                    {bundleMode || item.addonIcon ? (
                      <div className="pe-inline">
                        {item.addonIcon ? <img className="fbt-icon" src={item.addonIcon} alt="" /> : null}
                        <label className="pe-file">
                          {iconFor === (item.id || item.sku) ? 'Uploading…' : item.addonIcon ? 'Change icon' : 'Add icon'}
                          <input type="file" accept="image/*" hidden disabled={Boolean(iconFor)} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; uploadIcon(item, file); }} />
                        </label>
                        {item.addonIcon ? <button type="button" className="pe-link" onClick={() => setProducts((rows) => rows.map((row) => (sameItem(row, item) ? { ...row, addonIcon: '' } : row)))}>Clear</button> : null}
                      </div>
                    ) : null}
                    <button type="button" className="pe-icon" aria-label="Move up" disabled={index === 0} onClick={() => setProducts((rows) => { const next = [...rows]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; return next; })}>↑</button>
                    <button type="button" className="pe-icon" aria-label="Move down" disabled={index === form.fbtProducts.length - 1} onClick={() => setProducts((rows) => { const next = [...rows]; [next[index + 1], next[index]] = [next[index], next[index + 1]]; return next; })}>↓</button>
                    <button type="button" className="pe-icon danger" aria-label={`Remove ${item.name}`} title="Remove" onClick={() => setProducts((rows) => rows.filter((row) => row !== item && !sameItem(row, item)))}>×</button>
                  </div>
                ))}
              </div>
            ) : <p className="pe-warn">Add at least one product below, or turn this off before saving.</p>}
            {bundleMode && form.fbtProducts.length ? <p className="pe-hint">An icon replaces that product’s price on the product page.</p> : null}

            {!full ? (
              <div className="fbt-search">
                <input type="search" aria-label="Search products to add" placeholder={`Search ${storeName} by name, SKU or brand to add a product`} value={query} onChange={(event) => setQuery(event.target.value)} />
                {query.trim().length >= 2 ? (
                  <div className="fbt-results">
                    {searching ? <p>Searching…</p> : null}
                    {!searching && !choices.length ? <p>{results.length ? 'These products are already added.' : 'No matching products.'}</p> : null}
                    {!searching ? choices.map((item) => (
                      <button key={item.id} type="button" className="fbt-result" onClick={() => { setProducts((rows) => [...rows, { ...item, addonIcon: '' }]); }}>
                        {item.image ? <img src={item.image} alt="" loading="lazy" /> : <span className="fbt-thumb" />}
                        <span className="fbt-text"><b>{item.name}</b><small>{item.sku || 'No SKU'} · {money(item.price)}</small></span>
                        <span className="fbt-add">+ Add</span>
                      </button>
                    )) : null}
                  </div>
                ) : null}
                <p className="pe-hint">Saving both stores links the same SKU on the other store.{bundleMode ? ' Hamody shows these items as optional extras.' : ''}</p>
              </div>
            ) : null}

            {form.fbtProducts.length ? (
              <div className="fbt-pricing">
                <div className="pe-segment" role="group" aria-label="Discount type">
                  {[['none', 'No discount'], ['percent', 'Percentage off'], ['fixed', 'Fixed total']].map(([id, label]) => (
                    <button key={id} type="button" className={form.fbtPricingMode === id ? 'active' : ''} onClick={() => update({
                      fbtPricingMode: id,
                      fbtBundlePrice: id === 'fixed' ? form.fbtBundlePrice : '',
                      fbtBundleDiscount: id === 'percent' ? form.fbtBundleDiscount : '',
                    })}>{label}</button>
                  ))}
                </div>
                {form.fbtPricingMode === 'percent' ? <label className="fbt-amount">Discount %<input type="number" min="0" max="100" step="any" value={form.fbtBundleDiscount} onChange={(event) => update({ fbtBundleDiscount: event.target.value })} /></label> : null}
                {form.fbtPricingMode === 'fixed' ? <label className="fbt-amount">Total price<input type="number" min="0" step="any" value={form.fbtBundlePrice} onChange={(event) => update({ fbtBundlePrice: event.target.value })} /></label> : null}
                <div className="fbt-total">
                  <span>{form.fbtProducts.length + 1} products separately <s>{money(separate)}</s></span>
                  <b>Together {money(together)}</b>
                  {together < separate ? <span className="pe-good">Saves {money(separate - together)}</span> : null}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
