import { feed } from '../catalog-api-v2.mjs';
import { localizedProduct, storeEngine } from '../public/model.js';
import { publishedArticles } from '../public/blog-model.js';
import { deliveryRates } from '../public/delivery.js';
import { removeRetiredDeliveryTexts } from '../public/delivery-texts.js';
import storefrontUrls from '../../scripts/storefront-urls.cjs';

const languages = ['ka', 'ru', 'en'];
const recommendationLimit = 320;

function recommendationProducts(products) {
  if (products.length <= recommendationLimit) return products;
  const sections = new Map();
  for (const product of products) {
    if (!(Number(String(product.price).replace(',', '.')) > 0) || !['in_stock', 'მარაგშია'].includes(String(product.stockStatus || 'in_stock').trim())) continue;
    const key = product.subcategories?.[0] || product.categories?.[0] || '';
    if (!sections.has(key)) sections.set(key, []);
    const items = sections.get(key);
    if (items.length < recommendationLimit) items.push(product);
  }
  const selected = [];
  let remaining = [...sections.values()];
  for (let index = 0; remaining.length && selected.length < recommendationLimit; index++) {
    remaining = remaining.filter(items => index < items.length);
    for (const items of remaining) {
      selected.push(items[index]);
      if (selected.length === recommendationLimit) break;
    }
  }
  return selected;
}

function homepageSelection({ products, _enkaStore: store }, now) {
  const blocks = storeEngine.homeLayout(store).filter(block => block.enabled);
  const recommendations = blocks.some(block => block.type === 'recommendations') ? recommendationProducts(products).map(product => product.id) : [];
  const included = new Set(recommendations);
  for (const block of blocks) {
    if (block.type !== 'products' && block.type !== 'category') continue;
    for (const product of storeEngine.homeProducts(block, products, store).products) included.add(product.id);
  }
  const campaigns = (store?.campaigns || []).filter(rule => (!rule.endsAt || Date.parse(rule.endsAt) > now) &&
    blocks.some(block => block.type === 'campaign' && (block.sourceId ? block.sourceId === rule.id : rule.showRow)));
  // Keep the cards needed by future promotions so an open tab can update at the boundary while offline.
  const scheduled = campaigns.map(rule => ({ ...rule, startsAt: '', endsAt: '' }));
  for (const row of storeEngine.rows(products, { campaigns: scheduled }, now, true)) {
    for (const product of row.products) included.add(product.id);
  }
  return { included, recommendations };
}

function homepageCard(product) {
  const { id, sku, name, brand, price, oldPrice, stockStatus, categories, subcategories, images, cardImages, _enkaBase } = product;
  return { id, sku, name, brand, price, oldPrice, stockStatus, categories, subcategories, images, cardImages, _enkaBase };
}

export function catalogFromStudio(draft, { id, revision, now = Date.now() }) {
  const document = storefrontUrls.migrateStorefrontUrls(draft);
  const store = document.store;
  if (store) storeEngine.migrateBanners(store);
  removeRetiredDeliveryTexts(store);
  const { _enkaBlog, _enkaPublication, _enkaStore, ...catalog } = document.catalog;
  const products = store ? storeEngine.applyProducts(catalog.products, store, now) : catalog.products;
  const articles = document.blog ? publishedArticles(document.blog) : undefined;
  const publication = { releaseKey: id, revision, source: 'studio-postgres', ...(articles ? { blog: true } : {}) };

  return Object.fromEntries(languages.map(locale => [locale, {
    ...catalog,
    products: locale === 'ka' ? products : products.map(product => localizedProduct(document, product, locale)),
    ...(store ? { _enkaStore: store } : {}),
    _enkaPublication: publication,
    ...(articles ? { _enkaBlog: articles } : {})
  }]));
}

export function storefrontDataArtifacts(catalogs, site, productIds, now = Date.now()) {
  const artifacts = {};
  const snapshot = catalogs.ka._enkaPublication.homeSnapshot;
  const home = snapshot ? homepageSelection(catalogs.ka, now) : null;
  for (const locale of languages) {
    const lang = locale === 'ka' ? '' : 'lang=' + locale;
    const { _enkaBlog, ...publicCatalog } = catalogs[locale];
    const query = lang ? '?' + lang : '';
    artifacts['/catalog' + query] = {
      body: JSON.stringify(publicCatalog), contentType: 'application/json; charset=utf-8'
    };
    artifacts['/catalog?' + (lang ? lang + '&' : '') + 'include=blog'] = {
      body: JSON.stringify({ ...publicCatalog, _enkaBlog: _enkaBlog ?? [] }),
      contentType: 'application/json; charset=utf-8'
    };
    artifacts['/v1/feed.xml' + query] = {
      body: feed(publicCatalog, site), contentType: 'application/xml; charset=utf-8'
    };
    if (home) {
      artifacts['/v1/home' + query] = {
        body: JSON.stringify({
          snapshot, recommendations: home.recommendations,
          products: publicCatalog.products.filter(product => home.included.has(product.id)).map(homepageCard),
          store: publicCatalog._enkaStore && storeEngine.storefrontSettings(publicCatalog._enkaStore, locale)
        }),
        contentType: 'application/json; charset=utf-8'
      };
    }
    for (const product of publicCatalog.products) {
      if (productIds && !productIds.has(product.id)) continue;
      artifacts['/v1/products/' + encodeURIComponent(product.id) + query] = {
        body: JSON.stringify({ ...product, deliveryRates: deliveryRates(publicCatalog._enkaStore?.delivery, product) }), contentType: 'application/json; charset=utf-8'
      };
    }
  }
  return artifacts;
}
