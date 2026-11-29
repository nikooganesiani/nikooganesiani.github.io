import { currentOfferPath } from '../../workers/storefront/order-offers.mjs';
import { changedCategoryBrowsePages } from './category-browse-plan.mjs';

const locales = ['', '/ru', '/en'];
const homeRoutes = locales.map(locale => locale + '/');
const routeId = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(value);

export function storefrontRoutePlan(document, changes) {
  if (!changes || changes.some(({ after }) => ['catalog', 'store', 'company', 'interface_string', 'category', 'article', 'media'].includes(after.kind))) {
    return { routes: null, removed: [] };
  }
  const routes = new Set(homeRoutes);
  const removed = new Set();
  const categoryRoutes = new Set();
  const products = new Map(document.catalog.products.map(product => [product.id, product]));
  const byCategory = new Map((document.store?.categories || []).map(category => [category.id, category]));

  const addLocalized = route => locales.forEach(locale => routes.add(locale + route));
  const addCategory = route => { categoryRoutes.add(route); addLocalized(route); };
  const addMembership = product => {
    if (!product) return;
    for (const categoryId of product.categories || []) {
      if (!routeId(categoryId)) continue;
      addCategory('/category/' + categoryId + '/');
      const category = byCategory.get(categoryId);
      for (const id of category?.aliases || []) {
        if (routeId(id)) routes.add('/category/' + id + '/');
      }
      for (const subcategory of category?.subs || []) {
        if (!product.subcategories?.includes(subcategory.id) || !routeId(subcategory.id)) continue;
        addCategory('/category/' + categoryId + '/' + subcategory.id + '/');
        for (const alias of subcategory.aliases || []) {
          if (routeId(alias)) routes.add('/category/' + categoryId + '/' + alias + '/');
        }
      }
    }
  };

  for (const { before, after } of changes) {
    if (after.kind === 'hero' || after.kind === 'home_block') continue;
    if (after.kind !== 'product' && after.kind !== 'translation') return { routes: null, removed: [] };

    const id = after.kind === 'translation' ? JSON.parse(after.key)[1] : after.key;
    if (!routeId(id)) throw new Error('Invalid product ID in storefront changes');
    const activeProduct = products.get(id);
    if (activeProduct) {
      addLocalized('/product/' + id + '/');
      addMembership(activeProduct);
    } else {
      locales.forEach(locale => removed.add(locale + '/product/' + id + '/'));
      for (const suffix of ['', '?lang=ru', '?lang=en']) removed.add('/v1/products/' + id + suffix);
      removed.add(currentOfferPath(id));
    }
    if (before?.kind === 'product') addMembership(before.content?.value);
    addCategory('/category/');
    addLocalized('/search/');
    routes.add('/sitemap.xml');
  }
  const browse = changedCategoryBrowsePages(document.catalog.products, changes, categoryRoutes);
  return { routes: [...routes, ...browse.rendered], removed: [...removed, ...browse.removed] };
}
