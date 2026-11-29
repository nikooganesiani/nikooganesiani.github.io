import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { normalizeStock } = require('../../generate_pages.js');
const shelfSize = 12;
const locales = ['ka', 'ru', 'en'];
const safeKey = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value);
// Jekyll orders the undated collection by filename, including the extension.
const compareProductFiles = (left, right) => {
  const first = left.id + '.md';
  const second = right.id + '.md';
  return first < second ? -1 : first > second ? 1 : 0;
};

export function productShelfGroups(products) {
  const byCategory = new Map();
  const bySubcategory = new Map();
  function add(groups, keys, id) {
    for (const key of new Set(keys)) {
      if (!groups.has(key)) groups.set(key, []);
      const group = groups.get(key);
      if (group.length <= shelfSize) group.push(id);
    }
  }
  for (const product of [...products].sort(compareProductFiles)) {
    if (normalizeStock(product.stockStatus) !== 'in_stock') continue;
    add(byCategory, product.categories, product.id);
    add(bySubcategory, product.subcategories, product.id);
  }
  return { byCategory, bySubcategory, size: shelfSize };
}

function cardFields(product) {
  if (!product) return undefined;
  // Editorial text can change whether there is a localized name and URL for the card.
  const { name, description, longDescription, warranty, specs, price, oldPrice, _enkaBase,
    images, image, cardImages, stockStatus, categories, subcategories } = product;
  return JSON.stringify([name, description, longDescription, warranty, specs, price, oldPrice, _enkaBase,
    images, image, cardImages, normalizeStock(stockStatus), categories, subcategories]);
}

function resolvePopular(products, items) {
  if (!items.length) return [];
  const ids = new Map(products.map(product => [product.id, product]));
  const skus = new Map();
  for (const product of [...products].sort(compareProductFiles)) {
    if (!skus.has(product.sku)) skus.set(product.sku, product);
  }
  return items.map(key => (ids.get(key) || skus.get(key))?.id);
}

export function storefrontShelfPlan(products, groups, popularItems) {
  const entries = new Map();
  const popular = resolvePopular(products, popularItems).filter(Boolean);
  for (const locale of locales) {
    const add = (kind, parts, candidates, cap) => {
      const route = '/_shelves/' + [locale, kind, ...parts].join('/');
      if (!entries.has(route)) entries.set(route, {
        route, locale, kind, category: parts[0], subcategory: parts[1], candidates, cap
      });
    };
    for (const { categories, subcategories } of products) {
      const category = categories?.[0];
      const subcategory = subcategories?.[0];
      if (!safeKey(category)) continue;
      add('category', [category], groups.byCategory.get(category) || [], groups.size);
      if (safeKey(subcategory)) {
        add('subcategory', [category, subcategory], groups.bySubcategory.get(subcategory) || [], groups.size);
      }
    }
    if (popularItems.length) {
      add('popular', [], popular, popular.length);
    }
  }
  return [...entries.values()];
}

const hasChanged = (current, previous, touched) => current.length !== previous.length ||
  current.some((id, index) => id !== previous[index] || touched.has(id));

function shelfEdits(products, changes) {
  if (!changes.some(({ after }) => after.kind === 'product' || after.kind === 'translation')) return null;
  const previous = new Map(products.map(product => [product.id, product]));
  const edited = new Set();
  const touched = new Set();
  for (const { before, after } of [...changes].reverse()) {
    if (after.kind === 'translation') touched.add(JSON.parse(after.key)[1]);
    if (after.kind !== 'product') continue;
    edited.add(after.key);
    if (before?.content?.value) previous.set(after.key, before.content.value);
    else previous.delete(after.key);
  }
  for (const product of products) {
    if (edited.has(product.id) && cardFields(product) !== cardFields(previous.get(product.id))) touched.add(product.id);
  }
  return { oldProducts: [...previous.values()], touched };
}

export function changedStorefrontShelves(products, changes, popularItems) {
  const edits = shelfEdits(products, changes);
  if (!edits) return new Set();
  const { oldProducts, touched } = edits;
  const prior = new Map(storefrontShelfPlan(oldProducts, productShelfGroups(oldProducts), popularItems)
    .map(shelf => [shelf.route, shelf.candidates]));
  const updated = storefrontShelfPlan(products, productShelfGroups(products), popularItems)
    .filter(({ route, candidates }) => !prior.has(route) || hasChanged(candidates, prior.get(route), touched));
  return new Set(updated.map(shelf => shelf.route));
}

export function changedProductShelves(products, changes, popularItems) {
  const edits = shelfEdits(products, changes);
  if (!edits) return [];
  const { oldProducts, touched } = edits;

  if (hasChanged(resolvePopular(products, popularItems), resolvePopular(oldProducts, popularItems), touched)) {
    // Every product page has the popular shelf. The edited product's own page is already in the plan.
    return products.map(product => product.id);
  }
  const current = productShelfGroups(products);
  const prior = productShelfGroups(oldProducts);
  const visible = (ids, own) => (ids || []).filter(id => id !== own).slice(0, shelfSize);
  return products.filter(({ id, categories, subcategories }) => {
    const category = categories?.[0];
    const subcategory = subcategories?.[0];
    return hasChanged(visible(current.byCategory.get(category), id), visible(prior.byCategory.get(category), id), touched) ||
      hasChanged(visible(current.bySubcategory.get(subcategory), id), visible(prior.bySubcategory.get(subcategory), id), touched);
  }).map(product => product.id);
}
