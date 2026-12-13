import { t } from './studio-i18n.js';
import { LOCALES, savedTranslation } from './model.js';
import { includeCatalogPage } from './catalog-workspace.js';

const normalize = text => String(text).trim().toLocaleLowerCase().normalize('NFC');
function matches(value, query) {
  const haystack = normalize(value);
  return normalize(query).split(/\s+/).every(word => haystack.includes(word));
}

export function matchesProduct(document, product, query) {
  if (!query) return true;
  const translated = LOCALES.map(locale => savedTranslation(document, product.id, locale)?.fields.name?.text);
  return matches([product.name, product.id, product.sku, product.brand, ...translated].join(' '), query);
}

export function categoryChoices({label, key, selected, options, empty, store = false}, e, icon) {
  const sub = /sub/i.test(key);
  const hint = t(sub ? 'Поиск подкатегорий' : 'Поиск категорий');
  const attr = store ? 'data-store-choice' : 'data-product-choice';
  return `<fieldset class="taxonomy-choices" ${store ? '' : 'id="product-' + key + '"'}>
    <legend class="sr-only">${e(label)}</legend>
    <div class="choice-heading"><span class="field-label">${e(label)}</span>
      ${options.length ? `<label class="choice-search">${icon('search')}<input type="search" data-filter-options aria-label="${e(hint)}" placeholder="${e(t('Поиск'))}" autocomplete="off"></label>` : ''}
    </div>
    ${options.length ? `<div class="taxonomy-options">${options.map(({id,name,terms}) =>
      `<label data-terms="${e([name, id, terms].join(' '))}"><input type="checkbox" ${attr}="${e(key)}" value="${e(id)}"${selected.includes(id) ? ' checked' : ''}><span>${e(name)}</span></label>`
    ).join('')}</div>` : ''}
    <p class="choice-empty" role="status"${options.length ? ' hidden' : ''}>${e(options.length ? t('Ничего не найдено') : empty)}</p>
  </fieldset>`;
}

export function connectSearch({ state, api, e, imageMarkup, chooseProduct, chooseCategory, toast }) {
  const filter = document.querySelector('#category-filter');
  const search = document.querySelector('#category-search');
  const results = document.querySelector('#category-results');
  const field = document.querySelector('#editor-search');
  const menu = document.querySelector('#editor-results');
  const box = field.closest('.product-lookup');
  let timer, request, hits = [];

  function filterList(root, query) {
    let count = 0;
    for (const option of root.querySelectorAll('[data-terms]')) {
      option.hidden = !matches(option.dataset.terms, query);
      if (!option.hidden) count++;
    }
    root.querySelector('.choice-empty').hidden = count > 0;
  }
  document.addEventListener('input', event => {
    if (event.target.hasAttribute('data-filter-options')) filterList(event.target.closest('.taxonomy-choices'), event.target.value);
  });
  function renderFilter(categories, label) {
    const all = t('Все категории');
    filter.querySelector('summary span').textContent = state.category ? label(state.category) : all;
    results.innerHTML = ['',...categories].map(id => {
      const name = id ? label(id) : all;
      const titles = state.document.store.categories.find(category => category.id === id)?.title;
      return `<button type="button" data-terms="${e([name,id,...Object.values(titles || {})].join(' '))}" value="${e(id)}" aria-pressed="${state.category === id}">${e(name)}</button>`;
    }).join('') + `<p class="choice-empty" role="status" hidden>${e(t('Ничего не найдено'))}</p>`;
    filterList(results, search.value);
  }
  filter.addEventListener('toggle', () => {
    if (filter.open) search.focus();
    else { search.value = ''; filterList(results, ''); }
  });
  filter.addEventListener('focusout', event => { if (!filter.contains(event.relatedTarget)) filter.open = false; });
  document.addEventListener('pointerdown', event => { if (!filter.contains(event.target)) filter.open = false; });
  search.oninput = () => filterList(results,search.value);
  results.onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    filter.open = false;
    filter.querySelector('summary').focus();
    chooseCategory(button.value);
  };

  function close() {
    clearTimeout(timer);
    request?.abort();
    menu.hidden = true;
    field.value = '';
    hits = [];
    menu.replaceChildren();
    field.setAttribute('aria-expanded','false');
  }
  function display(items) {
    hits = items.slice(0, 12);
    menu.innerHTML = hits.map(({product},i) =>
      `<button type="button" data-hit="${i}">${imageMarkup(product)}<span>${e(product.name || t('Новый товар'))}<small>${e(product.sku || product.id)}</small></span></button>`
    ).join('') || `<p class="choice-empty">${e(t('Товары не найдены'))}</p>`;
    menu.scrollTop = 0;
  }
  function lookup() {
    clearTimeout(timer);
    request?.abort();
    const query = field.value.trim();
    menu.hidden = false;
    field.setAttribute('aria-expanded','true');
    const local = state.document.catalog.products.filter(p => p !== state.product && matchesProduct(state.document,p,query));
    display(local.map(product => ({product})));
    if (!state.catalogPage) return;
    // Search beyond the loaded page without changing the table or replacing a dirty draft.
    const controller = request = new AbortController();
    timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ query, page:1, limit:16 });
        const page = await api('/api/studio/catalog-page?' + params, {signal:controller.signal});
        if (controller.signal.aborted || document.activeElement !== field) return;
        if (page.revision !== state.server.revision) throw new Error(t('Каталог уже изменён в другой вкладке. Загрузите свежую версию.'));
        const unseen = page.entries.filter(({product}) => !Object.hasOwn(state.server.productRevisions, product.id) &&
          !state.document.catalog.products.some(item => item.id === product.id));
        display([...local.map(product => ({product})), ...unseen]);
      } catch (error) { if (!controller.signal.aborted) toast(error.message,true); }
    },150);
  }
  field.onfocus = field.oninput = lookup;
  field.onclick = () => { if (menu.hidden) lookup(); };
  box.addEventListener('focusout', event => { if (!box.contains(event.relatedTarget)) close(); });
  menu.onclick = event => {
    const button = event.target.closest('[data-hit]');
    if (!button || state.busy) return;
    const entry = hits[Number(button.dataset.hit)];
    if (entry.translations) {
      const page = { entries:[entry] };
      includeCatalogPage({document:state.document, productRevisions:{...state.server.productRevisions}},page);
      includeCatalogPage(state.server,page);
      state.originalIds.add(entry.product.id);
    }
    close();
    chooseProduct(entry.product.id);
  };
  document.querySelector('#product-dialog').addEventListener('close',close);
  for (const [root,input,list] of [[filter,search,results],[box,field,menu]]) {
    root.addEventListener('keydown', event => {
      if (list.hidden || root === filter && !filter.open) return;
      const options = [...list.querySelectorAll('button:not([hidden])')];
      const index = options.indexOf(event.target);
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (root === filter) { filter.open = false; filter.querySelector('summary').focus(); }
        else { input.focus(); close(); }
      } else if (event.key === 'Enter' && event.target === input && !event.isComposing) {
        event.preventDefault();
        options[0]?.click();
      } else if (['ArrowDown','ArrowUp'].includes(event.key)) {
        event.preventDefault();
        (options[index + (event.key === 'ArrowDown' ? 1 : -1)] || input).focus();
      }
    });
  }
  return renderFilter;
}
