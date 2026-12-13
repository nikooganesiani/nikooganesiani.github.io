import { previewFlags } from './preview.js';
import { categoryChoices } from './catalog-search.js';
import { showHome, campaignHTML } from './preview.js';
import { t, ui } from './studio-i18n.js';
import defaults from './store-defaults.js';
import { dateControl, createDatePicker } from './date-picker.js';
import { clone, localizedProduct, storeEngine as engine } from './model.js';
import './store-visuals.js';
import { getLocale } from './studio-i18n.js';
import { createHomeEditor } from './home-editor.js';
import { isRetiredDeliveryText } from './delivery-texts.js';
const visuals=globalThis.EnkaStoreVisuals;

export function ensureStore(document) {
  if (document.store) return engine.migrateBanners(document.store);
  document.store = clone(defaults);
  // Retain legacy assignments, including sections absent from the old static list.
  for (const p of document.catalog.products) {
    for (const id of p.categories) if (!document.store.categories.some(c => c.id === id)) document.store.categories.push({ id, title: {ka:id,ru:id,en:id}, visible:true, icon:'gadget', subs:[] });
    for (const id of p.subcategories) if (!document.store.categories.some(c => c.subs.some(s => s.id === id))) {
      const parent = document.store.categories.find(c => p.categories.includes(c.id));
      if (parent) parent.subs.push({id, title:{ka:id,ru:id,en:id}, visible:true});
    }
  }
  return true;
}

export function createStoreEditor({ state, escape: e, markDirty, toast, confirmMessage, renderApp, studioMedia, icon }) {
  const root = document.querySelector('#store-view');
  const homeEditor = createHomeEditor({ root, state, escape: e, markDirty, toast, confirmMessage, icon });
  const datePicker=createDatePicker(icon);
  const names = {categories:'Категории', campaigns:'Акции и скидки', merchandising:'Главная страница', banners:'Главная страница', 'site-texts':'Тексты сайта', settings:'Контакты магазина'};
  const companyNames = {name:'Название магазина',legal_name:'Юридическое имя',registration:'Регистрационный номер',address:'Адрес',phone:'Телефон для отображения',phone_link:'Телефон для звонка',email:'Электронная почта',whatsapp:'WhatsApp · HTTPS-ссылка',facebook:'Facebook · HTTPS-ссылка',hours:'Часы работы'};
  const activeItem = { categories: '', banners: '' };
  let query = ''; let textPage = 0; let onlyMissing = false; let selected = ''; let previewAt = ''; let previewLocale='ka'; let previewDevice=matchMedia('(max-width: 760px)').matches?'mobile':'desktop';
  const store = () => state.document.store;
  const valueAt = path => path.split('.').reduce((obj, key) => obj?.[key], store());
  const bannerWidthPath = path => /^heroes\.\d+\.(?:image|mobileImage)$/.test(path) ? path + 'Width' : '';
  function input(label, path, {type='text',hint='',options,value=valueAt(path),multi=false}={}) {
    label=t(label);hint=t(hint);
    if(type==='datetime-local')return dateControl(label,path,value);
    if (options && multi) return categoryChoices({
      label, key:path, store:true, selected:value, empty:t('Ничего не найдено'),
      options:options.map(([id,name]) => ({id,name}))
    },e,icon);
    const control = options ? `<select aria-label="${e(label)}" data-store-path="${e(path)}">${options.map(([id,name])=>`<option value="${e(id)}"${value===id?' selected':''}>${e(name)}</option>`).join('')}</select>` : type==='textarea' ? `<textarea aria-label="${e(label)}" rows="3" data-store-path="${e(path)}">${e(value)}</textarea>` : `<input aria-label="${e(label)}" data-store-path="${e(path)}" type="${type}"${type==='checkbox'?(value?' checked':''):` value="${e(value)}"`}${type==='number'?' step="0.01"':''}>`;
    if (/\.title\.(ru|en)$/.test(path)) return `<div class="field"><div class="translatable-label"><span class="field-label">${e(label)}</span>${autoButton()}</div>${control}</div>`;
    return `<label class="field"><span class="field-label">${e(label)}</span>${control}${hint?`<span class="field-hint">${e(hint)}</span>`:''}</label>`;
  }
  const autoButton = () => ui`<button type="button" data-auto-field title="Автоперевод" aria-label="Автоперевод">${icon('sparkles')}</button>`;
  const titles = path => ['ka','ru','en'].map(locale => input({ka:'Название · ქართული',ru:'Название · Русский',en:'Название · English'}[locale], path+'.'+locale)).join('');
  const button = (action,label,extra='')=>`<button type="button" class="button secondary" data-store-action="${action}" ${extra}>${label}</button>`;
  const moves = (path,index,length)=>`${button('move',icon('arrow-up'),ui`data-path="${path}" data-index="${index}" data-step="-1" aria-label="Выше"${index===0?' disabled':''}`)}${button('move',icon('arrow-down'),ui`data-path="${path}" data-index="${index}" data-step="1" aria-label="Ниже"${index===length-1?' disabled':''}`)}`;
  const id = prefix => prefix+'-'+crypto.randomUUID().slice(0,8);
  const title = item => engine.text(item.title,getLocale());
  const options = items => items.map(item=>[item.id,title(item)]);
  function sectionIdEditor(item,index,sub) {
    const kind=sub===undefined?'category':'sub';
    return ui`<div class="studio-id-editor"><label class="field"><span class="field-label">${t(kind==='category'?'ID категории':'ID подкатегории')}</span><input data-section-id title="Латинские буквы, цифры, дефис и подчёркивание. Примените новый ID отдельной кнопкой." value="${e(item.id)}" maxlength="150" autocomplete="off" autocapitalize="none" spellcheck="false"></label>${button('rename-section',t('Изменить ID'),`disabled data-kind="${kind}" data-index="${index}"${sub===undefined?'':` data-sub="${sub}"`}`)}${item.aliases?.length?`<p class="field-hint">${t('Предыдущие ID:')} ${e(item.aliases.join(', '))}</p>`:''}</div>`;
  }
  function itemDetail(item) {
    const visible = state.view === 'categories' ? item.visible : item.enabled;
    const status = t(visible ? 'Видна' : 'Скрыта');
    return state.view === 'categories' ? ui`${item.subs.length} подкатегорий · ${status}` : status;
  }
  function refreshItem() {
    const button = root.querySelector('.studio-list [aria-pressed=true]');
    if (!button) return;
    if (state.view === 'campaigns') {
      const rule = store().campaigns.find(item => item.id === button.dataset.id);
      if (rule) button.textContent = title(rule) + t(rule.isTemplate ? ' · шаблон' : rule.enabled ? ' · включена' : ' · выключена');
      return;
    }
    const item = (state.view === 'categories' ? store().categories : store().heroes)[button.dataset.index];
    button.querySelector('span').firstChild.textContent = title(item) || item.id;
    button.querySelector('small').textContent = itemDetail(item);
    const heading = root.querySelector('.banner-editor h2');
    if (heading) heading.textContent = title(item);
  }
  function itemWorkspace(items, renderItem) {
    const view = state.view;
    const i = Math.max(0, items.findIndex(item => item.id === activeItem[view]));
    activeItem[view] = items[i]?.id || '';
    if (!items.length) return '';
    return `<div class="studio-columns"><nav class="studio-list" aria-label="${e(t(names[view]))}">
      ${items.map((item, index) => {
        const category = view === 'categories';
        const detail = itemDetail(item);
        const src = item.image?.startsWith('/img/') && state.session?.storefrontBase?.startsWith('https://') ? state.session.storefrontBase + item.image : item.image;
        const image = !category && engine.safeImage(item.image) ? `<img src="${e(src)}" alt="">` : icon(category ? 'folder' : 'image');
        return button('select-item', image + `<span>${e(title(item) || item.id)}<small>${e(detail)}</small></span>`, `data-index="${index}" aria-pressed="${i === index}"`);
      }).join('')}</nav><div>${renderItem(items[i],i)}</div></div>`;
  }
  let activeSub = '', subQuery = '';
  function subcategories(c,i) {
    const j = c.subs.findIndex(item => item.id === activeSub);
    const s = c.subs[j];
    return ui`<section class="sub-picker">
      <div class="sub-toolbar"><h3>Подкатегории</h3>
        <label class="choice-search">${icon('search')}<input id="sub-search" type="search" placeholder="Поиск" aria-label="Поиск подкатегорий" value="${e(subQuery)}"></label>
        <button type="button" class="text-button" data-store-action="add-sub" data-index="${i}">${icon('plus')}Подкатегория</button>
      </div>
      <div class="sub-options">${c.subs.map((item,index) =>
        `<button type="button" data-store-action="select-sub" data-sub="${index}" data-terms="${e([item.id,...Object.values(item.title)].join(' '))}" aria-expanded="${item === s}" aria-controls="sub-panel">${e(title(item) || item.id)}</button>`
      ).join('')}</div>
      <p class="choice-empty" hidden role="status">Ничего не найдено</p>
      <div id="sub-panel"${s ? '' : ' hidden'}>${s ? `<div class="studio-sub" data-sub-id="${e(s.id)}"><div class="studio-sub-body"><div class="studio-grid">${titles(`categories.${i}.subs.${j}.title`)}${input(t('Показывать'),`categories.${i}.subs.${j}.visible`,{type:'checkbox'})}</div><div class="studio-actions section-tools">${sectionIdEditor(s,i,j)}${moves(`categories.${i}.subs`,j,c.subs.length)}${button('delete-sub',t('Удалить подкатегорию'),`data-index="${i}" data-sub="${j}"`)}</div>${subcategoryPhoto(c,s,i,j)}</div></div>` : ''}</div>
    </section>`;
  }
  function filterSubs() {
    const picker = root.querySelector('.sub-picker');
    if (!picker) return;
    const options = [...picker.querySelectorAll('[data-terms]')];
    for (const option of options) option.hidden = !option.dataset.terms.toLocaleLowerCase().includes(subQuery.trim().toLocaleLowerCase());
    picker.querySelector('.choice-empty').hidden = !subQuery || options.some(option => !option.hidden);
  }
  function categories() {
    return itemWorkspace(store().categories, (c,i) => ui`<article class="studio-card studio-card-body" data-category-id="${e(c.id)}"><div class="studio-actions section-tools">${sectionIdEditor(c,i)}${moves('categories',i,store().categories.length)}${button('delete-category',t('Удалить'),`data-index="${i}"`)}</div><div class="studio-grid">${titles(`categories.${i}.title`)}${input(t('Показывать в навигации'),`categories.${i}.visible`,{type:'checkbox'})}${input(t('Иконка в меню'),`categories.${i}.icon`,{options:defaults.categories.map(c=>[c.id,title(c)])})}</div><details class="design-options"><summary>${t("Оформление")}</summary>${categoryDesign(c,i)}</details>${subcategories(c,i)}</article>`);
  }
  function subcategoryPhoto(category, sub, i, j) {
    const products = engine.subcategoryProducts(state.document.catalog.products, category.id, sub.id).filter(p => p.images?.some(engine.safeImage));
    const chosen = products.find(p => p.id === sub.imageProductId);
    const selection = engine.subcategoryImage(state.document.catalog.products, category.id, sub);
    const productName = p => localizedProduct(state.document, p, getLocale()).name;
    return ui`<div data-subcategory-photo="${i}:${j}"><div class="photo-properties"><h4>Фото в каталоге</h4><p class="field-hint">Автоматически — самый дорогой товар с фотографией из этой подкатегории. Можно выбрать другой товар и его снимок.</p><label class="field"><span class="field-label">Товар для фотографии</span><select data-subcategory-product="${i}:${j}" aria-label="${e(t('Товар для фотографии'))}"><button type="button"><selectedcontent></selectedcontent></button><option value=""${!sub.imageProductId?' selected':''}>${e(t('Автоматически'))}</option>${sub.imageProductId && !chosen?`<option value="${e(sub.imageProductId)}" selected>${e(t('Товар больше не входит в подкатегорию — выберите другой'))}</option>`:''}${products.map(p=>`<option value="${e(p.id)}"${p.id===sub.imageProductId?' selected':''}>${e(productName(p))} · ${e(p.price)} ₾</option>`).join('')}</select></label>${chosen?`<div class="studio-photo-choices" role="group" aria-label="${e(t('Фотографии выбранного товара'))}">${chosen.images.map((image,index)=>engine.safeImage(image)?`<button type="button" data-store-action="select-subcategory-photo" data-index="${i}" data-sub="${j}" data-photo="${index}" aria-label="${e(t('Фотография'))} ${index+1}" aria-pressed="${selection?.imageIndex===index}"><img src="${e(image)}" alt="" loading="lazy"></button>`:'').join('')}</div>`:''}${artwork(t('Собственная картинка подкатегории'),`categories.${i}.subs.${j}.image`,sub.image || '')}<p class="field-hint">Своя картинка имеет приоритет над фото товара. Уберите её, чтобы вернуться к выбору товара. Для прозрачного фона загрузите PNG или WebP с прозрачностью.</p></div><div class="studio-subcategory-preview" data-subcategory-preview="${i}:${j}"></div></div>`;
  }
  function campaignPreview(rule) {
    const now = previewAt ? Date.parse(previewAt) : Date.now();
    const products = state.document.catalog.products.filter(p=>engine.matches(p,rule));
    const priced = engine.applyProducts(products,store(),now);
    const status = rule.isTemplate?t('Шаблон'):!rule.enabled?t('Выключена'):rule.startsAt && now<Date.parse(rule.startsAt)?t('Запланирована'):rule.endsAt && now>=Date.parse(rule.endsAt)?t('Завершена'):t('Действует');
    return ui`<div class="studio-row-preview"><h3>Предпросмотр ряда</h3>${previewControls()}<p class="field-hint">Оформление показано независимо от расписания и включения акции.</p><div class="studio-preview-device" data-device="${previewDevice}" data-campaign-design-preview></div></div><div class="studio-preview"><h3>${status} · ${products.length} товаров в составе</h3><p>Расчёт от текущей цены товара. При пересечении действует самая выгодная акция, без сложения процентов. Акционная цена округляется вниз до целого лари: 41,65 → 41 ₾. Минимальная акционная цена — 1 ₾.</p>${dateControl(t('Проверить на дату · время Тбилиси (UTC+4)'),'preview',previewAt)}<div class="table-scroll"><table class="product-table"><thead><tr><th>Товар</th><th>Обычная цена</th><th>По этой акции</th><th>Итог на дату</th></tr></thead><tbody>${priced.slice(0,60).map((p,index)=>`<tr><td>${e(p.name)}</td><td>${e(products[index].price)} ₾</td><td>${e(engine.campaignPrice(products[index].price,rule.percent))} ₾</td><td>${e(p.price)} ₾${p._enkaCampaign && p._enkaCampaign!==rule.id?t(' · другая акция'):''}</td></tr>`).join('')}</tbody></table></div>${products.length>60?t('<p>Первые 60 товаров; акция применяется ко всему составу.</p>'):''}</div>`;
  }
  function campaignDesign(rule,index) {
    const a=engine.campaignAppearance(rule);const p=`campaigns.${index}.appearance`;
    return ui`<h3>Фон ряда на главной</h3><p class="studio-help">Выберите цвет и картинку-узор. Настройки работают с любым оформлением ряда.</p><div class="studio-grid appearance-fields">${input(t('Цвет фона'),p+'.backgroundColor',{type:'color',value:a.backgroundColor})}${input(t('Цвет заголовка ряда'),p+'.textColor',{type:'color',value:a.textColor})}${mediaField(t('Фоновая картинка / узор'),p+'.backgroundImage',a.backgroundImage)}${input(t('Режим фона'),p+'.backgroundFit',{value:a.backgroundFit,options:[['tile',t('Повторять узор')],['cover',t('Заполнить фон')],['contain',t('Вместить фон')]]})}${numberField(t('Непрозрачность фона (0–1)'),p+'.backgroundOpacity',a.backgroundOpacity)}${numberField(t('Размер узора, px (16–1024)'),p+'.patternSize',a.patternSize)}</div>${button('reset-campaign-design',t('Вернуть стандартное оформление'),`data-index="${index}"`)}`;
  }
  function campaignDesignHTML(rule) {
    const previewRule={...rule,enabled:true,isTemplate:false,startsAt:'',endsAt:'',showRow:true};
    const products=engine.applyProducts(state.document.catalog.products,{campaigns:[previewRule]});
    const row=engine.rows(products,{campaigns:[previewRule]})[0];
    return campaignHTML({ ...rule, products: row?.products || [] }, state, previewLocale);
  }
  function campaigns() {
    const list = store().campaigns; let index = list.findIndex(c=>c.id===selected); if(index<0)index=0;
    const rule = list[index]; selected=rule?.id || ''; const p=`campaigns.${index}`;
    return ui`<div class="studio-columns"><nav class="studio-list" aria-label="Список акций">${list.map(c=>button('select-campaign',e(title(c))+(c.isTemplate?t(' · шаблон'):c.enabled?t(' · включена'):t(' · выключена')),`data-id="${e(c.id)}" aria-pressed="${c.id===selected}"`)).join('')}</nav><div>${rule?ui`<article class="studio-card studio-card-body"><div class="studio-actions">${moves('campaigns',index,list.length)}${button('copy-campaign',t('Дублировать'),`data-index="${index}"`)}${button('template-campaign',rule.isTemplate?t('Создать акцию из шаблона'):t('Сохранить как шаблон'),`data-index="${index}"`)}${button('delete-campaign',t('Удалить'),`data-index="${index}"`)}</div><div class="studio-grid">${titles(p+'.title')}</div><h3>${t("Скидка и расписание")}</h3><div class="studio-grid campaign-schedule">${input(t('Включить акцию'),p+'.enabled',{type:'checkbox',hint:rule.isTemplate?t('Сначала создайте акцию из шаблона.'):''})}${input(t('Скидка, %'),p+'.percent',{type:'number'})}${input(t('Начало · Тбилиси (UTC+4)'),p+'.startsAt',{type:'datetime-local',value:rule.startsAt})}${input(t('Окончание · Тбилиси (UTC+4)'),p+'.endsAt',{type:'datetime-local',value:rule.endsAt})}</div><h3>${t("Состав акции")}</h3><div class="studio-grid">${input(t('Целые категории'),p+'.categoryIds',{options:options(store().categories),multi:true})}${input(t('Целые подкатегории'),p+'.subcategoryIds',{options:options(store().categories.flatMap(c=>c.subs)),multi:true})}</div><div class="studio-help">Отметьте нужные разделы галочками. Для отдельных товаров используйте поиск ниже.</div><label class="field"><span class="field-label">Найти товар по названию, ID или артикулу</span><input id="campaign-product-search" type="search" placeholder="Введите название"></label><div id="campaign-product-choices">${productChoices(index,'')}</div><h3>${t("Главная страница")}</h3><div class="studio-grid campaign-row-fields">${input(t('Показать товарный ряд на главной'),p+'.showRow',{type:'checkbox'})}${input(t('Оформление ряда'),p+'.template',{options:[['cards',t('Карточки · горизонтальный ряд')],['compact',t('Компактный · сетка')],['featured',t('Акцентный · цветной фон')]]})}${input(t('Количество товаров в ряду (1–48)'),p+'.limit',{type:'number'})}</div><details class="design-options"><summary>${t("Оформление")}</summary>${campaignDesign(rule,index)}</details></article><div id="campaign-preview">${campaignPreview(rule)}</div>`:t('<div class="studio-card studio-card-body"><h2>Здесь появятся ваши акции</h2><p>Создайте первую акцию и проверьте её состав и цены перед публикацией.</p></div>')}</div></div>`;
  }
  function productChoices(index,filter) {
    const rule=store().campaigns[index];
    const products=state.document.catalog.products.filter(p=>[p.name,p.id,p.sku].join(' ').toLowerCase().includes(filter.toLowerCase()));
    return ui`<div class="studio-selected-products">${rule.productIds.map((id,i)=>`<div class="studio-actions"><span>${e(state.document.catalog.products.find(p=>p.id===id)?.name || id)}</span>${moves(`campaigns.${index}.productIds`,i,rule.productIds.length)}</div>`).join('')}</div><p class="field-hint">Вручную добавлено: ${rule.productIds.length} · Исключено: ${rule.excludeIds.length}. Исключения имеют приоритет над разделами.</p><div class="studio-product-choices">${products.map(p=>`<div><span>${e(p.name)} <small>${e(p.id)}</small></span>${['productIds','excludeIds'].map(key=>`<label><input type="checkbox" data-campaign-product="${index}" data-key="${key}" value="${e(p.id)}"${rule[key].includes(p.id)?' checked':''}>${key==='productIds'?t('Добавить'):t('Исключить')}</label>`).join('')}</div>`).join('')}</div>`;
  }
  function mediaField(label,path,value=valueAt(path)) {
    return ui`<div class="studio-media-field">${input(label,path,{value,hint:t('HTTPS-ссылка или путь /img/…; JPG, PNG и WebP можно загрузить с компьютера.')})}<div class="studio-actions"><label class="button secondary studio-upload">Загрузить изображение<input type="file" accept="image/jpeg,image/png,image/webp" data-store-upload="${e(path)}"></label>${button('clear-media',t('Убрать изображение'),`data-path="${e(path)}"`)}</div></div>`;
  }
  const numberField=(label,path,value)=>input(label,path,{type:'number',value});
  function previewControls() {
    return ui`<div class="studio-actions studio-preview-controls">${previewFlags(previewLocale,'data-visual-locale')}<label class="field"><span class="field-label">Размер превью</span><select data-visual-device><option value="desktop"${previewDevice==='desktop'?' selected':''}>Компьютер</option><option value="mobile"${previewDevice==='mobile'?' selected':''}>Телефон</option></select></label></div>`;
  }
  function artwork(label,path,value) {
    return ui`<div class="studio-media-field artwork">
      ${input(label,path,{value})}
      <label class="button secondary studio-upload">${icon('upload')}Загрузить<input type="file" accept="image/jpeg,image/png,image/webp" data-store-upload="${path}" aria-label="${e(label)}"></label>
      <button class="icon-button" data-store-action="clear-media" data-path="${path}" title="Убрать изображение" aria-label="Убрать изображение">${icon('trash')}</button>
    </div>`;
  }
  function categoryDesign(c,i) {
    const a = engine.categoryAppearance(c);
    const p = 'categories.' + i + '.appearance.';
    const control = (key,label,type) => input(t(label),p + key,{type,value:a[key]});
    return ui`<div class="category-design">
      <div class="design-groups">
        <section><h3>Название</h3>
          <div class="design-line">${control('showTitle','Показывать название','checkbox')}${control('textColor','Цвет текста','color')}</div>
        </section>
        <section><h3>Фон карточки</h3>
          ${artwork(t('Фоновая картинка / узор'),p+'backgroundImage',a.backgroundImage)}
          <div class="design-line">${control('backgroundColor','Цвет фона','color')}
            ${input(t('Режим фона'),p+'backgroundFit',{value:a.backgroundFit,options:[['tile',t('Повторять узор')],['cover',t('Заполнить фон')],['contain',t('Вместить фон')]]})}
            ${control('backgroundOpacity','Непрозрачность (0–1)','number')}</div>
        </section>
        <section><h3>Иллюстрация</h3>
          <div class="design-line">${control('showIllustration','Показывать иллюстрацию','checkbox')}
          ${control('useDefaultImage','Использовать стандартную, если своей нет','checkbox')}</div>
          ${artwork(t('Иллюстрация категории'),p+'image',a.image)}
          <div class="design-line">${control('imageSize','Размер, px','number')}${control('imageX','По горизонтали, %','number')}${control('imageY','По вертикали, %','number')}</div>
        </section>
        ${button('reset-category-design',t('Вернуть стандартное оформление'),'data-index="'+i+'"')}
      </div>
      <aside class="design-sample"><h3>Предпросмотр</h3>${previewControls()}
        <div class="studio-preview-device" data-device="${previewDevice}" data-visual-preview="category" data-index="${i}"></div>
      </aside>
    </div>`;
  }
  function bannerUpload(hero, index, key) {
    const desktop = key === 'image';
    const label = t(desktop ? 'Компьютер' : 'Телефон');
    const dimensions = desktop ? '1530 × 300 px' : '980 × 400 px';
    const path = `heroes.${index}.${key}`;
    const source = hero[key] || '';
    const image = engine.safeImage(source);
    const base = state.session?.storefrontBase;
    const url = source?.startsWith('/img/') && base?.startsWith('https://') ? base + source : source;
    const srcset = image && globalThis.EnkaCardImages.srcset(source, hero[key + 'Width'], 'banner');
    return `<section class="banner-upload studio-media-field">
      <header><strong>${icon(desktop ? 'monitor' : 'smartphone')}${label}</strong><span>${dimensions}</span></header>
      <div class="banner-sample" data-device="${desktop ? 'desktop' : 'mobile'}" data-banner-index="${index}">
        ${image ? `<img src="${e(url)}"${srcset ? ` srcset="${e(srcset)}" sizes="${desktop ? 480 : 245}px"` : ''} alt="${e(title(hero))}">` : icon('image')}
      </div>
      <div class="studio-actions">
        <label class="button secondary studio-upload">${icon('upload')}${t(image ? 'Заменить' : 'Загрузить')}
          <input type="file" accept="image/jpeg,image/png,image/webp" data-store-upload="${path}" aria-label="${label} · ${t('Загрузить изображение')}">
        </label>
        ${image ? `<button type="button" class="icon-button" data-store-action="clear-media" data-path="${path}" aria-label="${t('Убрать изображение')} · ${label}" title="${t('Убрать изображение')}">${icon('trash')}</button>` : ''}
        ${studioMedia.canPrepare(source, hero[key+'Width']) ? button('prepare-media',t('Подготовить миниатюры'),`data-path="${path}"`) : ''}
      </div>
    </section>`;
  }
  function heroes() {
    return itemWorkspace(store().heroes, (h,i) => {
      const p = 'heroes.' + i;
      return `<article class="studio-card studio-card-body banner-editor">
        <div class="studio-actions"><h2>${e(title(h))}</h2>${moves('heroes',i,store().heroes.length)}
          ${button('delete-hero',t('Удалить'),`data-index="${i}"`)}
        </div>
        <div class="banner-media">${bannerUpload(h,i,'image')}${bannerUpload(h,i,'mobileImage')}</div>
        <div class="banner-links">
          ${input(t('Ссылка при нажатии'),p+'.link')}
          ${input(t('Показывать баннер'),p+'.enabled',{type:'checkbox'})}
        </div>
        <details class="design-options banner-labels"><summary>${t('Описание изображения')}</summary>
          <div class="studio-grid">${['ka','ru','en'].map(l=>input(t('Описание изображения · ')+l.toUpperCase(),p+'.title.'+l)).join('')}</div>
        </details>
      </article>`;
    });
  }
  function setValue(path,value) {
    const parts=path.split('.');const key=parts.pop();
    if(parts[0]==='categories' && parts[2]==='appearance' && !store().categories[parts[1]].appearance)store().categories[parts[1]].appearance=engine.categoryAppearance(store().categories[parts[1]]);
    if(parts[0]==='campaigns' && parts[2]==='appearance' && !store().campaigns[parts[1]].appearance)store().campaigns[parts[1]].appearance=engine.campaignAppearance(store().campaigns[parts[1]]);
    const parent = valueAt(parts.join('.'));
    if (bannerWidthPath(path) && parent[key] !== value) delete parent[key + 'Width'];
    parent[key]=value;
  }
  function refreshVisuals() {
    for (const sample of root.querySelectorAll('[data-banner-index]')) {
      const hero = store().heroes[Number(sample.dataset.bannerIndex)];
      sample.style.backgroundColor = hero.backgroundColor || '#eaf1ff';
      const image = sample.querySelector('img');
      if (image) {
        image.style.objectFit = hero.fit === 'contain' ? 'contain' : 'cover';
        image.style.objectPosition = (hero.positionX ?? 50) + '% ' + (hero.positionY ?? 50) + '%';
      }
    }
    root.querySelectorAll('[data-subcategory-preview]').forEach(target => {
      const [i,j] = target.dataset.subcategoryPreview.split(':').map(Number);
      const category = store().categories[i]; const sub = category.subs[j];
      const selection = engine.subcategoryImage(state.document.catalog.products, category.id, sub);
      const product = state.document.catalog.products.find(p => p.id === selection?.productId);
      target.innerHTML = visuals.subcategory(category.id, { id: sub.id, name: title(sub) }, selection) + '<small>' + e(product ? localizedProduct(state.document, product, getLocale()).name : selection?.image ? t('Собственная картинка подкатегории') : t('В подкатегории пока нет товаров с фотографией.')) + '</small>';
      visuals.apply(target, state.session?.storefrontBase?.startsWith('https://') ? state.session.storefrontBase : '');
    });
    const campaign=root.querySelector('[data-campaign-design-preview]');
    if(campaign){const rule=store().campaigns.find(c=>c.id===selected);if(rule){campaign.dataset.device=previewDevice;showHome(campaign,campaignDesignHTML(rule),previewLocale,previewDevice,state);}}

    root.querySelectorAll('[data-visual-locale]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.visualLocale===previewLocale)));
    root.querySelectorAll('[data-visual-device]').forEach(el=>el.value=previewDevice);
    root.querySelectorAll('[data-visual-preview]').forEach(target=>{
      const i=Number(target.dataset.index);
      target.dataset.device=previewDevice;
      const c = store().categories[i];
      target.innerHTML = visuals.category(c, previewLocale, state.storeIcons?.[c.icon]?.icon || '');
      visuals.apply(target,state.session?.storefrontBase?.startsWith('https://')?state.session.storefrontBase:'');
    });
  }

  function texts() {
    const all=Object.entries(store().strings).map(([source,values],index)=>({source,values,index})).filter(({source})=>!isRetiredDeliveryText(source));
    const filtered=all.filter(({source,values})=>(!onlyMissing || !values.ru?.trim() || !values.en?.trim()) && [source,...Object.values(values)].join(' ').toLowerCase().includes(query.toLowerCase()));
    const pages=Math.max(1,Math.ceil(filtered.length/20)); textPage=Math.min(textPage,pages-1);
    return ui`<p class="studio-help">Кнопки, меню, подписи, сообщения, заголовки и тексты информационных страниц. Грузинский оригинал служит ключом; поле KA позволяет менять его на сайте. Пустое поле возвращает исходный текст / встроенный перевод. Один и тот же текст меняется во всех местах сайта. Переводы товаров остаются в карточках товаров.</p><div class="studio-actions"><label class="field studio-grow"><span class="field-label">Поиск по оригиналу и переводам</span><input id="site-text-search" type="search" value="${e(query)}" placeholder="Текст или перевод…"></label><label class="field"><span class="field-label">Только без RU / EN</span><input id="site-text-missing" type="checkbox"${onlyMissing?' checked':''}></label>${button('add-text',t('+ Добавить текст'))}</div><p>${filtered.length} из ${all.length} текстов · Страница ${textPage+1} / ${pages}</p><div class="studio-stack">${filtered.slice(textPage*20,textPage*20+20).map(({source,values,index})=>`<article class="studio-card studio-card-body"><p class="studio-source" lang="ka">${e(source)}</p><div class="studio-grid">${['ka','ru','en'].map(locale=>`<div class="field"><div class="translatable-label"><span class="field-label">${locale.toUpperCase()}${locale==='ka'?t(' · замена оригинала'):''}</span>${locale==='ka'?'':autoButton()}</div><textarea aria-label="${locale.toUpperCase()}" rows="${source.length>200?'5':'2'}" lang="${locale}" data-site-string="${index}" data-locale="${locale}">${e(values[locale] || '')}</textarea></div>`).join('')}</div></article>`).join('')}</div><div class="studio-actions">${button('text-prev',icon('chevron-left') + t('← Назад').replace('←','').trim(),textPage===0?'disabled':'')}${button('text-next',t('Далее →').replace('→','').trim() + icon('chevron-right'),textPage>=pages-1?'disabled':'')}</div><dialog id="add-text-dialog" class="message-dialog"><h2>Добавить текст сайта</h2><p>Вставьте точный грузинский текст с сайта, чтобы связать его с переводом.</p><label class="field"><span class="field-label">Исходный текст</span><textarea id="new-site-source" rows="4"></textarea></label><div class="studio-actions">${button('cancel-text',t('Отмена'))}${button('confirm-text',t('Добавить'))}</div></dialog>`;
  }
  function settings() {
    const groups = [
      ['Магазин', ['name','legal_name','registration','address']],
      ['Связь', ['phone','phone_link','email','hours']],
      ['Социальные сети', ['whatsapp','facebook']]
    ];
    return ui`<p class="studio-help">Контакты используются в шапке, подвале и информационных страницах магазина.</p>
      <div class="studio-card">${groups.map(([label, keys]) => `<section class="company-group"><h3>${t(label)}</h3><div class="studio-grid">${keys.map(key => input(companyNames[key], 'company.' + key)).join('')}</div></section>`).join('')}</div>`;
  }
  function render() {
    const designOpen = root.querySelector('.design-options')?.open;
    root.hidden = !Object.hasOwn(names, state.view);
    if (root.hidden) { root.querySelectorAll('.preview-stage').forEach(stage => stage.remove()); return; }
    const actions = {
      categories: ['add-category', '+ Добавить категорию'],
      campaigns: ['add-campaign', '+ Новая акция'],
      banners: ['add-hero', '+ Добавить баннер']
    };
    const action = actions[state.view];
    const heading = `<div class="page-heading"><h1>${t(names[state.view])}</h1>${action ? `<button class="button primary" data-store-action="${action[0]}">${icon('plus')}${e(t(action[1]).replace(/^\+\s*/, ''))}</button>` : ''}</div>`;
    if (state.view === 'merchandising' || state.view === 'banners') {
      const editing = state.view === 'merchandising';
      root.innerHTML = heading + (editing ? '<div id="home-editor"></div>' :
        '<div class="home-toolbar">' + homeEditor.modes('banners') + '</div>' + heroes());
      if (editing) homeEditor.render();
    } else {
      root.innerHTML = heading + ({ categories, campaigns, 'site-texts': texts, settings })[state.view]();
    }
    filterSubs();
    if (designOpen && root.querySelector('.design-options')) root.querySelector('.design-options').open = true;
    const currentButton = root.querySelector('.studio-list [aria-pressed=true]');
    if (currentButton) {
      const list = currentButton.parentElement;
      list.scrollLeft = currentButton.offsetLeft - list.offsetLeft - 6;
      list.scrollTop = currentButton.offsetTop - list.offsetTop - 6;
    }
    refreshVisuals();
  }
  function refreshPreview() { const rule=store().campaigns.find(c=>c.id===selected); const target=root.querySelector('#campaign-preview'); if(rule&&target){target.innerHTML=campaignPreview(rule);refreshVisuals();} }
  function refreshChoices(index, focused) {
    const box=root.querySelector('#campaign-product-choices');
    const scroll=box.querySelector('.studio-product-choices')?.scrollTop || 0;
    box.innerHTML=productChoices(index,root.querySelector('#campaign-product-search').value);
    box.querySelector('.studio-product-choices').scrollTop=scroll;
    box.querySelector(`[data-key="${focused.dataset.key}"][value="${focused.value}"]`)?.focus({preventScroll:true});
  }
  root.addEventListener('input',event=>{
    const target=event.target; if(state.busy)return;
    if (target.hasAttribute('data-section-id')) {
      target.closest('.studio-id-editor').querySelector('button').disabled = target.value.trim() === target.defaultValue;
      return;
    }
    if (target.id === 'sub-search') { subQuery = target.value; filterSubs(); return; }
    if(target.id==='site-text-search') {const position=target.selectionStart;query=target.value;textPage=0;render();const field=root.querySelector('#site-text-search');field.focus();field.setSelectionRange(position,position);return;}
    if(target.id==='campaign-product-search') {const i=store().campaigns.findIndex(c=>c.id===selected);root.querySelector('#campaign-product-choices').innerHTML=productChoices(i,target.value);return;}
    if(target.dataset.siteString!==undefined) {const source=Object.keys(store().strings)[Number(target.dataset.siteString)];store().strings[source][target.dataset.locale]=target.value;markDirty();return;}
    if(target.dataset.storePath && !['checkbox','datetime-local'].includes(target.type) && target.tagName!=='SELECT') {
      const path = target.dataset.storePath;
      setValue(path,target.type==='number'?Number(target.value):target.value);
      if (path.includes('.title.')) refreshItem();
      if (path.includes('.subs.') && path.includes('.title.')) {
        const item = valueAt(path.split('.title.')[0]);
        const option = root.querySelector('.sub-options [aria-expanded=true]');
        option.textContent = title(item) || item.id;
        option.dataset.terms = [item.id,...Object.values(item.title)].join(' ');
      }
      markDirty();if(state.view==='campaigns')refreshPreview();else refreshVisuals();
    }
  });
  root.addEventListener('change',async event=>{
    const target=event.target;if(state.busy)return;
    if(target.dataset.subcategoryProduct !== undefined) {
      const [i,j] = target.dataset.subcategoryProduct.split(':').map(Number);
      const category = store().categories[i]; const sub = category.subs[j];
      if (target.value) sub.imageProductId = target.value; else delete sub.imageProductId;
      delete sub.imageIndex;
      markDirty();
      target.closest('[data-subcategory-photo]').outerHTML = subcategoryPhoto(category, sub, i, j);
      refreshVisuals();
      root.querySelector('[data-subcategory-product="' + i + ':' + j + '"]').focus();
      return;
    }
    if(target.matches('[data-visual-device]')){previewDevice=target.value;refreshVisuals();return;}
    if(target.dataset.storeUpload){const file=target.files[0];target.value='';if(!file)return;const path=target.dataset.storeUpload;
      try {
        const widthPath = bannerWidthPath(path);
        const result = widthPath ? await studioMedia.uploadResponsive(file, 'banner') : { url: await studioMedia.upload(file) };
        if (!result?.url) return;
        setValue(path, result.url);
        if (widthPath && result.width) setValue(widthPath, result.width);
        markDirty();render();toast(t('Изображение добавлено в черновик.'));
      } catch(error){toast(error.message,true);}return;}

    if(target.id==='site-text-missing'){onlyMissing=target.checked;textPage=0;render();return;}
    if(target.dataset.storeChoice){const parts=target.dataset.storeChoice.split('.');const key=parts.pop();const parent=valueAt(parts.join('.'));parent[key]=target.checked?[...new Set([...parent[key],target.value])]:parent[key].filter(id=>id!==target.value);markDirty();refreshPreview();return;}
    if(target.dataset.campaignProduct!==undefined){const index=Number(target.dataset.campaignProduct);const rule=store().campaigns[index];rule[target.dataset.key]=target.checked?[...new Set([...rule[target.dataset.key],target.value])]:rule[target.dataset.key].filter(id=>id!==target.value);markDirty();refreshPreview();refreshChoices(index,target);return;}
    if(target.dataset.storePath){const parts=target.dataset.storePath.split('.');const key=parts.pop();setValue(target.dataset.storePath,target.type==='checkbox'?target.checked:target.type==='datetime-local'?(target.value?target.value+':00+04:00':''):target.multiple?[...target.selectedOptions].map(o=>o.value):target.type==='number'?Number(target.value):target.value);markDirty();if(key==='visible'||key==='enabled')refreshItem();if(key==='template')render();else if(state.view==='campaigns')refreshPreview();else refreshVisuals();}
  });
  root.addEventListener('keydown',event=>{if(event.key==='Enter' && event.target.matches('[data-section-id]')){event.preventDefault();event.target.closest('.studio-id-editor').querySelector('button').click();}});
  root.addEventListener('click',async event=>{
    if(event.target.closest('[data-visual-preview] a, [data-subcategory-preview] a')){event.preventDefault();return;}
    if(state.busy)return;
    const language = event.target.closest('[data-visual-locale]');
    if (language) {
      previewLocale = language.dataset.visualLocale;
      refreshVisuals();
      return;
    }
    const dateButton=event.target.closest('[data-studio-date]');
    if(dateButton){
      datePicker.open(dateButton,value=>{
        const key=dateButton.dataset.studioDate;
        if(key==='preview'){previewAt=value;refreshPreview();return;}
        const parts=key.split('.');const field=parts.pop();valueAt(parts.join('.'))[field]=value;
        dateButton.closest('.field').outerHTML=dateControl(dateButton.dataset.dateLabel,key,value);
        markDirty();refreshPreview();
      });return;
    }
    const b=event.target.closest('[data-store-action]');if(!b)return;
    const action=b.dataset.storeAction;const i=Number(b.dataset.index);const s=store();
    if(action==='rename-section') {
      const field=b.closest('.studio-id-editor').querySelector('[data-section-id]');
      const item=b.dataset.kind==='category'?s.categories[i]:s.categories[i].subs[Number(b.dataset.sub)];
      const candidate=clone(state.document);
      try {
        if(!engine.renameSection(candidate.store,candidate.catalog.products,b.dataset.kind,item.id,field.value))return;
        const renamed=b.dataset.kind==='category'?candidate.store.categories[i]:candidate.store.categories[i].subs[Number(b.dataset.sub)];
        const blogKey = b.dataset.kind === 'category' ? 'categoryIds' : 'subcategoryIds';
        for (const article of candidate.blog || []) article.placements[blogKey] = article.placements[blogKey].map(id => id === item.id ? renamed.id : id);
        if(!await confirmMessage(t('Изменить ID раздела?'),item.id+' → '+renamed.id+'\n\n'+t('Назначения товаров и настройки акций обновятся автоматически. Старые ссылки продолжат работать после публикации.'),t('Изменить ID')))return;
        if(b.dataset.kind==='category'){
          activeItem.categories = renamed.id;
          if(state.category===item.id)state.category=renamed.id;
        }
        if (b.dataset.kind === 'sub') activeSub = renamed.id;
        state.document=candidate;markDirty();renderApp();toast(t('ID изменён в черновике. Сохраните и опубликуйте изменения.'));
      } catch(error){toast(t(error.message),true);field.focus();}
      return;
    }
    if(action==='select-subcategory-photo') {
      const sub = s.categories[i].subs[Number(b.dataset.sub)];
      sub.imageIndex = Number(b.dataset.photo);
      markDirty(); refreshVisuals();
      b.closest('.studio-photo-choices').querySelectorAll('button').forEach(photo => photo.setAttribute('aria-pressed', String(photo === b)));
      return;
    }
    if(action==='reset-campaign-design'){delete s.campaigns[i].appearance;markDirty();render();return;}
    if(action==='clear-media'){setValue(b.dataset.path,'');markDirty();render();return;}
    if (action === 'prepare-media') {
      const path = b.dataset.path;
      const widthPath = bannerWidthPath(path);
      const source = valueAt(path);
      if (!widthPath || !studioMedia.canPrepare(source, valueAt(widthPath))) return;
      try {
        setValue(widthPath, await studioMedia.prepare(source, 'banner'));
        markDirty();
        b.closest('.studio-media-field').querySelector('[data-store-upload]').focus();
        b.hidden = true;
        toast(t('Миниатюры готовы. Сохраните черновик.'));
      } catch { /* The upload status already shows the error. */ }
      return;
    }
    if(action==='reset-category-design'){delete s.categories[i].appearance;markDirty();render();return;}
    if (action === 'select-sub') {
      const category = s.categories.find(item => item.id === activeItem.categories);
      const sub = category.subs[Number(b.dataset.sub)];
      activeSub = activeSub === sub.id ? '' : sub.id;
      root.querySelector('.sub-picker').outerHTML = subcategories(category,s.categories.indexOf(category));
      filterSubs();
      refreshVisuals();
      root.querySelector('.sub-options [data-sub="' + b.dataset.sub + '"]')?.focus({preventScroll:true});
      return;
    }
    if(action==='select-item') {
      activeSub = subQuery = '';
      activeItem[state.view] = (state.view === 'categories' ? s.categories : s.heroes)[i].id;
      render();
      root.querySelector('.studio-list [aria-pressed=true]')?.focus({preventScroll:true});
      return;
    }
    if(action==='select-campaign'){selected=b.dataset.id;previewAt='';render();return;}
    if(action==='text-prev'||action==='text-next'){textPage+=action==='text-prev'?-1:1;render();return;}
    if(action==='add-text'){root.querySelector('#add-text-dialog').showModal();return;}
    if(action==='cancel-text'){root.querySelector('#add-text-dialog').close();return;}
    if(action==='confirm-text'){const source=root.querySelector('#new-site-source').value.trim();if(!source || source.length>30000 || ['__proto__','constructor','prototype'].includes(source)){toast(t('Введите исходный текст (до 30 000 символов).'),true);return;}if(!Object.hasOwn(s.strings,source))Object.defineProperty(s.strings,source,{value:{},enumerable:true,writable:true,configurable:true});query=source;textPage=0;onlyMissing=false;root.querySelector('#add-text-dialog').close();}
    if(action==='move'){const items=valueAt(b.dataset.path);const next=i+Number(b.dataset.step);if(next<0 || next>=items.length)return;[items[i],items[next]]=[items[next],items[i]];}
    if(action==='add-category')s.categories.push({id:id('category'),title:{ka:'ახალი კატეგორია',ru:'Новая категория',en:'New category'},icon:'gadget',visible:true,subs:[]});
    if(action==='add-sub')s.categories[i].subs.push({id:id('sub'),title:{ka:'ახალი ქვეკატეგორია',ru:'Новая подкатегория',en:'New subcategory'},visible:true});
    if(action==='delete-category'||action==='delete-sub'){
      const c=s.categories[i];const sub=action==='delete-sub'?c.subs[Number(b.dataset.sub)]:null;const ids=sub?[sub.id]:[c.id,...c.subs.map(s=>s.id)];
      if(state.document.catalog.products.some(p=>[...p.categories,...p.subcategories].some(id=>ids.includes(id))) || s.campaigns.some(c=>[...c.categoryIds,...c.subcategoryIds].some(id=>ids.includes(id)))) {toast(t('Раздел используется товарами или акциями. Перенесите их в другой раздел либо скройте этот раздел.'),true);return;}
      if(!await confirmMessage(t('Удалить раздел?'),title(sub || c)+t(' будет удалён из черновика.'),t('Удалить')))return;
      if(sub)c.subs.splice(Number(b.dataset.sub),1);else { s.categories.splice(i,1); engine.detachHomeSource(s, 'category', c.id); }
      for (const article of state.document.blog || []) {
        if (!sub) article.placements.categoryIds = article.placements.categoryIds.filter(id => id !== c.id);
        const removed = sub ? [sub.id] : c.subs.map(item => item.id);
        article.placements.subcategoryIds = article.placements.subcategoryIds.filter(id => !removed.includes(id));
      }
    }
    if(action==='add-campaign'){const rule={id:id('sale'),title:{ka:'ახალი შეთავაზება',ru:'Новая акция',en:'New offer'},enabled:false,percent:10,startsAt:'',endsAt:'',categoryIds:s.categories.length?[s.categories[0].id]:[],subcategoryIds:[],productIds:[],excludeIds:[],showRow:true,template:'cards',limit:8};s.campaigns.push(rule);selected=rule.id;}
    if(action==='copy-campaign'||action==='template-campaign'){const copy=clone(s.campaigns[i]);copy.id=id('sale');copy.enabled=false;copy.isTemplate=action==='template-campaign'?!copy.isTemplate:false;copy.title.ru+=(copy.isTemplate?' · шаблон':' · копия');s.campaigns.push(copy);selected=copy.id;}
    if(action==='add-hero')s.heroes.push({id:id('hero'),type:'image',image:'',link:'',title:{ka:'ახალი შეთავაზება',ru:'Новое предложение',en:'New offer'},enabled:true});
    if(action==='delete-campaign'||action==='delete-hero'){
      if(!await confirmMessage(t('Удалить из черновика?'),t('Изменение появится на сайте после публикации.'),t('Удалить')))return;
      const campaign = action === 'delete-campaign';
      const [removed] = s[campaign ? 'campaigns' : 'heroes'].splice(i, 1);
      engine.detachHomeSource(s, campaign ? 'campaign' : 'banner', removed.id);
    }
    if (action === 'add-sub') { activeSub = s.categories[i].subs.at(-1).id; subQuery = ''; }
    if (['add-category','delete-category','delete-sub'].includes(action)) activeSub = subQuery = '';
    if (action === 'add-category') activeItem.categories = s.categories.at(-1).id;
    if (action === 'add-hero') activeItem.banners = s.heroes.at(-1).id;
    markDirty(); renderApp();
    if (action === 'add-sub') {
      const section = [...root.querySelectorAll('[data-sub-id]')].at(-1);
      section.querySelector('input')?.focus();
    } else if (['add-category', 'add-hero', 'add-campaign'].includes(action)) {
      root.querySelector('.studio-card [data-store-upload], .studio-card [data-store-path]')?.focus();
    }
    if (action === 'delete-sub') root.querySelector('[data-store-action=add-sub]')?.focus();
  });
  return {render,names};
}
