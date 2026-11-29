(() => {
  'use strict';
  const TTL = 5 * 60 * 1000;
  const locale = window.enkaI18n?.locale || 'ka';
  const CACHE_KEY = 'catalogCache_v6_' + locale;
  const useSessionCache = window.CATALOG_SESSION_CACHE !== false;
  let cached = null;
  let promise = null;
  let home = null;
  let homeRequest = null;
  const productRequests = new Map();
  const localizedCard = product => window.enkaCatalogEditorial?.editCatalogProduct(product, window.ENKA_CATALOG_EDITORIAL, locale) || product;
  function prepare(value, { homeSnapshot } = {}) {
    if(value.store && globalThis.EnkaStoreEngine) {
      value.products = globalThis.EnkaStoreEngine.applyProducts(value.products,value.store);
      if (homeSnapshot || !window.ENKA_SCOPED_RELEASE) {
        window.enkaStorefront?.apply(value.store,value.products, { pricesApplied: true, homeSnapshot });
      }
    }
    return value;
  }
  window.addEventListener?.('enka:prices-change', event => {
    if (event.detail.homeOnly) {
      if (home) home.products = event.detail.products;
      if (cached?.store && globalThis.EnkaStoreEngine) {
        cached.products = globalThis.EnkaStoreEngine.applyProducts(cached.products, cached.store);
      }
    } else if (cached) cached.products = event.detail.products;
  });

  window.productPrice = value => {
    const raw = String(value ?? '').replace(/₾/g, '').replace(/\s/g, '').replace(',', '.');
    return /^\d+(?:\.\d{1,2})?$/.test(raw) ? Number(raw) : 0;
  };
  window.productStock = value => {
    const stock = String(value || 'in_stock').trim().toLowerCase();
    if (stock === 'out_of_stock' || stock === 'მარაგი ამოიწურა') return 'out_of_stock';
    if (stock === 'soon' || stock.includes('მალე')) return 'soon';
    return ['in_stock', 'მარაგშია'].includes(stock) ? 'in_stock' : 'unavailable';
  };
  window.isProductAvailable = product => !!product && window.productStock(product.stockStatus) === 'in_stock' && window.productPrice(product.price) > 0;

  window.escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  window.safeProductImage = value => {
    if (typeof value !== 'string' || !value.trim()) return '/img/no-image.svg';
    try {
      const url = new URL(value, location.origin);
      return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '/img/no-image.svg';
    } catch { return '/img/no-image.svg'; }
  };
  window.safeProductLink = value => {
    try {
      const url = new URL(value, location.origin);
      const pathname = url.pathname.replace(/^\/(?:ru|en)(?=\/product\/)/, '');
      return url.origin === location.origin && /^\/product\/[^/]+\/?$/.test(pathname) ? (window.enkaRoute?.(pathname) || pathname) : '/';
    } catch { return '/'; }
  };

  window.fetchReleaseProduct = async function(id, signal) {
    const url = new URL('/v1/products/' + encodeURIComponent(id), location.origin);
    if (['ru', 'en'].includes(locale)) url.searchParams.set('lang', locale);
    const timeout = AbortSignal.timeout(12000);
    const response = await fetch(url.href, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, credentials: 'omit' });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('Product HTTP ' + response.status);
    const product = await response.json();
    if (String(product?.id) !== String(id) || typeof product.name !== 'string') throw new Error('Invalid product');
    return localizedCard(product);
  };

  window.fetchReleaseHome = function() {
    if (home && Date.now() - home.ts < TTL) return Promise.resolve(home);
    if (homeRequest) return homeRequest;
    const url = new URL('/v1/home', location.origin);
    if (['ru', 'en'].includes(locale)) url.searchParams.set('lang', locale);
    homeRequest = fetch(url.href, { signal: AbortSignal.timeout(8000), credentials: 'omit' })
      .then(async response => {
        if (!response.ok) throw new Error('Homepage HTTP ' + response.status);
        const data = await response.json();
        if (typeof data.snapshot !== 'string' || !Array.isArray(data.products) || !Array.isArray(data.recommendations)) {
          throw new Error('Invalid homepage data');
        }
        home = prepare({ ...data, ts: Date.now(), products: data.products.map(localizedCard) }, { homeSnapshot: data.snapshot });
        return home;
      })
      .finally(() => { homeRequest = null; });
    return homeRequest;
  };

  async function fetchSearchTerms(terms) {
    const url = new URL('/v1/search', location.origin);
    for (const term of terms) url.searchParams.append('term', term);
    if (['ru', 'en'].includes(locale)) url.searchParams.set('lang', locale);
    const response = await fetch(url.href, { signal: AbortSignal.timeout(8000), credentials: 'omit' });
    if (!response.ok) throw new Error('Search HTTP ' + response.status);
    const result = await response.json();
    if (!Array.isArray(result.products)) throw new Error('Invalid search results');
    return result;
  }

  window.fetchReleaseSearch = async function(query) {
    const terms = window.enkaSearchQueryForms?.(query) || [];
    if (!terms.length) return { products: [], truncated: false };
    const result = await fetchSearchTerms(terms);
    if (result.products.length) return result;
    const corrections = window.enkaSearchCorrectionForms?.(query) || [];
    if (!corrections.length) return result;
    return { ...await fetchSearchTerms(corrections), searchTerms: corrections };
  };

  window.fetchReleaseListing = async function(state, limit, signal, terms = window.enkaSearchQueryForms?.(state.query) || []) {
    const url = new URL('/v1/listing', location.origin);
    for (const key of ['category', 'sub', 'sort', 'min', 'max', 'page']) {
      if (state[key] !== '') url.searchParams.set(key, state[key]);
    }
    url.searchParams.set('limit', limit);
    if (locale !== 'ka') url.searchParams.set('lang', locale);
    if (state.sale) url.searchParams.set('sale', '1');
    for (const [name, values] of [
      ['brand', state.brands], ['stock', state.stock], ['spec', state.specs],
      ['term', terms]
    ]) for (const value of values || []) url.searchParams.append(name, value);
    const response = await fetch(url.href, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(9000)]), credentials: 'omit'
    });
    if (!response.ok) throw new Error('Listing HTTP ' + response.status);
    const data = await response.json();
    if (!Array.isArray(data.products) || !Number.isInteger(data.total) || !Number.isInteger(data.page) || !data.facets) {
      throw new Error('Invalid category results');
    }
    return { ...data, release: response.headers.get('X-Enka-Publication'), priceWindow: response.headers.get('X-Enka-Price-Window') };
  };

  window.fetchCatalogSelection = async function(ids) {
    const matches = (product, id) => String(product.id) === id || String(product.sku) === id;
    const fromCatalog = async selected => {
      const { products } = await window.fetchCatalogCached();
      return selected.map(id => products.find(product => matches(product, id)) || null);
    };
    if (!window.ENKA_RELEASE_CATALOG) return fromCatalog(ids);
    const selected = await Promise.all(ids.map(id => {
      if (!productRequests.has(id)) {
        const lookup = (async () => {
          const product = /^[A-Za-z0-9][A-Za-z0-9_-]{0,149}$/.test(id) ? await window.fetchReleaseProduct(id) : null;
          if (product || !window.ENKA_RELEASE_SEARCH) return product;
          const { products } = await window.fetchReleaseSearch(id);
          return products.find(candidate => matches(candidate, id)) || null;
        })().finally(() => productRequests.delete(id));
        productRequests.set(id, lookup);
      }
      return productRequests.get(id);
    }));
    if (window.ENKA_RELEASE_SEARCH || selected.every(Boolean)) return selected;
    const missing = await fromCatalog(ids.filter((_, index) => !selected[index]));
    let cursor = 0;
    return selected.map(product => product || missing[cursor++]);
  };

  window.fetchCatalogCached = function() {
    if (!cached && useSessionCache) {
      try {
        const saved = JSON.parse(sessionStorage.getItem(CACHE_KEY));
        if (saved && Array.isArray(saved.products) && Date.now() - saved.ts >= 0 && Date.now() - saved.ts < TTL) cached = prepare(saved);
      } catch { /* Storage is optional. */ }
    }
    // A shared response is prepared once. Consumers must not reprice the entire
    // catalog or rebuild storefront DOM every time they read it.
    if (cached && Date.now() - cached.ts < TTL) return Promise.resolve(cached);
    if (promise) return promise;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const url = new URL(window.CATALOG_API_URL, location.origin);
    if (['ru', 'en'].includes(locale)) url.searchParams.set('lang', locale);
    promise = fetch(url.href, { signal: controller.signal, credentials: 'omit' })
      .then(response => {
        if (!response.ok) throw new Error('Catalog HTTP ' + response.status);
        return response.json();
      })
      .then(data => {
        const products = Array.isArray(data) ? data : data?.products;
        if (!Array.isArray(products)) throw new Error('Invalid catalog');
        const localized = products.filter(p => p && p.id && typeof p.name === 'string')
          .map(localizedCard);
        cached = { products: localized, ...(data._enkaStore ? {store:data._enkaStore} : {}), ts: Date.now() };
        if (useSessionCache) {
          try { sessionStorage.setItem(CACHE_KEY, JSON.stringify(cached)); } catch { /* Storage is optional. */ }
        }
        return prepare(cached);
      })
      .finally(() => { clearTimeout(timer); promise = null; });
    return promise;
  };
})();
