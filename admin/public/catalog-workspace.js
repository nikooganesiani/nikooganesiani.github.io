import { clone, detachProductReferences, LOCALES, savedTranslation, storeEngine } from './model.js';

const sameJson = (left, right) => JSON.stringify(left) === JSON.stringify(right);

export function includeCatalogPage(state, page) {
  const { document, productRevisions } = state;
  for (const { product, revision, translations } of page.entries) {
    if (Object.hasOwn(productRevisions, product.id)) continue;
    document.catalog.products.push(clone(product));
    productRevisions[product.id] = revision;
    for (const locale of LOCALES) {
      if (translations[locale]) document.translations[locale].products[product.id] = clone(translations[locale].content);
    }
  }
}

export function catalogWorkspaceChanges(before, after, revisions) {
  const previous = new Map(before.catalog.products.map(product => [product.id, product]));
  const products = [];
  for (const product of after.catalog.products) {
    const old = previous.get(product.id);
    previous.delete(product.id);
    const translations = {};
    for (const locale of LOCALES) {
      const prior = savedTranslation(before, product.id, locale);
      const next = savedTranslation(after, product.id, locale);
      if (!sameJson(prior, next)) translations[locale] = next ?? null;
    }
    if (!sameJson(old, product) || Object.keys(translations).length) {
      products.push({ id: product.id, revision: Object.hasOwn(revisions, product.id) ? revisions[product.id] : 0, product, translations });
    }
  }
  for (const id of previous.keys()) products.push({ id, revision: revisions[id], product: null, translations: {} });
  const attributes = Object.fromEntries(Object.entries(after.attributes).filter(([id, value]) => !sameJson(before.attributes[id], value)));
  const patch = { products, attributes };
  const beforeStrings = before.store?.strings || {};
  const afterStrings = after.store?.strings || {};
  const sources = new Set([...Object.keys(beforeStrings), ...Object.keys(afterStrings)]);
  const strings = [...sources].filter(source => Object.hasOwn(beforeStrings, source) !== Object.hasOwn(afterStrings, source)
    || !sameJson(beforeStrings[source], afterStrings[source]))
    .map(source => ({ source, value: Object.hasOwn(afterStrings, source) ? afterStrings[source] : null }));
  const company = after.store?.company;
  if (company && !sameJson(before.store?.company, company)) patch.settings = { company };
  if (strings.length) patch.settings = { ...patch.settings, strings };
  const heroes = after.store?.heroes;
  if (heroes && !sameJson(before.store?.heroes, heroes)) patch.settings = { ...patch.settings, heroes };
  const previousArticles = new Map((before.blog || []).map(article => [article.id, article]));
  const nextArticles = new Map((after.blog || []).map(article => [article.id, article]));
  const articleIds = new Set([...previousArticles.keys(), ...nextArticles.keys()]);
  const articles = [...articleIds].filter(id => !sameJson(previousArticles.get(id), nextArticles.get(id)))
    .map(id => ({ id, article: nextArticles.get(id) ?? null }));
  if (articles.length) patch.articles = articles;
  return patch;
}

export function applyBlogWorkspaceChanges(document, changes) {
  const articles = new Map((document.blog || []).map(article => [article.id, article]));
  for (const { id, article } of changes) {
    if (article === null) articles.delete(id);
    else articles.set(id, article);
  }
  document.blog = [...articles.values()];
}

export function applyCatalogWorkspaceSettings(store, settings) {
  if (Object.hasOwn(settings, 'company')) store.company = settings.company;
  if (settings.heroes) {
    const ids = new Set(settings.heroes.map(hero => hero.id));
    for (const hero of store.heroes || []) {
      if (!ids.has(hero.id)) storeEngine.detachHomeSource(store, 'banner', hero.id);
    }
    store.heroes = settings.heroes;
  }
  if (settings.strings) {
    const strings = new Map(Object.entries(store.strings || {}));
    for (const { source, value } of settings.strings) {
      if (value === null) strings.delete(source);
      else strings.set(source, value);
    }
    store.strings = Object.fromEntries(strings);
  }
}

export function keepCatalogPage(server, document, page, protectedId) {
  const edited = catalogWorkspaceChanges(server.document, document, server.productRevisions);
  const ids = new Set([...page.entries.map(entry => entry.product.id), ...edited.products.map(item => item.id), protectedId]);
  for (const value of [server.document, document]) {
    value.catalog.products = value.catalog.products.filter(product => ids.has(product.id));
    for (const locale of LOCALES) {
      const translations = value.translations[locale].products;
      for (const id of Object.keys(translations)) if (!ids.has(id)) delete translations[id];
    }
  }
  for (const id of Object.keys(server.productRevisions)) if (!ids.has(id)) delete server.productRevisions[id];
  const revisions = { ...server.productRevisions };
  includeCatalogPage({ document, productRevisions: revisions }, page);
  includeCatalogPage(server, page);
}

export function copyWorkspaceDraft(document, edits) {
  const byId = new Map(edits.products.map(item => [item.id, item]));
  const existing = document.catalog.products.map(product => byId.has(product.id) ? byId.get(product.id).product : product).filter(Boolean);
  document.catalog.products = [...edits.products.filter(item => item.revision === 0).map(item => item.product), ...existing];
  Object.assign(document.attributes, edits.attributes);
  if (edits.settings) applyCatalogWorkspaceSettings(document.store, edits.settings);
  if (edits.articles) applyBlogWorkspaceChanges(document, edits.articles);
  for (const item of edits.products) {
    if (!item.product) detachProductReferences(document, item.id);
    for (const locale of LOCALES) {
      const translations = document.translations[locale].products;
      if (!item.product || item.translations[locale] === null) delete translations[item.id];
      else if (Object.hasOwn(item.translations, locale)) translations[item.id] = item.translations[locale];
    }
  }
  return document;
}
