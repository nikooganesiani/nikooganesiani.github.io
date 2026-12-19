import { setTimeout as delay } from 'node:timers/promises';
import storefrontUrls from '../../scripts/storefront-urls.cjs';

const { siteOrigin } = storefrontUrls;
const catalogUrl = 'https://api.enkashop.ge/catalog';
const localePrefixes = { ka: '', ru: '/ru', en: '/en' };

export async function verifyProductionRelease(id, { fetchPage = fetch, attempts = 5, retryDelay = 5000 } = {}) {
  async function probe(url, method, inspect) {
    const result = { url, status: 'unreachable', release: null };
    try {
      const response = await fetchPage(url, { method, redirect: 'manual', signal: AbortSignal.timeout(10000) });
      result.status = response.status;
      result.release = response.headers.get('X-Enka-Publication');
      if (inspect && confirmsRelease(result)) {
        try {
          Object.assign(result, await inspect(response));
        } catch {
          result.problem = 'Unreadable response body';
        }
      } else {
        await response.body?.cancel();
      }
    } catch {
      result.problem = 'Request failed';
    }
    return result;
  }

  function confirmsRelease({ status, release, problem }) {
    return status === 200 && release === id && !problem;
  }

  let results;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt) await delay(retryDelay);
    const [catalog, ...homepages] = await Promise.all([
      probe(catalogUrl, 'GET', async response => {
        const { products } = await response.json();
        const product = products.find(({ id }) => id === 'z55ultra') ?? products[0];
        return /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(product?.id ?? '')
          ? { productId: product.id }
          : { problem: 'Catalog has no product to verify' };
      }),
      ...Object.values(localePrefixes).map(prefix => probe(siteOrigin + prefix + '/', 'HEAD'))
    ]);
    const productPages = catalog.productId ? await Promise.all(Object.entries(localePrefixes).map(([locale, prefix]) => {
      const url = `${siteOrigin}${prefix}/product/${catalog.productId}/`;
      return probe(url, 'GET', async response => {
        const html = await response.text();
        const language = html.match(/<html\b[^>]*\slang="([^"]+)"/i)?.[1];
        const product = html.match(/<div\b[^>]*\sid="productData"[^>]*>/i)?.[0];
        const productId = product?.match(/\sdata-id="([^"]+)"/)?.[1];
        if (language !== locale || productId !== catalog.productId) {
          return { problem: 'Wrong product HTML', expectedLanguage: locale, language, productId };
        }
        return {};
      });
    })) : [];
    results = [catalog, ...homepages, ...productPages];
    if (productPages.length && results.every(confirmsRelease)) return results;
  }
  throw new Error('Production endpoints did not confirm release ' + id + ': ' + JSON.stringify(results));
}
