import { entryState, requiredEntries, translationFor } from './model.js';

export function productTranslationPlan(document, product, locale, scope) {
  return requiredEntries(document, product, locale).filter(item => {
    const status = entryState(item.entry, item.source);
    if (status === 'missing') return true;
    if (scope === 'refresh') return status === 'stale';
    // A product-level replacement never overwrites a shared dictionary entry.
    return scope === 'replace' && item.kind !== 'label';
  });
}

export function applyProductSuggestions(document, product, locale, plan, suggestions) {
  const current = requiredEntries(document, product, locale);
  let count = 0;
  plan.forEach(({ kind, key, source, entry }, index) => {
    const text = suggestions[index];
    if (!text?.trim() || !current.some(item => item.kind === kind && item.key === key &&
        item.source === source && item.entry === entry)) return;
    const value = { text, source, approved: false };
    if (kind === 'label') document.attributes[key].labels[locale] = value;
    else translationFor(document, product.id, locale)[kind === 'field' ? 'fields' : 'specs'][key] = value;
    count++;
  });
  return count;
}

export async function requestSuggestions(api, locale, sources) {
  const unique = [...new Set(sources)];
  const bySource = new Map();
  for (let start = 0; start < unique.length;) {
    const texts = [];
    let size = 0;
    while (start < unique.length && texts.length < 40 && size + unique[start].length <= 40000) {
      size += unique[start].length;
      texts.push(unique[start++]);
    }
    if (!texts.length) throw new Error('Слишком много текста для перевода.');
    const { translations } = await api('/api/translate', {
      method: 'POST', body: JSON.stringify({ locale, texts }), signal: AbortSignal.timeout(60000)
    });
    if (!Array.isArray(translations) || translations.length !== texts.length ||
        translations.some(text => text !== null && (typeof text !== 'string' || !text.trim() || text.length > 30000))) {
      throw new Error('Сервис перевода недоступен. Повторите попытку позже.');
    }
    texts.forEach((text,i) => bySource.set(text, translations[i]));
  }
  return sources.map(source => bySource.get(source));
}
