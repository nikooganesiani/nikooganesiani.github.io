document.addEventListener('DOMContentLoaded', () => {
  'use strict';

  const historyKey = 'enka_search_history_v1';
  const historyLimit = 6;
  const fallbackImage = '/img/no-image.svg';
  const interactiveRow = 'flex min-w-0 items-center rounded-control text-ink';
  const hoverUnderline = 'underline-offset-4 hover:underline';
  const cleanQuery = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, 200) : '';
  const queryKey = query => query.normalize('NFC').toLocaleLowerCase('ka');
  const localize = path => window.enkaRoute?.(path) || path;
  const searchUrl = query => localize('/search/?result=' + encodeURIComponent(query));
  const productUrl = id => localize('/product/' + encodeURIComponent(id) + '/');
  let history = { queries: [], products: [] };
  let storageUnavailable = false;
  let rankerPromise;

  function loadRanker() {
    if (window.searchCatalog) return Promise.resolve(window.searchCatalog);
    if (rankerPromise) return rankerPromise;
    const source = document.documentElement.dataset.catalogSearchSrc;
    if (!source) return Promise.reject(new Error('Catalog search unavailable'));
    rankerPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const finish = () => {
        clearTimeout(timer);
        if (window.searchCatalog) resolve(window.searchCatalog);
        else {
          script.remove();
          reject(new Error('Catalog search unavailable'));
        }
      };
      const timer = setTimeout(finish, 10000);
      script.src = source;
      script.onload = script.onerror = finish;
      document.head.append(script);
    }).catch(error => {
      rankerPromise = undefined;
      throw error;
    });
    return rankerPromise;
  }

  function productImage(product) {
    return (Array.isArray(product.images) && product.images[0]) || product.image;
  }

  function productEntry(product) {
    const id = ['string', 'number'].includes(typeof product?.id) ? String(product.id) : '';
    const name = typeof product?.name === 'string' ? product.name.trim().slice(0, 400) : '';
    if (!id || id === '.' || id === '..' || !name) return null;
    const source = productImage(product);
    const image = window.safeProductImage?.(source) || fallbackImage;
    const imageWidth = product.cardImages?.[source] ?? product.imageWidth;
    const entry = { id, name, image };
    if (window.EnkaCardImages?.validWidth(imageWidth)) entry.imageWidth = imageWidth;
    return entry;
  }

  function readHistory() {
    if (storageUnavailable) return history;
    try {
      const saved = JSON.parse(window.localStorage.getItem(historyKey));
      history = {
        queries: Array.isArray(saved?.queries) ? saved.queries.map(cleanQuery).filter(Boolean).slice(0, historyLimit) : [],
        products: Array.isArray(saved?.products) ? saved.products.map(productEntry).filter(Boolean).slice(0, historyLimit) : []
      };
    } catch { /* Keep the in-memory history if storage is unavailable. */ }
    return history;
  }

  function updateHistory(kind, update) {
    readHistory();
    history[kind] = update(history[kind]).slice(0, historyLimit);
    if (storageUnavailable) return;
    try { window.localStorage.setItem(historyKey, JSON.stringify(history)); } catch { storageUnavailable = true; }
  }

  function rememberQuery(query) {
    updateHistory('queries', items => [query, ...items.filter(item => queryKey(item) !== queryKey(query))]);
  }

  function rememberProduct(product) {
    const entry = productEntry(product);
    if (entry) updateHistory('products', items => [entry, ...items.filter(item => item.id !== entry.id)]);
  }

  function trackLink(element, handler) {
    element.addEventListener('click', handler);
    element.addEventListener('auxclick', event => { if (event.button === 1) handler(event); });
  }

  window.EnkaSearchHistory = {
    trackResults(grid, getProduct) {
      trackLink(grid, event => {
        const card = event.target.closest?.('a[href]')?.closest('.product-card');
        if (card && grid.contains(card)) rememberProduct(getProduct(card));
      });
    }
  };

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  function icon(name, size = 18, trigger = 'auto') {
    const element = node('span', 'inline-flex shrink-0');
    element.innerHTML = window.EnkaIcons?.render(name, size, trigger) || '';
    return element;
  }

  function thumbnail(source, size, imageWidth) {
    const image = node('img', 'block aspect-square shrink-0 rounded-control bg-white object-contain');
    const imageSource = window.safeProductImage?.(source) || fallbackImage;
    image.alt = '';
    image.width = size;
    image.height = size;
    image.loading = 'lazy';
    image.decoding = 'async';
    const srcset = window.EnkaCardImages?.srcset(imageSource, imageWidth);
    if (srcset) {
      image.sizes = size + 'px';
      image.srcset = srcset;
    }
    image.onerror = () => {
      if (image.hasAttribute('srcset')) image.removeAttribute('srcset');
      else { image.onerror = null; image.src = fallbackImage; }
    };
    image.src = imageSource;
    return image;
  }

  function section(title) {
    const group = node('section', 'site-search-section min-w-0');
    const heading = node('div', 'site-search-section-heading');
    heading.append(node('h3', 'min-w-0 wrap-anywhere text-sm font-[650] leading-tight', title));
    group.append(heading);
    return { group, heading };
  }

  function resultLink(product, money) {
    const link = node('a', 'search-result group gap-2.5 p-2 text-sm font-semibold leading-snug hover:bg-surface focus-visible:bg-surface ' + interactiveRow);
    link.href = productUrl(product.id);
    const copy = node('div', 'min-w-0');
    const name = node('div', 'search-result-name wrap-anywhere underline-offset-4 group-hover:underline group-focus-visible:underline', product.name);
    const price = node('div', 'mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm tabular-nums text-accent-strong');
    const value = window.productPrice(product.price);
    const oldValue = window.productPrice(product.oldPrice);
    price.append(node('strong', '', value > 0 ? money(value) : 'ფასი ზუსტდება'));
    if (value > 0 && oldValue > value) {
      const old = node('del', 'text-xs font-normal text-muted', money(oldValue));
      old.setAttribute('aria-label', 'ძველი ფასი: ' + money(oldValue));
      price.append(old);
    }
    copy.append(name, price);
    const source = productImage(product);
    link.append(thumbnail(source, 48, product.cardImages?.[source]), copy);
    trackLink(link, () => rememberProduct(product));
    return link;
  }

  function setupSearch() {
    const input = document.getElementById('searchInput');
    const results = document.getElementById('desktopSearchResults');
    if (!input || !results) return;
    const clear = document.getElementById('desktopSearchClear');
    const submit = document.getElementById('desktopSearchBtn');
    const close = document.getElementById('headerSearchClose');
    const photoModal = document.getElementById('photoSearchModal');
    const form = input.closest('form');
    const header = form.closest('.header-inner');
    const mobile = window.matchMedia('(width < 640px)');
    const params = new URLSearchParams(window.location.search);
    const query = ['result', 'q', 'search'].map(key => cleanQuery(params.get(key))).find(Boolean);
    if (query) input.value = query;
    const status = node('span', 'sr-only');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-atomic', 'true');
    const hint = node('span', 'sr-only', 'შედეგებზე გადასასვლელად გამოიყენეთ ქვედა ისარი. დასახურად — Escape.');
    hint.id = input.id + 'KeyboardHint';
    form.append(status, hint);
    input.setAttribute('aria-describedby', hint.id);
    input.setAttribute('aria-controls', results.id);
    let timer;
    let revision = 0;
    let lastQuery = '';
    let composing = false;

    function positionResults() {
      if (results.hidden) return;
      const viewport = window.visualViewport;
      const bottom = viewport ? viewport.height + viewport.offsetTop : window.innerHeight;
      results.style.setProperty('--search-results-space', Math.max(0, bottom - results.getBoundingClientRect().top) + 'px');
    }

    function show(visible) {
      results.hidden = !visible;
      if (visible) positionResults();
    }

    function invalidate() {
      ++revision;
      clearTimeout(timer);
      results.removeAttribute('aria-busy');
      status.textContent = '';
    }

    function dismiss() {
      invalidate();
      show(false);
      header?.classList.remove('search-expanded');
    }

    function display(content, footer) {
      const scroll = node('div', 'site-search-scroll flex-auto min-h-0 overflow-auto overscroll-contain scroll-py-2');
      scroll.append(content);
      results.replaceChildren(scroll);
      if (footer) results.append(footer);
      show(true);
    }

    function historySection(kind, items) {
      const queries = kind === 'queries';
      const { group, heading } = section(queries ? 'ბოლო ძიებები' : 'ძიებული პროდუქტები');
      const clearGroup = node('button', 'site-search-clear min-h-11 shrink-0 cursor-pointer rounded-control px-3 text-xs font-semibold leading-tight text-accent ' + hoverUnderline, 'გასუფთავება');
      clearGroup.type = 'button';
      clearGroup.setAttribute('aria-label', queries ? 'ბოლო ძიებების გასუფთავება' : 'პროდუქტების ისტორიის გასუფთავება');
      clearGroup.addEventListener('click', () => {
        updateHistory(kind, () => []);
        renderHistory();
        input.focus({ preventScroll: true });
      });
      heading.append(clearGroup);
      const list = node('ul');
      items.forEach((item, index) => {
        const row = node('li', 'site-search-history-row grid grid-cols-[minmax(0,1fr)_2.75rem] items-center rounded-control');
        const link = node('a', 'site-search-entry min-h-11 gap-3 ps-1.5 pe-2 py-1 text-sm font-[550] leading-tight ' + interactiveRow);
        link.href = queries ? searchUrl(item) : productUrl(item.id);
        const name = queries ? item : window.ENKA_CATALOG_LABELS?.[item.id]?.name || item.name;
        const label = node('span', 'min-w-0 line-clamp-2 wrap-anywhere', name);
        label.setAttribute('translate', 'no');
        const leading = node('span', 'grid size-8 shrink-0 place-items-center text-muted');
        leading.append(queries ? icon('clock') : thumbnail(item.image, 32, item.imageWidth));
        link.append(leading, label);
        trackLink(link, () => { if (queries) rememberQuery(item); else rememberProduct(item); });

        const remove = node('button', 'site-search-remove grid size-11 cursor-pointer place-items-center rounded-control text-muted hover:bg-surface hover:text-ink focus-visible:bg-surface focus-visible:text-ink');
        remove.type = 'button';
        remove.setAttribute('aria-label', queries ? 'ძიების წაშლა ისტორიიდან' : 'პროდუქტის წაშლა ისტორიიდან');
        label.id = input.id + kind + index;
        remove.setAttribute('aria-describedby', label.id);
        remove.append(icon('close', 16, 'click'));
        remove.addEventListener('click', () => {
          updateHistory(kind, stored => stored.filter(entry => queries ? queryKey(entry) !== queryKey(item) : entry.id !== item.id));
          const group = renderHistory()[kind];
          const buttons = group?.querySelectorAll('.site-search-remove');
          (buttons?.[Math.min(index, buttons.length - 1)] || input).focus({ preventScroll: true });
        });
        row.append(link, remove);
        list.append(row);
      });
      group.append(list);
      return group;
    }

    function renderHistory() {
      lastQuery = '';
      const { queries, products } = readHistory();
      const groups = {};
      if (queries.length) groups.queries = historySection('queries', queries);
      if (products.length) groups.products = historySection('products', products);
      const sections = Object.values(groups);
      if (sections.length) {
        const content = node('div', 'site-search-history');
        if (sections.length > 1) content.className += ' @min-[32rem]:grid @min-[32rem]:grid-cols-[minmax(0,.9fr)_minmax(0,1.1fr)] [&>section+section]:border-t [&>section+section]:border-line @min-[32rem]:[&>section+section]:border-t-0 @min-[32rem]:[&>section+section]:border-s';
        content.append(...sections);
        display(content);
      } else {
        const categories = document.getElementById('searchCategories')?.content;
        if (categories) display(categories.cloneNode(true));
        else { results.replaceChildren(); show(false); }
      }
      return groups;
    }

    function message(text, { loading = false, retry = false } = {}) {
      const box = node('div', 'grid justify-items-center gap-2.5 px-4 py-6 text-muted text-sm text-center');
      const symbol = node('span', 'grid place-items-center size-11 rounded-media bg-surface text-accent');
      symbol.append(loading ? icon('loader', 20, 'loop') : icon('search', 20));
      box.append(symbol, node('p', '', text));
      if (retry) {
        const button = node('button', 'min-h-11 px-3 rounded-control text-accent-strong font-semibold cursor-pointer ' + hoverUnderline, 'ხელახლა ცდა');
        button.type = 'button';
        button.addEventListener('click', () => {
          input.focus({ preventScroll: true });
          message('ძიება…', { loading: true });
          render();
        });
        box.append(button);
      }
      display(box);
      if (!loading) status.textContent = text;
    }

    async function render() {
      clearTimeout(timer);
      const query = cleanQuery(input.value);
      if (!query || results.hidden) return;
      const request = ++revision;
      const isCurrent = () => request === revision && cleanQuery(input.value) === query;
      results.setAttribute('aria-busy', 'true');
      try {
        const ranker = loadRanker();
        const candidates = window.ENKA_RELEASE_SEARCH
          ? ranker.then(() => window.fetchReleaseSearch(query))
          : window.fetchCatalogCached();
        const [{ products }, rank] = await Promise.all([candidates, ranker]);
        if (!isCurrent()) return;
        const found = rank(products, query);
        results.removeAttribute('aria-busy');
        lastQuery = query;
        if (!found.length) {
          message('ვერაფერი მოიძებნა. სცადეთ სხვა სიტყვა.');
          return;
        }
        const format = new Intl.NumberFormat(window.enkaI18n?.locale || 'ka', { maximumFractionDigits: 2 });
        const count = format.format(found.length);
        const group = node('div', 'site-search-section');
        found.slice(0, 6).forEach(product => group.append(resultLink(product, amount => format.format(amount) + ' ₾')));

        const all = node('a', 'site-search-all flex flex-none items-center justify-center min-h-12 px-3 py-2 border-t border-line text-accent-strong text-sm font-[650] focus-visible:underline ' + hoverUnderline, 'ყველა შედეგის ნახვა');
        all.href = searchUrl(query);
        trackLink(all, () => rememberQuery(query));
        display(group, all);
        status.textContent = 'მოიძებნა: ' + count;
      } catch {
        if (!isCurrent()) return;
        results.removeAttribute('aria-busy');
        message('ძიება ვერ შესრულდა. შეამოწმეთ კავშირი.', { retry: true });
      }
    }

    function searchPage() {
      const query = cleanQuery(input.value);
      if (!query) { input.focus({ preventScroll: true }); return; }
      rememberQuery(query);
      dismiss();
      window.location.assign(searchUrl(query));
    }

    function schedule() {
      invalidate();
      lastQuery = '';
      clear?.classList.toggle('show', !!input.value);
      if (composing) return;
      if (!cleanQuery(input.value)) { renderHistory(); return; }
      // Fetch during the typing debounce so ranking is ready when results are needed.
      loadRanker().catch(() => {});
      message('ძიება…', { loading: true });
      timer = setTimeout(render, 180);
    }

    function reopen() {
      if (mobile.matches) header?.classList.add('search-expanded');
      if (!results.hidden) return;
      if (lastQuery && lastQuery === cleanQuery(input.value)) show(true);
      else schedule();
    }

    input.addEventListener('focus', () => { loadRanker().catch(() => {}); }, { once: true });
    input.addEventListener('input', schedule);
    input.addEventListener('compositionstart', () => { composing = true; invalidate(); show(false); });
    input.addEventListener('compositionend', () => { composing = false; schedule(); });
    input.addEventListener('focus', reopen);
    input.addEventListener('click', reopen);
    function closeSearch() {
      (mobile.matches ? submit : input)?.focus({ preventScroll: true });
      dismiss();
    }

    function navigationLinks() {
      const links = [...results.querySelectorAll('a')];
      return links.length ? links : [...results.querySelectorAll('button')];
    }
    input.addEventListener('keydown', event => {
      if (event.isComposing || composing) return;
      if (event.key === 'Escape') {
        if (!results.hidden || header?.classList.contains('search-expanded')) {
          event.preventDefault();
          event.stopPropagation();
          closeSearch();
        }
      } else if (event.key === 'ArrowDown' && !results.hidden) {
        const [first] = navigationLinks();
        if (first) { event.preventDefault(); first.focus(); }
      }
    });
    results.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeSearch();
        return;
      }
      if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
      const links = navigationLinks();
      const current = links.indexOf(document.activeElement);
      if (current < 0) return;
      event.preventDefault();
      const index = current + (event.key === 'ArrowDown' ? 1 : -1);
      if (index < 0) input.focus({ preventScroll: true });
      else links[Math.min(index, links.length - 1)]?.focus();
    });
    clear?.addEventListener('click', () => {
      input.value = '';
      input.focus({ preventScroll: true });
      schedule();
    });
    form.addEventListener('submit', event => { event.preventDefault(); if (!composing) searchPage(); });
    close?.addEventListener('click', closeSearch);
    form.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || composing ||
          !header?.classList.contains('search-expanded')) return;
      event.preventDefault();
      event.stopPropagation();
      closeSearch();
    });
    document.addEventListener('pointerdown', event => {
      const path = event.composedPath();
      if (path.includes(form) || path.includes(photoModal)) return;
      if (mobile.matches && header?.classList.contains('search-expanded') && form.contains(document.activeElement)) {
        document.activeElement.blur();
      }
      dismiss();
    });
    form.addEventListener('focusout', event => {
      const next = event.relatedTarget;
      if (next && !form.contains(next) && !photoModal?.contains(next)) dismiss();
    });
    mobile.addEventListener('change', () => {
      if (mobile.matches && form.contains(document.activeElement)) reopen();
      else {
        if (document.activeElement === close) input.focus({ preventScroll: true });
        header?.classList.remove('search-expanded');
        positionResults();
      }
    });
    window.addEventListener('resize', positionResults, { passive: true });
    window.visualViewport?.addEventListener('resize', positionResults, { passive: true });
    window.visualViewport?.addEventListener('scroll', positionResults, { passive: true });
    clear?.classList.toggle('show', !!input.value);
  }

  setupSearch();
});
