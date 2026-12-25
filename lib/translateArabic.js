import { getAiSettings } from '@/lib/env';

const LIMITS = {
  name: 300,
  brand: 120,
  description: 4000,
};

function cleanText(value, kind) {
  const limit = LIMITS[kind] || LIMITS.description;
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, limit);
}

function promptFor(kind, english) {
  if (kind === 'name') {
    return `Translate this ecommerce product name into a short natural UAE / GCC Arabic product title.
Keep brand names, model numbers, sizes, and codes that shoppers expect to see unchanged.
Return the Arabic name only. No quotes, markdown, or extra words.

English:
${english}`;
  }
  if (kind === 'brand') {
    return `Translate or transliterate this ecommerce brand name into the Arabic form used on UAE storefronts.
If the brand is normally written in English, keep the English brand and add the common Arabic form only when shoppers use it.
Return the Arabic brand only. No quotes or extra words.

English:
${english}`;
  }
  return `Translate this ecommerce product text into natural UAE / GCC Arabic used on a UAE storefront.
Keep brand names, model numbers, and measurements.
Return Arabic text only. No quotes, markdown, or extra explanation.

English:
${english}`;
}

function systemFor(kind) {
  if (kind === 'name') return 'Translate ecommerce product names into short natural UAE / GCC Arabic titles. Return the Arabic name only.';
  if (kind === 'brand') return 'Write ecommerce brand names in the Arabic form used on UAE storefronts. Return the Arabic brand only.';
  return 'Translate ecommerce product text into natural UAE / GCC Arabic. Return Arabic text only.';
}

function geminiText(payload) {
  const parts = payload?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts.map((part) => String(part?.text || '')).join(' ').trim();
}

async function translateWithGemini(english, kind, settings) {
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
            contents: [{ parts: [{ text: promptFor(kind, english) }] }],
            generationConfig: { temperature: 0.2 },
          }),
          signal: AbortSignal.timeout(30000),
        },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error?.message || 'Gemini translation failed');
      const translated = cleanText(geminiText(payload), kind);
      if (translated) return translated;
      lastError = new Error('Gemini returned an empty translation');
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('Gemini translation failed');
}

async function translateWithOpenAI(english, kind, settings) {
  const response = await fetch(`${settings.openaiBase.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${settings.openaiKey}`,
    },
    body: JSON.stringify({
      model: settings.openaiModel,
      temperature: 0.2,
      messages: [
        { role: 'system', content: systemFor(kind) },
        { role: 'user', content: english },
      ],
    }),
    signal: AbortSignal.timeout(30000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error?.message || 'OpenAI translation failed');
  const translated = cleanText(payload?.choices?.[0]?.message?.content || '', kind);
  if (!translated) throw new Error('OpenAI returned an empty translation');
  return translated;
}

export async function translateToUaeArabic(text, kind = 'description') {
  const normalizedKind = kind === 'name' || kind === 'brand' ? kind : 'description';
  const english = cleanText(text, normalizedKind);
  if (!english) throw new Error(normalizedKind === 'name' ? 'Enter the English product name first' : 'Enter the English text first');

  const settings = getAiSettings();
  const errors = [];
  if (settings.geminiKey) {
    try {
      return await translateWithGemini(english, normalizedKind, settings);
    } catch (error) {
      errors.push(error?.message || 'Gemini translation failed');
    }
  }
  if (settings.openaiKey) {
    try {
      return await translateWithOpenAI(english, normalizedKind, settings);
    } catch (error) {
      errors.push(error?.message || 'OpenAI translation failed');
    }
  }
  if (!settings.geminiKey && !settings.openaiKey) throw new Error('Arabic translation is not configured');
  throw new Error(errors[0] || 'Could not translate to Arabic');
}
