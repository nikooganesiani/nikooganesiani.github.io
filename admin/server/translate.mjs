import { json } from './service.mjs';

// The translation package is a source of suggestions only. Ambiguous matches
// must go through the model instead of silently choosing a product's wording.
const memories = new Map();
async function memory(locale) {
  if (memories.has(locale)) return memories.get(locale);
  const { default: pack } = await import('../translations/ru-en.json', { with: { type: 'json' } });
  const phrases = new Map();
  function add(entry) {
    if (!entry?.source?.trim() || !entry.text?.trim()) return;
    const { source, text } = entry;
    phrases.set(source, phrases.has(source) && phrases.get(source) !== text ? null : text);
  }
  for (const product of Object.values(pack.translations[locale].products)) {
    for (const entry of Object.values(product.fields || {})) add(entry);
    for (const entry of Object.values(product.specs || {})) add(entry);
  }
  for (const attribute of Object.values(pack.attributes)) add(attribute.labels[locale]);
  memories.set(locale, phrases);
  return phrases;
}

const georgian = /\p{Script=Georgian}/u;
export function translationParts(text) {
  const parts = [];
  for (let line of text.split(/(\s*\n\s*)/)) {
    while (line.length > 460) {
      const start = line.slice(0, 460);
      const end = Math.max(start.lastIndexOf('. '), start.lastIndexOf('? '), start.lastIndexOf('! '));
      const cut = end > 160 ? end + 1 : start.lastIndexOf(' ') > 100 ? start.lastIndexOf(' ') : 460;
      parts.push(line.slice(0, cut));
      line = line.slice(cut);
    }
    if (line) parts.push(line);
  }
  return parts;
}

// Both Studio servers enforce authentication/origin checks before this handler.
export async function handleTranslation(request, ai) {
  if (request.method !== 'POST') return json({ error: 'POST required' }, 405);
  if (!request.headers.get('content-type')?.startsWith('application/json')) return json({ error: 'JSON required' }, 415);
  const body = await request.text();
  if (body.length > 100000) return json({ error: 'Слишком много текста для перевода.' }, 413);
  let data;
  try { data = JSON.parse(body); } catch { return json({ error: 'Invalid JSON' }, 400); }
  const { locale, texts } = data || {};
  if (!['ru','en'].includes(locale) || !Array.isArray(texts) || !texts.length || texts.length > 128 ||
      texts.some(text => typeof text !== 'string' || !text.trim() || text.length > 30000) ||
      texts.reduce((sum, text) => sum + text.length, 0) > 45000) return json({ error: 'Слишком много текста для перевода.' }, 422);

  const dictionary = await memory(locale);
  const missing = new Set();
  const segments = texts.map(source => {
    if (dictionary.get(source)) return [source];
    const parts = translationParts(source);
    for (const part of parts) if (georgian.test(part) && !dictionary.get(part.trim())) missing.add(part.trim());
    return parts;
  });
  if (missing.size > 128) return json({ error: 'Слишком много текста для перевода.' }, 422);
  const translated = new Map();
  if (ai && missing.size) {
    const queue = [...missing];
    try {
      await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
        while (queue.length) {
          const text = queue.shift();
          const result = await ai.run('@cf/meta/m2m100-1.2b', { text, source_lang: 'ka', target_lang: locale });
          const value = result?.translated_text?.trim();
          if (!value) throw new Error('Empty translation');
          translated.set(text, value);
        }
      }));
    } catch {
      queue.length = 0;
      return json({ error: 'Сервис перевода недоступен. Повторите попытку позже.' }, 502);
    }
  }
  const translations = segments.map((parts, index) => {
    if (dictionary.get(texts[index])) return dictionary.get(texts[index]);
    let result = '';
    for (const part of parts) {
      if (!georgian.test(part)) { result += part; continue; }
      const value = dictionary.get(part.trim()) || translated.get(part.trim());
      if (!value) return null;
      result += part.replace(part.trim(), () => value);
    }
    return result.length <= 30000 ? result : null;
  });
  if (!translations.some(Boolean)) return json({ error: 'Для новых текстов подключите Workers AI в настройках Studio.' }, 503);
  return json({ translations });
}
