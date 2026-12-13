import { previewFlags } from './preview.js';
import { skuKey, randomSku, skuErrors } from './sku.js';
import { connectSearch, categoryChoices, matchesProduct } from './catalog-search.js';
import { showProduct } from './preview.js';
import { productTranslationPlan, applyProductSuggestions, requestSuggestions } from './auto-translate.js';
import { t, ui } from './studio-i18n.js';
import { LOCALES, EDITABLE_TEXT_FIELDS, FIELD_LABELS, STOCK_LABELS, clone, detachProductReferences, priceOf, stockOf, safeMedia, validateDocument, importDocument, registerAttributes, translationFor, savedTranslation, entryState, updateEntry, attributeId, coverage, approveProduct, localizedProduct } from './model.js';
import { ensureStore, createStoreEditor } from './store-editor.js';
import { createDeliveryEditor } from './delivery-editor.js';
import { createBlogEditor } from './blog-editor.js';
import { initStudioLanguage, getLocale } from './studio-i18n.js';
import { priceAndAvailabilityChanges } from './product-pricing.js';
import { catalogWorkspaceChanges, copyWorkspaceDraft, includeCatalogPage, keepCatalogPage } from './catalog-workspace.js';
import { publicationRetryDue } from './publication-state.js';
import './card-images.js';

initStudioLanguage();
const { originalName, validWidth, variantWidths, animatedWebP, srcset } = globalThis.EnkaCardImages;

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const e = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const paths = {
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M12 17v4m-4 0h8"/>',
  smartphone: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/>',
  list: '<path d="M8 5h13M8 12h13M8 19h13M3 5h.01M3 12h.01M3 19h.01" stroke-width="2"/>',
  moon: '<path d="M20.9 13.35A9 9 0 0 1 10.65 3.1a9 9 0 1 0 10.25 10.25Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  home: '<path d="m3 10 9-7 9 7v10H3ZM9 20v-7h6v7"/>',
  type: '<path d="M4 7V4h16v3M12 4v16m-4 0h8"/>',
  phone: '<path d="M5 3h4l2 5-3 2a14 14 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A18 18 0 0 1 3 5a2 2 0 0 1 2-2Z"/>',
  truck: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
  shop: '<path d="M4 11v10h16V11M2 8l3-5h14l3 5a3.33 3.33 0 0 1-6.67 0 3.33 3.33 0 0 1-6.66 0A3.33 3.33 0 0 1 2 8ZM9 21v-6h6v6"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  languages: '<path d="M3 5h12M9 3v2m4 0c-1 6-4 9-9 12m1-9c2 4 5 7 9 9m1 4 4-11 4 11m-6.5-4h5"/>',
  sliders: '<path d="M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10M7 3v6m10 0v6M7 15v6"/>',
  history: '<path d="M3 11a9 9 0 1 1 2.5 7M3 4v7h7m2-4v5l3 2"/>',
  box: '<path d="m12 3 9 5-9 5-9-5 9-5ZM3 8v9l9 5 9-5V8M12 13v9M7.5 5.5l9 5"/>',
  shield: '<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m8.5 11.5 2.5 2.5 4.5-5"/>',
  'arrow-up-right': '<path d="M7 17 17 7M7 7h10v10"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>', 'chevron-right': '<path d="m9 5 7 7-7 7"/>', 'chevron-left': '<path d="m15 5-7 7 7 7"/>',
  'arrow-right': '<path d="M4 12h16m-6-6 6 6-6 6"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="10.75" cy="10.75" r="7.25"/><path d="m16 16 4.5 4.5"/>',
  download: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v5h16v-5"/>', upload: '<path d="M12 16V4m-4 4 4-4 4 4M4 16v5h16v-5"/>',
  edit: '<path d="m15 4 5 5M4 20l5-1L20 8a2 2 0 0 0-4-4L5 15l-1 5Z"/>', check: '<path d="m5 12 4 4L19 6"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12l4 4v12a2 2 0 0 1-2 2Z"/><path d="M7 3v6h10V3M7 21v-8h10v8"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>', menu: '<path d="M4 6h16M4 12h16M4 18h16"/>', copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',
  refresh: '<path d="M20 7a8 8 0 0 0-13-2L3 9m0-6v6h6m-5 8a8 8 0 0 0 13 2l4-4m0 6v-6h-6"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  'arrow-up': '<path d="M12 20V4m-6 6 6-6 6 6"/>', 'arrow-down': '<path d="M12 4v16m-6-6 6 6 6-6"/>', image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m3 17 6-6 4 4 3-3 5 5"/>',
  tag: '<path d="M20 13 13 20 4 11V4h7l9 9Z"/><circle cx="8" cy="8" r="1"/>', folder: '<path d="M3 7h7l2 2h9v10H3Z"/>',
  grip: '<path d="M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01" stroke-width="3"/>', sparkles: '<path d="M11 3l2.4 6.6L20 12l-6.6 2.4L11 21l-2.4-6.6L2 12l6.6-2.4L11 3Zm8 0v6m-3-3h6"/>'
};
function icon(name) { return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.box}</svg>`; }
function hydrateIcons() { for (const element of $$('[data-icon]')) { element.innerHTML = icon(element.dataset.icon); element.removeAttribute('data-icon'); } }
const STATE_NAMES = { missing: 'Нет перевода', stale: 'Оригинал изменён', review: 'Нужна проверка', approved: 'Проверено' };
const money = value => Number.isFinite(priceOf(value)) ? new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 2 }).format(priceOf(value)) + ' ₾' : '—';
const date = value => value ? new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium', timeStyle: 'short', timeZone:'Asia/Tbilisi' }).format(new Date(value)) : t('Ещё не опубликован');
const state = { server: null, document: null, session: null, taxonomy: [], dirty: false, busy: false, page: 1, pageSize: 8, view: 'catalog', filter: 'all', query: '', category: '', sort: 'default', product: null, editorTab: 'base', previewLocale: 'ka', previewDevice: matchMedia('(max-width: 760px)').matches ? 'mobile' : 'desktop', previewKind: 'page', originalIds: new Set() };
const pagedViews = new Set(['catalog', 'translations', 'history', 'attributes', 'site-texts', 'settings', 'banners', 'blog']);
const studioMedia = {
  upload: uploadImage,
  uploadResponsive: (file, profile) => busy(t('Подготавливаем и загружаем изображение…'), () => uploadResponsivePhoto(file, profile)),
  canPrepare: (source, width) => !!studioImageName(source) && !validWidth(width),
  prepare: (source, profile) => busy(t('Подготавливаем миниатюры…'), () => prepareImageVariants(source, profile))
};
const storeEditor = createStoreEditor({ state, escape:e, markDirty, toast, confirmMessage, renderApp:render, studioMedia, icon });
const deliveryEditor = createDeliveryEditor({ state, escape:e, markDirty, toast, confirmMessage });
const blogEditor = createBlogEditor({
  state, markDirty, toast, confirmMessage, studioMedia, icon, translateTexts,
  loadPlacementCatalog: () => busy(t('Загружаем каталог…'), useCompleteCatalog)
});
let toastTimer;
let publicationTimer;
let pricingAttempt;
let catalogAttempt;
let catalogRequest;
let catalogSearchTimer;
let productDialogTrigger;
let unstartedProduct;
const publicationStorageKey = 'enka.studio.publication';

function setPublication(publication) {
  state.postgresPublication = publication;
  try {
    if (publication) sessionStorage.setItem(publicationStorageKey, JSON.stringify(publication));
    else sessionStorage.removeItem(publicationStorageKey);
  } catch { /* The progress is still available in this tab. */ }
  updateSavebar();
}

function watchPublication(id) {
  clearTimeout(publicationTimer);
  publicationTimer = setTimeout(async () => {
    try {
      const job = await api('/api/studio/publications?id=' + encodeURIComponent(id));
      if (job.stage === 'published' || job.stage === 'failed') {
        setPublication(null);
        if (job.stage === 'published') {
          state.server.publishedRevision = job.draft_revision;
          state.server.publishedAt = job.finished_at;
          updateSavebar();
          render();
          toast(t('Готовые страницы опубликованы.'));
        } else {
          toast(t('Публикация остановлена. Сверьте черновик и повторите.'), true);
          let errors;
          try { errors = JSON.parse(job.result)?.validationErrors; } catch { /* An infrastructure failure has no validation details. */ }
          if (Array.isArray(errors) && errors.length) {
            await confirmMessage(t('Проверьте черновик перед публикацией.'), errors.map(t).join('\n'), t('Понятно'));
          }
        }
        return;
      }
      if (publicationRetryDue(job, state.postgresPublication?.dispatchedAt)) {
        setPublication({ id, revision: job.draft_revision, queued: false, retryable: true });
        toast(t('Публикация требует повторной попытки'), true);
        return;
      }
    } catch { /* A temporary offline response does not change the publication state. */ }
    watchPublication(id);
  }, 3500);
}

function toast(message, error = false) {
  clearTimeout(toastTimer);
  const target = $('#toast');
  const dialog = $$('dialog[open]').at(-1);
  if (target.parentElement !== (dialog || document.body)) (dialog || document.body).append(target);
  target.textContent = t(message);
  target.classList.toggle('error', error);
  target.hidden = false;
  toastTimer = setTimeout(() => { target.hidden = true; }, error ? 8500 : 4300);
}
function showAlert(message) {
  const target = $('#connection-alert');
  target.replaceChildren();
  target.append(document.createTextNode(t(message) + ' '));
  const button = document.createElement('button'); button.className = 'text-button'; button.textContent = t('Загрузить свежую версию'); button.onclick = () => state.server ? reloadCatalog() : initializeStudio(); target.append(button); target.hidden = false;
}
async function api(route, options = {}) {
  const response = await fetch(route, { credentials: 'same-origin', ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) { const error = new Error(body.error || ui`Ошибка ${response.status}`); error.status = response.status; error.details = body.details; throw error; }
  return body;
}
async function busy(message, operation) {
  if (state.busy) return;
  state.busy = true;
  const overlay = $('#busy-overlay');
  const dialog = $$('dialog[open]').at(-1);
  (dialog || document.body).append(overlay);
  $('#busy-text').textContent = message; overlay.hidden = false;
  const controls = [...$$('dialog[open] input, dialog[open] textarea, dialog[open] select, dialog[open] button')].filter(control => !control.disabled);
  controls.forEach(control => { control.disabled = true; }); updateSavebar();
  try { return await operation(); }
  catch (error) {
    const dispatchStatus = error.details?.dispatch;
    const reason = Number.isInteger(dispatchStatus) ? `GitHub HTTP ${dispatchStatus}` : {
      configuration: t('Запуск издателя не настроен.'),
      timeout: t('GitHub не ответил вовремя.'),
      network: t('Не удалось связаться с GitHub.')
    }[dispatchStatus];
    const message = reason ? `${t(error.message)} ${reason}` : error.message;
    toast(message, true);
    if (error.status === 409) showAlert(error.message);
    throw error;
  }
  finally { state.busy = false; overlay.hidden = true; controls.forEach(control => { if (control.isConnected) control.disabled = false; }); updateSavebar(); }
}
function confirmMessage(title, text, label = t('Продолжить')) {
  return new Promise(resolve => {
    const dialog = $('#message-dialog'); $('#message-title').textContent = t(title); $('#message-text').textContent = text; $('#message-confirm').textContent = t(label);
    let result = false;
    $('#message-confirm').onclick = () => { result = true; dialog.close(); };
    $('#message-cancel').onclick = () => dialog.close();
    dialog.addEventListener('close', () => resolve(result), { once: true }); dialog.showModal();
  });
}
function download(value, name) { const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' })); const link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
function markDirty() {
  if (unstartedProduct && state.product === unstartedProduct) {
    state.document.catalog.products.unshift(unstartedProduct);
    unstartedProduct = null;
    const removeButton = $('#delete-product');
    if (removeButton) removeButton.hidden = false;
  }
  state.dirty = true;
  updateSavebar();
}
function updateSavebar() {
  if (!state.server) return;
  $('#save-draft').disabled = !state.dirty || state.busy;
  $('#review-publish').disabled = state.busy || Boolean(state.postgresPublication?.queued);
  const status = state.dirty ? t('Есть несохранённые изменения') : state.postgresPublication?.queued
    ? t('Готовим страницы к публикации') : state.server.pending || state.postgresPublication?.retryable
      ? t('Публикация требует повторной попытки') : ui`Черновик v${state.server.revision} сохранён`;
  if ($('#draft-status').textContent !== status) $('#draft-status').textContent = status;
  const published = state.server.publishedRevision ? ui`Опубликована v${state.server.publishedRevision}` : t('Ещё не опубликован');
  if ($('#draft-description').textContent !== published) $('#draft-description').textContent = published;
  $('.savebar').classList.toggle('has-changes', state.dirty);
}
function acceptServer(value) { state.server = value; state.document = clone(value.document); state.originalIds = new Set(value.document.catalog.products.map(product => product.id)); state.dirty = ensureStore(state.document); $('#connection-alert').hidden = true; updateSavebar(); }
function catalogParams() {
  return new URLSearchParams({ page: state.page, limit: state.pageSize, query: state.query.slice(0, 200), category: state.category, stock: state.filter, sort: state.sort });
}
function cancelCatalogRequest() {
  clearTimeout(catalogSearchTimer);
  catalogRequest?.abort();
}
async function readPagedCatalog(endpoint, signal) {
  const params = catalogParams();
  let value = await api(endpoint + '?' + params, { signal });
  const last = Math.max(1, Math.ceil((value.page || value).filtered / state.pageSize));
  if (Number(params.get('page')) > last) {
    params.set('page', last);
    value = await api(endpoint + '?' + params, { signal });
  }
  return { value, number: Number(params.get('page')) };
}
async function readCatalogWorkspace(signal) {
  const { value, number } = await readPagedCatalog('/api/studio/catalog-workspace', signal);
  includeCatalogPage(value, value.page);
  return { value, number };
}
function acceptWorkspace({ value, number }) {
  state.page = number;
  state.catalogPage = value.page;
  ensureStore(value.document);
  acceptServer(value);
}
async function loadCompleteDocument() {
  if (!state.catalogPage) return { document: state.document, server: state.server };
  const server = await api('/api/catalog');
  if (server.revision !== state.server.revision && state.dirty) {
    throw Object.assign(new Error(t('Каталог уже изменён в другой вкладке. Загрузите свежую версию.')), { status: 409 });
  }
  const document = clone(server.document);
  if (state.dirty) copyWorkspaceDraft(document, catalogWorkspaceChanges(state.server.document, state.document, state.server.productRevisions));
  return { document, server };
}
async function useCompleteCatalog() {
  if (!state.catalogPage) return;
  cancelCatalogRequest();
  const { document, server } = await loadCompleteDocument();
  const dirty = state.dirty;
  state.catalogPage = null;
  acceptServer(server);
  state.document = document;
  if (dirty) markDirty();
}
async function updateCatalogPage() {
  if (!state.document) return;
  if (!state.catalogPage) { renderCatalog(); return; }
  cancelCatalogRequest();
  const request = new AbortController();
  catalogRequest = request;
  $('#product-rows').setAttribute('aria-busy', 'true');
  try {
    const { value: page, number } = await readPagedCatalog('/api/studio/catalog-page', request.signal);
    if (request.signal.aborted) return;
    if (page.revision !== state.server.revision) {
      if (state.dirty) throw Object.assign(new Error(t('Каталог уже изменён в другой вкладке. Загрузите свежую версию.')), { status: 409 });
      const value = await readCatalogWorkspace(request.signal);
      if (request.signal.aborted) return;
      if (state.dirty) throw Object.assign(new Error(t('Каталог уже изменён в другой вкладке. Загрузите свежую версию.')), { status: 409 });
      acceptWorkspace(value);
    } else {
      keepCatalogPage(state.server, state.document, page, state.product?.id);
      state.originalIds = new Set(Object.keys(state.server.productRevisions));
      state.catalogPage = page;
      state.page = number;
    }
    renderCatalog();
  } catch (error) {
    if (request.signal.aborted) return;
    if (error.status === 409) showAlert(error.message);
    else toast(error.message, true);
  } finally {
    if (catalogRequest === request) {
      catalogRequest = null;
      $('#product-rows').removeAttribute('aria-busy');
    }
  }
}
async function setCatalogFilter(filter) {
  state.filter = filter;
  state.page = 1;
  await updateCatalogPage();
}
async function reloadCatalog() {
  if (state.dirty && !await confirmMessage(t('Загрузить сохранённый каталог?'), t('Несохранённые изменения будут потеряны. При необходимости сначала экспортируйте их.'), t('Загрузить'))) return;
  cancelCatalogRequest();
  try { await busy(t('Загружаем каталог…'), async () => {
    if (state.catalogPage || state.session?.pagedCatalog && pagedViews.has(state.view)) acceptWorkspace(await readCatalogWorkspace());
    else acceptServer(await api('/api/catalog'));
    render();
  }); } catch {}
}
function categoryLabel(id) { return state.document?.store?.categories.find(category => category.id === id)?.title[getLocale()] || state.taxonomy.find(category => category.id === id)?.name || id; }
function rowCoverage(product, locale) { return coverage(state.document, product, locale); }
function localeBadges(product) { return LOCALES.map(locale => { const progress = rowCoverage(product, locale); return ui`<button type="button" data-open-product="${e(product.id)}" data-open-tab="${locale}" class="locale-badge ${progress.state}" title="${locale.toUpperCase()}: ${progress.approved} из ${progress.total} полей проверено">${locale.toUpperCase()}</button>`; }).join(''); }
function imageMarkup(product, sizes = '46px') {
  const image = product.images.find(value => safeMedia(value) && !/youtu\.?be/.test(value));
  if (!image) return `<span class="product-image-placeholder">${icon('image')}</span>`;
  const variants = srcset(image, product.cardImages?.[image]);
  return `<img class="product-image" src="${e(image)}"${variants ? ` srcset="${e(variants)}" sizes="${sizes}"` : ''} alt="" loading="lazy" decoding="async">`;
}
function filteredProducts() {
  let products = state.document.catalog.products.filter(product => {
    return matchesProduct(state.document, product, state.query) && (!state.category || product.categories.includes(state.category)) && (state.filter !== 'in_stock' || stockOf(product) === 'in_stock') && (state.filter !== 'translation' || LOCALES.some(locale => rowCoverage(product, locale).state !== 'approved'));
  });
  if (state.sort === 'name') products = [...products].sort((a, b) => a.name.localeCompare(b.name, 'ka'));
  if (state.sort.startsWith('price-')) products = [...products].sort((a, b) => (priceOf(a.price) - priceOf(b.price)) * (state.sort === 'price-asc' ? 1 : -1));
  return products;
}
function renderCatalog() {
  const products = state.document.catalog.products;
  const page = state.catalogPage;
  const byId = page ? new Map(products.map(product => [product.id, product])) : null;
  const added = page && state.page === 1 && !state.query && !state.category && state.filter === 'all'
    ? products.filter(product => !state.originalIds.has(product.id)) : [];
  const visible = page ? [...added, ...page.entries.map(entry => byId.get(entry.product.id)).filter(Boolean)] : filteredProducts();
  const total = page?.total ?? products.length;
  const filtered = page?.filtered ?? visible.length;
  const pages = Math.max(1, Math.ceil(filtered / state.pageSize)); state.page = Math.min(state.page, pages);
  const rows = page ? visible : visible.slice((state.page - 1) * state.pageSize, state.page * state.pageSize);
  $('#prepare-card-images').hidden = state.view !== 'catalog' || !pendingCardImages().size;
  $('#tab-all-count').textContent = new Intl.NumberFormat(getLocale()).format(total);
  $('#tab-all-count').hidden = false;
  $('#products-panel').setAttribute('aria-busy', 'false');
  for (const button of [$('#add-product'), $('#import-button'), $('#export-button')]) button.disabled = false;
  const start = (state.page - 1) * state.pageSize;
  $('#product-rows').innerHTML = rows.map(product => {
    const name = product.name || t('Новый товар');
    const stock = stockOf(product);
    return ui`<tr role="row">
      <td class="product-row-name" role="cell"><button type="button" class="product-cell" data-open-product="${e(product.id)}" aria-label="Редактировать ${e(name)}">${imageMarkup(product,$('#products-panel').classList.contains('as-grid') ? '210px' : '46px')}<span><span class="product-name" lang="ka">${e(name)}</span><span class="product-code">${e(product.brand || 'ENKA')} · SKU ${e(product.sku || product.id)}</span></span></button></td>
      <td class="product-row-category" role="cell"><span class="category-pill">${e(product.categories[0] ? categoryLabel(product.categories[0]) : t('Без категории'))}</span></td>
      <td class="product-row-price" role="cell"><span class="price-current">${e(money(product.price))}</span>${product.oldPrice ? `<span class="price-old">${e(money(product.oldPrice))}</span>` : ''}</td>
      <td class="product-row-stock" role="cell"><span class="stock-pill ${e(stock)}"><i></i>${e(t(STOCK_LABELS[stock]) || t('Уточняется'))}</span></td>
      <td class="product-row-locales" role="cell"><span class="locale-badges">${localeBadges(product)}</span></td>
      <td class="product-quick" role="cell"><button type="button" class="icon-button" data-open-product="${e(product.id)}" data-open-tab="preview" aria-label="Предпросмотр · ${e(name)}" title="Предпросмотр">${icon('eye')}</button></td>
    </tr>`;
  }).join('');
  $('#catalog-empty').hidden = rows.length > 0;
  $('#catalog-empty-title').textContent = t(total ? 'Товары не найдены' : 'В каталоге пока нет товаров');
  $('#catalog-empty-hint').textContent = t(total ? 'Попробуйте другой запрос или сбросьте фильтры.' : 'Добавьте первый товар, чтобы начать работу с каталогом.');
  $('#reset-filters').hidden = !total;
  $('#empty-add-product').hidden = Boolean(total);
  $('.table-scroll:has(#product-rows)').hidden = !rows.length;
  $('#table-summary').textContent = filtered ? ui`Показано ${start + 1}–${Math.min(start + state.pageSize, filtered)} из ${filtered} товаров` : t('0 товаров');
  $('#page-number').textContent = `${state.page} / ${pages}`; $('#previous-page').disabled = state.page <= 1; $('#next-page').disabled = state.page >= pages;
  const categories = [...new Set([...state.taxonomy.map(category => category.id), ...products.flatMap(product => product.categories)])];
  renderCategoryFilter(categories, categoryLabel);
  for (const tab of $$('#catalog-view .panel-tab')) {
    const active = tab.dataset.tab === state.filter;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-pressed', String(active));
  }
  const translating = state.view === 'translations';
  $('#page-title').textContent = translating ? t('Переводы товаров') : t('Каталог товаров');
  $('#page-description').hidden = !translating;
  $('#add-product').hidden = translating;
}
function renderAttributes() {
  const query = $('#attribute-search').value.trim().toLocaleLowerCase();
  const attributes = Object.entries(state.document.attributes).filter(([, attribute]) => [attribute.source, ...Object.values(attribute.labels).map(entry => entry.text)].join(' ').toLocaleLowerCase().includes(query));
  $('#attribute-rows').innerHTML = attributes.map(([id, attribute]) => `<div class="attribute-row"><div class="attribute-source" lang="ka">${e(attribute.source)}<small>${e(id)}</small></div>${LOCALES.map(locale => { const entry = attribute.labels[locale]; const status = entryState(entry, attribute.source); return ui`<div class="field"><label class="field-label" for="attr-${e(id)}-${locale}">${locale === 'ru' ? t('Русский') : 'English'} · <span class="translation-state ${status}">${t(STATE_NAMES[status])}</span></label><input id="attr-${e(id)}-${locale}" data-attribute="${e(id)}" data-locale="${locale}" lang="${locale}" value="${e(entry?.text || '')}" placeholder="Введите перевод"><div class="attribute-actions"><button type="button" data-auto-field>Автоперевод</button><button type="button" data-approve-attribute="${e(id)}" data-locale="${locale}">Отметить как проверенное</button></div></div>`; }).join('')}</div>`).join('') || t('<div class="empty-state"><p>Характеристики не найдены.</p></div>');
}
async function renderHistory() {
  try {
    const { revisions } = await api('/api/history');
    $('#history-list').innerHTML = revisions.map(item => {
      const legacy = item.source === 'legacy';
      const label = legacy ? `<span class="history-label">${e(t('До переноса'))}</span>` : '';
      return ui`<article class="history-card"><span class="history-symbol">${icon('history')}</span><div><h3>Версия ${item.revision}${label}${!legacy && item.revision === state.server.publishedRevision ? t('<span class="history-label">Опубликована</span>') : ''}${!legacy && item.revision === state.server.revision ? t('<span class="history-label">Текущий черновик</span>') : ''}</h3><p>${e(item.message)} · ${e(date(item.savedAt))} · ${e(item.savedBy)}</p></div><button class="button secondary" data-restore="${item.revision}"${legacy ? ' data-restore-source="legacy"' : ''}>${icon('history')}Восстановить</button></article>`;
    }).join('');
  } catch (error) { toast(error.message, true); }
}
function render() {
  if (!state.document) return;
  renderSession();
  ensureStore(state.document);
  state.taxonomy = state.document.store.categories.map(c => ({ id:c.id, name:c.title[getLocale()] || c.title.ka, subs:c.subs.map(s=>({id:s.id,name:s.title[getLocale()] || s.title.ka})) }));
  $('#catalog-view').hidden = !['catalog', 'translations'].includes(state.view); $('#attributes-view').hidden = state.view !== 'attributes'; $('#history-view').hidden = state.view !== 'history';
  const navView = state.view === 'banners' ? 'merchandising' : state.view;
  for (const item of $$('.nav-item')) {
    const active = item.dataset.view === navView;
    item.classList.toggle('active', active);
    if (active) item.setAttribute('aria-current', 'page'); else item.removeAttribute('aria-current');
  }
  $('#breadcrumb-current').textContent = { catalog: t('Каталог'), translations: t('Переводы товаров'), attributes: t('Характеристики'), history: t('История изменений'), blog: t('Блог'), delivery: t('Цена доставки'), ...storeEditor.names }[state.view] || t('Каталог');
  $('#breadcrumb-current').textContent=t($('#breadcrumb-current').textContent);
  document.title = `${$('#breadcrumb-current').textContent} — ENKA Studio`;
  $('#store-view').dataset.section = state.view;
  storeEditor.render();
  deliveryEditor.render();
  blogEditor.render();
  renderCatalog(); if (state.view === 'attributes') renderAttributes(); if (state.view === 'history') renderHistory(); updateSavebar();
}
function renderSession() {
  if(!state.session)return;
  const production=state.session.environment==='production';
  $('#environment').innerHTML=`<i></i>${t(state.session.environment==='local'?'Локальная копия':production?'Рабочий каталог':'Тестовый каталог')}`;
  $('#environment').hidden = false;
  $('#environment').classList.toggle('production', production);
  const note = state.session.storage === 'postgres' ? 'Страницы магазина обновятся автоматически после публикации.'
    : production ? 'После публикации запустите ручную сборку магазина для обновления страниц.'
    : 'Рабочий магазин не меняется. Это отдельная копия каталога.';
  $('#local-note').textContent = t(note);
}
function viewFromHash() {
  const hash = location.hash.slice(1);
  const view = hash.startsWith('blog/') ? 'blog' : hash;
  return ['catalog', 'translations', 'attributes', 'history', 'blog', 'delivery', ...Object.keys(storeEditor.names)].includes(view) ? view : 'catalog';
}
async function switchView() {
  if (location.hash === '#workspace' || !state.document) return;
  const view = viewFromHash();
  if (state.catalogPage && !pagedViews.has(view)) {
    const previousView = state.view;
    try { await busy(t('Загружаем каталог…'), useCompleteCatalog); }
    catch { history.replaceState(null, '', '#' + previousView); return; }
    if (viewFromHash() !== view) return;
  }
  state.view = view;
  window.scrollTo(0, 0);
  if (state.view === 'translations') state.filter = 'translation'; else if (state.view === 'catalog') state.filter = 'all';
  state.page = 1; setMobileMenu(false);
  if (state.session.pagedCatalog && !state.catalogPage && !state.dirty && pagedViews.has(view)) {
    try { await busy(t('Загружаем каталог…'), async () => acceptWorkspace(await readCatalogWorkspace())); } catch {}
    render();
    return;
  }
  render();
  if (state.catalogPage && (view === 'catalog' || view === 'translations')) await updateCatalogPage();
}
const mobileLayout = window.matchMedia('(max-width: 820px)');
function setMobileMenu(open) {
  const tools = $('.topbar-right');
  if (mobileLayout.matches) $('.topbar').append(tools);
  else $('.savebar-actions').before(tools);
  open = mobileLayout.matches && open;
  $('#sidebar').classList.toggle('open', open);
  $('#nav-backdrop').hidden = !open;
  $('#sidebar').inert = mobileLayout.matches && !open;
  $('.app-main').inert = open;
  $('.skip').inert = open;
  $('#mobile-menu').setAttribute('aria-expanded', String(open));
  $('#mobile-menu').setAttribute('aria-label', open ? t('Закрыть навигацию') : t('Открыть навигацию'));
}
mobileLayout.addEventListener('change', () => setMobileMenu(false));
function field(label, fieldName, value, { wide = false, textarea = false, readOnly = false, hint = '', lang = '' } = {}) {
  const id = 'product-' + fieldName;
  const attributes = `id="${id}" data-product-field="${fieldName}"${lang ? ` lang="${lang}"` : ''}${hint ? ` aria-describedby="${id}-hint"` : ''}`;
  const inputOptions = fieldName === 'id' ? ' autocapitalize="none" spellcheck="false"' : ['price', 'oldPrice'].includes(fieldName) ? ' inputmode="decimal"' : '';
  return `<label class="field${wide ? ' wide' : ''}"><span class="field-label">${e(label)}</span>${textarea ? `<textarea ${attributes} rows="4">${e(value)}</textarea>` : `<input ${attributes} type="text" value="${e(value)}"${readOnly ? ' readonly' : ''}${inputOptions}>`}${hint ? `<span class="field-hint" id="${id}-hint">${e(hint)}</span>` : ''}</label>`;
}
function productChoices(product, key, label, options, emptyText) {
  const taxonomy = state.document.store.categories;
  const list = key === 'categories' ? taxonomy : taxonomy.flatMap(category => category.subs);
  const terms = new Map(list.map(item => [item.id,Object.values(item.title).join(' ')]));
  return categoryChoices({
    key, selected:product[key], label:t(label), empty:t(emptyText),
    options:options.map(item => ({ ...item, terms:terms.get(item.id) }))
  }, e, icon);
}
function translationFlags(product) {
  return '<div class="translation-flags">' + LOCALES.map(locale => {
    const label = t(locale === 'ru' ? 'Русский перевод' : 'Английский перевод');
    const progress = coverage(state.document, product, locale);
    const status = t(STATE_NAMES[progress.total ? progress.state : 'missing']);
    return `<button type="button" data-editor-tab="${locale}" title="${e(label)} · ${e(status)}" aria-label="${e(label)} · ${e(status)}" aria-pressed="${locale === state.editorTab}">
      <img src="/assets/${locale === 'ru' ? 'ru' : 'gb'}.svg" width="21" height="15" alt="">
    </button>`;
  }).join('') + '</div>';
}
function productSubcategories(product) {
  const options = new Map();
  for (const category of state.taxonomy) {
    if (product.categories.includes(category.id)) for (const option of category.subs) options.set(option.id, option);
  }
  for (const id of product.subcategories) if (!options.has(id)) options.set(id, { id, name: id });
  return productChoices(product, 'subcategories', 'Подкатегории', [...options.values()], product.categories.length ? 'В выбранных категориях нет подкатегорий.' : 'Сначала выберите категорию.');
}
let skuSnapshot;
async function catalogSkus() {
  const revision = state.server.revision;
  if (state.catalogPage && skuSnapshot?.revision !== revision) {
    const index = await api('/api/studio/skus?revision=' + revision);
    if (index.revision !== revision || revision !== state.server.revision) throw new Error(t('Черновик изменился. Загрузите сохранённую версию.'));
    skuSnapshot = index;
  }
  return knownSkus();
}
function knownSkus() {
  const products = state.document.catalog.products;
  if (!state.catalogPage || skuSnapshot?.revision !== state.server.revision) return products;
  return [...products, ...skuSnapshot.products.filter(item => !Object.hasOwn(state.server.productRevisions, item.id))];
}
function checkSku() {
  const field = $('#product-sku');
  if (!field) return true;
  const key = skuKey(state.product);
  const duplicate = knownSkus().find(item => item !== state.product && skuKey(item) === key);
  const hint = $('#sku-error');
  hint.textContent = duplicate ? t('Артикул уже используется.') + ' ' + duplicate.id : '';
  hint.hidden = !duplicate;
  field.setAttribute('aria-invalid',String(Boolean(duplicate)));
  return !duplicate;
}
async function generateSku(button) {
  const product = state.product;
  const previous = product.sku;
  button.disabled = true;
  try {
    const products = await catalogSkus();
    if (state.product !== product || product.sku !== previous || !button.isConnected) return;
    const field = $('#product-sku');
    field.value = randomSku(products);
    field.dispatchEvent(new Event('input',{ bubbles:true }));
    field.focus();
    field.select();
  } catch (error) { toast(t(error.message),true); }
  finally { button.disabled = false; }
}
function baseEditor(product) {
  const existing = state.originalIds.has(product.id);
  const categories = [...new Set([...state.taxonomy.map(category => category.id), ...product.categories])].map(id => ({ id, name: categoryLabel(id) }));
  return ui`
    <section class="form-section">
      <div class="form-section-heading"><h3>О товаре</h3>${translationFlags(product)}</div>
      <div class="form-grid form-grid-identity">
        ${field(t('Название'), 'name', product.name, { wide: true, lang: 'ka' })}
        <div class="field sku-field"><label class="field-label" for="product-sku">Артикул (SKU)</label>
          <div class="sku-input"><input id="product-sku" type="text" data-product-field="sku" value="${e(product.sku)}" aria-describedby="sku-error" maxlength="300" autocomplete="off">
            <button type="button" id="generate-sku" class="icon-button" title="Сгенерировать SKU (120000–180000)" aria-label="Сгенерировать SKU (120000–180000)">${icon('refresh')}</button>
          </div><span class="sku-error" id="sku-error" role="status" hidden></span></div>
        ${field(t('Бренд'), 'brand', product.brand)}
        ${field(t('ID / адрес товара'), 'id', product.id, { readOnly: existing, hint: t(existing ? 'ID сохранённого товара фиксирован.' : 'Латиница, цифры и дефис.') })}
        ${field(t('Описание'), 'description', product.description, { wide: true, textarea: true, lang: 'ka' })}
      </div>
    </section>
    <section class="form-section">
      <div class="form-section-heading"><h3>Цена и наличие</h3></div>
      <div class="form-grid form-grid-pricing">
        ${field(t('Цена, ₾'), 'price', product.price)}
        ${field(t('Старая цена, ₾'), 'oldPrice', product.oldPrice, { hint: t('Оставьте пустой, если скидки нет.') })}
        <label class="field"><span class="field-label">Наличие</span><select data-product-field="stockStatus">${Object.entries(STOCK_LABELS).map(([value, label]) => `<option value="${value}"${stockOf(product) === value ? ' selected' : ''}>${t(label)}</option>`).join('')}</select></label>
      </div>
    </section>
    <section class="form-section">
      <div class="form-section-heading"><h3>Размещение в каталоге</h3></div>
      <div class="form-grid">${productChoices(product, 'categories', 'Категории', categories, 'Категории не найдены.')}${productSubcategories(product)}</div>
    </section>
    <button class="text-danger" id="delete-product"${product === unstartedProduct ? ' hidden' : ''}>${t(existing ? 'Удалить товар' : 'Убрать из черновика')}</button>`;
}
function mediaEditor(product) {
  return ui`<div class="form-section-heading"><h3>Фотографии товара</h3><span>Первая фотография — обложка</span></div><div class="media-grid">${product.images.map((url, index) => ui`<article class="media-card">${index === 0 ? t('<span class="cover-label">Обложка</span>') : ''}${/youtu\.?be/.test(url) ? `<div class="product-image-placeholder">${icon('eye')}</div>` : ui`<img src="${e(url)}" alt="Фотография ${index + 1}" loading="lazy">`}<div class="media-card-footer"><span>${index + 1} / ${product.images.length}</span><button class="icon-button" data-image-move="${index}" data-direction="-1" aria-label="Переместить фотографию ${index + 1} влево"${index === 0 ? ' disabled' : ''}>${icon('chevron-left')}</button><button class="icon-button" data-image-move="${index}" data-direction="1" aria-label="Переместить фотографию ${index + 1} вправо"${index === product.images.length - 1 ? ' disabled' : ''}>${icon('chevron-right')}</button><button class="icon-button" data-image-remove="${index}" aria-label="Убрать фотографию ${index + 1}">${icon('trash')}</button></div></article>`).join('')}</div><button class="upload-zone" id="upload-image">${icon('upload')}<span>Выбрать фотографии</span><small>JPG, PNG или WebP · подготовим WebP до 200 КБ автоматически</small></button><div class="media-url-row"><input class="plain-input" id="image-url" type="url" placeholder="Или вставьте HTTPS-ссылку на изображение / YouTube"><button class="button secondary" id="add-image-url">Добавить</button></div><p class="preview-note">Удаление из карточки убирает ссылку. Файл в хранилище автоматически не удаляется.</p>`;
}
function specsEditor(product) {
  return ui`<div class="form-section-heading"><h3>Характеристики · грузинский оригинал</h3><span>Числа и артикулы переводить не нужно</span></div><div id="spec-rows">${Object.entries(product.specs).map(([key, value], index) => ui`<div class="spec-row"><input class="plain-input" data-spec-index="${index}" data-spec-part="key" value="${e(key)}" aria-label="Название характеристики ${index + 1}"><input class="plain-input" data-spec-index="${index}" data-spec-part="value" value="${e(value)}" aria-label="Значение характеристики ${index + 1}"><button class="icon-button" data-remove-spec="${index}" aria-label="Удалить характеристику ${index + 1}">${icon('trash')}</button></div>`).join('')}</div><button class="button secondary" id="add-spec">${icon('plus')}Добавить характеристику</button><p class="preview-note">Переводы названий хранятся в общем словаре. Изменение оригинала не перезаписывает готовые переводы.</p>`;
}
async function translateTexts(locale, sources) {
  if (!sources.length || !sources.some(text => text?.trim())) {
    toast(t('Нет текста для перевода.'));
    return;
  }
  try {
    return await busy(t('Переводим с грузинского…'), async () => {
      try { return await requestSuggestions(api, locale, sources); }
      catch (error) {
        if (!navigator.onLine || ['TypeError','TimeoutError'].includes(error.name)) throw new Error(t('Сервис перевода недоступен. Повторите попытку позже.'));
        throw new Error(t(error.message));
      }
    });
  } catch { /* busy displays a localized error and restores the controls. */ }
}

async function translateProduct(product, locale) {
  const scope = $('#translation-scope').value;
  const plan = productTranslationPlan(state.document, product, locale, scope);
  if (!plan.length) { toast(t('Нет текста для перевода.')); return; }
  if (plan.some(item => item.entry?.text?.trim()) && !await confirmMessage(t('Заменить перевод?'),
    t('Заполненные поля в выбранной группе будут заменены. Проверьте результат перед подтверждением.'), t('Перевести'))) return;
  const suggestions = await translateTexts(locale, plan.map(item => item.source));
  if (!suggestions || product !== state.product || locale !== state.editorTab) return;
  const count = applyProductSuggestions(state.document, product, locale, plan, suggestions);
  if (count) markDirty();
  renderEditor();
  $('#auto-translate').focus({ preventScroll: true });
  toast(t(count === plan.length ? 'Перевод готов. Проверьте текст.' : 'Заполнены только совпадения из словаря. Для остальных текстов подключите Workers AI.'));
}

async function translateField(button) {
  const field = button.closest('.field').querySelector('textarea, input');
  const { locale, attribute, siteString, storePath } = field.dataset;
  const language = locale || storePath?.split('.').at(-1);
  let source;
  if (attribute) source = state.document.attributes[attribute].source;
  else if (siteString !== undefined) {
    const key = Object.keys(state.document.store.strings)[Number(siteString)];
    source = state.document.store.strings[key].ka || key;
  } else if (storePath) source = storePath.split('.').slice(0,-1).reduce((item,key) => item[key], state.document.store).ka;
  else source = field.closest('.home-titles').querySelector('[data-locale="ka"]').value;
  const before = field.value;
  if (before.trim() && !await confirmMessage(t('Заменить перевод?'), before, t('Перевести'))) return;
  const values = await translateTexts(language, [source]);
  if (!values?.[0] || !field.isConnected || field.value !== before) return;
  if (field.maxLength > 0 && values[0].length > field.maxLength) { toast(t('Слишком много текста для перевода.'), true); return; }
  field.value = values[0];
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.focus();
}
function translationEditor(product, locale) {
  const translation = savedTranslation(state.document, product.id, locale) || { fields: {}, specs: {} };
  const progress = coverage(state.document, product, locale);
  const fields = EDITABLE_TEXT_FIELDS;
  return ui`<div class="translation-intro"><div><div class="translation-target"><h3>${locale === 'ru' ? t('Русский перевод') : t('Английский перевод')}</h3>${translationFlags(product)}</div><p>${progress.approved} из ${progress.total} полей проверено · исходный язык — грузинский</p></div>
    <div class="translation-actions">
      <select id="translation-scope" aria-label="Поля для автоперевода">
        <option value="missing">Только пустые</option>
        <option value="refresh">Пустые и устаревшие</option>
        <option value="replace">Все поля товара</option>
      </select>
      <button type="button" class="button secondary" id="auto-translate">${icon('sparkles')}Автоперевод</button>
    </div></div>${fields.map(key => { const source = String(product[key] || ''); const entry = translation.fields[key]; const status = entryState(entry, source); return ui`<div class="translation-columns"><div><div class="translation-label-row"><span class="field-label">${t(FIELD_LABELS[key])} · KA</span><button class="text-button" data-copy-source="${key}" title="Копировать оригинал в перевод">${icon('copy')}</button></div><div class="translation-source" lang="ka">${e(source || t('Не заполнено'))}</div></div><label class="field"><span class="translation-label-row"><span class="field-label">${t(FIELD_LABELS[key])} · ${locale.toUpperCase()}</span><span class="translation-state ${status}">${t(STATE_NAMES[status])}</span></span>${key === 'name' ? ui`<input data-translation-field="${key}" lang="${locale}" value="${e(entry?.text || '')}" placeholder="Введите перевод">` : ui`<textarea data-translation-field="${key}" lang="${locale}" rows="5" placeholder="Введите перевод">${e(entry?.text || '')}</textarea>`}${status === 'stale' ? ui`<details class="translation-warning"><summary>Оригинал изменился. Показать предыдущую версию</summary><p lang="ka">${e(entry.source)}</p></details>` : ''}</label></div>`; }).join('')}<section class="form-section"><div class="form-section-heading"><h3>Характеристики</h3><span>Название — общее, значение — для этого товара</span></div><div class="translation-table">${Object.entries(product.specs).map(([source, value]) => { const id = attributeId(state.document, source); const label = state.document.attributes[id]?.labels[locale]; const entry = translation.specs[id]; return ui`<label class="field"><span class="field-label" lang="ka">${e(source)} · название</span><input data-translation-label="${e(id)}" lang="${locale}" value="${e(label?.text || '')}" placeholder="Перевод названия"></label><label class="field"><span class="field-label" lang="ka">${e(value)} · значение</span><input data-translation-spec="${e(id)}" data-source="${e(value)}" lang="${locale}" value="${e(entry?.text || '')}" placeholder="${/[\u10a0-\u10ff\u1c90-\u1cbf]/u.test(value) ? t('Введите перевод') : t('Можно оставить исходное значение')}"></label>`; }).join('')}</div></section><div class="translation-bottom"><p>В превью и публикацию подставляются только проверенные переводы актуального оригинала. Для остальных полей используется грузинский текст.</p><button class="button secondary" id="approve-product-translation">${icon('check')}Подтвердить перевод</button></div>`;
}
function previewEditor() {
  const group = (key, label, value, options) => `<div class="preview-controls" role="group" aria-label="${e(t(label))}">${Object.entries(options).map(([id, text]) =>
    `<button type="button" data-preview-${key}="${id}" class="${id === value ? 'active' : ''}" aria-pressed="${id === value}">${e(text)}</button>`).join('')}</div>`;
  return `<div class="product-preview-tools">
    ${previewFlags(state.previewLocale,'data-preview-locale')}
    ${group('kind','Вид предпросмотра',state.previewKind,{page:t('Страница товара'),card:t('Карточка')})}
    ${group('device','Размер экрана',state.previewDevice,{desktop:t('Компьютер'),mobile:t('Телефон')})}
  </div><div class="preview-paper" data-product-preview></div>
  <p class="preview-note">${t('Показываются проверенные переводы. Если перевода нет, виден грузинский оригинал.')}</p>`;
}
function updateEditorIdentity(product) {
  const title = $('#editor-title');
  title.textContent = product.name.trim() || t('Новый товар');
  title.lang = product.name.trim() ? 'ka' : getLocale();
  $('#editor-meta').textContent = product.sku ? 'SKU ' + product.sku : '';
  $('#editor-meta').hidden = !product.sku;
}
function renderEditor() {
  const product = state.product; if (!product) return;
  updateEditorIdentity(product);
  $('#editor-cover').hidden = !product.images.length;
  $('#editor-cover').innerHTML = product.images.length ? imageMarkup(product) : '';
  $('#duplicate-product').hidden = !state.originalIds.has(product.id) && !product.name.trim();
  const activeTab = LOCALES.includes(state.editorTab) ? 'base' : state.editorTab;
  $$('.editor-tab').forEach(tab => { const active = tab.dataset.editorTab === activeTab; tab.classList.toggle('active', active); tab.setAttribute('aria-selected', String(active)); tab.tabIndex = active ? 0 : -1; tab.id = 'editor-tab-' + tab.dataset.editorTab; tab.setAttribute('aria-controls', 'editor-body'); });
  $('#editor-body').dataset.tab = state.editorTab;
  $('#editor-body').setAttribute('aria-labelledby', 'editor-tab-' + activeTab);
  $('#editor-body').innerHTML = state.editorTab === 'base' ? baseEditor(product) : state.editorTab === 'media' ? mediaEditor(product) : state.editorTab === 'specs' ? specsEditor(product) : state.editorTab === 'delivery' ? deliveryEditor.renderProduct(product) : LOCALES.includes(state.editorTab) ? translationEditor(product, state.editorTab) : previewEditor();
  if (state.editorTab === 'base') checkSku();
  if (state.editorTab === 'preview') showProduct($('[data-product-preview]'), product, state, state.previewLocale, state.previewDevice, state.previewKind);
}
function selectEditorTab(tab) {
  state.editorTab = tab.dataset.editorTab;
  renderEditor();
  $('#editor-body').scrollTop = 0;
  if (tab.isConnected) tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  else $('.translation-flags [aria-pressed=true]')?.focus({preventScroll:true});
}
function showProductDialog(trigger, focusName = false) {
  const dialog = $('#product-dialog');
  if (!dialog.open) {
    productDialogTrigger = trigger;
    dialog.showModal();
  }
  $('#editor-body').scrollTop = 0;
  const target = focusName ? $('#product-name') : $('.translation-flags [aria-pressed=true]') || $('.editor-tab.active');
  target?.focus({ preventScroll: true });
  $('.editor-tab.active').scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function openProduct(id, tab = 'base', trigger) {
  state.product = state.document.catalog.products.find(product => product.id === id); if (!state.product) return;
  state.editorTab = tab; state.previewLocale = 'ka'; renderEditor(); showProductDialog(trigger);
}
function newProduct(copy, trigger) {
  if (!state.document || state.busy) return;
  const product = copy ? clone(copy) : { id: '', sku: '', name: '', brand: '', price: '', oldPrice: '', images: [], categories: [], subcategories: [], description: '', specs: {} };
  const previous = product.id;
  product.id = (copy ? copy.id.slice(0, 110) + '-copy-' : 'new-product-') + crypto.randomUUID().slice(0, 7);
  if (copy) {
    product.sku = '';
    state.document.catalog.products.unshift(product);
    for (const locale of LOCALES) {
      const translation = savedTranslation(state.document, previous, locale);
      if (translation) state.document.translations[locale].products[product.id] = clone(translation);
    }
    unstartedProduct = null;
    markDirty();
  } else unstartedProduct = product;
  state.product = product; state.editorTab = 'base'; state.previewLocale = 'ka';
  renderEditor();
  showProductDialog(trigger, true);
}
async function saveDraft() {
  if (!state.dirty) return state.server;
  cancelCatalogRequest();
  const workspace = state.catalogPage && catalogWorkspaceChanges(state.server.document, state.document, state.server.productRevisions);
  const products = state.session.storage === 'postgres' && priceAndAvailabilityChanges(
    state.server.document, state.document, state.server.productRevisions
  );
  const errors = products || workspace ? skuErrors(knownSkus()) : validateDocument(state.document);
  if (errors.length) { await confirmMessage(t('Проверьте данные'), errors.map(t).join('\n'), t('Понятно')); throw new Error(t('Черновик не сохранён: исправьте отмеченные поля.')); }
  return busy(t('Сохраняем черновик…'), async () => {
    const expectedRevision = state.server.revision;
    let result;
    if (products) {
      const signature = JSON.stringify({ expectedRevision, products });
      if (pricingAttempt?.signature !== signature) pricingAttempt = { signature, id: crypto.randomUUID() };
      const saved = await api('/api/studio/products/pricing', { method: 'PUT', body: JSON.stringify({ expectedRevision, products, commandId: pricingAttempt.id }) });
      if (workspace) result = await readCatalogWorkspace();
      else {
        const productRevisions = { ...state.server.productRevisions };
        for (const { id } of products) productRevisions[id] = saved.revision;
        result = { ...state.server, ...saved, document: state.document, productRevisions };
      }
      pricingAttempt = null;
    } else if (workspace) {
      const signature = JSON.stringify({ expectedRevision, ...workspace });
      if (catalogAttempt?.signature !== signature) catalogAttempt = { signature, id: crypto.randomUUID() };
      await api('/api/studio/catalog-workspace', { method: 'PUT', body: JSON.stringify({ expectedRevision, ...workspace, commandId: catalogAttempt.id }) });
      result = await readCatalogWorkspace();
      catalogAttempt = null;
    } else {
      result = await api('/api/draft', { method: 'PUT', body: JSON.stringify({ expectedRevision, document: state.document }) });
    }
    if (workspace) {
      acceptWorkspace(result);
      result = result.value;
    } else acceptServer(result);
    render(); toast(ui`Черновик v${result.revision} сохранён. Публикация — отдельным шагом.`); return result;
  }).catch(async error => {
    if (Array.isArray(error.details)) await confirmMessage(t('Проверьте данные'), error.details.map(t).join('\n'), t('Понятно'));
    throw error;
  });
}
async function reviewPublication() {
  try {
    if (state.dirty) await saveDraft();
    const review = await api('/api/review');
    const added = review.addedCount ?? review.added.length;
    const changed = review.changedCount ?? review.changed.length;
    const removed = review.removedCount ?? review.removed.length;
    const remaining = removed - review.removed.length;
    const isLocal = state.session.environment === 'local'; const isStaging = state.session.environment !== 'production';
    const canRetry = state.server.pending || state.postgresPublication?.retryable && state.postgresPublication.revision === review.revision;
    $('#review-title').textContent = canRetry ? t('Повторить публикацию') : t('Проверка изменений');
    $('#review-body').innerHTML = ui`<div class="review-banner">${isLocal ? t('Вы публикуете в локальную тестовую копию. Рабочий магазин не изменится.') : isStaging ? t('Вы публикуете в отдельный тестовый каталог Cloudflare.') : t('Изменения будут опубликованы в рабочий каталог магазина.')}</div><div class="review-stat"><span>Версия черновика</span><strong>v${review.revision}</strong></div><div class="review-stat"><span>Товаров в каталоге</span><strong>${review.productCount}</strong></div><div class="review-stat"><span>Новые товары</span><strong>${added}</strong></div><div class="review-stat"><span>Изменённые товары</span><strong>${changed}</strong></div><div class="review-stat"><span>Удаляемые товары</span><strong>${removed}</strong></div><div class="review-stat"><span>Переводы и словарь</span><strong>${review.translationsChanged ? t('Есть изменения') : t('Без изменений')}</strong></div>${review.removed.length ? ui`<div class="review-items">Будут удалены: ${review.removed.map(e).join(', ')}${remaining > 0 ? ui` и ещё ${remaining}` : ''}</div>` : ''}${review.errors.length ? `<div class="review-errors">${review.errors.map(error=>e(t(error))).join('<br>')}</div>` : ''}<p class="review-note">Сохранённые версии доступны в истории. Непроверенные или устаревшие переводы не заменяют грузинский оригинал.</p><div class="review-stat"><span>Настройки магазина</span><strong>${(review.storeChanges || []).map(key=>({categories:t("Категории"),campaigns:t("Акции"),heroes:t("Баннеры"),home:t("Компоновка главной"),strings:t("Тексты сайта"),company:t("Контакты"),delivery:t("Цена доставки")})[key]).join(", ") || t("Без изменений")}</strong></div><p class="review-note">${state.session.storage === 'postgres' ? t('Готовые страницы, цены и фид обновятся вместе.') : t('Цены, акции и компоновка главной обновляются из публичного API. Для поисковых систем и работы без JavaScript пересоберите сайт. Новые страницы товаров тоже требуют сборки.')}</p><label class="confirm-checkbox"><input id="publication-confirm" type="checkbox"><span>Я проверил изменения и хочу опубликовать эту версию${isStaging ? t(' в тестовый каталог') : ''}.</span></label>`;
    if (review.blogChanges?.length) {
      const statuses = { draft: 'Черновик', published: 'Для сайта', archived: 'В архиве' };
      const status = key => e(t(statuses[key] || 'Нет в списке'));
      const items = review.blogChanges.map(article =>
        `<li>${e(article.title || t('Новая статья'))} · ${status(article.before)} → ${status(article.after)}</li>`).join('');
      $('#review-body .confirm-checkbox').insertAdjacentHTML('beforebegin', `<details class="review-items"><summary>${e(t('Изменения в блоге'))} · ${review.blogChanges.length}</summary><ul>${items}</ul><p>${e(t(state.session.storage === 'postgres' ? 'Блог обновится вместе с выпуском.' : 'Для обновления блога на витрине запустите сборку магазина.'))}</p></details>`);
    }
    $('#confirm-publish').disabled = true; $('#confirm-publish').textContent = canRetry ? t('Повторить публикацию') : isLocal ? t('Опубликовать в тестовую копию') : t('Опубликовать');
    $('#publication-confirm').addEventListener('change', event => { $('#confirm-publish').disabled = !event.target.checked || review.errors.length > 0; });
    if (!$('#review-dialog').open) $('#review-dialog').showModal();
  } catch (error) { toast(error.message, true); }
}
async function publish() {
  try {
    await busy(t('Публикуем сохранённую версию…'), async () => {
      const request = { expectedRevision: state.server.revision };
      if (state.session.storage === 'postgres') {
        const existing = state.postgresPublication;
        const id = existing?.revision === request.expectedRevision ? existing.id : crypto.randomUUID();
        request.publicationId = id;
        setPublication({ id, revision: request.expectedRevision, queued: false });
      }
      const result = await api('/api/publish', { method: 'POST', body: JSON.stringify(request) });
      if (result.publication) {
        const job = result.publication;
        setPublication({ id: job.id, revision: job.draft_revision, queued: true, dispatchedAt: Date.now() });
        $('#review-dialog').close();
        toast(t('Готовим страницы к публикации'));
        watchPublication(job.id);
        return;
      }
      acceptServer(result); $('#review-dialog').close(); render(); toast(state.session.environment === 'production' ? t('Каталог опубликован. Запустите сборку сайта для новых страниц и описаний.') : t('Версия опубликована в тестовую копию. Рабочий магазин не изменился.'));
    });
  } catch (error) {
    if (error.details?.code === 'PUBLISH_PENDING') { state.server = await api('/api/catalog').catch(() => state.server); updateSavebar(); $('#review-dialog').close(); }
  }
}

document.addEventListener('input', event => {
  const target = event.target; if (state.busy || !state.document) return;
  if (target.id === 'catalog-search') {
    state.query = target.value.trim(); state.page = 1;
    if (state.catalogPage) {
      cancelCatalogRequest();
      catalogSearchTimer = setTimeout(updateCatalogPage, 160);
    } else renderCatalog();
    return;
  }
  if (target.id === 'attribute-search') { renderAttributes(); return; }
  if (target.dataset.attribute) { const attribute = state.document.attributes[target.dataset.attribute]; updateEntry(attribute.labels, target.dataset.locale, target.value, attribute.source); const badge = target.closest('.field').querySelector('.translation-state'); const status = entryState(attribute.labels[target.dataset.locale], attribute.source); badge.textContent = t(STATE_NAMES[status]); badge.className = 'translation-state ' + status; markDirty(); return; }
  const product = state.product;
  if (!product || !$('#product-dialog').open) return;
  if (target.dataset.productField && target.tagName !== 'SELECT') {
    const fieldName = target.dataset.productField;
    if (fieldName === 'id' && state.originalIds.has(product.id)) return;
    const old = product.id; product[fieldName] = target.value;
    if (fieldName === 'id') {
      for (const locale of LOCALES) { const entry = savedTranslation(state.document, old, locale); if (entry) { delete state.document.translations[locale].products[old]; state.document.translations[locale].products[product.id] = entry; } }
      for (const block of state.document.store.home || []) if (block.type === 'products') block.productIds = block.productIds.map(id => id === old ? product.id : id);
    }
    if (fieldName === 'sku' || fieldName === 'id') checkSku();
    if (fieldName === 'name' || fieldName === 'sku') {
      updateEditorIdentity(product);
      $('#duplicate-product').hidden = !state.originalIds.has(product.id) && !product.name.trim();
    }
    markDirty(); return;
  }
  if (target.dataset.translationField) { const entries = translationFor(state.document, product.id, state.editorTab).fields; const source = String(product[target.dataset.translationField] || ''); updateEntry(entries, target.dataset.translationField, target.value, source); const badge = target.closest('.field').querySelector('.translation-state'); const status = entryState(entries[target.dataset.translationField], source); badge.textContent = t(STATE_NAMES[status]); badge.className = 'translation-state ' + status; markDirty(); return; }
  if (target.dataset.translationLabel) { const attribute = state.document.attributes[target.dataset.translationLabel]; updateEntry(attribute.labels, state.editorTab, target.value, attribute.source); markDirty(); return; }
  if (target.dataset.translationSpec) { updateEntry(translationFor(state.document, product.id, state.editorTab).specs, target.dataset.translationSpec, target.value, target.dataset.source); markDirty(); }
});
document.addEventListener('change', event => {
  const target = event.target; if (state.busy || !state.document) return;
  if (target.id === 'sort-filter') { state.sort = target.value; state.page = 1; updateCatalogPage(); }
  if (state.product && target.dataset.productChoice) {
    const key = target.dataset.productChoice;
    const previous = state.product[key];
    state.product[key] = [...previous.filter(id => id !== target.value), ...(target.checked ? [target.value] : [])];
    if (key === 'categories') {
      const available = new Set(state.taxonomy.filter(category => state.product.categories.includes(category.id)).flatMap(category => category.subs.map(item => item.id)));
      state.product.subcategories = state.product.subcategories.filter(id => available.has(id));
      $('#product-subcategories').outerHTML = productSubcategories(state.product);
    }
    markDirty();
  }
  if (state.product && target.dataset.productField && target.tagName === 'SELECT') {
    state.product[target.dataset.productField] = target.value;
    markDirty();
  }
  if (state.product && target.dataset.specIndex != null) {
    const pairs = Object.entries(state.product.specs); const index = Number(target.dataset.specIndex); const part = target.dataset.specPart;
    if (part === 'key' && (!target.value.trim() || target.value.length > 300)) {
      target.value = pairs[index][0];
      toast(t('Введите название характеристики длиной до 300 символов.'), true);
      return;
    }
    if (part === 'key' && pairs.some(([key], position) => key === target.value && position !== index)) { toast(t('Характеристика с таким названием уже существует.'), true); renderEditor(); return; }
    pairs[index][part === 'key' ? 0 : 1] = target.value; state.product.specs = Object.fromEntries(pairs); registerAttributes(state.document); markDirty();
  }
});
$('#product-rows').addEventListener('click', event => {
  if (event.target.closest('button') || window.getSelection()?.toString()) return;
  event.target.closest('tr')?.querySelector('.product-cell')?.click();
});
document.addEventListener('click', async event => {
  const button = event.target.closest('button'); if (!button || state.busy || !state.document) return;
  if (button.id === 'generate-sku') { await generateSku(button); return; }
  if (button.hasAttribute('data-auto-field')) { await translateField(button); return; }
  if (button.id === 'auto-translate') { await translateProduct(state.product, state.editorTab); return; }
  if (button.dataset.openProduct) { openProduct(button.dataset.openProduct, button.dataset.openTab || (state.view === 'translations' ? 'ru' : 'base'), button); return; }
  if (button.dataset.tab) { await setCatalogFilter(button.dataset.tab); return; }
  if (button.dataset.editorTab) { selectEditorTab(button); return; }
  if (button.closest('.product-preview-tools')) {
    for (const key of ['previewLocale','previewDevice','previewKind']) if (button.dataset[key]) state[key] = button.dataset[key];
    const attr = button.getAttributeNames().find(name => name.startsWith('data-preview-'));
    renderEditor();
    $(`[${attr}="${button.getAttribute(attr)}"]`).focus({preventScroll:true});
    return;
  }
  if (button.hasAttribute('data-close-dialog')) { button.closest('dialog').close(); return; }
  if (button.dataset.restore) {
    if (!await confirmMessage(t('Восстановить версию?'), ui`Версия ${button.dataset.restore} станет новым черновиком. ${state.dirty ? t('Несохранённые изменения будут заменены. ') : ''}Для появления на сайте потребуется отдельная публикация.`, t('Восстановить в черновик'))) return;
    cancelCatalogRequest();
    try { await busy(t('Восстанавливаем черновик…'), async () => {
      const restored = await api('/api/restore', { method: 'POST', body: JSON.stringify({ expectedRevision: state.server.revision, revision: Number(button.dataset.restore), source: button.dataset.restoreSource }) });
      if (state.catalogPage) acceptWorkspace(await readCatalogWorkspace());
      else acceptServer(restored);
      render(); toast(t('Версия восстановлена в новый черновик.'));
    }); } catch {}
    return;
  }
  if (button.dataset.approveAttribute) {
    const attribute = state.document.attributes[button.dataset.approveAttribute]; const entry = attribute.labels[button.dataset.locale];
    if (!entry?.text.trim()) { toast(t('Сначала заполните перевод.'), true); return; }
    attribute.labels[button.dataset.locale] = { ...entry, source: attribute.source, approved: true }; markDirty(); renderAttributes(); return;
  }
  const product = state.product;
  if (!product || !$('#product-dialog').open) return;
  if (button.id === 'delete-product') {
    if (product === unstartedProduct) { $('#product-dialog').close(); return; }
    if (state.document.store.campaigns.some(c=>c.productIds.includes(product.id) || c.excludeIds.includes(product.id))) { toast(t('Товар используется в составе акции. Сначала уберите его оттуда.'),true); return; }
    const note = state.session.storage === 'postgres'
      ? t('Товар и его страница исчезнут после публикации.') + ' ' + t('Фотографии в хранилище сохранятся.')
      : t('Из каталога товар исчезнет после публикации, а его статическая страница — после ручной сборки сайта. Фотографии в хранилище сохранятся.');
    if (!await confirmMessage(t('Убрать товар из черновика?'), `${product.name || product.id}\n\n${note}`, t('Убрать из черновика'))) return;
    detachProductReferences(state.document, product.id);
    state.document.catalog.products = state.document.catalog.products.filter(item => item !== product);
    for (const locale of LOCALES) delete state.document.translations[locale].products[product.id];
    markDirty(); $('#product-dialog').close(); render(); return;
  }
  if (button.dataset.imageRemove != null) {
    const [removed] = product.images.splice(Number(button.dataset.imageRemove), 1);
    if (product.cardImages && !product.images.includes(removed)) delete product.cardImages[removed];
    markDirty(); renderEditor();
  }
  if (button.dataset.imageMove != null) { const index = Number(button.dataset.imageMove); const next = index + Number(button.dataset.direction); [product.images[index], product.images[next]] = [product.images[next], product.images[index]]; markDirty(); renderEditor(); }
  if (button.id === 'add-image-url') { const url = $('#image-url').value.trim(); if (!safeMedia(url)) { toast(t('Введите корректную HTTPS-ссылку.'), true); return; } if (!product.images.includes(url)) product.images.push(url); markDirty(); renderEditor(); }
  if (button.id === 'upload-image') $('#image-file').click();
  if (button.id === 'add-spec') { let key = 'ახალი მახასიათებელი'; let index = 2; while (Object.hasOwn(product.specs, key)) key = 'ახალი მახასიათებელი ' + index++; product.specs[key] = ''; markDirty(); registerAttributes(state.document); renderEditor(); $('#spec-rows .spec-row:last-child [data-spec-part="key"]')?.focus(); }
  if (button.dataset.removeSpec != null) { const pairs = Object.entries(product.specs); pairs.splice(Number(button.dataset.removeSpec), 1); product.specs = Object.fromEntries(pairs); markDirty(); renderEditor(); }
  if (button.dataset.copySource) { const key = button.dataset.copySource; updateEntry(translationFor(state.document, product.id, state.editorTab).fields, key, String(product[key] || ''), String(product[key] || '')); markDirty(); renderEditor(); }
  if (button.id === 'approve-product-translation') { if (product === unstartedProduct) return; approveProduct(state.document, product, state.editorTab); markDirty(); renderEditor(); document.getElementById(button.id)?.focus({ preventScroll: true }); toast(t('Заполненные поля отмечены как проверенные. Сохраните черновик.')); }
});

async function uploadImage(file) {
  return busy(t('Подготавливаем и загружаем изображение…'), async () => {
    const blob=await convertImage(file);const form=new FormData();form.append('file',blob,'studio.webp');
    const response=await fetch('/api/upload',{method:'POST',body:form,credentials:'same-origin'});
    const result=await response.json();if(!response.ok)throw new Error(result.error || t('Ошибка загрузки.'));return result.url;
  });
}
async function convertImage(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 20000000) throw new Error(t('Выберите JPG, PNG или WebP размером до 20 МБ.'));
  if (file.type === 'image/webp' && file.size <= 200 * 1024) return file;
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width * bitmap.height > 50000000) throw new Error(t('Изображение слишком большое по разрешению.'));
    const canvas = document.createElement('canvas'); const context = canvas.getContext('2d');
    let max = 1600;
    for (let pass = 0; pass < 3; pass++) {
      const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height)); canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale)); context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [.86, .74, .62, .48]) {
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
        if (blob?.type === 'image/webp' && blob.size <= 200 * 1024) return blob;
      }
      max = Math.round(max * .7);
    }
    throw new Error(t('Не удалось уменьшить фотографию до 200 КБ. Попробуйте другое изображение.'));
  } finally { bitmap.close(); }
}

async function appendImageVariants(form, original, profile) {
  if (profile !== 'card' && animatedWebP(new Uint8Array(await original.slice(0, 21).arrayBuffer()))) {
    throw new Error(t('Для анимированного изображения используется оригинал.'));
  }
  const bitmap = await createImageBitmap(original);
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    const thumbnails = [];
    for (const width of variantWidths(bitmap.width, profile)) {
      canvas.width = width;
      canvas.height = Math.max(1, Math.round(bitmap.height * width / bitmap.width));
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      let thumbnail;
      for (const quality of [.8, .68, .52]) {
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
        if (blob?.type === 'image/webp' && blob.size <= 200 * 1024) { thumbnail = blob; break; }
      }
      if (!thumbnail) throw new Error(t('Не удалось подготовить миниатюру.'));
      thumbnails.push([width, thumbnail]);
    }
    for (const [width, blob] of thumbnails) form.append(`w${width}`, blob, `${width}.webp`);
  } finally { bitmap.close(); }
}

const photoRoutes = { card: '/api/product-photo', banner: '/api/banner-image', cover: '/api/blog-cover' };

async function postResponsivePhoto(form, profile) {
  const response = await fetch(photoRoutes[profile], { method: 'POST', body: form, signal: AbortSignal.timeout(30000) });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || t('Ошибка загрузки.'));
    error.status = response.status;
    throw error;
  }
  return result;
}

async function uploadResponsivePhoto(file, profile) {
  const original = await convertImage(file);
  const form = new FormData();
  form.set('file', original, 'product.webp');
  try { await appendImageVariants(form, original, profile); }
  catch { return postResponsivePhoto(form, profile); }
  try { return await postResponsivePhoto(form, profile); }
  catch (error) {
    if (error.status !== 422 || [...form.keys()].length === 1) throw error;
    // An unusual source can still be saved if its thumbnails fail validation.
    const originalOnly = new FormData();
    originalOnly.set('file', original, 'product.webp');
    return postResponsivePhoto(originalOnly, profile);
  }
}

function studioImageName(source) {
  const base = state.session?.publicImagesBase?.replace(/\/$/, '') || '/media';
  const name = originalName(source);
  return name && source === `${base}/${name}` ? name : null;
}

async function prepareImageVariants(source, profile) {
  const name = studioImageName(source);
  if (!name) throw new Error(t('Не удалось подготовить миниатюру.'));
  const response = await fetch(`/media/${name}`, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(t('Не удалось подготовить миниатюру.'));
  const form = new FormData();
  form.set('source', source);
  await appendImageVariants(form, await response.blob(), profile);
  const result = await postResponsivePhoto(form, profile);
  if (!validWidth(result.width)) throw new Error(t('Не удалось подготовить миниатюру.'));
  return result.width;
}

function pendingCardImages() {
  const pending = new Map();
  for (const product of state.document.catalog.products) for (const source of new Set(product.images)) {
    if (!studioMedia.canPrepare(source, product.cardImages?.[source])) continue;
    if (!pending.has(source)) pending.set(source, []);
    pending.get(source).push(product);
  }
  return pending;
}

$('#prepare-card-images').onclick = async () => {
  const jobs = [...pendingCardImages()];
  if (!jobs.length) return;
  try {
    await busy(t('Подготавливаем миниатюры…'), async () => {
      let next = 0, finished = 0, failed = 0;
      const run = async () => {
        while (next < jobs.length) {
          const [source, products] = jobs[next++];
          try {
            const width = await prepareImageVariants(source, 'card');
            for (const product of products) (product.cardImages ||= {})[source] = width;
            markDirty();
          } catch { failed++; }
          $('#busy-text').textContent = `${t('Подготавливаем миниатюры…')} ${++finished} / ${jobs.length}`;
        }
      };
      await Promise.all(Array.from({ length: Math.min(3, jobs.length) }, run));
      renderCatalog();
      toast(failed ? `${t('Миниатюры обработаны:')} ${finished - failed} / ${jobs.length}. ${t('Для остальных фотографий используются оригиналы.')}` : t('Миниатюры готовы. Сохраните черновик.'), !!failed);
    });
  } catch {}
};

$('#image-file').addEventListener('change', async event => {
  const files = [...event.target.files]; event.target.value = ''; const product = state.product; if (!files.length || !product) return;
  try { await busy(t('Подготавливаем и загружаем фотографии…'), async () => {
    let missingThumbnails = false;
    for (const file of files) {
      if (product.images.length >= 30) throw new Error(t('Максимум 30 изображений на товар.'));
      const result = await uploadResponsivePhoto(file, 'card');
      if (!product.images.includes(result.url)) product.images.push(result.url);
      if (validWidth(result.width)) (product.cardImages ||= {})[result.url] = result.width;
      else missingThumbnails = true;
      markDirty();
    }
    renderEditor();
    toast(t(missingThumbnails ? 'Фотографии сохранены. Миниатюры можно подготовить из каталога.' : 'Фотографии добавлены в черновик.'));
  }); } catch (error) { renderEditor(); toast(error.message, true); }
});
$('#import-file').addEventListener('change', async event => {
  const file = event.target.files[0]; event.target.value = ''; if (!file) return;
  try {
    if (file.size > 4000000) throw new Error(t('Максимум 4 МБ на импорт.'));
    const value = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
    cancelCatalogRequest();
    const complete = await busy(t('Загружаем каталог…'), loadCompleteDocument);
    const imported = importDocument(value, complete.document);
    const explanation = value.format === 'enka-translation-package' ? t('Будут добавлены черновые переводы только для совпадающих исходных текстов. Товары, цены, фотографии и уже подтверждённые переводы сохранятся. Проверьте переводы перед публикацией.') : ui`В файле ${imported.catalog.products.length} товаров. Текущий рабочий черновик будет заменён. Переводы из отдельной резервной копии тоже будут загружены. На сайт изменения не попадут до публикации.`;
    if (!await confirmMessage(t('Импортировать в черновик?'), explanation, t('Импортировать'))) return;
    state.catalogPage = null;
    acceptServer(complete.server);
    state.document = imported; state.product = null; state.page = 1; markDirty(); render(); toast(t('Файл загружен в рабочий черновик. Сохраните его.'));
  } catch (error) { toast(t('Не удалось импортировать файл: ') + error.message, true); }
});
$('#save-draft').onclick = () => saveDraft().catch(error => toast(error.message, true));
$('#review-publish').onclick = reviewPublication; $('#confirm-publish').onclick = publish;
$('#export-button').onclick = async () => {
  try { await busy(t('Загружаем каталог…'), async () => {
    const { document, server } = await loadCompleteDocument();
    download({ format: 'enka-admin-backup', exportedAt: new Date().toISOString(), revision: server.revision, document }, `enka-catalog-${new Date().toISOString().slice(0, 10)}.json`);
  }); } catch {}
};
$('#import-button').onclick = () => $('#import-file').click();
$('#add-product').onclick = $('#empty-add-product').onclick = event => newProduct(null, event.currentTarget);
$('#duplicate-product').onclick = () => newProduct(state.product);
$('#close-editor').onclick = $('#editor-done').onclick = () => $('#product-dialog').close();
$('#product-dialog').addEventListener('cancel', event => { if (state.busy) event.preventDefault(); });
$('#product-dialog').addEventListener('close', () => {
  const trigger = productDialogTrigger;
  const productId = trigger?.dataset.openProduct;
  productDialogTrigger = null;
  unstartedProduct = null;
  state.product = null;
  $('#editor-body').replaceChildren();
  render();
  const replacement = productId && $$('[data-open-product]').find(button => button.dataset.openProduct === productId && button.dataset.openTab === trigger.dataset.openTab);
  const target = replacement || (trigger?.isConnected && !trigger.hidden ? trigger : null)
    || (state.view === 'delivery' ? $('#delivery-search') : null)
    || ($('#add-product').hidden ? $('#catalog-search') : $('#add-product'));
  target.focus({ preventScroll: true });
});
$('#previous-page').onclick = () => { if (state.page > 1) state.page--; updateCatalogPage(); }; $('#next-page').onclick = () => { state.page++; updateCatalogPage(); };
$('#reset-filters').onclick = () => { state.query = ''; state.category = ''; $('#catalog-search').value = ''; setCatalogFilter('all'); };
$('#history-refresh').onclick = renderHistory;
$('#mobile-menu').onclick = () => { setMobileMenu(true); $('#close-mobile-menu').focus(); };
$('#close-mobile-menu').onclick = () => { setMobileMenu(false); $('#mobile-menu').focus(); };
$('#sidebar').addEventListener('click', event => {
  if (mobileLayout.matches && event.target.closest('.nav-item, .brand')) {
    setMobileMenu(false);
    $('#workspace').focus({ preventScroll: true });
  }
});
$('.skip').onclick = event => { event.preventDefault(); $('#workspace').focus(); };
document.addEventListener('click', event => {
  if (mobileLayout.matches && $('#sidebar').classList.contains('open') && !event.target.closest('#sidebar, #mobile-menu')) {
    setMobileMenu(false);
    $('#mobile-menu').focus();
  }
});
window.addEventListener('hashchange', switchView);
window.addEventListener('beforeunload', event => { if (state.dirty) { event.preventDefault(); event.returnValue = ''; } });
document.addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]:not(#product-dialog)')) {
    const search = $('#product-dialog').open ? $('#editor-search') : state.view === 'blog' ? $('#blog-view input[type=search]') : state.view === 'delivery' ? $('#delivery-search') : $('#catalog-search');
    if (search?.offsetParent) { event.preventDefault(); search.focus(); }
  }
  if (event.key === 'Escape' && $('#sidebar').classList.contains('open')) { setMobileMenu(false); $('#mobile-menu').focus(); }
  if (event.key === 'Tab' && $('#sidebar').classList.contains('open')) {
    const links = $$('#sidebar a[href], #close-mobile-menu');
    const edge = event.shiftKey ? links[0] : links.at(-1);
    if (document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? links.at(-1) : links[0]).focus();
    }
  }
  const rtl = document.documentElement.matches(':dir(rtl)');
  const nextTabKey = editorLayout.matches ? 'ArrowDown' : rtl ? 'ArrowLeft' : 'ArrowRight';
  const previousTabKey = editorLayout.matches ? 'ArrowUp' : rtl ? 'ArrowRight' : 'ArrowLeft';
  const rowOffset = editorLayout.matches ? 0 : { ArrowDown: 2, ArrowUp: -2 }[event.key] || 0;
  if (event.target.matches('.editor-tab') && (rowOffset || [nextTabKey, previousTabKey, 'Home', 'End'].includes(event.key))) {
    event.preventDefault();
    const tabs = $$('.editor-tab'); const index = tabs.indexOf(event.target);
    const offset = rowOffset || (event.key === nextTabKey ? 1 : -1);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + offset + tabs.length) % tabs.length;
    selectEditorTab(tabs[next]); tabs[next].focus({ preventScroll: true });
  }
});
const editorLayout = window.matchMedia('(min-width: 761px)');
function setEditorOrientation() { $('.editor-tabs').setAttribute('aria-orientation', editorLayout.matches ? 'vertical' : 'horizontal'); }
editorLayout.addEventListener('change', setEditorOrientation);
setEditorOrientation();
document.addEventListener('error', event => {
  const image = event.target;
  if (image.tagName !== 'IMG') return;
  if (image.classList.contains('product-image')) {
    if (image.hasAttribute('srcset')) {
      image.removeAttribute('srcset');
      image.removeAttribute('sizes');
      return;
    }
    const placeholder = document.createElement('span');
    placeholder.className = 'product-image-placeholder';
    placeholder.innerHTML = icon('image');
    placeholder.setAttribute('aria-hidden', 'true');
    image.replaceWith(placeholder);
  } else {
    image.alt = t('Изображение недоступно');
    image.classList.add('image-unavailable');
  }
}, true);
window.addEventListener('studio:language-change',()=>{render();if(state.product)renderEditor();if($('#review-dialog').open)reviewPublication();});
hydrateIcons();
const scheme = matchMedia('(prefers-color-scheme: dark)');
function preference(key, fallback) {
  try { return localStorage.getItem('enka-studio-' + key) || fallback; } catch { return fallback; }
}
function remember(key, value) {
  try { localStorage.setItem('enka-studio-' + key, value); } catch { /* Session-only preference. */ }
}
function setTheme(theme) {
  const dark = theme === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('#theme-switch').innerHTML = icon(dark ? 'sun' : 'moon');
  $('#theme-switch').setAttribute('aria-pressed', String(dark));
  $('meta[name="theme-color"]').content = dark ? '#101720' : '#fafbfd';
}
function systemTheme() { setTheme(preference('theme', scheme.matches ? 'dark' : 'light')); }
systemTheme();
scheme.addEventListener('change', systemTheme);
$('#theme-switch').onclick = () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  setTheme(theme);
  remember('theme', theme);
};
function setLayout(mode) {
  $('#products-panel').classList.toggle('as-grid', mode === 'grid');
  for (const image of $$('#product-rows img[srcset]')) image.sizes = mode === 'grid' ? '210px' : '46px';
  for (const button of $$('[data-layout]')) button.setAttribute('aria-pressed', String(button.dataset.layout === mode));
}
setLayout(preference('layout', 'list'));
for (const button of $$('[data-layout]')) button.onclick = () => {
  setLayout(button.dataset.layout);
  remember('layout', button.dataset.layout);
};
$('#page-size').onchange = event => {
  state.pageSize = Number(event.target.value);
  state.page = 1;
  updateCatalogPage();
};
const renderCategoryFilter = connectSearch({
  state, api, e, imageMarkup, toast,
  chooseCategory(value) { state.category = value; state.page = 1; updateCatalogPage(); },
  chooseProduct(id) { unstartedProduct = null; openProduct(id, state.editorTab); }
});
setMobileMenu(false);
$('#catalog-search-shortcut').textContent = /Mac|iPhone|iPad/i.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
$('.product-lookup kbd').textContent = $('#catalog-search-shortcut').textContent;
async function initializeStudio() {
  try {
    $('#connection-alert').hidden = true;
    $('#products-panel').setAttribute('aria-busy', 'true');
    $('#table-summary').textContent = t('Загрузка каталога…');
    $('#draft-status').textContent = t('Черновик загружается');
    const [session, taxonomy, icons] = await Promise.all([api('/api/session'), fetch('/taxonomy.json').then(response => response.json()), fetch('/store-icons.json').then(response => response.json())]);
    state.session = session; state.taxonomy = taxonomy; state.storeIcons = icons;
    state.view = viewFromHash();
    state.filter = state.view === 'translations' ? 'translation' : 'all';
    if (session.pagedCatalog && pagedViews.has(state.view)) acceptWorkspace(await readCatalogWorkspace());
    else acceptServer(await api('/api/catalog'));
    if (session.storage === 'postgres') {
      try {
        const publication = JSON.parse(sessionStorage.getItem(publicationStorageKey));
        if (publication?.id) {
          setPublication(publication);
          if (publication.queued) watchPublication(publication.id);
        }
      } catch { /* The catalog is usable when browser storage is unavailable. */ }
    }
    $('#profile-name').textContent = session.identity;
    $('#store-link').href = session.storefrontBase || 'https://enkashop.ge';
    setMobileMenu(false);
    render();
  } catch (error) {
    showAlert(error.message);
    $('#products-panel').setAttribute('aria-busy', 'false');
    $('#table-summary').textContent = t('Нет подключения');
    $('#draft-status').textContent = t('Каталог не загружен');
  }
}
await initializeStudio();
