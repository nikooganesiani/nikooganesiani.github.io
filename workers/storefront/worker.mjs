import { serveStorefrontRelease } from './release-reader.mjs';
import { serveStorefrontSearch } from './search.mjs';
import { immutableStorefrontAsset } from './release-storage.mjs';
import { privateShelfPath } from './product-shelf-html.mjs';

const storefrontPath = /^(?:\/(?:ru|en))?\/(?:$|(?:product|category|search|info|blog)(?:\/|$)|(?:404\.html|sitemap(?:-\d+)?\.xml|robots\.txt|llms(?:-full)?\.txt)$)/;
const publicApiPath = /^\/(?:catalog\/?|v1\/(?:home|feed\.xml|products\/[A-Za-z0-9_-]+))$/;
const withdrawalFormPath = /^\/assets\/documents\/withdrawal-form(?:\.(?:ru|en))?\.txt$/;
const searchApi = new Set(['/v1/search', '/v1/listing']);

export default {
  async fetch(request, env, context) {
    const url = new URL(request.url);
    if (privateShelfPath(url.pathname)) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
    const immutableAsset = immutableStorefrontAsset(url.pathname);
    if (!storefrontPath.test(url.pathname) && !publicApiPath.test(url.pathname) && !searchApi.has(url.pathname)
      && !immutableAsset && !withdrawalFormPath.test(url.pathname)
      && url.pathname !== '/assets/js/global/order-intake.js') return fetch(request);
    try {
      if (searchApi.has(url.pathname)) return await serveStorefrontSearch(request, env, fetch, {
        cache: caches.default, waitUntil: operation => context.waitUntil(operation)
      });
      const response = await serveStorefrontRelease(request, env.STOREFRONT_RELEASES, {
        cache: caches.default,
        allowOriginFallback: immutableAsset,
        waitUntil: operation => context.waitUntil(operation)
      });
      return response ?? fetch(request);
    } catch (error) {
      console.error('Storefront release unavailable', error.name);
      return new Response('Service temporarily unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
  }
};
