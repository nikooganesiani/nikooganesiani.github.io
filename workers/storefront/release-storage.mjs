import { privateShelfPath, productShelfMetadata } from './product-shelf-html.mjs';

const prefix = 'storefront';
const activeKey = `${prefix}/active.json`;
const objectKey = hash => `${prefix}/objects/${hash}`;
const manifestKey = id => `${prefix}/releases/${id}/manifest.json`;
const absent = () => new Headers({ 'If-None-Match': '*' });
const jsonMetadata = { contentType: 'application/json' };
const encoder = new TextEncoder();
export const immutableStorefrontAsset = route => /^\/assets\/(?:compiled\/[a-f0-9]{16}\.(?:css|js)|i18n\/(?:ru|en)\.[a-f0-9]{16}\.json)$/.test(route);

export class StorefrontActivationConflict extends Error {}

export function shardFor(route) {
  let hash = 2166136261;
  for (let index = 0; index < route.length; index++) hash = Math.imul(hash ^ route.charCodeAt(index), 16777619);
  return (hash & 255).toString(16).padStart(2, '0');
}

async function storeObject(bucket, value, knownHashes) {
  const bytes = typeof value === 'string' ? encoder.encode(value) : value;
  const checksum = await crypto.subtle.digest('SHA-256', bytes);
  const hash = Array.from(new Uint8Array(checksum), byte => byte.toString(16).padStart(2, '0')).join('');
  if (!knownHashes?.has(hash)) {
    await bucket.put(objectKey(hash), bytes, { sha256: checksum, onlyIf: absent() });
    knownHashes?.add(hash);
  }
  return hash;
}

export async function readActiveRelease(bucket) {
  const object = await bucket.get(activeKey);
  if (!object) return null;
  return { ...(await object.json()), etag: object.etag };
}

export async function readReleaseManifest(bucket, id) {
  const object = await bucket.get(manifestKey(id));
  if (!object) throw new Error(`Missing storefront manifest ${id}`);
  return object.json();
}

export async function readReleaseObject(bucket, hash) {
  const object = await bucket.get(objectKey(hash));
  if (!object) throw new Error(`Missing storefront object ${hash}`);
  return object;
}

export async function addRetiredStorefrontRoutes(bucket, parent, routes) {
  const manifest = await readReleaseManifest(bucket, parent);
  for (const hash of Object.values(manifest.shards)) {
    const shard = await (await readReleaseObject(bucket, hash)).json();
    for (const route of Object.keys(shard)) {
      // Existing tabs may use immutable assets, and product pages may inherit a shelf.
      if (!immutableStorefrontAsset(route) && !privateShelfPath(route) && !Object.hasOwn(routes, route)) routes[route] = null;
    }
  }
}

function validateArtifact({ body, contentType, status = 200, encoding }) {
  if (typeof body !== 'string' && !(body instanceof Uint8Array)) throw new Error('A storefront artifact needs a body');
  if (!contentType || ![200, 404, 410].includes(status)) throw new Error('Invalid storefront artifact metadata');
  if (encoding !== undefined && encoding !== 'gzip') throw new Error('Unsupported storefront artifact encoding');
}

async function storeRoute(bucket, route, artifact, readBody, knownHashes) {
  if (artifact.location !== undefined) {
    if (privateShelfPath(route) || !/^\/(?![\/\\])/.test(artifact.location) || ![301, 302, 307, 308].includes(artifact.status)) {
      throw new Error('Invalid storefront redirect');
    }
    return { location: artifact.location, status: artifact.status };
  }
  if (artifact.bodyPath) artifact = { ...artifact, body: await readBody(artifact.bodyPath) };
  validateArtifact(artifact);
  const shelfMetadata = productShelfMetadata(route, artifact);
  return {
    hash: await storeObject(bucket, artifact.body, knownHashes),
    contentType: artifact.contentType,
    status: artifact.status ?? 200,
    ...(artifact.encoding ? { encoding: artifact.encoding } : {}),
    ...shelfMetadata
  };
}

async function storeVariants(bucket, route, variants, readBody, knownHashes) {
  if (!Array.isArray(variants) || !variants.length || variants[0].startsAt !== null) {
    throw new Error('A storefront route needs a default variant');
  }
  const ready = [];
  let previous = -Infinity;
  for (const [position, { startsAt, ...artifact }] of variants.entries()) {
    if (position > 0 && (!Number.isSafeInteger(startsAt) || startsAt <= previous)) {
      throw new Error('Storefront price windows must be ordered');
    }
    ready.push({ startsAt, ...await storeRoute(bucket, route, artifact, readBody, knownHashes) });
    if (startsAt !== null) previous = startsAt;
  }
  return ready;
}

export async function prepareStorefrontRelease(bucket, {
  id, parent = null, draftRevision, templateVersion, routes, readBody, parallelShards = 1, priceWindows, sharedProductShelves = false
}) {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id) || id === parent || !Number.isSafeInteger(draftRevision) || !templateVersion) {
    throw new Error('Invalid storefront release');
  }
  if (!Number.isSafeInteger(parallelShards) || parallelShards < 1 || parallelShards > 32) throw new Error('Invalid number of storefront shard writers');
  if (priceWindows !== undefined && (!Array.isArray(priceWindows)
    || priceWindows.some((time, index) => !Number.isSafeInteger(time) || index > 0 && priceWindows[index - 1] >= time))) {
    throw new Error('Invalid storefront price windows');
  }
  const previous = parent ? await readReleaseManifest(bucket, parent) : null;
  const shards = { ...previous?.shards };
  const patch = Object.entries(routes);
  const neededShelves = new Set();
  for (const [route, variants] of patch) {
    if (privateShelfPath(route) && !variants) throw new Error('A product shelf may be inherited by existing pages');
    for (const artifact of variants || []) {
      for (const shelf of artifact.pageSections?.shelves || []) neededShelves.add(shelf);
    }
  }
  let sitemapParts = previous?.sitemapParts || [];
  if (Object.hasOwn(routes, '/sitemap.xml')) {
    for (const route of sitemapParts) if (!Object.hasOwn(routes, route)) patch.push([route, null]);
    sitemapParts = patch.filter(([route, variants]) => /^\/sitemap-\d+\.xml$/.test(route) && variants).map(([route]) => route).sort();
  }
  const changes = Map.groupBy(patch.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0), ([route]) => shardFor(route));
  const prepareShard = async ([key, patch]) => {
    const previousShard = shards[key];
    const base = previousShard ? await (await readReleaseObject(bucket, previousShard)).json() : {};
    const knownHashes = new Set(previousShard ? [previousShard] : []);
    for (const variants of Object.values(base)) for (const variant of variants) {
      if (variant.hash) knownHashes.add(variant.hash);
    }
    const entries = new Map(Object.entries(base));
    for (const [route, variants] of patch) {
      if (!route.startsWith('/') || route.startsWith('//')) throw new Error('Invalid storefront route');
      if (variants === null) entries.delete(route);
      else entries.set(route, await storeVariants(bucket, route, variants, readBody, knownHashes));
    }
    if (entries.size) {
      const contents = JSON.stringify(Object.fromEntries([...entries].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)));
      shards[key] = await storeObject(bucket, contents, knownHashes);
    } else {
      delete shards[key];
    }
  };
  const patches = changes.entries();
  let failure;
  const prepareNext = async () => {
    while (!failure) {
      const next = patches.next();
      if (next.done) return;
      try { await prepareShard(next.value); }
      catch (error) { failure ??= error; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(changes.size, parallelShards) }, prepareNext));
  if (failure) throw failure;
  // Changed pages may reuse a prepared shelf from their parent release.
  const inheritedShelves = Map.groupBy([...neededShelves].filter(route => !Object.hasOwn(routes, route)), shardFor);
  for (const [key, shelves] of inheritedShelves) {
    const contents = shards[key] && await (await readReleaseObject(bucket, shards[key])).json();
    if (shelves.some(route => !contents?.[route]?.every(artifact => artifact.shelfBundle))) {
      throw new Error('A product page is missing a prepared shelf');
    }
  }

  const manifest = {
    id, parent, draftRevision, templateVersion, shards: Object.fromEntries(Object.entries(shards).sort()),
    ...(sitemapParts.length ? { sitemapParts } : {}),
    ...(priceWindows === undefined ? {} : { priceWindows }),
    ...(sharedProductShelves ? { sharedProductShelves } : {})
  };
  const metadata = JSON.stringify(manifest);
  const written = await bucket.put(manifestKey(id), metadata, { httpMetadata: jsonMetadata, onlyIf: absent() });
  if (!written && JSON.stringify(await readReleaseManifest(bucket, id)) !== metadata) {
    throw new Error('The release ID already refers to a different storefront manifest');
  }
  return manifest;
}

export async function activateStorefrontRelease(bucket, id, expectedActive) {
  const manifest = await readReleaseManifest(bucket, id);
  const active = await readActiveRelease(bucket);
  if (active?.id === id) return active;
  if (manifest.parent !== (expectedActive?.id ?? null)) throw new StorefrontActivationConflict('The release parent changed');
  return replaceActive(bucket, id, expectedActive);
}

export async function rollbackStorefrontRelease(bucket, expectedActive) {
  if (!expectedActive) throw new Error('No storefront release to restore');
  const current = await readReleaseManifest(bucket, expectedActive.id);
  if (!current.parent) throw new Error('No parent storefront release to restore');
  await readReleaseManifest(bucket, current.parent);
  return replaceActive(bucket, current.parent, expectedActive);
}

async function replaceActive(bucket, id, expectedActive) {
  const pointer = { id, activation: crypto.randomUUID(), activatedAt: new Date().toISOString() };
  const onlyIf = expectedActive ? { etagMatches: expectedActive.etag } : absent();
  const written = await bucket.put(activeKey, JSON.stringify(pointer), { httpMetadata: jsonMetadata, onlyIf });
  if (written) return { ...pointer, etag: written.etag };
  const winner = await readActiveRelease(bucket);
  if (winner?.id === id) return winner;
  throw new StorefrontActivationConflict('Another storefront activation finished first');
}
