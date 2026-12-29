import { getAiSettings } from '@/lib/env';

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_IMAGES = 12;
const MAX_TOTAL_BYTES = 12 * 1024 * 1024;
const VIDEO = /\.(mp4|webm|mov|m4v|avi)(\?|#|$)/i;

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function uniqueList(value, max = 10) {
  const list = Array.isArray(value) ? value : [];
  return Array.from(new Set(list.map((item) => String(item || '').trim()).filter(Boolean))).slice(0, max);
}

function specRows(rows, columnCount = 2) {
  if (!Array.isArray(rows)) return [];
  return rows
    .map((row) => {
      if (!Array.isArray(row)) return null;
      return Array.from({ length: columnCount }, (_, index) => String(row[index] || '').trim());
    })
    .filter((row) => row && row.some(Boolean))
    .slice(0, 12);
}

function specTableHtml(columns, rows, title) {
  const safeRows = specRows(rows, 2);
  if (!safeRows.length) return '';
  const safeColumns = Array.isArray(columns) && columns.length >= 2
    ? columns.slice(0, 2).map((col) => String(col || '').trim() || 'Value')
    : ['Property', 'Value'];
  const header = safeColumns.map((col) => `<th>${escapeHtml(col)}</th>`).join('');
  const body = safeRows.map((row) => {
    const [first, ...rest] = row;
    return `<tr><th scope="row">${escapeHtml(first)}</th>${rest.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`;
  }).join('');
  return `<h2>${escapeHtml(title || 'Product information')}</h2><table><thead><tr>${header}</tr></thead><tbody>${body}</tbody></table>`;
}

function richDescription({ overview = '', details = '', features = [], tableHtml = '' }) {
  const parts = [];
  if (String(overview || '').trim()) parts.push(`<p>${escapeHtml(String(overview).trim())}</p>`);
  if (String(details || '').trim()) parts.push(`<p>${escapeHtml(String(details).trim())}</p>`);
  const safeFeatures = uniqueList(features, 8);
  if (safeFeatures.length) {
    parts.push(`<h3>Key features</h3><ul>${safeFeatures.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`);
  }
  if (tableHtml) parts.push(tableHtml);
  return parts.join('');
}

function parseJson(raw) {
  const text = String(raw || '').trim().replace(/```json|```/g, '').trim();
  if (!text) throw new Error('AI returned an empty response');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('AI did not return product details');
  return JSON.parse(text.slice(start, end + 1));
}

function autofillPrompt(categoryNames, additionalContext, includeArabic, imageCount = 1) {
  const categoryHint = categoryNames.length
    ? `Pick 1-3 best matching categories ONLY from this store list: ${categoryNames.join(', ')}`
    : 'Suggest 1-3 practical ecommerce category names for this product.';
  const arabicSchema = includeArabic
    ? `,
  "nameAr": string,
  "brandAr": string,
  "shortDescriptionAr": string,
  "shortDescription2Ar": string,
  "descriptionOverviewAr": string,
  "descriptionDetailsAr": string,
  "specTableTitleAr": string,
  "specTableColumnsAr": string[],
  "specTableRowsAr": string[][]`
    : '';
  const arabicRules = includeArabic
    ? `
- Also provide complete Arabic counterparts for every Arabic field above.
- Write Arabic in natural GCC ecommerce Modern Standard Arabic.
- specTableColumnsAr must be exactly: ["الخاصية", "القيمة"].
- specTableRowsAr must mirror specTableRows.
- specTableTitleAr should be a natural Arabic title such as "مواصفات المنتج".`
    : '';

  const source = imageCount > 1
    ? `You are given ${imageCount} images of the SAME product (different angles, close-ups, packaging, or infographics). Analyze every image together and combine what you learn into one listing. Read any text, labels, specifications, and package contents printed on any of the images.`
    : 'Analyze the product image.';

  return `You are a senior ecommerce copywriter. ${source} Produce accurate listing content.
Accuracy rules:
- Only state facts you can clearly see in ${imageCount > 1 ? 'any of the images' : 'the image'} or that the seller provided.
- Do NOT invent model numbers, certifications, warranty periods, exact dimensions, battery capacity, or compatibility unless visible or provided.
- NEVER invent, suggest, or return a SKU. Do not include any sku field.
- If a spec is uncertain, omit it instead of guessing.
- Prefer practical shopper language over marketing fluff.

Content rules:
- descriptionOverview: 2-3 sentences introducing the product.
- descriptionDetails: 1-2 paragraphs covering use cases and visible details.
- features: 4-8 concise bullet points of real visible benefits.
- shortDescription: one compelling line for listing cards.
- shortDescription2: one extra highlight line.
- specTableRows: 5-12 accurate rows when possible.
- ${categoryHint}
- Seller context: ${additionalContext || 'none'}
${arabicRules}

Respond ONLY with raw JSON. No markdown.
{
  "name": string,
  "brand": string,
  "shortDescription": string,
  "shortDescription2": string,
  "descriptionOverview": string,
  "descriptionDetails": string,
  "features": string[],
  "suggestedCategories": string[],
  "tags": string[],
  "seoTitle": string,
  "seoDescription": string,
  "seoKeywords": string[],
  "badges": string[],
  "deliveredBy": string,
  "soldBy": string,
  "paymentInfo": string,
  "specTableTitle": string,
  "specTableColumns": string[],
  "specTableRows": string[][]${arabicSchema}
}`;
}

export function isProductAiConfigured() {
  const settings = getAiSettings();
  return Boolean(settings.geminiKey || settings.openaiKey);
}

function sniffImage(buffer) {
  if (buffer.length < 12) return '';
  if (buffer[0] === 0xff && buffer[1] === 0xd8) return 'image/jpeg';
  if (buffer.readUInt32BE(0) === 0x89504e47) return 'image/png';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buffer.toString('ascii', 0, 3) === 'GIF') return 'image/gif';
  return '';
}

async function fetchProductImage(imageUrl) {
  const url = String(imageUrl || '').trim();
  if (!/^https?:\/\//i.test(url)) throw new Error('Upload at least one product image before AI auto-fill');

  const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`Could not load product image (${response.status})`);

  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > MAX_IMAGE_BYTES) throw new Error('Image is too large for AI auto-fill. Use an image under 8MB.');

  const header = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const mimeType = sniffImage(buffer) || header;
  if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mimeType)) {
    throw new Error('AI auto-fill needs a JPG, PNG or WebP product photo.');
  }
  return { data: buffer, mimeType };
}

export async function loadProductImagesForAi(imageUrls) {
  const urls = uniqueList(imageUrls, 60).filter((url) => /^https?:\/\//i.test(url));
  if (!urls.length) throw new Error('Upload at least one product image before AI auto-fill');
  const photos = urls.filter((url) => !VIDEO.test(url));
  if (!photos.length) throw new Error('AI auto-fill needs a product photo, not a video.');
  const chosen = photos.slice(0, MAX_IMAGES);
  const results = await Promise.allSettled(chosen.map(fetchProductImage));
  const images = [];
  let total = 0;
  for (const result of results) {
    if (result.status !== 'fulfilled') continue;
    const { data, mimeType } = result.value;
    if (images.length && total + data.length > MAX_TOTAL_BYTES) continue;
    total += data.length;
    images.push({ base64Image: data.toString('base64'), mimeType });
  }
  if (!images.length) throw results.find((result) => result.status === 'rejected')?.reason || new Error('Could not load product images');
  return images;
}

async function callGemini(images, prompt, settings) {
  const models = [settings.geminiModel, 'gemini-2.5-flash', 'gemini-flash-latest']
    .filter(Boolean)
    .filter((model, index, list) => list.indexOf(model) === index);
  let lastError = null;
  for (const model of models) {
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${settings.geminiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{
              parts: [
                { text: prompt },
                ...images.map((image) => ({ inline_data: { mime_type: image.mimeType, data: image.base64Image } })),
              ],
            }],
            generationConfig: { temperature: 0.2 },
          }),
          signal: AbortSignal.timeout(90000),
        },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error?.message || 'Gemini auto-fill failed');
      const text = (payload?.candidates?.[0]?.content?.parts || []).map((part) => String(part?.text || '')).join('\n').trim();
      if (text) return parseJson(text);
      lastError = new Error('Gemini returned an empty auto-fill');
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('Gemini auto-fill failed');
}

async function callOpenAI(images, prompt, settings) {
  const response = await fetch(`${settings.openaiBase.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${settings.openaiKey}`,
    },
    body: JSON.stringify({
      model: settings.openaiModel || 'gpt-4.1-mini',
      temperature: 0.2,
      messages: [
        { role: 'system', content: 'Return raw JSON only for ecommerce product listing fields.' },
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            ...images.map((image) => ({ type: 'image_url', image_url: { url: `data:${image.mimeType};base64,${image.base64Image}` } })),
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(90000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error?.message || 'OpenAI auto-fill failed');
  return parseJson(payload?.choices?.[0]?.message?.content || '');
}

export function formatAutofillPayload(parsed, includeArabic = true) {
  const specTableColumns = uniqueList(parsed.specTableColumns, 2);
  const columns = specTableColumns.length >= 2 ? specTableColumns : ['Property', 'Value'];
  const rows = specRows(parsed.specTableRows, 2);
  const specTableTitle = String(parsed.specTableTitle || 'Product information').trim() || 'Product information';
  const tableHtml = specTableHtml(columns, rows, specTableTitle);
  const description = richDescription({
    overview: parsed.descriptionOverview || parsed.shortDescription,
    details: parsed.descriptionDetails,
    features: parsed.features,
    tableHtml,
  });
  const columnsAr = uniqueList(parsed.specTableColumnsAr, 2);
  const specTableColumnsAr = columnsAr.length >= 2 ? columnsAr : ['الخاصية', 'القيمة'];
  const specTableRowsAr = specRows(parsed.specTableRowsAr, 2);
  const specTableTitleAr = String(parsed.specTableTitleAr || 'مواصفات المنتج').trim() || 'مواصفات المنتج';
  const descriptionAr = includeArabic
    ? richDescription({
      overview: parsed.descriptionOverviewAr || parsed.shortDescriptionAr,
      details: parsed.descriptionDetailsAr || parsed.descriptionAr,
      features: [],
      tableHtml: specTableHtml(specTableColumnsAr, specTableRowsAr, specTableTitleAr),
    })
    : '';

  return {
    name: String(parsed.name || '').trim(),
    brand: String(parsed.brand || '').trim(),
    shortDescription: String(parsed.shortDescription || '').trim(),
    shortDescription2: String(parsed.shortDescription2 || '').trim(),
    description,
    suggestedCategories: uniqueList(parsed.suggestedCategories, 3),
    nameAr: includeArabic ? String(parsed.nameAr || '').trim() : '',
    brandAr: includeArabic ? String(parsed.brandAr || '').trim() : '',
    shortDescriptionAr: includeArabic ? String(parsed.shortDescriptionAr || '').trim() : '',
    shortDescription2Ar: includeArabic ? String(parsed.shortDescription2Ar || '').trim() : '',
    descriptionAr: includeArabic ? (descriptionAr || String(parsed.descriptionAr || '').trim()) : '',
    tags: uniqueList(parsed.tags, 10),
    seoTitle: String(parsed.seoTitle || '').trim(),
    seoDescription: String(parsed.seoDescription || '').trim(),
    seoKeywords: uniqueList(parsed.seoKeywords, 10),
    badges: uniqueList(parsed.badges, 6),
    deliveredBy: String(parsed.deliveredBy || '').trim(),
    soldBy: String(parsed.soldBy || '').trim(),
    paymentInfo: String(parsed.paymentInfo || '').trim(),
    specTableTitle,
    specTableColumns: columns,
    specTableRows: rows,
    specTableTitleAr,
    specTableColumnsAr,
    specTableRowsAr,
    specTableEnabled: rows.length > 0,
  };
}

export async function autofillFromImage({
  imageUrl,
  imageUrls = [],
  additionalContext = '',
  includeArabic = true,
  categoryNames = [],
}) {
  if (!isProductAiConfigured()) throw new Error('AI auto-fill is not configured');
  const images = await loadProductImagesForAi([...(Array.isArray(imageUrls) ? imageUrls : []), imageUrl]);
  const names = uniqueList(categoryNames, 400);
  const prompt = autofillPrompt(names, String(additionalContext || '').trim().slice(0, 800), includeArabic, images.length);
  const settings = getAiSettings();
  const errors = [];
  const imageCount = images.length;

  if (settings.geminiKey) {
    try {
      const parsed = await callGemini(images, prompt, settings);
      return { ...formatAutofillPayload(parsed, includeArabic), provider: 'gemini', imageCount };
    } catch (error) {
      errors.push(error?.message || 'Gemini auto-fill failed');
    }
  }
  if (settings.openaiKey) {
    try {
      const parsed = await callOpenAI(images, prompt, settings);
      return { ...formatAutofillPayload(parsed, includeArabic), provider: 'openai', imageCount };
    } catch (error) {
      errors.push(error?.message || 'OpenAI auto-fill failed');
    }
  }
  throw new Error(errors[0] || 'AI auto-fill failed');
}

export function matchCategorySlugs(suggestedNames = [], categoryOptions = []) {
  const suggestions = uniqueList(suggestedNames, 3).map((name) => name.toLowerCase());
  if (!suggestions.length) return [];
  const scored = (Array.isArray(categoryOptions) ? categoryOptions : [])
    .map((category) => {
      const name = String(category?.name || '').trim().toLowerCase();
      const slug = String(category?.slug || '').trim();
      if (!name || !slug) return null;
      let score = 0;
      suggestions.forEach((suggestion) => {
        if (suggestion === name) score += 100;
        else if (name.includes(suggestion) || suggestion.includes(name)) score += 70;
        else {
          const overlap = suggestion.split(/\s+/).filter(Boolean).filter((token) => name.split(/\s+/).includes(token)).length;
          score += overlap * 20;
        }
      });
      return score > 0 ? { slug, score } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score);
  return Array.from(new Set(scored.map((item) => item.slug))).slice(0, 3);
}
