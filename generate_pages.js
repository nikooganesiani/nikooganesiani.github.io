const fs = require('node:fs');
const path = require('node:path');
const { buildLocalizations } = require('./scripts/build-localizations.cjs');
const { buildStoreContent } = require('./scripts/build-store-content.cjs');
const { buildBlog } = require('./scripts/build-blog.cjs');
const { buildStorefrontLocales, fetchPublishedCatalog } = require('./scripts/build-storefront-locales.cjs');
const { siteOrigin, migrateStorefrontUrls } = require('./scripts/storefront-urls.cjs');
require('./admin/public/card-images.js');

function parsePrice(value) {
  const raw = String(value ?? '').replace(/₾/g, '').replace(/\s/g, '').replace(',', '.');
  return /^\d+(?:\.\d{1,2})?$/.test(raw) ? Number(raw) : NaN;
}

function normalizeStock(value) {
  const stock = String(value || 'in_stock').trim().toLowerCase();
  if (stock === 'out_of_stock' || stock === 'მარაგი ამოიწურა') return 'out_of_stock';
  if (stock === 'soon' || stock.includes('მალე')) return 'soon';
  return ['in_stock', 'მარაგშია'].includes(stock) ? 'in_stock' : 'unavailable';
}

function normalizeMedia(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value, siteOrigin);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
    if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'www.youtu.be'].includes(url.hostname)) {
      const id = url.hostname.endsWith('youtu.be') ? url.pathname.slice(1) : url.searchParams.get('v') || url.pathname.match(/^\/(?:embed|shorts)\/([^/]+)/)?.[1];
      return /^[\w-]{11}$/.test(id || '') ? 'https://www.youtube.com/watch?v=' + id : null;
    }
    return url.href;
  } catch { return null; }
}

function normalizeCatalog(data) {
  const products = Array.isArray(data) ? data : data?.products;
  if (!Array.isArray(products) || !products.length) throw new Error('Catalog must contain products; refusing to build an empty shop.');
  const seen = new Set();
  for (const product of products) {
    if (!product || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(String(product.id || ''))) throw new Error('Invalid product ID.');
    if (seen.has(String(product.id))) throw new Error('Duplicate product ID: ' + product.id);
    if (typeof product.name !== 'string' || !product.name.trim()) throw new Error('Product name is required: ' + product.id);
    if (!Number.isFinite(parsePrice(product.price))) throw new Error('Invalid product price: ' + product.id);
    seen.add(String(product.id));
  }
  return products;
}

function productPageMetadata(product, page = {}, { cardOnly = false, includeDescription = false } = {}) {
  const rawImages = Array.isArray(product.images) ? product.images : [product.image];
  const cardImages = globalThis.EnkaCardImages;
  const cardSrcsets = Object.fromEntries(rawImages.flatMap(source => {
    const normalized = normalizeMedia(source);
    const candidates = cardImages.srcset(source, product.cardImages?.[source]);
    return normalized && candidates ? [[normalized, candidates]] : [];
  }));
  return {
    generated: true,
    layout: 'product',
    id: product.id,
    product_id: product.id,
    sku: product.sku || product.id,
    name: product.name,
    product_name: product.name,
    title: product.name,
    brand: product.brand || 'ENKA Shop',
    price: String(parsePrice(product.price)),
    oldPrice: parsePrice(product.oldPrice) > parsePrice(product.price) ? String(parsePrice(product.oldPrice)) : '',
    stockStatus: normalizeStock(product.stockStatus),
    ...(product.offer_id ? { offer_id: product.offer_id } : {}),
    images: [...new Set(rawImages.map(normalizeMedia).filter(Boolean))],
    ...(Object.keys(cardSrcsets).length ? { card_srcsets: cardSrcsets, card_image_sizes: cardImages.sizes } : {}),
    ...(!cardOnly ? {
      ...(product.deliveryRates ? { delivery_rates: product.deliveryRates, delivery_summary: product.deliverySummary } : {}),
      specs: product.specs && typeof product.specs === 'object' ? product.specs : {},
      description: product.description || '',
      longDescription: product.longDescription || product.description || '',
      warranty: product.warranty || ''
    } : {}),
    ...(cardOnly && includeDescription ? { description: product.description || '' } : {}),
    categories: Array.isArray(product.categories) ? product.categories.filter(value => typeof value === 'string') : [],
    subcategories: Array.isArray(product.subcategories) ? product.subcategories.filter(value => typeof value === 'string') : [],
    ...page
  };
}

function productFrontMatter(product, page) {
  // JSON is valid YAML and safely preserves quotes, newlines and Georgian text.
  return '---\n' + Object.entries(productPageMetadata(product, page)).map(([key, value]) => key + ': ' + JSON.stringify(value)).join('\n') + '\n---\n';
}

async function generatePages({ catalogFile, localeFiles = {}, catalogs, root = process.cwd(), now = Date.now(), virtualProducts } = {}) {
  let data;
  let translations;
  if (catalogs) {
    const { ka, ...localized } = catalogs;
    data = ka;
    translations = localized;
  } else if (catalogFile) {
    data = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));
    translations = Object.fromEntries(Object.entries(localeFiles).filter(([, file]) => file)
      .map(([locale, file]) => [locale, JSON.parse(fs.readFileSync(file, 'utf8'))]));
  } else ({ data, translations } = await fetchPublishedCatalog());
  if (!catalogs) {
    data = migrateStorefrontUrls(data);
    translations = migrateStorefrontUrls(translations);
  }
  normalizeCatalog(data);
  if (data._enkaPublication?.blog && !Array.isArray(data._enkaBlog)) throw new Error('Published blog is missing. Use the blog-enabled catalog API or a published Studio export.');
  const { deliveryRates, deliverySummary } = await import('./admin/public/delivery.js');
  const delivery = data._enkaStore?.delivery;
  const products = (await buildStoreContent(data, root, now)).map(product => {
    if (!delivery && !product.delivery) return product;
    const rates = deliveryRates(delivery, product);
    return { ...product, deliveryRates: rates, deliverySummary: deliverySummary(rates) };
  });
  const localizedProducts = buildStorefrontLocales(root, data, translations, products, productFrontMatter, virtualProducts && {
    rows: virtualProducts.localized, selectedIds: virtualProducts.selectedIds, metadata: productPageMetadata
  });
  await buildBlog(data._enkaBlog, products, root, localizedProducts);
  buildLocalizations(root);
  const productsDir = path.join(root, '_products');
  fs.mkdirSync(productsDir, { recursive: true });
  if (virtualProducts) {
    for (const product of products) {
      virtualProducts.georgian.push(productPageMetadata(product, {}, {
        cardOnly: virtualProducts.selectedIds && !virtualProducts.selectedIds.has(product.id),
        includeDescription: virtualProducts.catalogText
      }));
    }
  } else {
    for (const product of products) fs.writeFileSync(path.join(productsDir, product.id + '.md'), productFrontMatter(product));
  }
  const current = new Set(virtualProducts ? [] : products.map(product => product.id + '.md'));
  for (const file of fs.readdirSync(productsDir)) {
    if (!file.endsWith('.md') || current.has(file)) continue;
    const fullPath = path.join(productsDir, file);
    if (/^---\r?\ngenerated: true\r?\n/.test(fs.readFileSync(fullPath, 'utf8'))) fs.unlinkSync(fullPath);
  }
  console.log('Generated ' + products.length + ' product pages.');
  return products;
}

module.exports = { normalizeCatalog, productFrontMatter, generatePages, parsePrice, normalizeStock, normalizeMedia };
if (require.main === module) {
  const option = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined;
  generatePages({ catalogFile: option('--catalog-file'), localeFiles: { ru: option('--catalog-ru'), en: option('--catalog-en') } })
    .then(async products => { await require('./scripts/build-category-photo-masks.cjs').buildCategoryPhotoMasks(products); return products; })
    .then(products => require('./scripts/build-photo-index.cjs').buildPhotoIndex(products, require('sharp')))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
