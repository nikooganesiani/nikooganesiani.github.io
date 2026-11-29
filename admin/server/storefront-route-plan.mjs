import { currentOfferPath } from '../../workers/storefront/order-offers.mjs';
import { articleMatches, blogLocales, blogPath, publishedArticles } from '../public/blog-model.js';
import { changedCategoryBrowsePages } from './category-browse-plan.mjs';
import { changedProductShelves } from './product-shelf-plan.mjs';

const locales = ['', '/ru', '/en'];
const homeRoutes = locales.map(locale => locale + '/');
const routeId = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(value);

const articleRoutes = article => blogLocales.filter(locale => article?.editions[locale]).map(locale => blogPath(locale, article.slug));

function articleCard(article) {
  if (!article) return null;
  const { slug, rank, date, cover, coverWidth, placements, editions } = article;
  return JSON.stringify([slug, rank, date, cover, coverWidth, placements,
    blogLocales.map(locale => editions[locale] && [editions[locale].title, editions[locale].summary])]);
}

function blogProduct(product) {
  return product && JSON.stringify([product.name, product.images?.[0], product.brand, product.categories, product.subcategories]);
}

export function storefrontRoutePlan(document, changes, popularItems = [], { sharedProductShelves = false } = {}) {
  if (!changes || changes.some(({ after }) => !['hero', 'home_block', 'product', 'translation', 'article'].includes(after.kind))) {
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

  const articles = publishedArticles(document.blog);
  const previousArticles = new Map();
  for (const { before, after } of changes) {
    if (after.kind === 'article' && !previousArticles.has(after.key)) {
      const original = before?.content?.value;
      previousArticles.set(after.key, original?.status === 'published' ? publishedArticles([original])[0] : undefined);
    }
  }
  const currentArticles = new Map(articles.map(article => [article.id, article]));
  let previousArticleCount = articles.length;
  for (const [id, previous] of previousArticles) {
    previousArticleCount += Number(Boolean(previous)) - Number(currentArticles.has(id));
  }
  // Adding or removing the blog changes the shared footer and scripts on every page.
  if (Boolean(previousArticleCount) !== Boolean(articles.length)) return { routes: null, removed: [] };

  for (const [id, previous] of previousArticles) {
    const article = currentArticles.get(id);
    if (!article && !previous) continue;
    const liveRoutes = articleRoutes(article);
    liveRoutes.forEach(route => routes.add(route));
    for (const route of articleRoutes(previous)) {
      if (!liveRoutes.includes(route)) removed.add(route);
    }
    routes.add('/sitemap.xml');
    if (articleCard(article) === articleCard(previous)) continue;
    blogLocales.forEach(locale => routes.add(blogPath(locale)));
    for (const product of products.values()) {
      if ((article && articleMatches(article, product)) || (previous && articleMatches(previous, product))) {
        addLocalized('/product/' + product.id + '/');
      }
    }
  }

  for (const { before, after } of changes) {
    if (after.kind !== 'product' && after.kind !== 'translation') continue;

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
    const oldProduct = before?.kind === 'product' ? before.content?.value : undefined;
    if (after.kind === 'product') routes.add('/llms-full.txt');
    if (oldProduct) addMembership(oldProduct);
    if (after.kind === 'translation' || before?.position !== after.position || blogProduct(oldProduct) !== blogProduct(activeProduct)) {
      for (const article of articles) {
        if ((activeProduct && articleMatches(article, activeProduct)) || (oldProduct && articleMatches(article, oldProduct))) {
          articleRoutes(article).forEach(route => routes.add(route));
        }
      }
    }
    addCategory('/category/');
    addLocalized('/search/');
    routes.add('/sitemap.xml');
  }
  if (!sharedProductShelves) {
    for (const id of changedProductShelves(document.catalog.products, changes, popularItems)) {
      addLocalized('/product/' + id + '/');
    }
  }
  const browse = changedCategoryBrowsePages(document.catalog.products, changes, categoryRoutes);
  return { routes: [...routes, ...browse.rendered], removed: [...[...removed].filter(route => !routes.has(route)), ...browse.removed] };
}
