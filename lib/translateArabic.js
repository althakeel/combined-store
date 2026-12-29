import { getAiSettings } from '@/lib/env';

const LIMITS = {
  name: 500,
  brand: 160,
  title: 200,
  description: 30000,
  specs: 8000,
};

const KINDS = {
  name: 'Product title. Translate the complete title naturally, keeping every meaningful detail. Do not shorten it.',
  brand: 'Brand name. Use the Arabic spelling commonly used in the UAE for this brand, or transliterate it into Arabic script.',
  title: 'Short section heading on a product page.',
  description: 'Product description. Keep the same paragraphs and line breaks. If the text contains HTML tags, keep exactly the same tags and translate only the visible text. Do not add, remove, or summarize content.',
  specs: 'Specification rows. Each line is "Property | Value". Translate the property and the value, keep exactly one " | " on every line, and keep the same number and order of lines.',
};

function cleanText(value, kind) {
  const limit = LIMITS[kind] || LIMITS.description;
  const text = String(value || '').replace(/\r\n?/g, '\n');
  const tidy = kind === 'description' || kind === 'specs'
    ? text.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim()
    : text.replace(/\s+/g, ' ').trim();
  return tidy.slice(0, limit);
}

function cleanOutput(value, kind, english) {
  let text = String(value || '').trim()
    .replace(/^```[a-z]*\s*/i, '')
    .replace(/```$/, '')
    .replace(/^(arabic|translation|الترجمة)\s*:\s*/i, '')
    .trim();
  if (/^["“«].*["”»]$/s.test(text) && !/^["“«]/.test(english)) text = text.slice(1, -1).trim();
  return cleanText(text, kind);
}

const GLOSSARY = {
  'about this item': 'عن هذا المنتج',
  description: 'الوصف',
  specification: 'المواصفات',
  specifications: 'المواصفات',
};

function isArabic(text, kind, english) {
  if (kind === 'brand') return Boolean(text);
  if (!/[a-z]{2}/i.test(english.replace(/<[^>]+>/g, ''))) return Boolean(text);
  return /[\u0600-\u06FF]/.test(text);
}

const SYSTEM = 'You are a professional ecommerce translator for UAE online stores. Translate English product content into natural, accurate Modern Standard Arabic used by UAE shoppers. Keep brand names, model numbers, units, and measurements accurate. Return only the requested translation.';

function promptFor(fields) {
  const items = fields.map((field, index) => `[${index}] ${KINDS[field.kind]}\n${JSON.stringify(field.text)}`).join('\n\n');
  return `Translate each numbered item below into Arabic. Follow the instruction given with each item.
Return a JSON object whose keys are the item numbers and whose values are the Arabic translations as strings, for example {"0": "..."}.
Do not include anything else.

${items}`;
}

function htmlTags(text) {
  return (String(text).match(/<\/?[a-z][^>]*>/gi) || []).map((tag) => tag.replace(/^<(\/?[a-z0-9]+).*/is, '$1').toLowerCase()).join(',');
}

function parseOutput(raw, fields) {
  const text = String(raw || '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The translation response could not be read');
  const parsed = JSON.parse(text.slice(start, end + 1));
  const result = {};
  fields.forEach((field, index) => {
    const arabic = cleanOutput(parsed[index], field.kind, field.text);
    if (!arabic || !isArabic(arabic, field.kind, field.text)) throw new Error('The translation came back incomplete. Try again.');
    if (field.kind === 'specs' && arabic.split('\n').length !== field.text.split('\n').length) {
      throw new Error('The translated specifications did not line up. Try again.');
    }
    if (field.kind === 'description' && htmlTags(arabic) !== htmlTags(field.text)) {
      const error = new Error('The translated formatting did not match');
      error.format = true;
      throw error;
    }
    result[field.key] = arabic;
  });
  return result;
}

async function translateWithGemini(fields, settings) {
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
            systemInstruction: { parts: [{ text: SYSTEM }] },
            contents: [{ role: 'user', parts: [{ text: promptFor(fields) }] }],
            generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
          }),
          signal: AbortSignal.timeout(60000),
        },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error?.message || 'Gemini translation failed');
      const parts = payload?.candidates?.[0]?.content?.parts || [];
      const raw = parts.filter((part) => !part?.thought).map((part) => String(part?.text || '')).join('');
      return parseOutput(raw, fields);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('Gemini translation failed');
}

async function translateWithOpenAI(fields, settings) {
  const response = await fetch(`${settings.openaiBase.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${settings.openaiKey}`,
    },
    body: JSON.stringify({
      model: settings.openaiModel,
      temperature: 0.1,
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: promptFor(fields) },
      ],
    }),
    signal: AbortSignal.timeout(60000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error?.message || 'OpenAI translation failed');
  return parseOutput(payload?.choices?.[0]?.message?.content || '', fields);
}

function plainFromHtml(html) {
  return String(html)
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, '\n')
    .replace(/<\/t[hd]>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}

async function run(fields, settings) {
  const errors = [];
  for (const [enabled, translate] of [[settings.geminiKey, translateWithGemini], [settings.openaiKey, translateWithOpenAI]]) {
    if (!enabled) continue;
    try {
      return await translate(fields, settings);
    } catch (error) {
      errors.push(error);
    }
  }
  throw errors.find((error) => error?.format) || errors[0] || new Error('Could not translate to Arabic');
}

export async function translateFieldsToArabic(input = {}) {
  const all = Object.entries(input || {}).slice(0, 20).map(([key, field]) => {
    const kind = KINDS[field?.kind] ? field.kind : 'description';
    const source = kind === 'description' && String(field?.text || '').length > LIMITS.description ? plainFromHtml(field.text) : field?.text;
    return { key, kind, text: cleanText(source, kind) };
  }).filter((field) => field.text);
  if (!all.length) throw new Error('Enter the English text first');
  const known = {};
  const fields = all.filter((field) => {
    const hit = field.kind === 'title' && GLOSSARY[field.text.toLowerCase()];
    if (hit) known[field.key] = hit;
    return !hit;
  });
  if (!fields.length) return known;
  const settings = getAiSettings();
  if (!settings.geminiKey && !settings.openaiKey) throw new Error('Arabic translation is not configured');
  try {
    return { ...known, ...await run(fields, settings) };
  } catch (error) {
    if (!error?.format) throw error;
    const plain = fields.map((field) => (field.kind === 'description' ? { ...field, text: cleanText(plainFromHtml(field.text), 'description') } : field));
    return { ...known, ...await run(plain, settings) };
  }
}

export async function translateToUaeArabic(text, kind = 'description') {
  return (await translateFieldsToArabic({ value: { text, kind } })).value;
}
