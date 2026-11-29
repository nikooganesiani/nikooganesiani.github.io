import { readActiveRelease, readReleaseManifest, readReleaseObject, shardFor } from './release-storage.mjs';
import { categoryBrowseRequest } from './category-browse.mjs';
import { decodeGzipMembers, privateShelfPath, productShelfSlice, sliceGzipMembers } from './product-shelf-html.mjs';

export function storefrontRouteKey(url) {
  if (url.pathname === '/catalog' || url.pathname === '/catalog/') {
    const query = new URLSearchParams();
    if (['ru', 'en'].includes(url.searchParams.get('lang'))) query.set('lang', url.searchParams.get('lang'));
    if (url.searchParams.get('include') === 'blog') query.set('include', 'blog');
    return query.size ? '/catalog?' + query : '/catalog';
  }
  if ((url.pathname === '/v1/home' || url.pathname === '/v1/feed.xml' || url.pathname.startsWith('/v1/products/'))
    && ['ru', 'en'].includes(url.searchParams.get('lang'))) {
    return url.pathname + '?lang=' + url.searchParams.get('lang');
  }
  return categoryBrowseRequest(url) || url.pathname;
}

function releaseRoutes(readObject, manifest) {
  const loaded = new Map();
  return async route => {
    const hash = manifest.shards[shardFor(route)];
    if (!hash) return null;
    if (!loaded.has(hash)) loaded.set(hash, readObject(hash).then(object => object.json()));
    const shard = await loaded.get(hash);
    return Object.hasOwn(shard, route) ? shard[route] : null;
  };
}

const activeVariant = (variants, now) => variants?.findLast(variant => variant.startsAt === null || variant.startsAt <= now);

export async function readReleaseJson(bucket, releaseId, route, now = Date.now()) {
  const manifest = await readReleaseManifest(bucket, releaseId);
  const readVariants = releaseRoutes(hash => readReleaseObject(bucket, hash), manifest);
  const artifact = activeVariant(await readVariants(route), now);
  return artifact?.hash ? (await readReleaseObject(bucket, artifact.hash)).json() : null;
}

function immutableReader(url, cache, waitUntil) {
  return async (key, load) => {
    if (!cache) return load();
    const cacheRequest = new Request(new URL('/_enka/release-cache/' + key, url.origin));
    const existing = await cache.match(cacheRequest);
    if (existing) return existing;
    const result = new Response((await load()).body, { headers: { 'Cache-Control': 'public, max-age=31536000, immutable' } });
    const write = cache.put(cacheRequest, result.clone()).catch(() => {});
    if (waitUntil) waitUntil(write);
    return result;
  };
}

function acceptsGzip(header) {
  const encodings = new Map((header || '').split(',').map(item => {
    const [name, quality] = item.trim().toLowerCase().split(';');
    return [name, !quality || Number(quality.trim().replace(/^q=/, '')) > 0];
  }));
  return encodings.get('gzip') ?? encodings.get('*') ?? false;
}

async function readProductPage(artifact, shelves, readObject) {
  const loaded = new Map();
  const readBytes = hash => {
    if (!loaded.has(hash)) loaded.set(hash, readObject(hash).then(async object => new Uint8Array(await object.arrayBuffer())));
    return loaded.get(hash);
  };
  const [body, ...shared] = await Promise.all([
    readBytes(artifact.hash),
    ...shelves.map(async ({ hash, start, length }) => {
      const bytes = (await readBytes(hash)).subarray(start, start + length);
      if (bytes.byteLength !== length) throw new Error('Truncated storefront shelf');
      return bytes;
    })
  ]);
  const parts = sliceGzipMembers(body, artifact.pageSections.lengths);
  return decodeGzipMembers(parts.flatMap((part, index) => index < shared.length ? [part, shared[index]] : [part]));
}

// Null indicates that the release system has no active pointer yet.
export async function serveStorefrontRelease(request, bucket, { now = Date.now(), cache, waitUntil, allowOriginFallback = false } = {}) {
  const url = new URL(request.url);
  const route = storefrontRouteKey(url);
  if (privateShelfPath(route)) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const api = /^\/(?:catalog(?:\?|$)|v1\/(?:(?:home|feed\.xml)(?:\?|$)|products\/))/.test(route);
  const apiHeaders = api ? { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS' } : {};
  if (api && request.method === 'OPTIONS') return new Response(null, { status: 204, headers: apiHeaders });
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { ...apiHeaders, Allow: api ? 'GET, HEAD, OPTIONS' : 'GET, HEAD' } });
  }
  const active = await readActiveRelease(bucket);
  if (!active) return null;
  const readCached = immutableReader(url, cache, waitUntil);
  const readObject = hash => readCached('objects/' + hash, () => readReleaseObject(bucket, hash));
  const manifestResponse = await readCached('manifests/' + active.id, async () => Response.json(await readReleaseManifest(bucket, active.id)));
  const manifest = await manifestResponse.json();
  const readVariants = releaseRoutes(readObject, manifest);
  let variants = await readVariants(route);
  if (!variants && !api && !allowOriginFallback) {
    const canonical = route.replace(/\/index\.html$/, '/')
      .replace(/^(\/(?:(?:ru|en)\/)?info\/.+)\.html$/, '$1');
    const alternate = canonical !== route ? canonical : (/\/[^/.]+$/.test(route) ? route + '/' : null);
    if (alternate && await readVariants(alternate)) {
      return new Response(null, {
        status: 308,
        headers: { Location: alternate + url.search, 'Cache-Control': 'no-cache', 'X-Enka-Publication': active.id }
      });
    }
  }
  let routeMissing = false;
  if (!variants) {
    if (allowOriginFallback) return null;
    routeMissing = true;
    const locale = url.pathname.match(/^\/(ru|en)(?:\/|$)/)?.[1];
    const notFound = locale ? `/${locale}/404.html` : '/404.html';
    variants = await readVariants(notFound);
  }

  const headers = new Headers({
    ...apiHeaders,
    'Cache-Control': routeMissing ? 'no-store' : 'no-cache',
    'X-Enka-Publication': active.id,
    'X-Content-Type-Options': 'nosniff'
  });
  if (!variants) return new Response(null, { status: 404, headers });
  const artifact = activeVariant(variants, now);
  if (artifact.location && !routeMissing) {
    headers.set('Location', artifact.location);
    return new Response(null, { status: artifact.status, headers });
  }
  if (!artifact.hash) return new Response(null, { status: 404, headers });
  const status = routeMissing ? 404 : artifact.status;
  if (status >= 400) headers.set('Cache-Control', 'no-store');
  if (allowOriginFallback && status === 200) headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  const compressed = artifact.encoding === 'gzip';
  // Let Cloudflare compress the assembled HTML as one stream. Its edge can
  // truncate a sequence of already compressed gzip members when transcoding it.
  const gzip = compressed && !artifact.pageSections && acceptsGzip(request.headers.get('Accept-Encoding'));
  if (compressed) headers.set('Vary', 'Accept-Encoding');
  if (gzip) headers.set('Content-Encoding', 'gzip');
  const shelves = artifact.pageSections && await Promise.all(artifact.pageSections.shelves.map(async path => {
    const entry = activeVariant(await readVariants(path), now);
    if (!entry?.shelfBundle) throw new Error('Missing prepared shelf for storefront page');
    return { hash: entry.hash, ...productShelfSlice(route, entry.shelfBundle) };
  }));
  const tag = shelves ? [artifact.hash, artifact.pageSections.lengths.join('-'),
    ...shelves.map(({ hash, start, length }) => `${hash}-${start}-${length}`)].join('.') : artifact.hash;
  const etag = `"${tag}${compressed && !gzip ? '-identity' : ''}"`;
  headers.set('ETag', etag);
  headers.set('Content-Type', artifact.contentType);
  if (status === 200 && request.headers.get('If-None-Match')?.split(',').some(tag => {
    const value = tag.trim().replace(/^W\//, '');
    return value === '*' || value === etag;
  })) return new Response(null, { status: 304, headers });
  if (request.method === 'HEAD') return new Response(null, { status, headers });

  let body;
  if (shelves) body = await readProductPage(artifact, shelves, readObject);
  else {
    const object = await readObject(artifact.hash);
    body = compressed && !gzip ? object.body.pipeThrough(new DecompressionStream('gzip')) : object.body;
  }
  return new Response(body, { status, headers, ...(gzip ? { encodeBody: 'manual' } : {}) });
}
