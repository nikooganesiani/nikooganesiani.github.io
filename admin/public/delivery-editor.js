import { deliveryRates, deliveryZones, freeDeliveryRates, formatDeliveryRate } from './delivery.js';
import { matchesProduct } from './catalog-search.js';
import { getLocale, t, ui } from './studio-i18n.js';

const pageSize = 16;
const zones = Object.entries(deliveryZones);
const standard = () => ({ defaultId: 'standard', templates: [{ id: 'standard', name: t('Стандартная доставка'), rates: { ...freeDeliveryRates } }] });
const rateMode = rate => Array.isArray(rate) ? 'range' : rate === 0 ? 'free' : 'fixed';
const modeOf = product => product.delivery?.mode === 'template' ? 'template:' + product.delivery.templateId : product.delivery?.mode || 'default';
const format = rate => formatDeliveryRate(rate, t('Бесплатно'));

export function createDeliveryEditor({ state, escape: e, markDirty, confirmMessage, toast }) {
  const root = document.querySelector('#delivery-view');
  const productEditor = document.querySelector('#editor-body');
  const products = () => state.document.catalog.products;
  const settings = () => state.document.store.delivery || standard();
  const mutableSettings = () => state.document.store.delivery ??= standard();
  const picked = new Set();
  let tab = 'templates';
  let templateId = '';
  let search = '';
  let category = '';
  let filter = '';
  let bulkMode = 'default';
  let page = 0;
  let shown = [];

  const field = (label, control) => `<label class="field"><span class="field-label">${e(t(label))}</span>${control}</label>`;
  const option = (value, label, current) => `<option value="${e(value)}"${value === current ? ' selected' : ''}>${e(label)}</option>`;
  const button = (action, label, { disabled = false, primary = false } = {}) =>
    `<button type="button" class="button ${primary ? 'primary' : 'secondary'}" data-delivery-action="${action}"${disabled ? ' disabled' : ''}>${e(t(label))}</button>`;

  function assignmentOptions(current, individual = false) {
    const config = settings();
    const fallback = config.templates.find(template => template.id === config.defaultId);
    return option('default', t('По умолчанию') + ' · ' + fallback.name, current) +
      option('free', t('Бесплатная доставка'), current) +
      (individual ? option('custom', t('Свои цены'), current) : '') +
      (state.document.store.delivery ? config.templates.map(template => option('template:' + template.id, template.name, current)).join('') : '');
  }

  function rateSummary(rates, compact = false) {
    return `<dl class="delivery-summary${compact ? ' delivery-summary-compact' : ''}">${zones.map(([id, label]) =>
      `<div><dt>${e(t(label))}</dt><dd>${e(format(rates[id]))}</dd></div>`).join('')}</dl>`;
  }

  function invalidRate(rate) { return format(rate) === '—'; }

  function rateGrid(rates) {
    return `<div class="delivery-rates">${zones.map(([zone, label]) => {
      const rate = rates[zone];
      const mode = rateMode(rate);
      const invalid = invalidRate(rate);
      const errorId = 'delivery-rate-error-' + zone;
      const number = (caption, index, value) => field(caption, `<input type="number" min="0" max="${Number.MAX_SAFE_INTEGER}" step="1" inputmode="numeric" data-delivery-amount="${index}" aria-describedby="${errorId}" aria-invalid="${invalid}" required value="${e(value ?? '')}">`);
      return `<fieldset class="delivery-zone" data-delivery-zone="${zone}">
        <legend>${e(t(label))}</legend>
        ${field('Тип цены', `<select data-delivery-rate-mode>${option('free', t('Бесплатно'), mode)}${option('fixed', t('Фиксированная'), mode)}${option('range', t('Диапазон'), mode)}</select>`)}
        <div class="delivery-amounts">${mode === 'range' ? number('От, ₾', 0, rate[0]) + number('До, ₾', 1, rate[1]) :
          mode === 'fixed' ? number('Цена, ₾', 0, rate) : ''}</div>
        <p class="delivery-error" id="${errorId}"${invalid ? '' : ' hidden'}>${e(t('Введите целые суммы. Верхняя граница должна быть больше нижней.'))}</p>
      </fieldset>`;
    }).join('')}</div>`;
  }

  function renderProduct(product) {
    const rates = deliveryRates(settings(), product);
    return `<section class="delivery-product-editor" data-delivery-fields="product">
      ${field('Цена доставки', `<select data-delivery-product-mode>${assignmentOptions(modeOf(product), true)}</select>`)}
      ${product.delivery?.mode === 'custom' ? rateGrid(rates) : rateSummary(rates)}
    </section>`;
  }

  function templateView() {
    const config = settings();
    const template = config.templates.find(item => item.id === templateId) ??
      config.templates.find(item => item.id === config.defaultId);
    templateId = template.id;
    const isDefault = template.id === config.defaultId;
    const followingDefault = products().filter(product => !product.delivery).length;
    const uses = products().filter(product => product.delivery?.templateId === template.id).length;
    return ui`<div class="delivery-template-layout">
      <div class="studio-list delivery-template-list">
        ${button('add', 'Добавить шаблон', { primary: true })}
        ${config.templates.map(item => `<button type="button" class="button secondary delivery-template-option" data-delivery-template="${e(item.id)}" aria-pressed="${item.id === template.id}"><span>${e(item.name || t('Без названия'))}</span>${item.id === config.defaultId ? `<small>${e(t('По умолчанию'))}</small>` : ''}</button>`).join('')}
      </div>
      <section class="studio-card studio-card-body delivery-template" data-delivery-fields="template">
        ${field('Название шаблона', `<input data-delivery-name value="${e(template.name)}" maxlength="100" required>`)}
        <p class="field-hint">${t('Товаров с этим шаблоном')} · <strong>${uses + (isDefault ? followingDefault : 0)}</strong></p>
        ${rateGrid(template.rates)}
        <div class="delivery-toolbar">
          ${isDefault ? '' : button('default', 'Сделать шаблоном по умолчанию', { primary: true })}
          ${button('free', 'Все зоны бесплатно', { disabled: zones.every(([zone]) => template.rates[zone] === 0) })}
          ${button('copy', 'Дублировать')}
          ${!isDefault && !uses ? button('delete', 'Удалить шаблон') : ''}
        </div>
      </section>
    </div>`;
  }

  function productsView() {
    return `<section class="studio-card studio-card-body delivery-products">
      <div class="delivery-filters">
        ${field('Поиск товаров', `<input type="search" id="delivery-search" value="${e(search)}" autocomplete="off" placeholder="${e(t('Название, SKU или ID'))}">`)}
        ${field('Категория', `<select data-delivery-category>${option('', t('Все категории'), category)}${state.taxonomy.map(item => option(item.id, item.name, category)).join('')}</select>`)}
        ${field('Тариф товара', `<select data-delivery-filter>${option('', t('Все тарифы'), filter)}${option('default', t('По умолчанию'), filter)}${option('custom', t('Свои цены'), filter)}${option('free', t('Бесплатная доставка'), filter)}${settings().templates.map(item => option('template:' + item.id, item.name, filter)).join('')}</select>`)}
      </div>
      <div class="delivery-toolbar delivery-bulk">
        <label class="delivery-check"><input type="checkbox" data-delivery-select-page><span>${e(t('Выбрать на странице'))}</span></label>
        <span data-delivery-selected role="status"></span>
        ${button('clear', 'Снять выбор')}
        ${field('Назначить выбранным', `<select data-delivery-bulk-mode>${assignmentOptions(bulkMode)}</select>`)}
        ${button('apply', 'Применить', { primary: true })}
      </div>
      <div data-delivery-results></div>
      <nav class="delivery-toolbar" aria-label="${e(t('Страницы товаров'))}">
        ${button('previous', 'Назад')}<span class="field-hint" data-delivery-count></span>${button('next', 'Далее')}
      </nav>
    </section>`;
  }

  function updateSelection() {
    const selectedPage = shown.filter(product => picked.has(product.id)).length;
    const control = root.querySelector('[data-delivery-select-page]');
    control.disabled = !shown.length;
    control.checked = shown.length > 0 && selectedPage === shown.length;
    control.indeterminate = selectedPage > 0 && !control.checked;
    for (const checkbox of root.querySelectorAll('[data-delivery-check]')) checkbox.checked = picked.has(checkbox.value);
    root.querySelector('[data-delivery-selected]').textContent = t('Выбрано товаров') + ': ' + picked.size;
    root.querySelector('[data-delivery-action="apply"]').disabled = root.querySelector('[data-delivery-action="clear"]').disabled = !picked.size;
  }

  function renderResults() {
    const config = settings();
    const list = products().filter(product => (!category || product.categories.includes(category)) &&
      (!filter || modeOf(product) === filter) && matchesProduct(state.document, product, search));
    const pages = Math.max(1, Math.ceil(list.length / pageSize));
    page = Math.min(page, pages - 1);
    shown = list.slice(page * pageSize, (page + 1) * pageSize);
    root.querySelector('[data-delivery-results]').innerHTML = shown.map(product => {
      const name = product.name || t('Новый товар');
      const mode = product.delivery?.mode;
      const label = mode === 'template' ? config.templates.find(item => item.id === product.delivery.templateId)?.name
        : t(mode === 'custom' ? 'Свои цены' : mode === 'free' ? 'Бесплатная доставка' : 'По умолчанию');
      return `<div class="delivery-product-row">
        <input type="checkbox" data-delivery-check value="${e(product.id)}" aria-label="${e(t('Выбрать товар') + ' · ' + name)}">
        <div class="delivery-product-name">
          <button type="button" class="text-button" data-open-product="${e(product.id)}" data-open-tab="delivery" lang="ka">${e(name)}</button>
          <small>SKU ${e(product.sku || product.id)} · ${e(label)}</small>
        </div>
        ${rateSummary(deliveryRates(config, product), true)}
      </div>`;
    }).join('') || `<p class="field-hint delivery-empty">${e(t('Товары не найдены'))}</p>`;
    root.querySelector('[data-delivery-count]').textContent = ui`Страница ${page + 1} / ${pages} · ${list.length}`;
    root.querySelector('[data-delivery-action="previous"]').disabled = page === 0;
    root.querySelector('[data-delivery-action="next"]').disabled = page === pages - 1;
    updateSelection();
  }

  function render(focus) {
    root.hidden = state.view !== 'delivery';
    if (root.hidden) return;
    const config = settings();
    if (!assignmentModes(config).has(bulkMode)) bulkMode = 'default';
    if (filter.startsWith('template:') && !assignmentModes(config).has(filter)) filter = '';
    if (category && !state.taxonomy.some(item => item.id === category)) category = '';
    if (picked.size) {
      const ids = new Set(products().map(product => product.id));
      for (const id of picked) if (!ids.has(id)) picked.delete(id);
    }
    root.innerHTML = ui`<h1>Цена доставки</h1>
      <p class="studio-help">Настройте тарифы по зонам и назначьте их товарам. Товары без своей настройки получают шаблон по умолчанию.</p>
      <div class="delivery-tabs" role="group" aria-label="Управление тарифами">${[['templates', 'Шаблоны'], ['products', 'Товары']].map(([key, label]) =>
        `<button type="button" class="panel-tab${tab === key ? ' active' : ''}" data-delivery-tab="${key}" aria-pressed="${key === tab}">${e(t(label))}</button>`).join('')}</div>
      ${tab === 'templates' ? templateView() : productsView()}`;
    if (tab === 'products') renderResults();
    if (focus) root.querySelector(focus)?.focus({ preventScroll: true });
  }

  function assignmentModes(config) {
    return new Set(['default', 'free', ...config.templates.map(template => 'template:' + template.id)]);
  }

  function setProductMode(product, value) {
    const rates = deliveryRates(settings(), product);
    if (value === 'default') delete product.delivery;
    else if (value === 'free') product.delivery = { mode: 'free' };
    else if (value === 'custom') product.delivery = { mode: 'custom', rates: structuredClone(rates) };
    else product.delivery = { mode: 'template', templateId: value.slice('template:'.length) };
  }

  function currentRates(target) {
    return target.closest('[data-delivery-fields]').dataset.deliveryFields === 'template'
      ? mutableSettings().templates.find(template => template.id === templateId).rates : state.product.delivery.rates;
  }

  function updateRateFeedback(row, rate) {
    const invalid = invalidRate(rate);
    row.querySelector('.delivery-error').hidden = !invalid;
    for (const input of row.querySelectorAll('[data-delivery-amount]')) input.setAttribute('aria-invalid', invalid);
    const free = root.querySelector('[data-delivery-action="free"]');
    if (free && row.closest('#delivery-view')) {
      const rates = currentRates(row);
      free.disabled = zones.every(([zone]) => rates[zone] === 0);
    }
  }

  function changeRateMode(target) {
    const row = target.closest('[data-delivery-zone]');
    const { deliveryZone: zone } = row.dataset;
    const rates = currentRates(target);
    const first = Array.isArray(rates[zone]) ? rates[zone][0] : rates[zone];
    rates[zone] = target.value === 'free' ? 0 : target.value === 'range' ? [first, null] : first || null;
    const template = document.createElement('template');
    template.innerHTML = rateGrid(rates);
    const replacement = template.content.querySelector('[data-delivery-zone="' + zone + '"]');
    row.replaceWith(replacement);
    updateRateFeedback(replacement, rates[zone]);
    (replacement.querySelector('[data-delivery-amount]') || replacement.querySelector('select')).focus();
    markDirty();
  }

  function onInput(event) {
    if (state.busy) return;
    const target = event.target;
    if (target.id === 'delivery-search') { search = target.value; page = 0; renderResults(); }
    if (target.matches('[data-delivery-name]')) {
      mutableSettings().templates.find(template => template.id === templateId).name = target.value;
      root.querySelector('[aria-pressed="true"][data-delivery-template] span').textContent = target.value || t('Без названия');
      markDirty();
    }
    if (target.matches('[data-delivery-amount]')) {
      const row = target.closest('[data-delivery-zone]');
      const { deliveryZone: zone } = row.dataset;
      const rates = currentRates(target);
      const value = Number.isFinite(target.valueAsNumber) ? target.valueAsNumber : null;
      if (Array.isArray(rates[zone])) rates[zone][Number(target.dataset.deliveryAmount)] = value;
      else rates[zone] = value;
      updateRateFeedback(row, rates[zone]);
      markDirty();
    }
  }

  function onChange(event) {
    if (state.busy) return;
    const target = event.target;
    if (target.matches('[data-delivery-rate-mode]')) changeRateMode(target);
    if (target.matches('[data-delivery-product-mode]')) {
      setProductMode(state.product, target.value);
      markDirty();
      productEditor.innerHTML = renderProduct(state.product);
      productEditor.querySelector('[data-delivery-product-mode]').focus();
    }
    if (target.matches('[data-delivery-bulk-mode]')) bulkMode = target.value;
    if (target.matches('[data-delivery-category]')) { category = target.value; page = 0; renderResults(); }
    if (target.matches('[data-delivery-filter]')) { filter = target.value; page = 0; renderResults(); }
    if (target.matches('[data-delivery-check], [data-delivery-select-page]')) {
      const ids = target.hasAttribute('data-delivery-check') ? [target.value] : shown.map(product => product.id);
      for (const id of ids) target.checked ? picked.add(id) : picked.delete(id);
      updateSelection();
    }
  }

  for (const parent of [root, productEditor]) {
    parent.addEventListener('input', onInput);
    parent.addEventListener('change', onChange);
  }

  root.addEventListener('click', async event => {
    const target = event.target.closest('button');
    if (!target || state.busy) return;
    if (target.dataset.deliveryTab) {
      tab = target.dataset.deliveryTab;
      render(`[data-delivery-tab="${tab}"]`);
    }
    if (target.dataset.deliveryTemplate) {
      templateId = target.dataset.deliveryTemplate;
      render('[data-delivery-template][aria-pressed="true"]');
    }
    const action = target.dataset.deliveryAction;
    if (action === 'previous' || action === 'next') {
      page += action === 'next' ? 1 : -1;
      renderResults();
      if (target.disabled) root.querySelector('[data-delivery-results] button, #delivery-search')?.focus();
    }
    if (action === 'clear') {
      picked.clear();
      updateSelection();
      root.querySelector('[data-delivery-select-page]').focus();
    }
    if (action === 'apply') {
      const selected = products().filter(product => picked.has(product.id));
      const label = root.querySelector('[data-delivery-bulk-mode]').selectedOptions[0].text;
      if (!selected.length || !await confirmMessage(t('Изменить тариф у выбранных товаров?'), label + ' · ' + t('Выбрано товаров') + ': ' + selected.length, t('Применить'))) return;
      for (const product of selected) setProductMode(product, bulkMode);
      picked.clear();
      markDirty();
      renderResults();
      root.querySelector('#delivery-search').focus();
      toast(t('Тариф обновлён в черновике.'));
    }
    if (!['add', 'copy', 'default', 'free', 'delete'].includes(action)) return;
    const config = settings();
    const template = config.templates.find(item => item.id === templateId);
    if (action === 'delete' && !await confirmMessage(t('Удалить шаблон доставки?'), template.name, t('Удалить шаблон'))) return;
    const draft = mutableSettings();
    const current = draft.templates.find(item => item.id === templateId);
    if (action === 'add' || action === 'copy') {
      templateId = crypto.randomUUID();
      draft.templates.push({ id: templateId, name: action === 'add' ? ui`Шаблон ${draft.templates.length + 1}` : `${current.name} (${t('копия')})`.slice(0, 100),
        rates: { ...(action === 'copy' ? structuredClone(current.rates) : freeDeliveryRates) } });
    }
    if (action === 'default') draft.defaultId = current.id;
    if (action === 'free') current.rates = { ...freeDeliveryRates };
    if (action === 'delete') draft.templates = draft.templates.filter(item => item.id !== current.id);
    markDirty();
    render(action === 'free' ? '[data-delivery-rate-mode]' : action === 'delete' ? '[data-delivery-template][aria-pressed="true"]' : '[data-delivery-name]');
  });

  return { render, renderProduct };
}
