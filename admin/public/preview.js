import { priceOf, safeMedia, stockOf, localizedProduct, storeEngine as engine } from './model.js';
import { escapeBlog as e, blogImage, blogSections, renderBlogBlocks, blogAuthor } from './blog-model.js';
import { t } from './studio-i18n.js';
import { deliveryRates, formatDeliveryRate, formatDeliverySummary } from './delivery.js';
import { classes, makeCardRenderer, storefrontIcon } from './assets/preview-card.js';
import './store-visuals.js';

const visuals = globalThis.EnkaStoreVisuals;
const card = makeCardRenderer({
  productPrice: priceOf, productStock: status => stockOf({ stockStatus:status }),
  safeProductImage: source => safeMedia(source) ? source : '/assets/no-image.svg',
  EnkaIcons: { render: storefrontIcon }
});
const copy = {
  ka: ['ყველა კატეგორია','ბლოგი','სარჩევი','ფასი ზუსტდება','მარაგი ამოიწურა','მალე იქნება','ხელმისაწვდომობა ზუსტდება'],
  ru: ['Все категории','Блог','Содержание','Цена уточняется','Нет в наличии','Скоро в продаже','Наличие уточняется'],
  en: ['All categories','Blog','Contents','Price on request','Out of stock','Coming soon','Availability on request']
};
const shell = html => `<div class="store-shell pt-4 pb-12"><div data-home-layout class="${classes.home}">${html}</div></div>`;
const previews = new Map();

export function previewFlags(current, attribute) {
  const languages = [['ka','ge','ქართული'],['ru','ru','Русский'],['en','gb','English']];
  return `<div class="preview-flags" role="group" aria-label="${e(t('Язык витрины'))}">${languages.map(([code,file,label]) =>
    `<button type="button" ${attribute}="${code}" lang="${code}" title="${label}" aria-label="${label}" aria-pressed="${code === current}">
      <img src="/assets/${file}.svg" width="21" height="15" alt="">
    </button>`).join('')}</div>`;
}

function photoFallback(event) {
  const img = event.target;
  if (img.tagName !== 'IMG') return;
  if (img.hasAttribute('srcset') || img.previousElementSibling?.dataset.original) {
    img.removeAttribute('srcset');
    const source = img.previousElementSibling;
    if (source?.dataset.original) {
      source.srcset = source.dataset.original;
      delete source.dataset.original;
    }
  } else if (!img.src.endsWith('/assets/no-image.svg')) img.src = '/assets/no-image.svg';
}

function wireControls(root) {
  const doc = root.ownerDocument;
  doc.addEventListener('error', photoFallback, true);
  doc.addEventListener('click', event => {
    if (!event.target.closest('summary')) event.preventDefault();
    const button = event.target.closest('button');
    if (!button) return;
    const index = button.dataset.galleryIndex ?? button.dataset.dotIndex;
    if (index !== undefined) {
      const track = root.querySelector('#mainGalleryTrack');
      track.scrollLeft = track.clientWidth * Number(index);
    }
    const promo = button.closest('[data-promo-block]');
    if (promo) {
      const track = promo.querySelector('[data-promo-track]');
      const dots = [...promo.querySelectorAll('[data-promo-dot]')];
      const current = dots.findIndex(dot => dot.getAttribute('aria-current') === 'true');
      const next = button.dataset.promoStep ? (current + Number(button.dataset.promoStep) + dots.length) % dots.length : dots.indexOf(button);
      if (next >= 0) track.scrollLeft = track.children[next].offsetLeft - track.firstElementChild.offsetLeft;
    }
  });
  for (const track of root.querySelectorAll('[data-promo-track], #mainGalleryTrack')) {
    track.addEventListener('scroll', () => {
      const step = track.children[1]?.offsetLeft - track.firstElementChild.offsetLeft;
      const active = step ? Math.round(track.scrollLeft / step) : 0;
      if (track.id === 'mainGalleryTrack') {
        const counter = root.querySelector('#galleryCounter');
        if (counter) counter.textContent = (active + 1) + ' / ' + track.children.length;
        root.querySelectorAll('[data-gallery-index], [data-dot-index]').forEach(item => {
          const selected = Number(item.dataset.galleryIndex ?? item.dataset.dotIndex) === active;
          item.classList.toggle('active', selected);
          item.setAttribute('aria-pressed', String(selected));
        });
      } else {
        track.closest('[data-promo-block]').querySelectorAll('[data-promo-dot]').forEach((dot,i) => dot.setAttribute('aria-current', String(i === active)));
      }
    }, { passive:true });
  }
}

// Device widths are real layout viewports. Scaling the finished page preserves
// media queries, picture sources, rem sizes, line breaks and carousel geometry.
function viewport(host, html, locale, device, state, width, expanded = false) {
  if (!host?.isConnected) return;
  const frame = document.createElement('iframe');
  frame.title = t('Предпросмотр');
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.setAttribute('referrerpolicy','no-referrer');
  frame.width = device === 'mobile' ? 390 : 1440;
  const contentWidth = width || Number(frame.width);
  frame.height = 1;
  const stage = document.createElement('div');
  stage.className = 'preview-stage';
  stage.append(frame);
  host.replaceChildren(stage);
  if (!expanded && !width) {
    const toolbar = host.parentElement.querySelector('.home-preview-controls, .product-preview-tools, .blog-preview-tools, .studio-preview-controls');
    if (toolbar) {
      toolbar.querySelector('.expand-preview')?.remove();
      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'icon-button expand-preview';
      trigger.title = t('На весь экран');
      trigger.setAttribute('aria-label',trigger.title);
      trigger.innerHTML = storefrontIcon('expand',17);
      trigger.addEventListener('click', event => {
        event.stopPropagation();
        const dialog = document.createElement('dialog');
        dialog.className = 'expanded-preview';
        dialog.setAttribute('aria-label',t('Предпросмотр'));
        const bar = document.createElement('header');
        const close = document.createElement('button');
        close.className = 'button secondary';
        close.textContent = t('Закрыть');
        close.onclick = () => dialog.close();
        bar.append(t(device === 'mobile' ? 'Телефон' : 'Компьютер') + ' · ' + locale.toUpperCase(), close);
        const paper = document.createElement('div');
        dialog.append(bar,paper);
        document.body.append(dialog);
        dialog.addEventListener('close', () => { dialog.remove(); trigger.focus({preventScroll:true}); }, {once:true});
        dialog.showModal();
        viewport(paper,html,locale,device,state,width,true);
      });
      toolbar.append(trigger);
    }
  }
  const doc = frame.contentDocument;
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/assets/preview.css';
  doc.head.append(link);
  doc.documentElement.lang = locale;
  doc.documentElement.style.overflow = 'hidden';
  doc.body.className = 'bg-page text-ink';
  const root = doc.createElement('div');
  root.style.display = 'flow-root';
  root.style.width = contentWidth + 'px';
  const template = document.createElement('template');
  template.innerHTML = html;
  template.content.querySelectorAll('script,iframe,style,link,object,form,base,embed').forEach(node => node.remove());
  for (const node of template.content.querySelectorAll('*')) {
    for (const attr of node.getAttributeNames()) {
      if (/^on|^href$|^target$|^style$/i.test(attr)) node.removeAttribute(attr);
    }
  }
  const origin = state.session?.storefrontBase || '';
  const base = origin.startsWith('https://') ? new URL(origin).origin : '';
  if (base) for (const image of template.content.querySelectorAll('img[src^="/img/"]')) {
    image.src = base + image.getAttribute('src');
  }
  visuals.apply(template.content, base);
  root.append(template.content);
  // A standalone article card occupies a single archive column.
  root.querySelector('.blog-grid--archive')?.style.setProperty('display','block');
  wireControls(root);
  doc.body.append(root);
  const theme = () => {
    doc.documentElement.dataset.theme = document.documentElement.dataset.theme;
    doc.documentElement.style.colorScheme = doc.documentElement.dataset.theme;
  };
  theme();
  const resize = () => {
    if (!frame.isConnected || !host.clientWidth) return;
    const style = getComputedStyle(host);
    const available = host.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    if (available <= 0) return;
    const scale = Math.min(1, available / contentWidth);
    const height = Math.ceil(root.getBoundingClientRect().height);
    if (Number(frame.height) !== height) frame.height = height;
    stage.style.width = Math.ceil(contentWidth * scale) + 'px';
    stage.style.height = Math.ceil(height * scale) + 'px';
    frame.style.transform = 'scale(' + scale + ')';
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  observer.observe(root);
  const themes = new MutationObserver(theme);
  themes.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  const cleanup = new MutationObserver(() => {
    if (frame.isConnected) return;
    observer.disconnect();
    themes.disconnect();
    cleanup.disconnect();
  });
  cleanup.observe(document.body, { childList:true, subtree:true });
  link.onload = () => { resize(); stage.classList.add('ready'); };
  link.onerror = () => { host.textContent = t('Не удалось загрузить предпросмотр.'); };
}

export function productCard(product, locale, prefix) {
  return card(product, prefix)
    .replace('>არ არის მარაგში</span>', '>' + copy[locale][4] + '</span>')
    .replace('>ფასი ზუსტდება</span>', '>' + copy[locale][3] + '</span>');
}

export function campaignHTML(row, state, locale) {
  const frame = visuals.campaignFrame(row, locale);
  const cards = row.products.map(product => productCard(localizedProduct(state.document,product,locale),locale,row.id)).join('');
  return frame.start + (cards || `<p>${e(t('Выберите товары для предпросмотра ряда.'))}</p>`) + frame.end;
}

export function bannersHTML(items,locale) {
  if (!items.length) return '';
  const slides = items.map(item => `<div data-promo-slide>${visuals.hero(item,locale,false,{carousel:items.length > 1}).replace(/ onerror="[^"]*"/g, '')}</div>`).join('');
  const controls = items.length > 1 ? `<button data-promo-step="-1">${storefrontIcon('chevron-left',24)}</button>
    <button data-promo-step="1">${storefrontIcon('chevron-right',24)}</button>
    <div data-promo-dots>${items.map((_,i)=>`<button data-promo-dot aria-current="${i===0}"></button>`).join('')}</div>` : '';
  return `<section class="relative w-full my-3 select-none" data-promo-block><div data-promo-track>${slides}</div>${controls}</section>`;
}

export function categoriesHTML(items,state,locale) {
  const tiles = items.map(c => `<li class="min-w-0" data-catalog-tile>${visuals.category(c,locale,state.storeIcons?.[c.icon]?.icon || '')}</li>`).join('');
  return `<section class="${classes.categorySection}" data-category-tiles><nav><ul class="${classes.categories}">
    <li class="min-w-0 sm:hidden"><a class="${classes.allCategories}">${storefrontIcon('menu',23)}<span class="max-w-[75px] text-xs leading-tight font-semibold">${copy[locale][0]}</span></a></li>${tiles}</ul></nav></section>`;
}

const dateHTML = date => date ? `<time>${e(date.split('-').reverse().join('.'))}</time>` : '';
function blogCard(article,locale,archive) {
  const value = article.editions[locale] || {};
  const cover = blogImage(article.cover);
  const srcset = cover && globalThis.EnkaCardImages.srcset(article.cover,article.coverWidth,'cover');
  const heading = archive ? 'h2' : 'h3';
  return `<article class="blog-card${cover?'':' blog-card--text'}" lang="${locale}"><a>
    ${cover ? `<div class="blog-card-media"><img class="blog-card-cover" src="${e(article.cover)}" ${srcset ? `srcset="${e(srcset)}" sizes="auto, 400px"` : ''} loading="lazy" alt=""></div>` : ''}
    <div class="blog-card-copy">${archive ? dateHTML(article.date) : ''}<${heading}>${e(value.title)}</${heading}><p>${e(value.summary)}</p></div></a></article>`;
}

export function blogShelf(articles,locale) {
  return `<section class="blog-section blog-section--home"><div class="blog-section-header"><h2>${copy[locale][1]}</h2></div>
    <div class="blog-grid blog-grid--home blog-grid--count-${articles.length}">${articles.map(article => blogCard(article,article.editions[locale]?.enabled ? locale : 'ka',false)).join('')}</div></section>`;
}

export function showHome(host,html,locale,device,state) {
  viewport(host,shell(html),locale,device,state);
}

export function showBlog(host,article,locale,device,state,kind) {
  if (kind === 'card') {
    viewport(host,`<div class="blog-grid blog-grid--archive">${blogCard(article,locale,true)}</div>`,locale,device,state,device === 'mobile' ? 358 : 388);
    return;
  }
  const value = article.editions[locale] || {blocks:[]};
  const sections = blogSections(value.blocks);
  const cover = blogImage(article.cover);
  const toc = `<ol>${sections.map(section => `<li><a>${e(section.text)}</a></li>`).join('')}</ol>`;
  const title = copy[locale][2];
  const html = `<div class="store-shell blog-shell blog-article-shell"><article class="blog-article">
    <header class="blog-article-hero${cover ? ' blog-article-hero--cover' : ''}">
      <div class="blog-article-header"><h1>${e(value.title)}</h1><p class="blog-article-lead">${e(value.summary)}</p>
        <p class="blog-article-meta"><span>${e(blogAuthor(article.author))}</span>${dateHTML(article.date)}</p></div>
      ${cover ? `<img class="blog-article-cover" src="${e(article.cover)}" alt="${e(value.coverAlt)}">` : ''}
    </header><div class="blog-article-reading${sections.length > 1 ? ' blog-article-reading--toc' : ''}">
      ${sections.length > 1 ? `<nav class="blog-toc"><h2>${title}</h2>${toc}</nav><details class="blog-toc-mobile"><summary>${title}${storefrontIcon('chevron-down',17)}</summary>${toc}</details>` : ''}
      <div class="blog-article-body">${renderBlogBlocks(value.blocks)}</div></div></article></div>`;
  viewport(host,html,locale,device,state);
}

function renderProductPage(html, product, original, state, locale) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const get = selector => template.content.querySelector(selector);
  const set = (selector,value) => { get(selector).textContent = value; };
  const labels = copy[locale];
  const price = priceOf(product.price);
  const old = priceOf(product.oldPrice);
  const sale = old > price && price > 0;
  const stock = stockOf(product);
  const available = stock === 'in_stock' && price > 0;
  set('[data-product-name]',product.name);
  set('[data-product-sku] span',product.sku || product.id);
  const brand = get('.product-intro p a');
  brand.textContent = product.brand || '';
  brand.parentNode.hidden = !product.brand;
  set('.product-description', product.longDescription || product.description || '');
  set('[data-product-price]',price > 0 ? price + ' ₾' : labels[3]);
  set('[data-product-old-price]',sale ? old + ' ₾' : '');
  set('#saleBadge',sale ? '-' + Math.round(100 * (old - price) / old) + '%' : '');
  get('[data-product-old-price]').hidden = get('#saleBadge').hidden = !sale;
  const rates = deliveryRates(state.document.store.delivery, original);
  const free = { ka: 'უფასო', ru: 'Бесплатно', en: 'Free' }[locale];
  const deliveryHeadline = formatDeliverySummary(rates, locale, free);
  for (const node of template.content.querySelectorAll('[data-delivery-summary]')) node.textContent = deliveryHeadline;
  for (const node of template.content.querySelectorAll('[data-delivery-value]')) {
    node.textContent = formatDeliveryRate(rates[node.dataset.deliveryValue], free);
  }
  get('#inlineOrderFields').hidden = !available;
  get('#inlineOrderFields').disabled = !available;
  get('#productAvailability').hidden = get('#productAlternatives').hidden = available;
  set('#productAvailability',labels[stock === 'soon' ? 5 : stock === 'out_of_stock' ? 4 : stock === 'in_stock' ? 3 : 6]);
  set('[data-product-offer] + a strong', state.document.store.company?.phone || '');
  const specs = Object.entries(product.specs || {});
  const originalKeys = Object.keys(original.specs || {});
  const highlights = get('.product-highlights');
  const list = get('#specsBlock dl');
  const sample = list.firstElementChild;
  list.replaceChildren();
  for (const [index,[key,value]] of specs.entries()) {
    const row = sample.cloneNode(true);
    row.querySelector('dt').textContent = key;
    row.querySelector('dd').textContent = value;
    list.append(row);
    if (highlights.children.length >= 5 || ['ბრენდი','მოდელი','ძაბვა','სიხშირე','კვების წყარო'].includes(originalKeys[index])) continue;
    const short = row.cloneNode(true);
    short.removeAttribute('class');
    highlights.append(short);
  }
  if (!highlights.childElementCount) highlights.parentNode.remove();
  if (!specs.length) { get('#productSpecifications').remove(); get('.product-section-nav a:nth-child(2)')?.remove(); }
  const photos = product.images.filter(url => safeMedia(url) && !/youtu\.?be/.test(url));
  if (!photos.length) photos.push('/assets/no-image.svg');
  for (const selector of ['#thumbStrip','#mainGalleryTrack','#galleryDots']) {
    const track = get(selector);
    if (photos.length === 1 && selector !== '#mainGalleryTrack') { track.remove(); continue; }
    const button = track.firstElementChild;
    track.replaceChildren();
    photos.forEach((url,index) => {
      const item = button.cloneNode(true);
      if (selector === '#mainGalleryTrack') item.dataset.photoIndex = index;
      else {
        item.dataset.galleryIndex = index;
        item.classList.toggle('active', index === 0);
        item.setAttribute('aria-pressed', String(index === 0));
      }
      const img = item.querySelector('img');
      if (img) {
        img.src = url;
        img.alt = product.name;
        if (index) { img.loading = 'lazy'; img.removeAttribute('fetchpriority'); }
        const srcset = globalThis.EnkaCardImages.srcset(url, product.cardImages?.[url]);
        if (srcset && selector === '#thumbStrip') img.srcset = srcset;
      }
      track.append(item);
    });
  }
  set('#galleryCounter','1 / ' + photos.length);
  get('#submitInlineOrderBtn').disabled = !available;
  get('#inlineOrderForm').inert = true;
  return template.innerHTML;
}

export async function showProduct(host, product, state, locale, device, kind) {
  const [priced] = engine.applyProducts([product], state.document.store);
  const localized = localizedProduct(state.document, priced, locale);
  if (kind === 'card') {
    viewport(host, productCard(localized, locale, 'studio'), locale, device, state, device === 'mobile' ? 166 : 210);
    return;
  }
  try {
    if (!previews.has(locale)) previews.set(locale,fetch('/assets/preview-' + locale + '.html').then(response => {
      if (!response.ok) throw new Error();
      return response.text();
    }));
    const html = await previews.get(locale);
    if (host.isConnected) viewport(host,renderProductPage(html,localized,product,state,locale),locale,device,state);
  } catch (error) {
    previews.delete(locale);
    host.textContent = t('Не удалось загрузить предпросмотр.');
    console.error(error);
  }
}
