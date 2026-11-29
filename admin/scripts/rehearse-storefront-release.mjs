import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildStorefrontInWorker } from '../server/build-storefront-worker.mjs';
import { publicationDispatcher } from '../server/dispatch-publication.mjs';
import publicCatalog from '../catalog-api-locked.mjs';
import { PostgresStudioService } from '../server/postgres-studio-service.mjs';
import { prepareStorefrontSearch } from '../server/prepare-storefront-search.mjs';
import { renderStorefrontRelease } from '../server/render-storefront-release.mjs';
import { runStorefrontPublication } from '../server/run-storefront-publication.mjs';
import { studioBridgeCall } from '../server/studio-bridge.mjs';
import { handleApi } from '../server/service.mjs';
import { patchStudioProductPricing } from '../server/studio-product-pricing.mjs';
import { importStudioBackup, StudioRepository } from '../server/studio-repository.mjs';
import {
  activateStorefrontRelease, prepareStorefrontRelease, readActiveRelease, rollbackStorefrontRelease
} from '../../workers/storefront/release-storage.mjs';
import { storefrontOrderOffer } from '../../workers/storefront/order-offers.mjs';
import { serveStorefrontSearch } from '../../workers/storefront/search.mjs';
import { localStudioDatabase } from './local-studio-database.mjs';

const [erpDirectory, backupFile, destination, sourceDirectory] = process.argv.slice(2);
if (!erpDirectory || !backupFile || !destination) {
  throw new Error('Usage: node admin/scripts/rehearse-storefront-release.mjs <ERP checkout> <Studio backup> <scratch directory> [store source]');
}
const root = sourceDirectory ? resolve(sourceDirectory) : fileURLToPath(new URL('../../', import.meta.url));
const scratch = resolve(destination);
await mkdir(scratch, { recursive: true });

const backup = JSON.parse((await readFile(backupFile, 'utf8')).replace(/^\uFEFF/, ''));
const initialDocument = backup.document ?? backup;
const bulkProducts = initialDocument.catalog.products.filter(product =>
  product.sku && !product._enkaBase && Number.isSafeInteger(Number(product.price)) && Number(product.price) > 0 &&
  (!product.stockStatus || product.stockStatus === 'in_stock') && !(initialDocument.store.campaigns || []).some(campaign =>
    campaign.enabled && !campaign.isTemplate && (campaign.productIds?.includes(product.id) ||
      campaign.categoryIds?.some(id => product.categories?.includes(id)) ||
      campaign.subcategoryIds?.some(id => product.subcategories?.includes(id)))
  )).slice(0, 8);
assert.equal(bulkProducts.length, 8);
const sample = bulkProducts[0];
const draft = structuredClone(initialDocument);
const productId = 'enka-54-isolated-product';
const product = {
  id: productId, sku: 'ENKA-54-ISOLATED', name: 'სატესტო ნივთი', description: 'სატესტო აღწერა',
  price: '119', images: [], specs: {}, stockStatus: 'in_stock',
  categories: [draft.store.categories[0].id], subcategories: []
};
draft.catalog.products.unshift(product);
for (const [locale, name, description] of [
  ['ru', 'Тестовый товар ENKA-54', 'Карточка изолированной проверки'],
  ['en', 'ENKA-54 test item', 'Isolated release sample']
]) {
  draft.translations[locale].products[productId] = {
    fields: {
      name: { source: product.name, text: name, approved: true },
      description: { source: product.description, text: description, approved: true }
    },
    specs: {}
  };
}
const hero = draft.store.heroes[0];
hero.title.ka = 'ENKA-54 local banner';
const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler/package.json'))('miniflare');
const workerDirectory = new URL('../../workers/storefront/', import.meta.url);
const miniflare = new Miniflare(convertV4MiniflareOptions({
  modulesRoot: fileURLToPath(workerDirectory),
  modules: ['worker.mjs', 'release-reader.mjs', 'release-storage.mjs', 'search.mjs', 'category-browse.mjs', 'product-shelf-html.mjs'].map(name => ({
    type: 'ESModule', path: fileURLToPath(new URL(name, workerDirectory))
  })),
  compatibilityDate: '2026-11-01',
  r2Buckets: { STOREFRONT_RELEASES: 'isolated-studio-storefront' }
}));

let database;
try {
  database = await localStudioDatabase(erpDirectory, { operational: true });
  const { db, call } = database;
  const repository = new StudioRepository(studioBridgeCall({
    endpoint: 'https://studio-bridge.example', secret: 'fixture only'
  }, async (_url, request) => {
    const { rpc, args } = JSON.parse(request.body);
    try {
      return Response.json(await call(rpc, args));
    } catch (error) {
      if (error.code === '23505' || error.code === '40001') return Response.json({ error: error.code }, { status: 409 });
      if (/^(22|23)/.test(error.code || '')) return Response.json({ error: error.code }, { status: 422 });
      throw error;
    }
  }));
  const editor = 'isolated Studio editor';
  const imported = await importStudioBackup(repository, backup, { editor });
  const snapshot = await repository.snapshot(imported.revision);
  const bucket = await miniflare.getR2Bucket('STOREFRONT_RELEASES');
  const request = route => miniflare.dispatchFetch('https://storefront.example' + route);
  const catalogRequest = route => publicCatalog.fetch(new Request('https://api.enkaelectronics.com.ge' + route), {
    STOREFRONT_RELEASES: bucket,
    CATALOG_KV: { get: async key => key === 'catalog' ? initialDocument.catalog : null }
  });
  assert.equal((await (await catalogRequest('/catalog')).json()).products.length, initialDocument.catalog.products.length);
  let dispatches = 0;
  const dispatch = publicationDispatcher({ repository: 'test/storefront', reference: 'rehearsal', token: 'fixture', environment: 'staging' }, async (url, request) => {
    assert.equal(url, 'https://api.github.com/repos/test/storefront/actions/workflows/publish-storefront.yml/dispatches');
    assert.deepEqual(JSON.parse(request.body), { ref: 'rehearsal', inputs: { target: 'staging', template_version: 'rehearsal' } });
    return new Response(null, { status: ++dispatches === 1 ? 503 : 204 });
  });
  const service = new PostgresStudioService(repository, bucket, {
    environment: 'staging', templateVersion: 'rehearsal', allowPublish: true, dispatch, pagedCatalog: true
  });
  const studio = async (route, method = 'GET', body) => {
    const response = await handleApi(new Request('https://studio.example' + route, {
      method, ...(body ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {})
    }), service, editor, {});
    const data = await response.json();
    assert(response.ok, JSON.stringify(data));
    return data;
  };
  const offerSecret = 'isolated fixture key';
  const timestamp = '2026-11-29T00:00:00.000Z';
  const baseline = await renderStorefrontRelease({
    document: initialDocument, root, destination: await mkdtemp(join(scratch, 'baseline-')), id: 'baseline',
    revision: imported.revision, now: Date.parse(timestamp), routes: ['/', '/404.html', `/product/${sample.id}/`], offerSecret,
    dataProductIds: new Set(bulkProducts.map(product => product.id)), compressedHtml: true, sharedProductShelves: true
  });
  const initialRoutes = Object.fromEntries(Object.entries(baseline).map(([route, artifact]) => [route, [{ startsAt: null, ...artifact }]]));
  await prepareStorefrontRelease(bucket, {
    id: 'baseline', draftRevision: imported.revision, templateVersion: 'rehearsal', routes: initialRoutes,
    readBody: readFile, sharedProductShelves: true
  });
  await prepareStorefrontSearch(repository, imported.revision, initialDocument, initialRoutes);
  const active = await activateStorefrontRelease(bucket, 'baseline', null);
  const productRoute = `/product/${productId}/`;
  assert.equal((await request(productRoute)).status, 404);

  const saved = await studio('/api/draft', 'PUT', { expectedRevision: imported.revision, document: draft });
  assert.equal(saved.revision, imported.revision + 1);
  const review = await studio('/api/review');
  assert.equal(review.addedCount, 1);
  assert.equal(review.productCount, draft.catalog.products.length);
  assert.deepEqual(review.errors, []);
  const publicationId = crypto.randomUUID();
  const publish = () => studio('/api/publish', 'POST', { expectedRevision: saved.revision, publicationId });
  await assert.rejects(publish, /Задание сохранено/);
  assert.equal((await repository.publication(publicationId)).stage, 'queued');
  const { publication } = await publish();
  assert.equal(dispatches, 2);
  assert.equal(publication.stage, 'queued');
  assert.equal((await readActiveRelease(bucket)).id, 'baseline');
  assert.equal((await request(productRoute)).status, 404);
  let next;
  const completed = await runStorefrontPublication({
    repository, bucket, indexSearch: true, linkErpSkus: true, templateVersion: 'rehearsal', sharedProductShelves: true,
    getCachedSnapshot: async id => id === 'baseline' ? snapshot : null,
    build: async (document, job, changes) => {
      assert(changes && changes.length === 4, 'The usual edit must read only changed entities from PostgreSQL');
      next = await buildStorefrontInWorker(document, job, changes, { root, scratch, offerSecret, indexSearch: true, sharedProductShelves: true });
      assert.deepEqual(Object.keys(next.routes).filter(route => route.startsWith('/_offers/current/')), ['/_offers/current/' + productId]);
      return next;
    }
  });
  assert.equal(completed.stage, 'published');
  await db.exec('reset role');
  try {
    const linked = await db.query("select attributes->>'site_id' as site_id, price::int from enka.products where sku = $1", [product.sku]);
    assert.deepEqual(linked.rows, [{ site_id: productId, price: 119 }]);
  } finally {
    await db.exec('set role service_role');
  }
  assert.equal((await repository.publication(publicationId)).stage, 'published');
  const published = await readActiveRelease(bucket);
  assert.equal(published.id, publicationId);
  for (const locale of ['ka', 'ru', 'en']) {
    const catalog = await catalogRequest('/catalog?lang=' + locale);
    assert.equal(catalog.headers.get('X-Enka-Publication'), publicationId);
    assert.equal(String((await catalog.json()).products.find(item => item.id === productId)?.price), '119');
    const feed = await catalogRequest('/v1/feed.xml?lang=' + locale);
    assert.equal(feed.headers.get('X-Enka-Publication'), publicationId);
    assert.match(await feed.text(), new RegExp('<g:id>' + productId + '</g:id>'));
  }

  for (const locale of ['', '/ru', '/en']) {
    const page = await request(locale + productRoute);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /data-product-offer/);
    assert.match(html, /border-dashed border-accent/);
    assert.match(html, /hreflang="x-default"/);
    assert.match(html, /application\/ld\+json/);
    assert.match(html, /rel="canonical"/);
    assert(html.includes(`data-offer-id="${publicationId}.119.`));
    assert.doesNotMatch(html, /window\.ENKA_CATALOG_LABELS_BY_LOCALE/);
    const scripts = [...html.matchAll(/<script src="(\/assets\/compiled\/[a-f0-9]{16}\.js)" defer>/g)];
    let storefrontData;
    for (const [, path] of scripts) {
      const script = await (await request(path)).text();
      if (script.includes('ENKA_CATALOG_LABELS_BY_LOCALE')) { storefrontData = script; break; }
    }
    assert(storefrontData?.includes(productId), 'The matching shared asset must carry localized product data');
    if (locale) assert.match(storefrontData, /ENKA_NATIVE_PRODUCT_ROUTES/);
  }

  const category = await (await request(`/category/${product.categories[0]}/`)).text();
  assert(category.includes(productRoute), 'The category must link to the new product in served HTML');
  const staticCards = html => [...html.matchAll(/\bdata-product-id="([^"]+)"/g)].map(match => match[1]);
  for (const locale of ['', '/ru', '/en']) {
    const categoryRoute = locale + '/category/';
    const first = await (await request(categoryRoute)).text();
    const fallback = [...first.matchAll(/<noscript>([\s\S]*?)<\/noscript>/g)].find(match => match[1].includes('?browse=2'))?.[1];
    assert.ok(fallback?.includes(`href="${categoryRoute}?browse=2"`), 'The fallback must link to page two');
    const second = await request(categoryRoute + '?browse=2');
    assert.equal(second.status, 200);
    const body = await second.text();
    assert.match(body, /noindex,follow/);
    assert.ok(body.includes(`rel="canonical" href="https://enkaelectronics.com.ge${categoryRoute}"`));
    const firstIds = staticCards(fallback);
    const secondIds = staticCards(body);
    assert.equal(firstIds.length, 64);
    assert.equal(firstIds.length + secondIds.length, draft.catalog.products.length);
    assert.equal(new Set([...firstIds, ...secondIds]).size, draft.catalog.products.length);
  }
  const home = await (await request('/')).text();
  assert(home.includes('ENKA-54 local banner'), 'The homepage must contain the revised banner');
  const feedText = await (await request('/v1/feed.xml')).text();
  assert(feedText.includes(`<g:id>${productId}</g:id>`));
  const catalog = await (await request('/catalog?lang=ru')).json();
  const localized = catalog.products.find(item => item.id === productId);
  assert.equal(localized.name, 'Тестовый товар ENKA-54');
  assert.equal(Number(localized.price), 119);
  const search = await serveStorefrontSearch(new Request('https://storefront.example/v1/search?lang=en&term=ENKA54ISOLATED'), {
    STOREFRONT_RELEASES: bucket, STUDIO_SEARCH_URL: 'https://local.invalid', STUDIO_SEARCH_SECRET: 'isolated'
  }, async (url, { body }) => {
    const { rpc, args } = JSON.parse(body);
    return Response.json(await database.call(rpc, { ...args, p_limit: 120 }));
  });
  assert.equal(search.status, 200);
  const results = await search.json();
  assert(results.products.some(item => item.id === productId && item.price === '119'));
  const listRequest = new Request('https://storefront.example/v1/listing?' + new URLSearchParams({
    category: product.categories[0], lang: 'en', term: 'ENKA54ISOLATED', limit: '16'
  }));
  const listed = await serveStorefrontSearch(listRequest, {
    STOREFRONT_RELEASES: bucket, STUDIO_SEARCH_URL: 'https://local.invalid', STUDIO_SEARCH_SECRET: 'isolated'
  }, async (_url, { body }) => {
    const { rpc, args } = JSON.parse(body);
    return Response.json(await database.call(rpc, args));
  });
  assert.equal(listed.status, 200);
  assert.equal(listed.headers.get('X-Enka-Publication'), publicationId);
  const page = await listed.json();
  assert.ok(page.products.some(item => item.id === productId && item.name === 'ENKA-54 test item' && item.price === '119'));
  assert.equal((await storefrontOrderOffer(bucket, offerSecret, { site_id: productId, quantity: 1 }, localized.offer_id)).unit_price, 119);

  const publishedSnapshot = await repository.snapshot(saved.revision, snapshot);
  const priceChanges = new Map(bulkProducts.map(product => [product.id, String(Number(product.price) + 13)]));
  const repricing = {
    expectedRevision: saved.revision, commandId: crypto.randomUUID(),
    products: await Promise.all(bulkProducts.map(async ({ id }) => {
      const { revision } = await repository.entry('product', id);
      return { id, revision, patch: { price: priceChanges.get(id), oldPrice: '' } };
    }))
  };
  const revised = await patchStudioProductPricing(repository, repricing, editor);
  assert.equal(revised.revision, saved.revision + 1);
  assert.deepEqual(await patchStudioProductPricing(repository, repricing, editor), revised);
  const updatedJobId = crypto.randomUUID();
  await studio('/api/publish', 'POST', { expectedRevision: revised.revision, publicationId: updatedJobId });
  const searchPrice = async () => {
    const query = new URLSearchParams({ term: sample.sku });
    const result = await serveStorefrontSearch(new Request('https://storefront.example/v1/search?' + query), {
      STOREFRONT_RELEASES: bucket, STUDIO_SEARCH_URL: 'https://local.invalid', STUDIO_SEARCH_SECRET: 'isolated'
    }, async (_url, { body }) => {
      const { rpc, args } = JSON.parse(body);
      return Response.json(await database.call(rpc, { ...args, p_limit: 120 }));
    });
    assert.equal(result.status, 200);
    return (await result.json()).products.find(product => product.id === sample.id)?.price;
  };
  const assertPrices = async expected => {
    const feed = await (await catalogRequest('/v1/feed.xml')).text();
    const feedItems = new Map(feed.split('<item>').slice(1).map(item => [item.match(/<g:id>([^<]+)/)?.[1], item.split('</item>')[0]]));
    const catalog = await (await catalogRequest('/catalog')).json();
    const byId = new Map(catalog.products.map(product => [product.id, product]));
    for (const [id, price] of expected) {
      const item = feedItems.get(id);
      const feedPrice = item?.match(/<g:sale_price>(\d+)\.00 GEL/)?.[1] ?? item?.match(/<g:price>(\d+)\.00 GEL/)?.[1];
      assert.equal(feedPrice, price, id);
      assert.equal(String(byId.get(id)?.price), price, id);
    }
    const product = await request(`/product/${sample.id}/`);
    assert.equal(product.status, 200);
    assert.match(await product.text(), new RegExp('data-price="' + expected.get(sample.id) + '"'));
    assert.equal(await searchPrice(), expected.get(sample.id));
  };
  const originalPrices = new Map(bulkProducts.map(product => [product.id, String(Number(product.price))]));
  const interruptedBucket = {
    get: key => bucket.get(key),
    put(key, ...args) {
      if (key === 'storefront/active.json') throw new Error('Isolated interruption before activation');
      return bucket.put(key, ...args);
    }
  };
  await assert.rejects(runStorefrontPublication({
    repository, bucket: interruptedBucket, indexSearch: true, templateVersion: 'rehearsal', sharedProductShelves: true,
    getCachedSnapshot: async () => publishedSnapshot,
    build: (document, job, changes) => {
      assert.equal(changes.length, bulkProducts.length);
      assert.ok(changes.every(({ after }) => after.kind === 'product' && priceChanges.has(after.key)));
      return buildStorefrontInWorker(document, job, changes, { root, scratch, offerSecret, indexSearch: true, sharedProductShelves: true });
    }
  }), /Isolated interruption before activation/);
  assert.equal((await repository.publication(updatedJobId)).stage, 'prepared');
  assert.equal((await readActiveRelease(bucket)).id, published.id);
  await assertPrices(originalPrices);
  await db.query("update studio.publication_jobs set lease_until = clock_timestamp() - interval '1 second' where id = $1", [updatedJobId]);
  const resumed = await runStorefrontPublication({
    repository, bucket, indexSearch: true, templateVersion: 'rehearsal', sharedProductShelves: true,
    build: () => assert.fail('The retry must activate the prepared release')
  });
  assert.equal(resumed.id, updatedJobId);
  assert.equal(resumed.stage, 'published');
  assert.equal(resumed.attempts, 2);
  await assertPrices(priceChanges);
  const bulkRestored = await rollbackStorefrontRelease(bucket, await readActiveRelease(bucket));
  assert.equal(bulkRestored.id, published.id);
  await assertPrices(originalPrices);

  const restored = await rollbackStorefrontRelease(bucket, bulkRestored);
  assert.equal(restored.id, 'baseline');
  assert.equal((await request(productRoute)).status, 404);
  assert.equal((await studio('/api/catalog')).publishedRevision, imported.revision);
  const restoredFeed = await catalogRequest('/v1/feed.xml');
  assert.equal(restoredFeed.status, 200);
  assert.equal(restoredFeed.headers.get('X-Enka-Publication'), 'baseline');
  assert.doesNotMatch(await restoredFeed.text(), new RegExp('<g:id>' + productId + '</g:id>'));
  await db.exec('reset role');
  try {
    const linked = await db.query("select attributes->>'site_id' as site_id from enka.products where sku = $1", [product.sku]);
    assert.deepEqual(linked.rows, [{ site_id: productId }]);
  } finally {
    await db.exec('set role service_role');
  }

  const nextTemplate = await repository.enqueuePublication({
    id: crypto.randomUUID(), revision: imported.revision, active: restored, editor, templateVersion: 'next-template'
  });
  const templateRelease = await runStorefrontPublication({
    repository, bucket, getCachedSnapshot: async () => snapshot,
    build: async (_document, job, changes) => {
      assert.equal(job.id, nextTemplate.id);
      assert.equal(changes, null, 'A template change requires preparing every route even with the same draft');
      return { routes: { '/': [{ startsAt: null, body: 'New template', contentType: 'text/html' }] }, requiredRoutes: ['/'], complete: true };
    }
  });
  assert.equal(templateRelease.stage, 'published');
  assert.equal(await (await request('/')).text(), 'New template');
  assert.equal((await rollbackStorefrontRelease(bucket, await readActiveRelease(bucket))).id, restored.id);

  const entry = await repository.entry('product', productId);
  const invalid = await repository.edit({
    commandId: crypto.randomUUID(), editor, message: 'Invalid publication rehearsal',
    changes: [{
      kind: 'product', key: entry.key, position: entry.position, expected_revision: entry.revision,
      content: { value: { ...entry.content.value, name: '' } }
    }]
  });
  const invalidJob = await repository.enqueuePublication({
    id: crypto.randomUUID(), revision: invalid.revision, active: await readActiveRelease(bucket), editor, templateVersion: 'rehearsal'
  });
  const rejected = await runStorefrontPublication({
    repository, bucket, build: async () => assert.fail('An invalid release must stop before rendering')
  });
  assert.equal(rejected.id, invalidJob.id);
  assert.equal(rejected.stage, 'failed');
  assert.match(JSON.parse(rejected.result).validationErrors.join(' '), /заполните название/);
  assert.equal((await readActiveRelease(bucket)).id, restored.id);

  const conflict = await repository.edit({
    commandId: crypto.randomUUID(), editor, message: 'Conflicting SKU rehearsal',
    changes: [{
      kind: 'product', key: entry.key, position: entry.position, expected_revision: invalid.revision,
      content: { value: { ...entry.content.value, sku: 'ENKA-54-DIFFERENT' } }
    }]
  });
  const conflictingJob = await repository.enqueuePublication({
    id: crypto.randomUUID(), revision: conflict.revision, active: await readActiveRelease(bucket), editor, templateVersion: 'rehearsal'
  });
  const blocked = await runStorefrontPublication({
    repository, bucket, linkErpSkus: true, templateVersion: 'rehearsal',
    getCachedSnapshot: async () => ({ revision: snapshot.revision, entries: snapshot.entries }),
    build: async () => ({
      routes: { '/': [{ startsAt: null, body: 'Unpublished conflict', contentType: 'text/html' }] },
      requiredRoutes: ['/']
    })
  });
  assert.equal(blocked.id, conflictingJob.id);
  assert.equal(blocked.stage, 'failed');
  assert.match(JSON.parse(blocked.result).validationErrors.join(' '), /Проверьте пары ID и SKU/);
  assert.equal((await readActiveRelease(bucket)).id, restored.id);

  console.log(JSON.stringify({
    previous: active.id, release: published.id, restored: restored.id,
    artifacts: next.requiredRoutes.length, productRoute, languages: ['ka', 'ru', 'en'], erpSkuCreated: true, conflictingSkuBlocked: true,
    bulkProducts: bulkProducts.length, resumedPreparedPublication: resumed.id, bulkRollbackVerified: true
  }, null, 2));
} finally {
  await database?.db.close();
  await miniflare.dispose();
}
