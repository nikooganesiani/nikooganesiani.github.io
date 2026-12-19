import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { storefrontRoutePlan } from '../server/storefront-route-plan.mjs';
import { changedStorefrontShelves } from '../server/product-shelf-plan.mjs';
import { categoryBrowseSize } from '../../workers/storefront/category-browse.mjs';
import { publicationDispatcher } from '../server/dispatch-publication.mjs';
import { publishStorefrontTemplates } from '../server/run-storefront-publication.mjs';
import { publicationRetryDue } from '../public/publication-state.js';
import { newArticle } from '../public/blog-model.js';
import { storefrontSitemaps } from '../server/storefront-sitemap.mjs';
import { verifyProductionRelease } from '../server/verify-storefront-release.mjs';
import { catalogFromStudio, storefrontDataArtifacts } from '../server/storefront-data.mjs';
import { storeEngine } from '../public/model.js';
import { serveStorefrontRelease } from '../../workers/storefront/release-reader.mjs';
import { serveStorefrontSearch } from '../../workers/storefront/search.mjs';
import { prepareOrderOffers, storefrontOrderOffer } from '../../workers/storefront/order-offers.mjs';
import {
  activateStorefrontRelease, addRetiredStorefrontRoutes, prepareStorefrontRelease, readActiveRelease, rollbackStorefrontRelease
} from '../../workers/storefront/release-storage.mjs';

const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler/package.json'))('miniflare');
const workerDirectory = new URL('../../workers/storefront/', import.meta.url);
const variant = (body, contentType = 'text/html; charset=utf-8', startsAt = null) => ({ startsAt, body, contentType });

test('Production verification opens product URLs without following redirects and retries across activation', async () => {
  const productRequests = [];
  let catalogRequests = 0;
  const headers = { 'X-Enka-Publication': 'new-release' };
  const result = await verifyProductionRelease('new-release', {
    attempts: 2, retryDelay: 0,
    async fetchPage(address, { method, redirect }) {
      assert.equal(redirect, 'manual');
      const path = new URL(address).pathname;
      if (path === '/catalog') {
        assert.equal(method, 'GET');
        catalogRequests++;
        return Response.json({ products: [{ id: 'replacement' }] }, { headers });
      }
      if (!path.includes('/product/')) {
        assert.equal(method, 'HEAD');
        return new Response(null, { headers });
      }
      productRequests.push(path);
      assert.equal(method, 'GET');
      if (catalogRequests === 1 && path.startsWith('/en/')) return new Response(null, { status: 404, headers });
      const locale = path.match(/^\/(ru|en)\//)?.[1] ?? 'ka';
      return new Response(`<html lang="${locale}"><div id="productData" data-id="replacement"></div>`, { headers });
    }
  });
  assert.deepEqual(productRequests, [
    '/product/replacement/', '/ru/product/replacement/', '/en/product/replacement/',
    '/product/replacement/', '/ru/product/replacement/', '/en/product/replacement/'
  ]);
  assert.equal(result.length, 7);
});

test('Production verification reports whether a localized page is missing, redirected or serving the wrong release or language', async () => {
  const headers = { 'X-Enka-Publication': 'new-release' };
  for (const [broken, complaint] of [
    [() => new Response(null, { status: 404, headers }), /\/en\/product\/z55ultra\/","status":404/],
    [() => new Response(null, { status: 308, headers: { ...headers, Location: '/product/z55ultra/' } }), /\/en\/product\/z55ultra\/","status":308/],
    [() => new Response(null, { headers: { 'X-Enka-Publication': 'old-release' } }), /\/en\/product\/z55ultra\/","status":200,"release":"old-release"/],
    [() => new Response('<html lang="ka"><div id="productData" data-id="z55ultra"></div>', { headers }), /"expectedLanguage":"en","language":"ka"/]
  ]) {
    await assert.rejects(verifyProductionRelease('new-release', {
      attempts: 1,
      async fetchPage(address) {
        const path = new URL(address).pathname;
        if (path === '/catalog') return Response.json({ products: [{ id: 'another' }, { id: 'z55ultra' }] }, { headers });
        if (path === '/en/product/z55ultra/') return broken();
        if (!path.includes('/product/')) return new Response(null, { headers });
        const locale = path.startsWith('/ru/') ? 'ru' : 'ka';
        return new Response(`<html lang="${locale}"><div id="productData" data-id="z55ultra"></div>`, { headers });
      }
    }), complaint);
  }
});

test('Publishing templates rebuilds only the active catalog and keeps its price windows', async () => {
  const miniflare = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: 'export default { fetch() { return new Response() } }',
    compatibilityDate: '2026-11-01', r2Buckets: { STOREFRONT_RELEASES: 'test-template-release' }
  }));
  try {
    const bucket = await miniflare.getR2Bucket('STOREFRONT_RELEASES');
    const priceWindows = [Date.now() + 60000];
    const parent = await prepareStorefrontRelease(bucket, {
      id: 'active-catalog', draftRevision: 23, templateVersion: 'old', priceWindows,
      routes: { '/': [variant('Previous homepage')] }, sharedProductShelves: true
    });
    await activateStorefrontRelease(bucket, parent.id, null);
    const document = {
      catalog: { products: [{ id: 'kettle', name: 'Kettle', price: 49, images: [], categories: [], subcategories: [], specs: {} }] },
      translations: { ru: { products: {} }, en: { products: {} } }, attributes: {}
    };
    const reads = [];
    const settings = {
      bucket, templateVersion: 'updated',
      repository: { async snapshot(revision) { reads.push(revision); return { revision, document }; } },
      async build(snapshot, job, changes, rendering) {
        assert.equal(snapshot, document);
        assert.equal(job.draft_revision, 23);
        assert.equal(changes, null);
        assert.deepEqual(rendering, { sharedProductShelves: true, publishedPriceWindows: priceWindows });
        return { routes: { '/': [variant('Updated homepage and unchanged catalog')] }, requiredRoutes: ['/'], complete: true, priceWindows };
      }
    };
    await assert.rejects(publishStorefrontTemplates({ ...settings, async build() {
      return { routes: {}, requiredRoutes: ['/'], complete: true, priceWindows };
    } }), /artifact was not prepared/);
    assert.equal((await readActiveRelease(bucket)).id, parent.id);
    const result = await publishStorefrontTemplates(settings);
    assert.equal((await readActiveRelease(bucket)).id, result.id);
    const response = await serveStorefrontRelease(new Request('https://example.com/'), bucket);
    assert.equal(await response.text(), 'Updated homepage and unchanged catalog');
    assert.equal((await publishStorefrontTemplates(settings)).id, result.id);
    assert.deepEqual(reads, [23, 23]);
  } finally {
    await miniflare.dispose();
  }
});

test('A published catalog and feed migrate links and thumbnail keys without editing the Studio draft', () => {
  const oldImage = 'https://img.enkaelectronics.com.ge/kettle.webp';
  const image = 'https://img.enkashop.ge/kettle.webp';
  const draft = { catalog: { products: [{
    id: 'kettle', name: 'Kettle', price: 49, images: [oldImage],
    cardImages: { [oldImage]: { w240: 'https://img.enkaelectronics.com.ge/kettle-240.webp' } },
    description: '<a href="https://www.enkaelectronics.com.ge/info/warranty?q=1#top">Warranty</a>',
    external: 'https://enkaelectronics.com.ge.example/image'
  }] }, attributes: {}, translations: {} };
  const catalogs = catalogFromStudio(draft, { id: 'new-domain', revision: 1 });
  for (const { products: [product] } of Object.values(catalogs)) {
    assert.deepEqual(product.images, [image]);
    assert.ok(Object.hasOwn(product.cardImages, image));
    assert.equal(product.external, draft.catalog.products[0].external);
  }
  assert.equal(catalogs.ka.products[0].description, '<a href="https://enkashop.ge/info/warranty?q=1#top">Warranty</a>');
  assert.deepEqual(draft.catalog.products[0].images, [oldImage]);
  const artifacts = storefrontDataArtifacts(catalogs, 'https://enkashop.ge');
  assert.ok(artifacts['/v1/feed.xml'].body.includes('<g:link>https://enkashop.ge/product/kettle/</g:link>'));
  assert.ok(artifacts['/v1/feed.xml'].body.includes('<g:image_link>' + image + '</g:image_link>'));
});

test('Publication dispatch can restart an expired build without interrupting an active executor', async () => {
  let requests = 0;
  const dispatch = publicationDispatcher(
    { repository: 'test/storefront', reference: 'release', token: 'fixture', environment: 'staging' },
    async (url, request) => {
      assert.equal(new Request(url, request).redirect, 'manual', 'Cloudflare Workers must never follow a GitHub redirect');
      assert.deepEqual(JSON.parse(request.body), {
        ref: 'release', inputs: { target: 'staging', template_version: 'queued-template' }
      });
      requests++;
      return new Response(null, { status: 204 });
    }
  );
  await dispatch({ stage: 'building', lease_until: '2100-01-01T00:00:00Z' });
  await dispatch({ stage: 'published', lease_until: '2000-01-01T00:00:00Z' });
  assert.equal(requests, 0);
  await dispatch({ stage: 'building', lease_until: '2000-01-01T00:00:00Z', template_version: 'queued-template' });
  await dispatch({ stage: 'prepared', lease_until: '2000-01-01T00:00:00Z', template_version: 'queued-template' });
  await dispatch({ stage: 'queued', template_version: 'queued-template' });
  assert.equal(requests, 3);
});

test('Publication retry waits for each dispatch without disturbing a running build', () => {
  const requested_at = '2026-11-29T08:00:00Z';
  const initialDispatch = Date.parse(requested_at);
  const retryDispatch = initialDispatch + 600_000;
  const queued = { stage: 'queued', requested_at };
  assert.equal(publicationRetryDue(queued, undefined, retryDispatch - 1), false);
  assert.equal(publicationRetryDue(queued, initialDispatch, retryDispatch), true);
  assert.equal(publicationRetryDue(queued, retryDispatch, retryDispatch), false);
  assert.equal(publicationRetryDue(queued, retryDispatch, retryDispatch + 600_000), true);
  const building = { stage: 'building', lease_until: '2026-11-29T09:00:00Z' };
  assert.equal(publicationRetryDue(building, initialDispatch, retryDispatch), false);
  assert.equal(publicationRetryDue(building, initialDispatch, Date.parse(building.lease_until)), true);
  assert.equal(publicationRetryDue({ ...building, stage: 'published' }, initialDispatch, Date.parse(building.lease_until)), false);
});

test('A sitemap with more than 50,000 entries is published behind the existing sitemap URL', () => {
  const entry = '<url><loc>https://example.test/product/example/</loc></url>';
  const xml = size => '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + entry.repeat(size) + '</urlset>';
  assert.deepEqual(storefrontSitemaps(xml(50_000), 'https://example.test'), { '/sitemap.xml': xml(50_000) });
  const maps = storefrontSitemaps(xml(50_001), 'https://example.test');
  assert.match(maps['/sitemap.xml'], /<sitemapindex /);
  assert.match(maps['/sitemap.xml'], /https:\/\/example\.test\/sitemap-2\.xml/);
  assert.equal([...maps['/sitemap-1.xml'].matchAll(/<url>/g)].length, 50_000);
  assert.equal([...maps['/sitemap-2.xml'].matchAll(/<url>/g)].length, 1);
});

test('Homepage data keeps campaign and curated cards exact while limiting the discovery pool', () => {
  const now = Date.parse('2026-11-29T08:00:00Z');
  const saleStarts = now + 60_000;
  const products = Array.from({ length: 1000 }, (_, index) => ({
    id: 'item-' + index, sku: String(index), name: 'Item ' + index, price: '49', oldPrice: '', images: [],
    categories: ['section-' + (index % 5)], subcategories: ['topic-' + (index % 11)], specs: { Color: 'White' },
    description: 'Description for the product page'
  }));
  const curated = { id: 'selection', type: 'products', enabled: true, limit: 2, productIds: ['item-998', 'item-999'] };
  const store = {
    heroes: [], categories: [], strings: { Hello: { ru: 'Привет', en: 'Hello' } },
    home: [curated, { enabled: true, type: 'campaign' }, { enabled: true, type: 'recommendations' }],
    campaigns: [{
      id: 'sale', enabled: true, percent: 20, startsAt: new Date(saleStarts).toISOString(), showRow: true,
      productIds: ['item-997'], excludeIds: []
    }]
  };
  const catalogs = catalogFromStudio({ catalog: { products }, attributes: {}, translations: {}, store }, { id: 'scale', revision: 4, now });
  catalogs.ka._enkaPublication.homeSnapshot = 'scale:' + now;
  const artifacts = storefrontDataArtifacts(catalogs, 'https://storefront.example', new Set(), now);
  const home = JSON.parse(artifacts['/v1/home?lang=ru'].body);
  assert.equal(home.snapshot, 'scale:' + now);
  assert.equal(home.recommendations.length, 320);
  assert.equal(new Set(home.products.filter(product => home.recommendations.includes(product.id))
    .map(product => product.subcategories[0])).size, 11);
  assert.equal(home.products.length, 323);
  assert.ok(!home.products.some(product => 'description' in product || 'specs' in product));
  assert.deepEqual(home.store.strings, { Hello: { ru: 'Привет' } });
  assert.deepEqual(storeEngine.homeProducts(curated, home.products, store).products.map(product => product.id), curated.productIds);
  const rowsAt = (list, time) => storeEngine.rows(storeEngine.applyProducts(list, store, time), store, time)
    .flatMap(row => row.products.map(({ id, price }) => ({ id, price })));
  assert.deepEqual(rowsAt(home.products, now), []);
  assert.deepEqual(rowsAt(home.products, saleStarts), rowsAt(products, saleStarts));
  assert.deepEqual(rowsAt(home.products, saleStarts), [{ id: 'item-997', price: '39' }]);
  assert.equal(JSON.parse(artifacts['/catalog?lang=ru'].body).products.length, 1000);
});

test('Category HTML updates the affected page and removes pages left empty by a deletion', () => {
  const products = Array.from({ length: categoryBrowseSize * 2 + 1 }, (_, index) => ({
    id: 'item-' + String(index).padStart(4, '0'), categories: ['kitchen'], subcategories: ['coffee'], price: '49'
  }));
  const catalog = { catalog: { products }, store: { categories: [{ id: 'kitchen', subs: [{ id: 'coffee' }] }] } };
  const row = value => ({ kind: 'product', key: value.id, content: { value } });
  const removed = value => ({ kind: 'product', key: value.id, content: null });
  const pageTwoProduct = products[categoryBrowseSize + 7];
  const changed = storefrontRoutePlan(catalog, [{ before: row({ ...pageTwoProduct, price: '55' }), after: row(pageTwoProduct) }]);
  assert.ok(changed.routes.includes('/llms-full.txt'), 'The full catalog text includes the current product price');
  assert.deepEqual(changed.routes.filter(route => route.startsWith('/category/') && route.includes('_browse')),
    ['/category/kitchen/_browse/2/', '/category/kitchen/coffee/_browse/2/', '/category/_browse/2/']);
  assert.equal(changed.removed.length, 0);
  const last = products.at(-1);
  const shorter = { ...catalog, catalog: { products: products.slice(0, -1) } };
  const deletion = storefrontRoutePlan(shorter, [{ before: row(last), after: removed(last) }]);
  assert.ok(deletion.routes.includes('/ru/category/kitchen/_browse/2/'), 'Previous page loses its next link');
  assert.ok(deletion.removed.includes('/en/category/kitchen/coffee/_browse/3/'));
  assert.ok(deletion.removed.includes('/category/_browse/3/'));
  assert.ok(deletion.routes.every(route => !route.endsWith('_browse/3/')));
});

test('Blog publishing refreshes article cards and archives only when their content changes', () => {
  const products = [{ id: 'kettle', categories: ['kitchen'] }, { id: 'washer', categories: ['homecare'] }];
  const previous = { ...newArticle(), slug: 'kettle-guide', status: 'published' };
  previous.placements.categoryIds = ['kitchen'];
  previous.editions.ka.blocks = [{ type: 'paragraph', text: 'Previous article body' }];
  previous.editions.ru.enabled = true;
  const entry = article => ({ kind: 'article', key: article.id, content: { value: article } });
  const publish = (article, before = previous, blog = [article]) => storefrontRoutePlan(
    { catalog: { products }, blog }, [{ before: entry(before), after: entry(article) }]
  );

  const newBody = structuredClone(previous);
  newBody.editions.ka.blocks[0].text = 'New article body';
  assert.deepEqual(publish(newBody), {
    routes: ['/', '/ru/', '/en/', '/blog/kettle-guide/', '/ru/blog/kettle-guide/', '/sitemap.xml'], removed: []
  });

  const moved = structuredClone(newBody);
  moved.placements.categoryIds = ['homecare'];
  moved.editions.ru.enabled = false;
  const changed = publish(moved);
  assert.ok(changed.routes.includes('/product/kettle/'));
  assert.ok(changed.routes.includes('/en/product/washer/'));
  assert.ok(changed.routes.includes('/ru/blog/'));
  assert.ok(!changed.routes.includes('/ru/blog/kettle-guide/'));
  assert.deepEqual(changed.removed, ['/ru/blog/kettle-guide/']);

  const archived = { ...moved, status: 'archived' };
  assert.deepEqual(publish(archived, moved), { routes: null, removed: [] }, 'Shared links change when the archive disappears');
  const other = { ...newArticle(), slug: 'other-guide', status: 'published' };
  const retained = publish(archived, moved, [archived, other]);
  assert.deepEqual(retained.removed, ['/blog/kettle-guide/']);
  assert.ok(retained.routes.includes('/product/washer/'));
  assert.ok(!retained.routes.includes('/blog/other-guide/'));
});

test('Product changes refresh related articles when the product details displayed there change', () => {
  const product = { id: 'kettle', name: 'Kettle', price: '49' };
  const article = { ...newArticle(), slug: 'kettle-guide', status: 'published' };
  article.placements.productIds = [product.id];
  article.editions.en.enabled = true;
  const row = value => ({ kind: 'product', key: product.id, position: 1, content: { value } });
  const publish = current => storefrontRoutePlan({ catalog: { products: [current] }, blog: [article] }, [
    { before: row(product), after: row(current) }
  ]).routes;
  assert.ok(!publish({ ...product, price: '69' }).includes('/blog/kettle-guide/'));
  assert.ok(publish({ ...product, name: 'Electric kettle' }).includes('/en/blog/kettle-guide/'));
});

test('Product edits refresh shelves only where the old or new card is visible', () => {
  const items = Array.from({ length: 14 }, (_, index) => ({
    id: 'kettle-' + String(index).padStart(2, '0'), price: '49', categories: ['coffee'], subcategories: ['kettles']
  }));
  const kettle = { ...items[0], id: 'kettle' };
  const iron = { id: 'iron', sku: 'IRON', price: '79', categories: ['laundry'] };
  const products = [kettle, ...items, iron];
  const row = value => ({ kind: 'product', key: value.id, content: { value } });
  const edit = (before, after, popular = []) => storefrontRoutePlan({
    catalog: { products: products.map(product => product.id === before.id ? after : product) }
  }, [{ before: row(before), after: row(after) }], popular).routes;

  const regular = edit(items[0], { ...items[0], price: '69' });
  assert.ok(regular.includes('/en/product/kettle-01/'));
  assert.ok(!regular.includes('/product/iron/'));
  const displaced = edit(items[0], { ...items[0], stockStatus: 'out_of_stock' });
  assert.ok(displaced.includes('/ru/product/kettle-13/'), 'Neighbors gain a replacement');
  const outside = edit(kettle, { ...kettle, price: '69' });
  assert.ok(!outside.includes('/product/kettle-01/'), 'The shared shelf omits the card beyond its limit');
  const popular = edit(iron, { ...iron, price: '89' }, ['IRON']);
  assert.ok(popular.includes('/en/product/kettle/'));
  const reassigned = edit(iron, { ...iron, sku: 'OTHER' }, ['IRON']);
  assert.ok(reassigned.includes('/ru/product/kettle/'), 'Removing a popular SKU refreshes the shelf');

  const next = { ...iron, price: '89' };
  const document = { catalog: { products: [...products.slice(0, -1), next] } };
  const changes = [{ before: row(iron), after: row(next) }];
  const part = storefrontRoutePlan(document, changes, ['IRON'], { sharedProductShelves: true });
  assert.deepEqual(part.routes.filter(route => route.startsWith('/product/')), ['/product/iron/']);
  assert.deepEqual([...changedStorefrontShelves(document.catalog.products, changes, ['IRON'])], [
    '/_shelves/ka/category/laundry', '/_shelves/ka/popular', '/_shelves/ru/category/laundry', '/_shelves/ru/popular',
    '/_shelves/en/category/laundry', '/_shelves/en/popular'
  ]);
});

test('Public category reads are pinned to the active release and never reuse prices across a scheduled window', async () => {
  let active = 'one';
  const validWindow = Date.parse('2026-12-01T00:00:00Z');
  const entries = new Map();
  const cache = {
    match: async key => entries.get(key.url)?.clone(),
    put: async (key, response) => { entries.set(key.url, response); }
  };
  const env = {
    STUDIO_SEARCH_URL: 'https://edge.example', STUDIO_SEARCH_SECRET: 'fixture',
    STOREFRONT_RELEASES: { get: async key => ({
      json: async () => key.endsWith('/active.json') ? { id: active } : { draftRevision: active === 'one' ? 5 : 4, priceWindows: [validWindow] }
    }) }
  };
  const upstream = [];
  const fetchListing = async (_url, { body }) => {
    upstream.push(JSON.parse(body));
    return Response.json({ price: upstream.at(-1).args.p_at >= validWindow ? 39 : 49 });
  };
  const listing = time => serveStorefrontSearch(
    new Request('https://storefront.example/v1/listing?category=kitchen&lang=ru&limit=16&revision=99'),
    env, fetchListing, { cache, now: time }
  );
  assert.equal((await (await listing(validWindow - 1000)).json()).price, 49);
  assert.equal((await (await listing(validWindow - 1)).json()).price, 49);
  assert.equal(upstream.length, 1);
  assert.equal(upstream[0].rpc, 'enka_studio_storefront_listing');
  assert.equal(upstream[0].args.p_revision, 5);
  assert.equal(upstream[0].args.p_locale, 'ru');
  assert.equal((await (await listing(validWindow)).json()).price, 39);
  assert.equal(upstream.length, 2);
  active = 'parent';
  const reverted = await listing(validWindow + 1);
  assert.equal(reverted.headers.get('X-Enka-Publication'), 'parent');
  assert.equal(upstream.at(-1).args.p_revision, 4);
  assert.equal(upstream.length, 3);
});

test('An inherited product page serves the prepared shelves from its active release and time window', async () => {
  const objects = new Map();
  const bucket = {
    async put(key, value) {
      const bytes = Buffer.from(value);
      const etag = `${key}-${objects.size}`;
      objects.set(key, { bytes, etag });
      return { etag };
    },
    async get(key) {
      const value = objects.get(key);
      return value && {
        etag: value.etag,
        body: new Response(value.bytes).body,
        arrayBuffer: () => new Response(value.bytes).arrayBuffer(),
        json: () => JSON.parse(value.bytes)
      };
    }
  };
  const itemPath = '/en/product/kettle/';
  const popularPath = '/_shelves/en/popular';
  const categoryPath = '/_shelves/en/category/coffee';
  const parts = ['<!doctype html><title>Kettle</title><main>', '<hr>', '</main>'];
  const gzipped = (pieces, startsAt = null) => {
    const segments = pieces.map(piece => gzipSync(piece));
    return { artifact: { ...variant(Buffer.concat(segments), undefined, startsAt), encoding: 'gzip' },
      lengths: segments.map(segment => segment.length) };
  };
  const { artifact: page, lengths } = gzipped(parts);
  page.pageSections = { lengths, shelves: [categoryPath, popularPath] };
  const shelf = (pieces, excluded = {}, at = null) => {
    const { artifact, lengths } = gzipped(pieces, at);
    return { ...artifact, shelfBundle: { lengths, excluded } };
  };
  const write = (id, parent, routes) => prepareStorefrontRelease(bucket, {
    id, parent, routes, draftRevision: parent ? 2 : 1, templateVersion: 'compiled-shelves'
  });

  await assert.rejects(write('incomplete', null, { [itemPath]: [page] }), /missing a prepared shelf/);
  const baseline = await write('baseline', null, {
    [itemPath]: [page],
    [categoryPath]: [shelf(['<article>Kettle</article>', '<article>Coffee scale</article>'], { kettle: 1 })],
    [popularPath]: [shelf(['<article>Popular 49</article>'])]
  });
  const first = await activateStorefrontRelease(bucket, baseline.id, null);
  const get = (at, headers, method = 'GET', path = itemPath) => serveStorefrontRelease(
    new Request('https://storefront.example' + path, { method, headers }), bucket, { now: at }
  );
  const initialHTML = '<!doctype html><title>Kettle</title><main><article>Coffee scale</article><hr><article>Popular 49</article></main>';
  const initial = await get(1000);
  assert.equal(await initial.text(), initialHTML);
  assert.equal((await get(1000, {}, 'GET', popularPath)).status, 404);
  assert.equal((await get(1000, { 'If-None-Match': initial.headers.get('ETag') })).status, 304);
  const gzippedResponse = await get(1000, { 'Accept-Encoding': 'gzip' });
  assert.equal(gzippedResponse.headers.get('Content-Encoding'), null, 'Cloudflare compresses the complete assembled HTML');
  assert.equal(await gzippedResponse.text(), initialHTML);
  assert.equal((await get(1000, {}, 'HEAD')).body, null);

  await assert.rejects(write('no-shelf', first.id, { [popularPath]: null }), /inherited/);
  const later = await write('updated', first.id, {
    [popularPath]: [shelf(['<article>Popular 69</article>']), shelf(['<article>Popular 39</article>'], {}, 2000)]
  });
  const active = await activateStorefrontRelease(bucket, later.id, first);
  const updated = await get(1000, { 'If-None-Match': initial.headers.get('ETag') });
  assert.equal(updated.status, 200);
  assert.equal(await updated.text(), initialHTML.replace('49', '69'));
  const during = await get(2000, { 'If-None-Match': updated.headers.get('ETag') });
  assert.equal(during.status, 200);
  assert.equal(await during.text(), initialHTML.replace('49', '39'));
  await rollbackStorefrontRelease(bucket, active);
  assert.equal(await (await get(2000)).text(), initialHTML);
});

test('R2 releases switch without serving an old 404 and can be restored', async () => {
  const miniflare = new Miniflare(convertV4MiniflareOptions({
    modulesRoot: fileURLToPath(workerDirectory),
    modules: ['worker.mjs', 'release-reader.mjs', 'release-storage.mjs', 'search.mjs', 'category-browse.mjs', 'product-shelf-html.mjs'].map(name => ({
      type: 'ESModule', path: fileURLToPath(new URL(name, workerDirectory))
    })),
    compatibilityDate: '2026-11-01',
    r2Buckets: { STOREFRONT_RELEASES: 'test-storefront-releases' }
  }));
  try {
    const bucket = await miniflare.getR2Bucket('STOREFRONT_RELEASES');
    const prepare = (id, parent, routes) => prepareStorefrontRelease(bucket, {
      id, parent, routes, draftRevision: parent ? 2 : 1, templateVersion: 'fixture'
    });
    const get = (url, init) => miniflare.dispatchFetch('https://storefront.example' + url, init);
    const offerSecret = 'test storefront signing key';
    const offerCatalog = price => ({ ka: { products: [{ id: 'offer', sku: 'OFFER-SKU', price }] } });
    const orderItem = { site_id: 'offer', quantity: 1 };
    const initialOffers = offerCatalog(49);
    const offerRoutes = async (catalogs, releaseId) => Object.fromEntries(
      Object.entries(await prepareOrderOffers(catalogs, releaseId, offerSecret))
        .map(([route, artifact]) => [route, [{ startsAt: null, ...artifact }]])
    );
    const core = [gzipSync('<main>'), gzipSync('</main>')];
    const compiledShelf = gzipSync('<article>Shared shelf</article>');
    const shelfRoute = '/_shelves/en/popular';
    const base = await prepare('initial', null, {
      ...await offerRoutes(initialOffers, 'initial'),
      '/': [variant('<h1>Previous banner</h1>')],
      '/404.html': [variant('<h1>Page unavailable</h1>')],
      '/assets/compiled/0000000000000000.js': [variant('old tab bundle', 'application/javascript')],
      '/category/demo/': [variant('<h1>Previous category</h1>')],
      '/category/demo/_browse/2/': [variant('<h1>Previous category, page 2</h1>')],
      '/en/product/shared/': [{ ...variant(Buffer.concat(core)), encoding: 'gzip',
        pageSections: { lengths: core.map(member => member.length), shelves: [shelfRoute] } }],
      [shelfRoute]: [{ ...variant(compiledShelf), encoding: 'gzip',
        shelfBundle: { lengths: [compiledShelf.length], excluded: {} } }],
      '/search/index.json': [variant('[]', 'application/json')],
      '/sitemap.xml': [variant('<sitemapindex/>', 'application/xml')],
      '/sitemap-1.xml': [variant('<urlset/>', 'application/xml')],
      '/v1/feed.xml': [variant('<rss/>', 'application/xml')]
    });
    const initial = await activateStorefrontRelease(bucket, base.id, null);
    assert.equal(await (await get('/en/product/shared/', { headers: { 'Accept-Encoding': 'identity' } })).text(),
      '<main><article>Shared shelf</article></main>');
    const compressedPage = await fetch(new URL('/en/product/shared/', await miniflare.ready), { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(await compressedPage.text(), '<main><article>Shared shelf</article></main>');
    assert.equal((await get(shelfRoute)).status, 404);
    assert.equal((await get('/sitemap-1.xml')).status, 200);
    assert.match(await (await get('/category/demo/?browse=2')).text(), /Previous category, page 2/);
    const missing = await get('/product/item/');
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get('Cache-Control'), 'no-store');

    const timestamp = Date.parse('2026-12-01T00:00:00+04:00');
    const product = [
      variant('<h1>Product 49 ₾</h1>'),
      variant('<h1>Product on offer 39 ₾</h1>', 'text/html', timestamp),
      variant('<h1>Product 49 ₾</h1>', 'text/html', timestamp + 60000)
    ];
    const patch = {
      ...await offerRoutes(offerCatalog(39), 'updated'),
      '/': [variant('<h1>Next banner</h1>')],
      '/product/item/': product,
      '/ru/product/item/': [variant('<h1>Товар</h1>')],
      '/en/product/item/': [variant('<h1>Product</h1>')],
      '/category/demo/': [variant('<a href="/product/item/">Product</a>')],
      '/category/demo/_browse/2/': null,
      '/search/index.json': [variant('["item"]', 'application/json')],
      '/sitemap.xml': [variant('<urlset/>', 'application/xml')],
      '/v1/feed.xml': [variant('<rss><item>item</item></rss>', 'application/xml')],
      '/v1/home?lang=ru': [variant('{"snapshot":"updated","recommendations":["item"]}', 'application/json')],
      '/catalog?lang=ru&include=blog': [variant('{"products":["item"],"_enkaBlog":[]}', 'application/json')]
    };
    let objectsWritten = 0;
    const interrupted = {
      get: (...args) => bucket.get(...args),
      async put(...args) {
        if (args[0].includes('/objects/') && ++objectsWritten === 3) throw new Error('Publishing stopped');
        return bucket.put(...args);
      }
    };
    await assert.rejects(() => prepareStorefrontRelease(interrupted, {
      id: 'updated', parent: initial.id, routes: patch, draftRevision: 2, templateVersion: 'fixture'
    }), /Publishing stopped/);
    assert.equal((await get('/product/item/')).status, 404);
    assert.equal((await readActiveRelease(bucket)).id, initial.id);

    const next = await prepare('updated', initial.id, patch);
    assert.equal((await get('/product/item/')).status, 404, 'Preparing pages cannot change the active release');
    assert.deepEqual(await prepare('updated', initial.id, patch), next);
    await assert.rejects(() => prepare('updated', initial.id, { '/': [variant('Different')] }), /different storefront manifest/);
    let reusedWrites = 0;
    const tracked = {
      get: (...args) => bucket.get(...args),
      async put(...args) {
        if (args[0].includes('/objects/')) reusedWrites++;
        return bucket.put(...args);
      }
    };
    const unchanged = await prepareStorefrontRelease(tracked, {
      id: 'same-content', parent: next.id, routes: patch, draftRevision: 3, templateVersion: 'fixture'
    });
    assert.equal(reusedWrites, 0);
    assert.deepEqual(unchanged.shards, next.shards);

    await prepare('other', initial.id, { '/': [variant('Concurrent publisher')] });
    const updated = await activateStorefrontRelease(bucket, next.id, initial);
    await assert.rejects(() => activateStorefrontRelease(bucket, 'other', initial), /finished first/);
    assert.equal((await activateStorefrontRelease(bucket, next.id, initial)).etag, updated.etag);
    assert.equal((await readActiveRelease(bucket)).id, 'updated');
    assert.equal((await get('/category/demo/?browse=2')).status, 404);
    assert.equal((await get('/sitemap-1.xml')).status, 404);
    const offerId = initialOffers.ka.products[0].offer_id;
    assert.equal((await storefrontOrderOffer(bucket, offerSecret, orderItem, offerId)).unit_price, 49);
    assert.equal((await storefrontOrderOffer(bucket, offerSecret, orderItem)).unit_price, 39);
    assert.equal((await storefrontOrderOffer(bucket, offerSecret, orderItem, offerId.replace('.49.', '.1.'))).unit_price, 39);

    const first = await get('/product/item/');
    assert.equal(first.status, 200);
    assert.match(await first.text(), /<h1>Product 49 ₾<\/h1>/);
    assert.equal(first.headers.get('X-Enka-Publication'), 'updated');
    assert.equal((await get('/product/item/', { headers: { 'If-None-Match': first.headers.get('ETag') } })).status, 304);
    assert.equal((await get('/ru/product/item/')).status, 200);
    assert.equal((await get('/en/product/item/')).status, 200);
    assert.match(await (await get('/category/demo/')).text(), /\/product\/item\//);
    assert.deepEqual(await (await get('/search/index.json')).json(), ['item']);
    assert.match(await (await get('/v1/feed.xml')).text(), /<item>item<\/item>/);
    const catalog = await get('/catalog?include=blog&lang=ru');
    assert.deepEqual(await catalog.json(), { products: ['item'], _enkaBlog: [] });
    assert.equal(catalog.headers.get('Access-Control-Allow-Origin'), '*');
    const home = await get('/v1/home?lang=ru');
    assert.equal(home.headers.get('X-Enka-Publication'), 'updated');
    assert.deepEqual(await home.json(), { snapshot: 'updated', recommendations: ['item'] });

    const direct = at => serveStorefrontRelease(new Request('https://storefront.example/product/item/'), bucket, { now: at });
    assert.match(await (await direct(timestamp - 1)).text(), /49 ₾/);
    assert.match(await (await direct(timestamp)).text(), /39 ₾/);
    assert.match(await (await direct(timestamp + 60000)).text(), /49 ₾/);

    const restored = await rollbackStorefrontRelease(bucket, updated);
    assert.equal(restored.id, 'initial');
    assert.notEqual(restored.etag, initial.etag);
    assert.equal((await get('/product/item/')).status, 404);
    assert.match(await (await get('/')).text(), /Previous banner/);
    assert.equal((await storefrontOrderOffer(bucket, offerSecret, orderItem)).unit_price, 49);
    await assert.rejects(() => activateStorefrontRelease(bucket, next.id, initial), /finished first/);

    const removal = storefrontRoutePlan({ catalog: { products: [] } }, [{
      before: { kind: 'product', key: 'offer', content: { value: { categories: ['demo'] } } },
      after: { kind: 'product', key: 'offer', content: null }
    }]);
    assert(removal.removed.includes('/_offers/current/offer'));
    assert(removal.removed.includes('/v1/products/offer?lang=ru'));
    const partialRoutes = Object.fromEntries(removal.removed.map(route => [route, null]));
    const partial = await prepare('partial-removal', restored.id, partialRoutes);
    const removed = await activateStorefrontRelease(bucket, partial.id, restored);
    assert.deepEqual(await storefrontOrderOffer(bucket, offerSecret, orderItem, offerId), { orderable: false, site_id: 'offer' });
    assert.equal((await get('/category/demo/')).status, 200);

    const fullRoutes = {
      '/': [variant('<h1>Fresh baseline</h1>')],
      '/404.html': [variant('<h1>Page unavailable</h1>')]
    };
    await addRetiredStorefrontRoutes(bucket, removed.id, fullRoutes);
    assert.equal(fullRoutes['/category/demo/'], null);
    const full = await prepare('full-removal', removed.id, fullRoutes);
    const fullActive = await activateStorefrontRelease(bucket, full.id, removed);
    assert.equal((await get('/category/demo/')).status, 404);
    assert.equal(await (await get('/assets/compiled/0000000000000000.js')).text(), 'old tab bundle');
    await rollbackStorefrontRelease(bucket, fullActive);
    assert.equal((await get('/category/demo/')).status, 200);
  } finally {
    await miniflare.dispose();
  }
});
