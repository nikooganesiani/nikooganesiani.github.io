import { readActiveRelease, readReleaseManifest } from './release-storage.mjs';

const sorts = new Set(['default', 'price-asc', 'price-desc', 'name-asc', 'name-desc', 'discount-desc']);
const boundedNumber = (value, min, max) => /^\d{1,10}$/.test(value || '') && Number(value) >= min && Number(value) <= max
  ? Number(value) : null;

function listingFilters(parameters) {
  const many = (key, length, maximum) => [...new Set(parameters.getAll(key))]
    .filter(value => value.trim() && value.length <= length).slice(0, maximum);
  const section = key => (parameters.get(key) || 'all').trim().toLowerCase().slice(0, 150);
  const sort = parameters.get('sort');
  const specs = [];
  for (const value of many('spec', 1250, 60)) {
    let pair;
    try { pair = JSON.parse(value); } catch { continue; }
    if (Array.isArray(pair) && pair.length === 2 && pair.every(word => typeof word === 'string' && word.length > 0 && word.length <= 100)) specs.push(pair);
  }
  return {
    category: section('category'), sub: section('sub'), sort: sorts.has(sort) ? sort : 'default',
    page: boundedNumber(parameters.get('page'), 1, 10000) ?? 1,
    limit: boundedNumber(parameters.get('limit'), 1, 40) ?? 16,
    min: boundedNumber(parameters.get('min'), 0, 1000000000),
    max: boundedNumber(parameters.get('max'), 0, 1000000000),
    brands: many('brand', 100, 50),
    stock: many('stock', 30, 2).filter(value => value === 'in_stock' || value === 'soon'),
    sale: parameters.get('sale') === '1', specs, terms: many('term', 200, 8)
  };
}

async function listingCacheKey(url, id, locale, windowIndex, filters) {
  const payload = new TextEncoder().encode(JSON.stringify([locale, filters]));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', payload));
  const key = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
  return new Request(new URL('/_enka/listing-cache/' + id + '/' + windowIndex + '/' + key, url.origin));
}

export async function serveStorefrontSearch(request, env, fetchImpl = fetch, { cache, waitUntil, now = Date.now() } = {}) {
  const headers = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' };
  const error = (message, status) => Response.json({ error: message }, { headers, status });
  if (request.method !== 'GET') return error('method_not_allowed', 405);
  if (!env.STUDIO_SEARCH_URL || !env.STUDIO_SEARCH_SECRET) return error('search_unavailable', 503);
  const url = new URL(request.url);
  const listing = url.pathname === '/v1/listing';
  const terms = url.searchParams.getAll('term');
  if (!listing && (!terms.length || terms.length > 8 || terms.some(term => !term.trim() || term.length > 200))) {
    return error('invalid_search', 400);
  }
  const locale = ['ru', 'en'].includes(url.searchParams.get('lang')) ? url.searchParams.get('lang') : 'ka';
  const active = await readActiveRelease(env.STOREFRONT_RELEASES);
  if (!active) return error('search_unavailable', 503);
  const release = await readReleaseManifest(env.STOREFRONT_RELEASES, active.id);
  const filters = listing ? listingFilters(url.searchParams) : null;
  const priceWindows = release.priceWindows;
  const windowIndex = priceWindows?.findLastIndex(time => time <= now);
  const outputHeaders = { ...headers, 'X-Enka-Publication': active.id,
    ...(windowIndex == null ? {} : { 'X-Enka-Price-Window': String(windowIndex) }) };
  const cacheKey = listing && cache && Array.isArray(priceWindows)
    ? await listingCacheKey(url, active.id, locale, windowIndex, filters) : null;
  if (cacheKey) {
    const hit = await cache.match(cacheKey);
    if (hit) return new Response(hit.body, { headers: outputHeaders });
  }
  const args = { p_revision: release.draftRevision, p_locale: locale, p_at: now };
  const response = await fetchImpl(env.STUDIO_SEARCH_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env.STUDIO_SEARCH_SECRET, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      rpc: listing ? 'enka_studio_storefront_listing' : 'enka_studio_search_candidates',
      args: listing ? { ...args, p_filters: filters } : { ...args, p_queries: terms }
    }),
    signal: AbortSignal.timeout(5000),
    redirect: 'manual'
  });
  if (!response.ok) return error('search_unavailable', 503);
  const result = new Response(response.body, { headers: outputHeaders });
  if (cacheKey) {
    const write = cache.put(cacheKey, new Response(result.clone().body, {
      headers: { ...outputHeaders, 'Cache-Control': 'public, max-age=60' }
    })).catch(() => {});
    if (waitUntil) waitUntil(write);
    else await write;
  }
  return result;
}
