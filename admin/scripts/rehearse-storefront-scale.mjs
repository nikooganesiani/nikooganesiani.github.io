import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { renderStorefrontRelease } from '../server/render-storefront-release.mjs';
import { categoryBrowseGroups } from '../server/category-browse-plan.mjs';
import { categoryBrowseRoute, categoryBrowseSize } from '../../workers/storefront/category-browse.mjs';
import { prepareStorefrontRelease } from '../../workers/storefront/release-storage.mjs';

const [backupFile, scratch, countArgument = '30000', ...flags] = process.argv.slice(2);
if (!backupFile || !scratch || flags.some(flag => !['--full', '--shared-shelves'].includes(flag))) {
  throw new Error('Usage: node admin/scripts/rehearse-storefront-scale.mjs <Studio backup> <scratch directory> [synthetic product total] [--full] [--shared-shelves]');
}
const backup = JSON.parse((await readFile(backupFile, 'utf8')).replace(/^\uFEFF/, ''));
const document = backup.document ?? backup;
const count = Number(countArgument);
const originals = [...document.catalog.products];
if (!Number.isSafeInteger(count) || count < originals.length || !originals.length) throw new Error('Invalid synthetic product total');
for (let index = originals.length; index < count; index++) {
  const original = originals[index % originals.length];
  const id = 'scale-fixture-' + index;
  document.catalog.products.push({ ...original, id, sku: 'SCALE-' + index });
  for (const language of Object.values(document.translations)) {
    if (language.products?.[original.id]) language.products[id] = language.products[original.id];
  }
}

const output = resolve(scratch);
await mkdir(output, { recursive: true });
const destination = await mkdtemp(join(output, 'render-'));
const full = flags.includes('--full');
const sharedProductShelves = flags.includes('--shared-shelves');
const root = process.env.STOREFRONT_REHEARSAL_SOURCE ? resolve(process.env.STOREFRONT_REHEARSAL_SOURCE)
  : fileURLToPath(new URL('../../', import.meta.url));
const homeRoutes = ['/', '/ru/', '/en/'];
const rootIds = categoryBrowseGroups(document.catalog.products).get('/category/');
const lastBrowsePage = Math.max(1, Math.ceil(rootIds.length / categoryBrowseSize));
const categoryRoutes = ['', '/ru', '/en'].flatMap(prefix => [
  prefix + '/category/', categoryBrowseRoute(prefix + '/category/', lastBrowsePage)
].filter(Boolean));
const routes = full ? null : [
  ...homeRoutes,
  ...originals.flatMap(product => ['', '/ru', '/en'].map(prefix => prefix + '/product/' + product.id + '/')),
  ...categoryRoutes,
  '/sitemap.xml'
];
const started = performance.now();
const artifacts = await renderStorefrontRelease({
  document, root, destination, routes, revision: 1, id: 'scale-rehearsal',
  includePublicData: full, compressedHtml: true, sharedProductShelves,
  ...(full ? { offerSecret: 'local scale fixture', indexSearch: true } : {})
});
const elapsedMs = Math.round(performance.now() - started);
const productPages = Object.entries(artifacts).filter(([route]) => /^\/(?:ru\/|en\/)?product\//.test(route));
assert.equal(productPages.filter(([route]) => route.startsWith('/product/')).length, full ? count : originals.length);
const sitemapParts = Object.keys(artifacts).filter(route => /^\/sitemap-\d+\.xml$/.test(route));
const homePages = [];
for (const route of homeRoutes) {
  const artifact = artifacts[route];
  assert.ok(artifact?.bodyPath, 'Missing prepared homepage ' + route);
  const packed = await readFile(artifact.bodyPath);
  const html = gunzipSync(packed).toString();
  const recommendations = html.match(/id="recommendationCatalog">([\s\S]*?)<\/script>/);
  if (recommendations) {
    const section = html.match(/id="recommendationsSection"[\s\S]*?<\/noscript>/)?.[0] || '';
    const cards = new Set([...section.matchAll(/\bdata-product-id="([^"]+)"/g)].map(match => match[1]));
    const ids = JSON.parse(recommendations[1]).map(product => product.id);
    assert.deepEqual(ids.sort(), [...cards].sort(), 'The recommendation fallback must include only rendered cards at ' + route);
  }
  const locale = route === '/' ? 'ka' : route.slice(1, -1);
  const data = artifacts['/v1/home' + (locale === 'ka' ? '' : '?lang=' + locale)];
  const measurement = { route, bytes: packed.length };
  if (full) {
    assert.ok(data, 'Missing prepared homepage data at ' + route);
    const payload = JSON.parse(data.encoding === 'gzip' ? gunzipSync(data.body) : data.body);
    assert.ok(payload.recommendations.length <= 320, 'Homepage discovery pool exceeded its limit at ' + route);
    Object.assign(measurement, { dataBytes: Buffer.byteLength(data.body), discoveryCards: payload.recommendations.length });
  }
  homePages.push(measurement);
}
const browsePages = [];
for (const route of categoryRoutes) {
  const artifact = artifacts[route];
  assert.ok(artifact?.bodyPath, 'Missing prepared category ' + route);
  const html = gunzipSync(await readFile(artifact.bodyPath)).toString();
  const tail = route.includes('/_browse/');
  const visible = tail ? html : [...html.matchAll(/<noscript>([\s\S]*?)<\/noscript>/g)]
    .find(match => /\bdata-product-id=/.test(match[1]))?.[1] || '';
  const ids = [...visible.matchAll(/\bdata-product-id="([^"]+)"/g)].map(match => match[1]);
  const start = tail ? (lastBrowsePage - 1) * categoryBrowseSize : 0;
  assert.deepEqual(ids, rootIds.slice(start, start + categoryBrowseSize), route);
  browsePages.push({ route, cards: ids.length, bytes: (await stat(artifact.bodyPath)).size });
}
let largestProductHtmlBytes = 0;
let preparedBytes = 0;
let shelfBundleBytes = 0;
let sharedShelfArtifacts = 0;
for (const [route, artifact] of Object.entries(artifacts)) {
  const size = artifact.bodyPath ? (await stat(artifact.bodyPath)).size : Buffer.byteLength(artifact.body);
  if (/^\/(?:ru\/|en\/)?product\//.test(route)) largestProductHtmlBytes = Math.max(largestProductHtmlBytes, size);
  if (artifact.shelfBundle) {
    sharedShelfArtifacts++;
    shelfBundleBytes += size;
  }
  preparedBytes += size;
}
if (sharedProductShelves) assert.ok(sharedShelfArtifacts > 0 && productPages.some(([, artifact]) => artifact.pageSections));
console.log(JSON.stringify({
  products: count, full, sharedProductShelves, sharedShelfArtifacts, shelfBundleBytes,
  renderedProductPages: productPages.length, sitemapParts: sitemapParts.length,
  artifacts: Object.keys(artifacts).length, preparedBytes, largestProductHtmlBytes, elapsedMs, homePages, browsePages,
  ...(full ? { releaseStorage: await measureReleaseStorage(artifacts) } : {})
}, null, 2));

async function measureReleaseStorage(artifacts) {
  const sizes = new Map();
  let putAttempts = 0;
  let writtenBytes = 0;
  const bucket = {
    async put(key, body) {
      putAttempts++;
      if (sizes.has(key)) return null;
      const bytes = Buffer.byteLength(body);
      sizes.set(key, bytes);
      writtenBytes += bytes;
      return { etag: key };
    }
  };
  const started = performance.now();
  const manifest = await prepareStorefrontRelease(bucket, {
    id: 'scale-rehearsal', draftRevision: 1, templateVersion: 'rehearsal', readBody: readFile, parallelShards: 12, sharedProductShelves,
    routes: Object.fromEntries(Object.entries(artifacts).map(([route, artifact]) => [route, [{ startsAt: null, ...artifact }]]))
  });
  return {
    putAttempts, uniqueObjects: sizes.size, writtenBytes,
    largestShardBytes: Math.max(...Object.values(manifest.shards).map(hash => sizes.get('storefront/objects/' + hash))),
    manifestShards: Object.keys(manifest.shards).length, localPreparationMs: Math.round(performance.now() - started)
  };
}
