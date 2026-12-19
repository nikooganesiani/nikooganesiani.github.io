const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { normalizeCatalog, productFrontMatter, generatePages } = require('../generate_pages.js');
const { buildStorefrontLocales } = require('../scripts/build-storefront-locales.cjs');
const product = { id: 'test-item', name: 'ტესტი "quoted"\nNew line', sku: '12345', price: '79', oldPrice: '99', images: [] };
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('All storefront scripts parse before shipping', () => {
  function check(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) check(full);
      else if (entry.name.endsWith('.js')) new vm.Script(fs.readFileSync(full, 'utf8'), { filename: full });
    }
  }
  check(path.join(__dirname, '../assets/js'));
  new vm.Script(read('capi.js'));
});

test('Catalog generation rejects missing, duplicate and unsafe product IDs', () => {
  assert.throws(() => normalizeCatalog({ products: [] }), /empty shop/);
  assert.throws(() => normalizeCatalog({ products: [product, product] }), /Duplicate/);
  assert.throws(() => normalizeCatalog({ products: [{ ...product, id: '../escape' }] }), /Invalid product ID/);
  assert.throws(() => normalizeCatalog({ products: [{ ...product, price: '-1' }] }), /Invalid product price/);
  assert.equal(normalizeCatalog({ products: [product] }).length, 1);
});

test('Generated YAML preserves Georgian text, quotes, line breaks and canonical product identity', () => {
  const result = productFrontMatter(product);
  const values = Object.fromEntries(result.split('\n').filter(line => line.includes(': ')).map(line => {
    const index = line.indexOf(': ');
    return [line.slice(0, index), JSON.parse(line.slice(index + 2))];
  }));
  assert.equal(values.name, product.name);
  assert.equal(values.product_id, product.id);
  assert.equal(values.price, '79');
});

test('Localized product routes survive a pending description or name translation', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'enka-locales-'));
  assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const name of ['_data', '_pages', 'info']) fs.mkdirSync(path.join(root, name));
  for (const file of ['index.html', '404.html', '_pages/category.html', '_pages/search.html', '_data/catalog_editorial.json']) {
    fs.writeFileSync(path.join(root, file), read(file));
  }
  const catalog = { products: [{ ...product, description: 'ახალი აღწერა' }] };
  const translations = {
    ru: { products: [{ ...product, description: 'ახალი აღწერა', specs: { Модель: 'Z55', Цвет: 'ნარინჯისფერი' } }] },
    en: { products: [{ ...product, name: 'Smartwatch', description: 'ახალი აღწერა', specs: { Model: 'Z55' } }] }
  };
  const labels = buildStorefrontLocales(root, catalog, translations, catalog.products, productFrontMatter);
  assert.equal(labels.en[product.id].url, '/en/product/test-item/');
  assert.equal(labels.ru[product.id].url, '/ru/product/test-item/');
  const page = locale => fs.readFileSync(path.join(root, '_pages/generated-storefront', locale + '-product-test-item.html'), 'utf8');
  assert.match(page('en'), /^name: "Smartwatch"$/m);
  assert.match(page('en'), /^description: ""$/m);
  assert.match(page('en'), /^longDescription: "ახალი აღწერა"$/m);
  assert.match(page('en'), /^product_description_locale: "ka"$/m);
  assert.match(page('en'), /^specs: {"Model":"Z55"}$/m);
  assert.doesNotMatch(page('en'), /^robots:/m);
  assert.match(page('ru'), /^robots: "noindex, follow"\nsitemap: false$/m);
  assert.match(page('ru'), /^specs: {"Модель":"Z55"}$/m);

  translations.ru.products[0].name = 'Умные часы';
  translations.ru.products[0].description = 'Часы с оранжевым ремешком.';
  buildStorefrontLocales(root, catalog, translations, catalog.products, productFrontMatter);
  assert.match(page('ru'), /^permalink: "\/ru\/product\/test-item\/"$/m);
  assert.match(page('ru'), /^description: "Часы с оранжевым ремешком\."$/m);
  assert.doesNotMatch(page('ru'), /^product_description_locale:/m);
  assert.doesNotMatch(page('ru'), /^robots:/m);
});

test('Regeneration removes stale generated pages and preserves manually authored pages', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'enka-generator-'));
  assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, '_products'));
  fs.writeFileSync(path.join(root, '_products/stale.md'), productFrontMatter({ ...product, id: 'stale' }));
  fs.writeFileSync(path.join(root, '_products/manual.md'), '---\nlayout: product\n---\nManual');
  const catalogFile = path.join(root, 'catalog.json');
  fs.writeFileSync(catalogFile, JSON.stringify({ products: [product] }));
  await generatePages({ root, catalogFile });
  assert.ok(fs.existsSync(path.join(root, '_products/test-item.md')));
  assert.ok(fs.existsSync(path.join(root, '_products/manual.md')));
  assert.ok(!fs.existsSync(path.join(root, '_products/stale.md')));
});

function catalogContext(fetch, storage = { getItem: () => null, setItem() {} }, locale = 'ka') {
  const context = vm.createContext({ window: { CATALOG_API_URL: 'https://example.test/catalog' }, location: { origin: 'https://example.test' }, sessionStorage: storage, fetch, AbortController, AbortSignal, URL, setTimeout, clearTimeout, document: { addEventListener() {} } });
  context.window.enkaI18n = { locale };
  vm.runInContext(read('assets/js/global/catalog.js'), context);
  return context;
}

test('Concurrent homepage, search and favorites requests share one catalog request', async () => {
  let calls = 0;
  const context = catalogContext(async () => { calls++; return { ok: true, json: async () => ({ products: [product] }) }; });
  const [first, second] = await Promise.all([context.window.fetchCatalogCached(), context.window.fetchCatalogCached()]);
  assert.equal(calls, 1);
  assert.equal(first, second);
  await context.window.fetchCatalogCached();
  assert.equal(calls, 1);
});

test('Prepared storefront shelves share product requests and resolve old SKU selections without the catalog download', async () => {
  const requests = [];
  const context = catalogContext(async url => {
    requests.push(new URL(url).pathname);
    if (url.includes('/v1/products/test-item')) return { ok: true, json: async () => product };
    if (url.includes('/v1/products/12345')) return { status: 404 };
    if (url.includes('/v1/search?')) return { ok: true, json: async () => ({ products: [product] }) };
    throw Error('Unexpected full catalog request');
  }, undefined, 'ru');
  Object.assign(context.window, { ENKA_RELEASE_CATALOG: true, ENKA_RELEASE_SEARCH: true, enkaSearchQueryForms: value => [value] });
  const [popular, recent] = await Promise.all([
    context.window.fetchCatalogSelection(['test-item']),
    context.window.fetchCatalogSelection(['12345', 'test-item'])
  ]);
  assert.deepEqual([...popular], [product]);
  assert.deepEqual([...recent], [product, product]);
  assert.deepEqual(requests, ['/v1/products/test-item', '/v1/products/12345', '/v1/search']);
});

test('Indexed search retries an unmatched swapped spelling and carries the same terms into paging', async () => {
  const requests = [];
  const context = catalogContext(async url => {
    const parsed = new URL(url);
    requests.push(parsed);
    const exact = parsed.searchParams.getAll('term').includes('tiffany');
    if (parsed.pathname === '/v1/listing') {
      return { ok: true, headers: { get: () => 'release' },
        json: async () => ({ products: [product], total: 250, page: 9, facets: {} }) };
    }
    return { ok: true, json: async () => ({ products: exact ? [product] : [], truncated: exact }) };
  }, undefined, 'en');
  vm.runInContext(read('assets/js/global/catalog-search.js'), context);
  const result = await context.window.fetchReleaseSearch('Tiffnay');
  assert.equal(result.products.length, 1);
  assert.equal(result.truncated, true);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].searchParams.get('term'), 'tiffnay');
  assert.ok(result.searchTerms.includes('tiffany') && result.searchTerms.length <= 8);
  assert.ok(context.window.enkaSearchCorrectionForms('coffe grnider').includes('coffe grinder'));
  const listing = await context.window.fetchReleaseListing({ query: 'Tiffnay', page: 9 }, 16,
    new AbortController().signal, result.searchTerms);
  assert.equal(listing.page, 9);
  assert.deepEqual(requests[2].searchParams.getAll('term'), [...result.searchTerms]);
  await context.window.fetchReleaseSearch('SKU12345');
  assert.equal(requests.length, 4, 'SKU misses do not try transposed words');
});

test('Homepage consumers share one localized request and campaign events keep the full catalog intact', async () => {
  const requests = [];
  const home = { snapshot: 'release:0', recommendations: [product.id], products: [product], store: { categories: [] } };
  const context = catalogContext(async url => {
    requests.push(new URL(url).pathname + new URL(url).search);
    if (url.includes('/v1/home')) return { ok: true, json: async () => home };
    return { ok: true, json: async () => ({ products: [product, { ...product, id: 'outside-home' }], _enkaStore: home.store }) };
  }, undefined, 'en');
  const events = new Map();
  context.window.addEventListener = (name, listener) => events.set(name, listener);
  context.window.ENKA_SCOPED_RELEASE = true;
  context.EnkaStoreEngine = { applyProducts: products => products };
  const applied = [];
  context.window.enkaStorefront = { apply(store, values, options) { applied.push(options.homeSnapshot); } };
  vm.runInContext(read('assets/js/global/catalog.js'), context);
  const [a, b] = await Promise.all([context.window.fetchReleaseHome(), context.window.fetchReleaseHome()]);
  assert.equal(a, b);
  assert.deepEqual(requests, ['/v1/home?lang=en']);
  assert.deepEqual(applied, ['release:0']);
  const full = await context.window.fetchCatalogCached();
  assert.deepEqual(requests, ['/v1/home?lang=en', '/catalog?lang=en']);
  const discounted = [{ ...product, price: '49' }];
  events.get('enka:prices-change')({ detail: { products: discounted, homeOnly: true } });
  assert.equal((await context.window.fetchReleaseHome()).products, discounted);
  assert.equal(full.products.length, 2);
  assert.deepEqual(applied, ['release:0']);
});

test('Catalog requests and cached responses stay separate for each native language', async () => {
  const cache = new Map(); const requests = [];
  const storage = { getItem: key => cache.get(key), setItem: (key, value) => cache.set(key, value) };
  const fetch = async url => { requests.push(url); return { ok: true, json: async () => ({ products: [product] }) }; };
  for (const locale of ['ru', 'en', 'ka']) {
    await catalogContext(fetch, storage, locale).window.fetchCatalogCached();
    await catalogContext(fetch, storage, locale).window.fetchCatalogCached();
  }
  assert.deepEqual(requests, ['https://example.test/catalog?lang=ru', 'https://example.test/catalog?lang=en', 'https://example.test/catalog']);
  assert.equal(cache.size, 3);
});

test('Each shared catalog response applies store settings once, including restoration from session storage', async () => {
  const cache = new Map();
  const storage = { getItem: key => cache.get(key), setItem: (key, value) => cache.set(key, value) };
  let requests = 0;
  const fetch = async () => { requests++; return {ok:true,json:async()=>({products:[product],_enkaStore:{categories:[]}})}; };
  for (let navigation = 0; navigation < 2; navigation++) {
    const context = catalogContext(fetch, storage);
    let prices = 0; let renders = 0;
    context.EnkaStoreEngine = {applyProducts(products) {prices++;return products;}};
    context.window.enkaStorefront = {apply() {renders++;}};
    const first = await context.window.fetchCatalogCached();
    for (let consumer = 0; consumer < 6; consumer++) assert.equal(await context.window.fetchCatalogCached(), first);
    assert.equal(prices,1); assert.equal(renders,1);
  }
  assert.equal(requests,1);
});

test('Failed and malformed catalog responses remain retryable', async () => {
  let calls = 0;
  const context = catalogContext(async () => { calls++; return calls === 1 ? { ok: false, status: 503 } : calls === 2 ? { ok: true, json: async () => ({ nope: [] }) } : { ok: true, json: async () => [product] }; });
  await assert.rejects(context.window.fetchCatalogCached(), /503/);
  await assert.rejects(context.window.fetchCatalogCached(), /Invalid catalog/);
  assert.equal((await context.window.fetchCatalogCached()).products.length, 1);
  assert.equal(calls, 3);
});

test('Catalog and product cards work with blocked storage and escape untrusted content', async () => {
  const context = catalogContext(async () => ({ ok: true, json: async () => [product] }), { getItem() { throw Error('blocked'); }, setItem() { throw Error('blocked'); } });
  await context.window.fetchCatalogCached();
  vm.runInContext(read('assets/js/product/card.js'), context);
  const html = context.window.createProductCardHTML({ ...product, id: "unsafe'\"", name: '<script>alert(1)</script>', images: ['javascript:alert(1)'] });
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!html.includes('javascript:'));
  assert.ok(html.includes('/img/no-image.svg'));
  assert.equal(context.window.safeProductLink('javascript:alert(1)'), '/');
});

test('Static and live cards put pricing above the product link and omit purchase controls', () => {
  const context = catalogContext();
  vm.runInContext(read('assets/js/product/card.js'), context);
  const pricedCards = [
    read('_includes/homepage/product-card.html'),
    context.window.createProductCardHTML(product),
    context.window.createProductCardHTML({ ...product, stockStatus: 'out_of_stock' })
  ];
  for (const html of pricedCards) {
    assert.match(html, /class="product-card-price [\s\S]*<del\b[\s\S]*<a href="[^"]+" class="product-name /);
    assert.doesNotMatch(html, /ყიდვა|#inlineOrderForm|product-card-action|<button type="button" disabled/);
  }
  assert.match(pricedCards[2], /<span class="text-xs text-muted">არ არის მარაგში<\/span>/);
  const unpriced = context.window.createProductCardHTML({ ...product, price: '' });
  assert.match(unpriced, /ფასი ზუსტდება[\s\S]*class="product-name /);
});

test('Static and live cards advertise the same variants and keep other photos on demand', () => {
  const first = 'https://img.example.test/0ad4c817-c4e4-47ef-be7b-6d76ba7a9db3.webp';
  const second = 'https://img.example.test/584f6a73-f018-4eab-bf55-d962988ae39f.webp';
  const data = { ...product, images: [first, second], cardImages: { [first]: 800, [second]: 480 } };
  const context = catalogContext();
  for (const file of ['admin/public/card-images.js', 'assets/js/product/card.js']) vm.runInContext(read(file), context);
  const html = context.window.createProductCardHTML(data);
  const metadata = productFrontMatter(data).split('\n').find(line => line.startsWith('card_srcsets: '));
  const expected = JSON.parse(metadata.slice('card_srcsets: '.length));
  assert.match(html, new RegExp(`\\ssrcset="${expected[first]}"`));
  assert.ok(html.includes(`data-card-srcset="${expected[second]}"`));
  assert.ok(html.includes(`data-card-src="${second}"`));
  const legacy = context.window.createProductCardHTML({ ...product, images: [first] });
  assert.ok(legacy.includes(`src="${first}"`));
  assert.doesNotMatch(legacy, /\ssrcset=/);
});

test('Card photo previews ignore a pending image after the pointer leaves', async () => {
  let finishDecoding;
  const decoded = new Promise(resolve => { finishDecoding = resolve; });
  const first = { complete: true, dataset: {} };
  const second = {
    complete: false, dataset: { cardSrc: '/second.webp' },
    decode: () => decoded, removeAttribute() { delete this.dataset.cardSrc; }
  };
  const scrolls = [];
  const track = {
    scrollLeft: 0, clientWidth: 100, isConnected: true,
    children: [first, second].map((image, index) => ({ offsetLeft: index * 108, querySelector: () => image })),
    scrollTo: ({ left, behavior }) => scrolls.push([left, behavior])
  };
  let selected;
  const indicators = {
    children: [0, 1].map(index => ({ classList: { toggle: (_name, active) => { if (active) selected = index; } } }))
  };
  const media = {
    getBoundingClientRect: () => ({ left: 0, width: 100 }),
    querySelector: selector => selector === '.product-images-track' ? track : indicators
  };
  const listeners = {};
  const context = vm.createContext({
    window: { matchMedia: query => ({ matches: !query.includes('prefers-reduced-motion') }) },
    document: { addEventListener: (type, fn) => { listeners[type] = fn; } }
  });
  vm.runInContext(read('assets/js/product/card.js'), context);
  const pointer = { pointerType: 'mouse', clientX: 90, target: { closest: () => media } };
  listeners.pointermove(pointer);
  assert.equal(selected, 1);
  assert.deepEqual(scrolls, []);
  assert.equal(second.loading, 'eager');
  listeners.pointerout(pointer);
  assert.equal(selected, 0);
  finishDecoding();
  await new Promise(setImmediate);
  assert.deepEqual(scrolls, [[0, 'smooth']]);

  second.complete = true;
  listeners.pointermove(pointer);
  assert.deepEqual(scrolls.at(-1), [108, 'smooth']);
});

function orderGuardContext(fetch) {
  const store = new Map();
  const context = vm.createContext({
    window: { fetch }, Response, URL, crypto: require('node:crypto').webcrypto, console: { warn() {}, error() {} }, setTimeout: () => 0, clearTimeout() {},
    localStorage: { getItem: key => store.get(key) || null, setItem: (key, value) => store.set(key, value) },
    document: { get cookie() { return ''; }, set cookie(_) {}, getElementById() { return { style: {}, textContent: '' }; } },
    location: { hostname: 'localhost', protocol: 'http:', pathname: '/' }
  });
  vm.runInContext(read('capi.js'), context);
  return context;
}
const request = { method: 'POST', body: JSON.stringify({ name: 'Test', phone: '+995555123456', product_id: 'test-item' }) };

test('Failed order requests release the duplicate guard so a retry can succeed', async () => {
  let calls = 0;
  const context = orderGuardContext(async () => new Response('{}', { status: ++calls === 1 ? 503 : 200 }));
  assert.equal((await context.window.fetch('https://form-handler.enkaelectronics.com.ge', request)).status, 503);
  assert.equal((await context.window.fetch('https://form-handler.enkaelectronics.com.ge', request)).status, 200);
  assert.equal(calls, 2);
  assert.equal((await context.window.fetch('https://form-handler.enkaelectronics.com.ge', request)).status, 429);
  assert.equal(calls, 2);
});

test('Network errors release the order guard and allow a fresh attempt', async () => {
  let calls = 0;
  const context = orderGuardContext(async () => { if (++calls === 1) throw Error('offline'); return new Response('{}'); });
  await assert.rejects(context.window.fetch('https://form-handler.enkaelectronics.com.ge', request), /offline/);
  assert.equal((await context.window.fetch('https://form-handler.enkaelectronics.com.ge', request)).status, 200);
});

test('Explicit application errors with HTTP 200 release the order guard', async () => {
  let calls = 0;
  const context = orderGuardContext(async () => new Response(JSON.stringify(++calls === 1 ? { success: false, error: 'unavailable' } : { success: true })));
  await context.window.fetch('https://form-handler.enkaelectronics.com.ge', request);
  const response = await context.window.fetch('https://form-handler.enkaelectronics.com.ge', request);
  assert.equal(response.status, 200);
  assert.equal(calls, 2);
});

test('Published catalog translations remain authoritative without any interface-dictionary overlay', async () => {
  const approved = { ...product, name: 'Server approved name', description: 'Server approved description', specs: { Power: '900 W' } };
  const context = catalogContext(async () => ({ ok: true, json: async () => ({ products: [approved] }) }), undefined, 'en');
  context.window.enkaI18n.product = () => { throw Error('Static catalog overlay must not run'); };
  const result = await context.window.fetchCatalogCached();
  assert.equal(result.products[0].name, approved.name);
  assert.equal(result.products[0].description, approved.description);
  assert.deepEqual(result.products[0].specs, approved.specs);
});
