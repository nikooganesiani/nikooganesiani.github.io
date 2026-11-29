import { feed } from '../catalog-api-v2.mjs';
import { localizedProduct, storeEngine } from '../public/model.js';
import { publishedArticles } from '../public/blog-model.js';

const languages = ['ka', 'ru', 'en'];

export function catalogFromStudio(document, { id, revision, now = Date.now() }) {
  const store = document.store ? structuredClone(document.store) : undefined;
  if (store) storeEngine.migrateBanners(store);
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

export function storefrontDataArtifacts(catalogs, site, productIds) {
  const artifacts = {};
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
    for (const product of publicCatalog.products) {
      if (productIds && !productIds.has(product.id)) continue;
      artifacts['/v1/products/' + encodeURIComponent(product.id) + query] = {
        body: JSON.stringify(product), contentType: 'application/json; charset=utf-8'
      };
    }
  }
  return artifacts;
}
