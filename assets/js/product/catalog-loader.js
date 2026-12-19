document.addEventListener('DOMContentLoaded', () => {
  'use strict';
  const dataElement = document.getElementById('productData');
  if (!dataElement) return;
  const dataset = dataElement.dataset;
  const form = document.getElementById('inlineOrderForm');
  const fields = document.getElementById('inlineOrderFields');
  const button = document.getElementById('submitInlineOrderBtn');
  const status = document.getElementById('inlineOrderStatus');
  const retry = document.getElementById('productCatalogRetry');
  const titleSuffix = document.querySelector('title')?.dataset.productTitleSuffix || '— ENKA Shop';
  const descriptionMeta = document.querySelector('meta[name="description"]');
  const descriptionPrefix = descriptionMeta?.dataset.productDescriptionPrefix || '';
  const snapshot = {
    id: dataset.id, sku: dataset.sku, name: dataset.name, price: dataset.price,
    oldPrice: dataset.oldPrice, stockStatus: dataset.stock, offer_id: dataset.offerId, images: [dataset.image],
    deliveryRates: dataset.deliveryRates ? JSON.parse(dataset.deliveryRates) : undefined
  };
  const parsePrice = window.productPrice;
  const stockOf = window.productStock;
  const available = window.isProductAvailable;
  const money = value => new Intl.NumberFormat((window.enkaI18n?.locale || 'ka'), { maximumFractionDigits: 2 }).format(value) + ' ₾';
  const pageLocale = document.documentElement.dataset.enkaLocale || 'ka';
  let displayedDelivery = JSON.stringify([snapshot.deliveryRates, pageLocale]);
  const deliveryDetails = document.getElementById('productDelivery');

  function applyDelivery(rates) {
    const locale = window.enkaI18n?.locale || pageLocale;
    const key = JSON.stringify([rates, locale]);
    if (key === displayedDelivery) return;
    displayedDelivery = key;
    const amounts = rates || { tbilisi: 0, regions: 0, rural: 0 };
    const format = rate => rate === 0 ? 'უფასო' : (Array.isArray(rate) ? rate.join('–') : rate) + ' ₾';
    const values = Object.values(amounts);
    const minimum = Math.min(...values.map(value => Array.isArray(value) ? value[0] : value));
    const from = values.some(value => Array.isArray(value) || value !== amounts.tbilisi);
    const startingPrice = { ru: `от ${minimum} ₾`, en: `from ${minimum} ₾` };
    const summary = from ? startingPrice[locale] || `${minimum}₾-დან` : format(minimum);
    for (const element of document.querySelectorAll('[data-delivery-summary]')) element.textContent = summary;
    for (const element of document.querySelectorAll('[data-delivery-value]')) {
      element.textContent = format(amounts[element.dataset.deliveryValue]);
    }
  }

  document.querySelector('#mobileBottomBar a[href="#productDelivery"]')?.addEventListener('click', () => {
    if (deliveryDetails) deliveryDetails.open = true;
  });

  function applyProduct(product) {
    const price = parsePrice(product.price);
    const oldPrice = parsePrice(product.oldPrice);
    const stock = stockOf(product.stockStatus);
    applyDelivery(product.deliveryRates);
    window.currentProduct = { ...product, id: String(product.id), price: String(price), oldPrice: oldPrice > price ? String(oldPrice) : '', stockStatus: stock };
    dataset.price = String(price);
    dataset.oldPrice = window.currentProduct.oldPrice;
    dataset.stock = stock;
    form.dataset.available = String(available(product));
    fields.disabled = !available(product);
    fields.hidden = !available(product);
    document.getElementById('productAlternatives').hidden = available(product);
    button.disabled = !available(product);
    const editorial = window.enkaCatalogEditorial;
    const keepStatic = ['ru', 'en'].includes(window.enkaI18n?.locale) && editorial?.hasGeorgian(product);
    const name = keepStatic ? snapshot.name : product.name;
    dataset.name = name;
    window.currentProduct.name = name;
    document.querySelectorAll('[data-product-name]').forEach(el => { el.textContent = name; });
    document.title = name + ' ' + titleSuffix;
    const titleMeta = document.querySelector('meta[property="og:title"]');
    if (titleMeta) titleMeta.content = name + ' — ENKA Shop';
    if (descriptionMeta && !keepStatic && product.description !== undefined) {
      descriptionMeta.content = [descriptionPrefix, String(product.description ?? '').trim()].filter(Boolean).join(' ');
    }
    const socialDescription = document.querySelector('meta[property="og:description"]');
    if (socialDescription && !keepStatic && product.description !== undefined) socialDescription.content = product.description;
    document.querySelectorAll('#mainGalleryTrack img, #modalTrack img').forEach((image, index) => {
      const translation = window.enkaI18n?.t('ფოტო') || 'ფოტო';
      if (!document.documentElement?.dataset?.enkaLocale || translation !== 'ფოტო' || document.documentElement.lang === 'ka') {
        image.alt = name + ' — ' + translation + ' ' + (index + 1);
      }
    });
    if (!keepStatic && product.warranty !== undefined) document.querySelectorAll('[data-product-warranty]').forEach(el => { el.textContent = product.warranty; });
    const details = product.longDescription || product.description;
    if (!keepStatic && details) {
      const description = document.querySelector('.product-description');
      if (description) {
        description.textContent = details;
        description.removeAttribute('lang');
      }
    }
    if (!keepStatic && product.specs && typeof product.specs === 'object') {
      const entries = Object.entries(product.specs);
      document.querySelectorAll('[data-product-highlight-index]').forEach(row => {
        const entry = entries[Number(row.dataset.productHighlightIndex)];
        if (entry) { row.querySelector('dt').textContent = entry[0]; row.querySelector('dd').textContent = entry[1]; }
      });
      const specs = document.querySelector('#specsBlock dl');
      if (specs) specs.replaceChildren(...Object.entries(product.specs).map(([label, value]) => {
        const row = document.createElement('div'); row.className = 'grid grid-cols-[minmax(0,_1.15fr)_minmax(0,_1fr)] gap-4.5 py-[13px] px-0 border-b border-solid border-b-[color:light-dark(#edf0f3,var(--color-night-line))] text-[length:13px] leading-[1.6] [overflow-wrap:anywhere] [&:first-child]:pt-0 [&_dt]:text-muted [&_dd]:text-[color:light-dark(#3e4855,var(--color-night-copy))] [&_dd]:text-right [&_dd]:font-medium max-[768px]:text-[length:13px] max-[768px]:py-3.5 max-[768px]:px-0 max-[768px]:gap-4.5 max-[768px]:[&_dt]:text-[color:light-dark(#7b8491,var(--color-night-muted))]';
        const term = document.createElement('dt'); term.textContent = label;
        const detail = document.createElement('dd'); detail.textContent = String(value);
        row.append(term, detail); return row;
      }));
    }
    document.querySelectorAll('[data-product-price]').forEach(el => { el.textContent = price > 0 ? money(price) : 'ფასი ზუსტდება'; });
    document.querySelectorAll('[data-product-old-price]').forEach(el => {
      el.textContent = money(oldPrice);
      el.hidden = !(oldPrice > price && price > 0);
    });
    const labels = { in_stock: 'მარაგშია', out_of_stock: 'მარაგი ამოიწურა', soon: 'მალე იქნება', unavailable: 'ხელმისაწვდომობა ზუსტდება' };
    document.querySelectorAll('[data-product-stock]').forEach(el => {
      el.dataset.stock = stock;
      el.textContent = labels[stock];
    });
    const sale = document.getElementById('saleBadge');
    sale.hidden = !(oldPrice > price && price > 0);
    sale.textContent = sale.hidden ? '' : '−' + Math.round((oldPrice - price) / oldPrice * 100) + '%';
    const availability = document.getElementById('productAvailability');
    availability.hidden = available(product);
    availability.textContent = price > 0 ? labels[stock] + '. იხილეთ მსგავსი პროდუქტები ან დაგვიკავშირდით.' : 'ფასისა და ხელმისაწვდომობის დასაზუსტებლად დაგვიკავშირდით.';
    const mobile = document.getElementById('mobileBuyLabel');
    mobile.textContent = available(product) ? 'შეკვეთა' : 'დეტალურად';
    document.querySelectorAll('[data-product-mobile-benefits]').forEach(el => { el.hidden = !available(product); });
    document.querySelectorAll('.product-mobile-stock').forEach(el => { el.hidden = available(product); });
    const schemaElement = document.getElementById('productSchema');
    if (schemaElement) {
      try {
        const schema = JSON.parse(schemaElement.textContent);
        schema.name = name;
        if (!keepStatic && product.description !== undefined) schema.description = product.description;
        if (price > 0) schema.offers = {
          '@type': 'Offer', url: document.querySelector('link[rel="canonical"]').href,
          priceCurrency: 'GEL', price, availability: 'https://schema.org/' + (available(product) ? 'InStock' : 'OutOfStock'), itemCondition: 'https://schema.org/NewCondition'
        };
        else delete schema.offers;
        schemaElement.textContent = JSON.stringify(schema).replace(/</g, '\\u003c');
        const priceMeta = document.querySelector('meta[property="product:price:amount"]');
        if (priceMeta) priceMeta.content = String(price);
      } catch { /* The visible product does not depend on optional metadata. */ }
    }
  }

  function render(prefix, products) {
    const section = document.getElementById(prefix + 'Section');
    const track = document.getElementById(prefix + 'Scroll');
    if (!section || !track) return;
    track.innerHTML = products.map(p => window.createProductCardHTML(p, prefix)).join('');
    section.hidden = products.length === 0;
    window.bindProductCarousel?.(prefix + 'Scroll', prefix + 'ArrowLeft', prefix + 'ArrowRight');
  }

  let loading = false;
  function recentProductIds(limit = 19) {
    const history = window.enkaPersonalization?.allowed() ? window.enkaPersonalization.snapshot().events : [];
    const viewed = history.filter(event => event.kind === 'view').slice().reverse().map(event => event.ref);
    return [...new Set(viewed)].filter(id => id !== String(snapshot.id)).slice(0, limit);
  }

  async function loadRecentReleaseProducts() {
    const found = await Promise.allSettled(recentProductIds(12).map(window.fetchReleaseProduct));
    if (!window.enkaPersonalization?.allowed()) return;
    render('recent', found.flatMap(item => item.status === 'fulfilled' && item.value ? [item.value] : []));
    window.syncFavButtons?.();
  }

  async function load() {
    if (loading || window.enkaOrderPending) return;
    loading = true;
    retry.hidden = true;
    if (!window.ENKA_RELEASE_CATALOG) {
      button.disabled = true;
      status.textContent = 'ფასი და ხელმისაწვდომობა ახლდება…';
    }
    try {
      if (window.ENKA_RELEASE_CATALOG) {
        const product = await window.fetchReleaseProduct(snapshot.id);
        applyProduct(product || { ...snapshot, stockStatus: 'unavailable' });
        status.textContent = product ? '' : 'ეს პროდუქტი ამჟამად არ არის ხელმისაწვდომი. დაგვიკავშირდით ან აირჩიეთ მსგავსი.';
        document.getElementById('recommendationsStatus').textContent = '';
        void loadRecentReleaseProducts().catch(() => {});
        return;
      }
      const { products } = await window.fetchCatalogCached();
      // A slug is canonical; SKU collisions must never resolve another product.
      const product = products.find(p => String(p.id) === String(snapshot.id));
      applyProduct(product || { ...snapshot, stockStatus: 'unavailable' });
      status.textContent = product ? '' : 'ეს პროდუქტი ამჟამად არ არის ხელმისაწვდომი. დაგვიკავშირდით ან აირჩიეთ მსგავსი.';
      render('recent', recentProductIds().map(id => products.find(p => String(p.id) === id)).filter(Boolean).slice(0, 12));
      const others = products.filter(p => String(p.id) !== String(snapshot.id) && available(p));
      const sub = dataset.subcat ? others.filter(p => Array.isArray(p.subcategories) && p.subcategories.includes(dataset.subcat)).slice(0, 12) : [];
      const used = new Set(sub.map(p => String(p.id)));
      const cat = dataset.cat ? others.filter(p => Array.isArray(p.categories) && p.categories.includes(dataset.cat) && !used.has(String(p.id))).slice(0, 12) : [];
      render('subcat', sub);
      render('cat', cat);
      window.syncFavButtons?.();
      document.getElementById('recommendationsStatus').textContent = '';
    } catch {
      // Keep a fully usable build-time product instead of an empty purchase panel.
      applyProduct(window.currentProduct || snapshot);
      status.textContent = 'მონაცემების განახლება ვერ მოხერხდა. ფასსა და ხელმისაწვდომობას ოპერატორი დაგიდასტურებთ.';
      retry.hidden = false;
      document.getElementById('recommendationsStatus').textContent = 'ნაჩვენებია შენახული რეკომენდაციები.';
    } finally {
      loading = false;
      ['subcat', 'cat', 'recent'].forEach(prefix => window.bindProductCarousel?.(prefix + 'Scroll', prefix + 'ArrowLeft', prefix + 'ArrowRight'));
    }
  }
  applyProduct(snapshot);
  window.addEventListener('enka:prices-change', event => {
    if(window.enkaOrderPending)return;
    if(window.ENKA_RELEASE_CATALOG){load();return;}
    const product=event.detail.products.find(p=>String(p.id)===String(snapshot.id));
    if(product)applyProduct(product);
  });
  retry.addEventListener('click', load);
  window.refreshProduct = load;
  window.addEventListener('enka:personalization-choice', () => {
    if (!window.enkaPersonalization?.allowed()) render('recent', []);
    else load();
  });
  load();
});
