const storeLists = [
  ['categories', 'category'],
  ['campaigns', 'campaign'],
  ['heroes', 'hero'],
  ['home', 'home_block']
];

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// Used when importing a backup or materializing a pinned release. Studio edits use entity IDs.
export async function partitionStudioDocument(document) {
  const { catalog, attributes, translations, ...metadata } = document;
  const { products, ...catalogMetadata } = catalog;
  const entries = [];
  const append = (kind, key, value, position = 0) => {
    if (typeof key !== 'string' || !key) throw new Error(`Missing ID in Studio ${kind}`);
    entries.push({ kind, key, position, content: { value } });
  };
  const appendList = (kind, values) => {
    values.forEach((value, position) => append(kind, value.id, value, position * 1024));
  };

  appendList('product', products);
  Object.entries(attributes).forEach(([id, value], position) => append('attribute', id, value, position));
  const languages = Object.entries(translations).map(([locale, value]) => {
    if (!isRecord(value?.products)) return { locale, metadata: value };
    const { products: localizedProducts, ...languageMetadata } = value;
    for (const [id, translation] of Object.entries(localizedProducts)) {
      append('translation', JSON.stringify([locale, id]), translation);
    }
    return { locale, metadata: languageMetadata, includeProducts: true };
  });

  const includeBlog = Array.isArray(metadata.blog);
  if (includeBlog) {
    appendList('article', metadata.blog);
    delete metadata.blog;
  }
  if (isRecord(metadata.store)) {
    const store = { ...metadata.store };
    const lists = [];
    for (const [field, kind] of storeLists) {
      if (!Array.isArray(store[field])) continue;
      appendList(kind, store[field]);
      lists.push(field);
      delete store[field];
    }
    const includeStrings = isRecord(store.strings);
    if (includeStrings) {
      for (const [position, [source, localized]] of Object.entries(store.strings).entries()) {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
        const key = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
        append('interface_string', key, { source, localized }, position);
      }
      delete store.strings;
    }
    const includeCompany = isRecord(store.company);
    if (includeCompany) {
      append('company', 'settings', store.company);
      delete store.company;
    }
    append('store', 'root', { metadata: store, lists, includeStrings, includeCompany });
    delete metadata.store;
  }
  append('catalog', 'root', { metadata, catalogMetadata, languages, includeBlog });
  return entries;
}

export function materializeStudioDocument(entries) {
  const byKind = Map.groupBy(entries.filter(entry => entry.content !== null), entry => entry.kind);
  const singleton = (kind, key) => byKind.get(kind)?.find(entry => entry.key === key)?.content.value;
  const ordered = kind => (byKind.get(kind) || []).slice().sort((a, b) => a.position - b.position);
  const values = kind => ordered(kind).map(entry => entry.content.value);
  const record = kind => Object.fromEntries(ordered(kind).map(entry => [entry.key, entry.content.value]));
  const root = singleton('catalog', 'root');
  if (!root) throw new Error('Studio snapshot is missing the catalog root');
  const localized = Map.groupBy(valuesByLocale(ordered('translation')), entry => entry.locale);
  const document = {
    ...root.metadata,
    catalog: { ...root.catalogMetadata, products: values('product') },
    attributes: record('attribute'),
    translations: Object.fromEntries(root.languages.map(({ locale, metadata, includeProducts }) => {
      if (!includeProducts) return [locale, metadata];
      const items = (localized.get(locale) || []).map(({ id, value }) => [id, value]);
      return [locale, { ...metadata, products: Object.fromEntries(items) }];
    }))
  };

  if (root.includeBlog) document.blog = values('article');
  const store = singleton('store', 'root');
  if (store) {
    document.store = { ...store.metadata };
    for (const [field, kind] of storeLists) {
      if (store.lists.includes(field)) document.store[field] = values(kind);
    }
    if (store.includeStrings) {
      document.store.strings = Object.fromEntries(values('interface_string').map(({ source, localized }) => [source, localized]));
    }
    if (store.includeCompany) document.store.company = singleton('company', 'settings');
  }
  return document;
}

function valuesByLocale(entries) {
  return entries.map(({ key, content }) => {
    const [locale, id] = JSON.parse(key);
    return { locale, id, value: content.value };
  });
}
