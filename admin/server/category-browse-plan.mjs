import { categoryBrowseRoute, categoryBrowseSize } from '../../workers/storefront/category-browse.mjs';

const available = product => !['out_of_stock', 'მარაგი ამოიწურა'].includes(String(product.stockStatus || '').trim().toLowerCase());
const sectionId = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(value);
const compare = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const locales = ['', '/ru', '/en'];

export function categoryBrowseGroups(products) {
  const groups = new Map([['/category/', []]]);
  const add = (route, id) => {
    if (!groups.has(route)) groups.set(route, []);
    groups.get(route).push(id);
  };
  for (const product of products.filter(available).sort(compare)) {
    add('/category/', product.id);
    for (const category of new Set(product.categories?.filter(sectionId))) {
      const route = '/category/' + category + '/';
      add(route, product.id);
      for (const sub of new Set(product.subcategories?.filter(sectionId))) add(route + sub + '/', product.id);
    }
  }
  return groups;
}

export function changedCategoryBrowsePages(products, changes, categoryRoutes) {
  const previous = new Map(products.map(product => [product.id, product]));
  const touched = new Set();
  for (const { before, after } of [...changes].reverse()) {
    if (after.kind === 'translation') touched.add(JSON.parse(after.key)[1]);
    if (after.kind !== 'product') continue;
    touched.add(after.key);
    if (before?.content?.value) previous.set(after.key, before.content.value);
    else previous.delete(after.key);
  }
  if (!touched.size) return { rendered: [], removed: [] };

  const currentGroups = categoryBrowseGroups(products);
  const oldGroups = categoryBrowseGroups([...previous.values()]);
  const rendered = [];
  const removed = [];
  for (const route of categoryRoutes) {
    const ids = currentGroups.get(route) || [];
    const old = oldGroups.get(route) || [];
    const pages = Math.ceil(ids.length / categoryBrowseSize);
    const oldPages = Math.ceil(old.length / categoryBrowseSize);
    for (let page = 2; page <= Math.max(pages, oldPages); page++) {
      const variants = locales.map(locale => categoryBrowseRoute(locale + route, page));
      if (page > pages) { removed.push(...variants); continue; }
      const offset = (page - 1) * categoryBrowseSize;
      const slice = ids.slice(offset, page * categoryBrowseSize);
      const prior = old.slice(offset, page * categoryBrowseSize);
      if ((page < pages) !== (page < oldPages) || slice.length !== prior.length
        || slice.some((id, index) => id !== prior[index] || touched.has(id))) rendered.push(...variants);
    }
  }
  return { rendered, removed };
}
