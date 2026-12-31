const FIELDS = [
  { english: 'name', arabic: 'nameAr', kind: 'name' },
  { english: 'brand', arabic: 'brandAr', kind: 'brand' },
  { english: 'shortDescription', arabic: 'shortDescriptionAr', kind: 'description', html: true },
  { english: 'shortDescription2', arabic: 'shortDescription2Ar', kind: 'description', html: true },
  { english: 'aboutThisItemTitle', arabic: 'aboutThisItemTitleAr', kind: 'title' },
  { english: 'description', arabic: 'descriptionAr', kind: 'description', html: true },
  { english: 'descriptionTabTitle', arabic: 'descriptionTabTitleAr', kind: 'title' },
  { english: 'specificationTabTitle', arabic: 'specificationTabTitleAr', kind: 'title' },
  { english: 'specTableTitle', arabic: 'specTableTitleAr', kind: 'title' },
  { english: 'specTableRows', arabic: 'specTableRowsAr', kind: 'specs', rows: true },
  { english: 'specTableColumns', arabic: 'specTableColumnsAr', kind: 'title', columns: true },
  { english: 'seoH1', arabic: 'seoH1Ar', kind: 'name' },
  { english: 'aPlusDesktop', arabic: 'aPlusDesktopAr', kind: 'description', html: true },
  { english: 'aPlusMobile', arabic: 'aPlusMobileAr', kind: 'description', html: true },
];

export function arabicPrice(amount) {
  const numeric = Number(amount);
  if (!Number.isFinite(numeric) || numeric <= 0) return '';
  return new Intl.NumberFormat('ar-AE', { style: 'currency', currency: 'AED' }).format(numeric);
}

export function plainArabicText(value) {
  return String(value || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<\/t[hd]>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\n\s*\n+/g, '\n\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

function textOf(value) {
  return String(value ?? '').trim();
}

function visibleText(value) {
  return plainArabicText(value).replace(/\s+/g, ' ').trim();
}

export function specRowsText(rows) {
  if (typeof rows === 'string') return rows.replace(/\r\n?/g, '\n').trim();
  if (!Array.isArray(rows)) return '';
  return rows.map((row) => {
    if (Array.isArray(row)) return `${textOf(row[0])} | ${textOf(row[1])}`;
    if (row && typeof row === 'object') return `${textOf(row.property || row.name)} | ${textOf(row.value)}`;
    return `${textOf(row)} | `;
  }).filter((line) => line !== ' | ').join('\n');
}

export function specRowsFromText(text) {
  return String(text || '').split('\n').map((line) => {
    const [left, ...rest] = line.split('|');
    return [textOf(left), rest.join('|').trim()];
  }).filter((row) => row[0] || row[1]);
}

function columnsText(value) {
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join('\n');
  return textOf(value);
}

function filledArabic(source, field) {
  if (field.rows) return Boolean(specRowsText(source[field.arabic] || source.specTableRowsArText));
  if (field.columns) return Boolean(columnsText(source[field.arabic]));
  if (field.html) return Boolean(visibleText(source[field.arabic] || source[`${field.arabic}Html`]));
  return Boolean(textOf(source[field.arabic]));
}

function englishOf(source, field) {
  if (field.rows) return specRowsText(source[field.english] || source.specTableRowsText);
  if (field.columns) return columnsText(source[field.english]);
  if (field.english === 'seoH1') return textOf(source.seoH1) || textOf(source.name);
  if (field.html) return textOf(source[`${field.english}Html`]) || textOf(source[field.english]);
  return textOf(source[field.english]);
}

function editedField(form, key) {
  const shown = form[key];
  const plain = form[`${key}Plain`];
  const html = form[`${key}Html`];
  if (shown != null && plain != null && shown !== plain) return shown;
  return html || shown || '';
}

export function formArabicSource(form = {}) {
  return {
    name: form.name,
    nameAr: form.nameAr,
    brand: form.brand,
    brandAr: form.brandAr,
    shortDescription: editedField(form, 'shortDescription'),
    shortDescriptionAr: editedField(form, 'shortDescriptionAr'),
    shortDescription2: editedField(form, 'shortDescription2'),
    shortDescription2Ar: editedField(form, 'shortDescription2Ar'),
    aboutThisItemTitle: form.aboutThisItemTitle,
    aboutThisItemTitleAr: form.aboutThisItemTitleAr,
    description: editedField(form, 'description'),
    descriptionAr: editedField(form, 'descriptionAr'),
    descriptionTabTitle: form.descriptionTabTitle,
    descriptionTabTitleAr: form.descriptionTabTitleAr,
    specificationTabTitle: form.specificationTabTitle,
    specificationTabTitleAr: form.specificationTabTitleAr,
    specTableTitle: form.specTableTitle,
    specTableTitleAr: form.specTableTitleAr,
    specTableRows: form.specTableRowsText,
    specTableRowsAr: form.specTableRowsArText,
    aPlusDesktop: form.aPlusDesktop,
    aPlusDesktopAr: form.aPlusDesktopAr,
    aPlusMobile: form.aPlusMobile,
    aPlusMobileAr: form.aPlusMobileAr,
    seoH1: form.seoH1 || form.name,
    seoH1Ar: form.seoH1Ar,
    price: form.price,
    compareAt: form.compareAt,
    priceAr: form.priceAr,
    AEDAr: form.AEDAr,
  };
}

export function collectArabicFields(source = {}, { onlyMissing = true } = {}) {
  const fields = {};
  for (const field of FIELDS) {
    const english = englishOf(source, field);
    if (!english) continue;
    if (onlyMissing && filledArabic(source, field)) continue;
    fields[field.arabic] = { text: english, kind: field.kind };
  }
  return fields;
}

export function priceArabicPatch(source = {}, { onlyMissing = true } = {}) {
  const patch = {};
  const priceAr = arabicPrice(source.price);
  const compareAr = arabicPrice(source.compareAt);
  if (priceAr && (!onlyMissing || !textOf(source.priceAr))) patch.priceAr = priceAr;
  if (compareAr && (!onlyMissing || !textOf(source.AEDAr))) patch.AEDAr = compareAr;
  return patch;
}

export function translateBatches(fields = {}) {
  const batches = [];
  let current = {};
  let count = 0;
  let weight = 0;
  for (const [key, field] of Object.entries(fields)) {
    const size = String(field?.text || '').length;
    if (count && (count >= 6 || weight + size > 14000)) {
      batches.push(current);
      current = {};
      count = 0;
      weight = 0;
    }
    current[key] = field;
    count += 1;
    weight += size;
  }
  if (count) batches.push(current);
  return batches;
}

function fieldByArabic(key) {
  return FIELDS.find((field) => field.arabic === key);
}

export function formPatchFromTranslations(translations = {}, source = {}, options = {}) {
  const patch = { ...priceArabicPatch(source, options) };
  for (const [key, value] of Object.entries(translations)) {
    const field = fieldByArabic(key);
    if (!field || !textOf(value)) continue;
    if (field.html) {
      const plain = plainArabicText(value);
      patch[field.arabic] = plain;
      patch[`${field.arabic}Plain`] = plain;
      patch[`${field.arabic}Html`] = value;
    } else if (field.rows) {
      patch.specTableRowsArText = specRowsText(specRowsFromText(value));
    } else {
      patch[field.arabic] = value;
    }
  }
  return patch;
}

export function detailPatchFromTranslations(translations = {}, source = {}, options = {}) {
  const patch = { ...priceArabicPatch(source, options) };
  for (const [key, value] of Object.entries(translations)) {
    const field = fieldByArabic(key);
    if (!field || !textOf(value)) continue;
    if (field.rows) patch.specTableRowsAr = specRowsFromText(value);
    else if (field.columns) patch.specTableColumnsAr = String(value).split('\n').map(textOf).filter(Boolean);
    else patch[field.arabic] = value;
  }
  return patch;
}
