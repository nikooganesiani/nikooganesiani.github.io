import { createRequire } from 'node:module';
import { gunzipSync } from 'node:zlib';

const { catalogSearchTerms } = createRequire(import.meta.url)('../../assets/js/global/catalog-search.js');
const languages = ['ka', 'ru', 'en'];
const routePattern = /^\/v1\/products\/([A-Za-z0-9_-]+)(?:\?lang=(ru|en))?$/;
const stock = value => {
  const status = String(value || 'in_stock').trim().toLowerCase();
  return ['out_of_stock', 'მარაგი ამოიწურა'].includes(status) ? 'out_of_stock' : status;
};

const readProduct = artifact => JSON.parse(artifact.encoding === 'gzip' ? gunzipSync(artifact.body) : artifact.body);
const listingPrice = value => {
  const normalized = String(value ?? '').replace(/₾|\s/g, '').replace(',', '.');
  const number = Number(normalized);
  return /^\d+(?:\.\d{1,2})?$/.test(normalized) && Number.isFinite(number) ? number : 0;
};

function project(original) {
  const { id, sku, name, brand, price, oldPrice, images, cardImages, stockStatus, categories, subcategories } = original;
  const thumbnails = images?.slice(0, 2);
  return {
    id, sku, name, brand, price, oldPrice, images: thumbnails,
    cardImages: cardImages && Object.fromEntries((thumbnails || []).filter(image => cardImages[image]).map(image => [image, cardImages[image]])),
    stockStatus, categories, subcategories
  };
}

function listingAttributes(specs) {
  return Object.fromEntries(Object.entries(specs || {}).flatMap(([key, value]) => {
    key = key.trim();
    value = String(value).trim().replace(/\s+/g, ' ');
    return key && key.length <= 100 && value && value.length <= 80
      && !/^(brand|model|sku|ბრენდი|მოდელი|бренд|модель)$/iu.test(key) ? [[key, value]] : [];
  }));
}

export async function prepareStorefrontSearch(repository, revision, document, routes, positions) {
  const localeLabels = Object.fromEntries(languages.map(locale => [locale, {}]));
  const byProduct = new Map();
  positions ??= new Map(document.catalog.products.map((product, position) => [product.id, position * 1024]));
  for (const [route, variants] of Object.entries(routes)) {
    const match = routePattern.exec(route);
    if (!match) continue;
    const [, site_id, locale = 'ka'] = match;
    const row = byProduct.get(site_id) ?? { site_id, names: {}, variants: null };
    byProduct.set(site_id, row);
    if (!variants?.length) continue;
    const original = readProduct(variants[0]);
    row.names[locale] = original.name;
    const listing = row.names._listing ??= { attributes: {}, position: positions.get(site_id) };
    listing.attributes[locale] = listingAttributes(original.specs);
    localeLabels[locale][site_id] = { name: original.name };
    if (locale === 'ka') {
      const additionalImages = (original.images || []).slice(2);
      if (additionalImages.length) {
        listing.additionalImages = additionalImages;
        if (original.cardImages) {
          listing.additionalCardImages = Object.fromEntries(additionalImages.filter(image => original.cardImages[image])
            .map(image => [image, original.cardImages[image]]));
        }
      }
      listing.brandLabel = String(original.brand || '').trim();
      listing.brandKey = listing.brandLabel.toLowerCase();
      row.variants = variants.map((artifact, index) => {
        const product = index === 0 ? original : readProduct(artifact);
        const price = listingPrice(product.price);
        const oldPrice = listingPrice(product.oldPrice);
        return { startsAt: artifact.startsAt, product: project(product), price, oldPrice };
      });
    }
  }
  const indexed = [...byProduct.values()];
  for (const row of indexed) {
    if (!row.variants?.length && Object.keys(row.names).length) throw new Error('Search projection is missing its Georgian base product');
    const attributes = row.names._listing?.attributes;
    if (attributes) for (const locale of ['ru', 'en']) {
      if (JSON.stringify(attributes[locale]) === JSON.stringify(attributes.ka)) delete attributes[locale];
    }
  }
  const targets = indexed.flatMap(row => row.variants ? [row.variants[0].product] : []);
  const terms = catalogSearchTerms(targets, {
    ENKA_STORE: document.store, ENKA_CATALOG_LABELS_BY_LOCALE: localeLabels,
    productStock: stock
  });
  for (let offset = 0; offset < indexed.length; offset += 100) {
    const cards = indexed.slice(offset, offset + 100).map(row => {
      const documentTerms = terms.get(row.site_id) || '';
      return { ...row, terms: documentTerms, variants: documentTerms ? row.variants : null };
    });
    await repository.prepareSearch(revision, cards);
  }
}
