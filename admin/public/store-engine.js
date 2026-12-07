// Shared by Studio, the public API and the storefront. Campaign prices round down to whole GEL.
(() => {
  const plain = value => value && typeof value === 'object' && !Array.isArray(value);
  const idOK = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,149}$/.test(value) && !['__proto__', 'constructor', 'prototype'].includes(value);
  const titleOK = value => plain(value) && typeof value.ka === 'string' && value.ka.trim() && Object.entries(value).every(([key, text]) => ['ka', 'ru', 'en'].includes(key) && typeof text === 'string' && text.length <= 30000);
  const text = (value, locale = 'ka') => value?.[locale]?.trim() || value?.ka || '';
  const shopName = value => value === 'ENKA Electronics' ? 'ENKA Shop' : value;
  const safeLink = value => {
    if (typeof value !== 'string' || value.length > 2000 || /[\s\\\u0000-\u001f<>"']/.test(value)) return false;
    if (/^\/(?!\/)/.test(value)) return true;
    try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password; } catch { return false; }
  };
  const safeImage = value => safeLink(value) && !/youtu\.?be/i.test(value);
  // Retire the old layouts on import/open without turning product photos into artwork.
  function migrateBanners(store) {
    if (!plain(store) || !Array.isArray(store.heroes)) return false;
    let changed=false;
    store.heroes=store.heroes.filter(hero=>{
      const retired=plain(hero) && (hero.type==='product' || (hero.type===undefined && Object.hasOwn(hero,'productId')));
      if(retired)changed=true;
      return !retired;
    });
    for(const hero of store.heroes)if(plain(hero))for(const key of ['productId','buttonLabel','buttonColor','textColor'])if(Object.hasOwn(hero,key)){delete hero[key];changed=true;}
    return changed;
  }
  const banners = store => (store?.heroes || []).filter(h=>plain(h) && h.enabled && (h.type==='image' || (h.type===undefined && !Object.hasOwn(h,'productId'))) && safeImage(h.image) && safeLink(h.link));
  const bannerOffers = (block, offers) => block.sourceId ? offers.filter(offer => offer.id === block.sourceId) : offers;
  function priorityBanner(blocks, offers) {
    for (const block of blocks) {
      // The category strip is short enough to share the first screen with a banner.
      if (!block.enabled || block.type === 'categories') continue;
      if (block.type !== 'banner') break;
      if (bannerOffers(block, offers).length) return block.id;
    }
  }
  const homeTypes = ['banner', 'categories', 'campaign', 'blog', 'products', 'category', 'recommendations'];
  const homeSingletons = ['categories', 'blog', 'recommendations'];
  const homeLimit = 80;
  const defaultHome = () => [
    { id: 'home-banners', type: 'banner', enabled: true, sourceId: '' },
    { id: 'home-categories', type: 'categories', enabled: true },
    { id: 'home-campaigns', type: 'campaign', enabled: true, sourceId: '' },
    { id: 'home-blog', type: 'blog', enabled: true },
    { id: 'home-recommendations', type: 'recommendations', enabled: true }
  ];
  const homeLayout = store => store?.home ?? defaultHome();
  function detachHomeSource(store, type, id) {
    for (const block of store.home || []) {
      if (block.type !== type || block.sourceId !== id) continue;
      block.enabled = false;
      block.sourceId = '';
    }
  }
  function homeProducts(block, products, store, locale = 'ka') {
    const category = store?.categories?.find(item => item.id === block.sourceId);
    let list = [];
    if (block.type === 'products') {
      const byId = new Map(products.map(product => [product.id, product]));
      list = block.productIds.map(id => byId.get(id));
    } else if (category) list = products.filter(product => product.categories?.includes(category.id));
    return { title: text(block.title, locale) || text(category?.title, locale), products: list.filter(rowAvailable).slice(0, block.limit) };
  }
  function validateHome(store, productIds, cats, campaignIds, heroIds) {
    if (!Object.hasOwn(store, 'home')) return [];
    if (!Array.isArray(store.home) || store.home.length > homeLimit) return ['Главная: проверьте список блоков (до 80).'];
    const errors = [];
    const ids = new Set();
    const singletons = new Set();
    for (const block of store.home) {
      if (!plain(block) || !idOK(block.id) || ids.has(block.id) || !homeTypes.includes(block.type) || typeof block.enabled !== 'boolean') {
        errors.push('Главная: проверьте тип, видимость и уникальность ID блока.');
        continue;
      }
      ids.add(block.id);
      if (homeSingletons.includes(block.type)) {
        if (singletons.has(block.type)) errors.push('Главная: плитки категорий, блог и персональная лента доступны по одному разу.');
        singletons.add(block.type);
      }
      const sources = { banner: heroIds, campaign: campaignIds, category: cats }[block.type];
      const defaultSource = block.sourceId === '' && (block.type !== 'category' || !block.enabled);
      if (sources && !defaultSource && !sources.has(block.sourceId)) {
        errors.push('Главная: проверьте источник содержимого блока.');
      }
      if (block.type === 'products' || block.type === 'category') {
        const title = block.title;
        if (!plain(title) || Object.entries(title).some(([key, value]) => !['ka', 'ru', 'en'].includes(key) || typeof value !== 'string' || value.length > 200) ||
            block.enabled && block.type === 'products' && !title.ka?.trim() ||
            !Number.isInteger(block.limit) || block.limit < 1 || block.limit > 48) {
          errors.push('Главная: проверьте заголовок и лимит товаров (1–48).');
        }
      }
      if (block.type === 'products' && (!Array.isArray(block.productIds) || block.productIds.length > 100 || new Set(block.productIds).size !== block.productIds.length || block.productIds.some(id => !productIds.has(id)))) {
        errors.push('Главная: проверьте товары подборки (до 100 уникальных товаров).');
      }
    }
    return [...new Set(errors)];
  }
  const colorOK = value => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
  const artworkIds=['smarthome','kitchen','homecare','selfcare','building','gadget'];
  const categoryAppearance = category => ({ backgroundColor:'#e5edff', textColor:'#15356b', backgroundImage: artworkIds.includes(category.artworkId || category.id) ? `/img/categories/patterns/${category.artworkId || category.id}.svg` : '', backgroundFit:'tile', backgroundOpacity:0.65, image:'', useDefaultImage:true, showIllustration:true, imageSize:100, imageX:100, imageY:100, showTitle:true, ...category.appearance });
  const campaignAppearance = rule => ({backgroundColor:rule.template==='featured'?'#eff6ff':'#ffffff',textColor:'#0f172a',backgroundImage:'',backgroundFit:'tile',backgroundOpacity:0.25,patternSize:128,...rule.appearance});
  const subcategoryProducts = (products, categoryId, subId) => (products || []).filter(p => p.categories?.includes(categoryId) && p.subcategories?.includes(subId));
  function subcategoryImage(products, categoryId, sub) {
    if (safeImage(sub.image)) return { image: sub.image };
    const candidates = subcategoryProducts(products, categoryId, sub.id);
    const photo = product => {
      const images = product?.images || [];
      const index = product?.id === sub.imageProductId && safeImage(images[sub.imageIndex]) ? sub.imageIndex : images.findIndex(safeImage);
      return index >= 0 ? { productId: product.id, image: images[index], imageIndex: index } : null;
    };
    const chosen = photo(candidates.find(p => p.id === sub.imageProductId));
    if (chosen) return chosen;
    // Base catalog prices keep automatic artwork stable while promotions start/end.
    const price = p => Number(String(p._enkaBase?.price ?? p.price ?? '').replace(/₾|\s/g, '').replace(',', '.')) || 0;
    const sorted = [...candidates].sort((a, b) => price(b) - price(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const product of sorted) { const selection = photo(product); if (selection) return selection; }
    return null;
  }
  const sectionKey=value=>String(value ?? '').trim().toLowerCase();
  const sectionItems=(store,kind)=>{const categories=Array.isArray(store?.categories)?store.categories:[];return kind==='category'?categories:categories.flatMap(c=>Array.isArray(c?.subs)?c.subs:[]);};
  function resolveSection(store, category, sub) {
    const find=(items,key)=>items.find(item=>sectionKey(item.id)===sectionKey(key) || item.aliases?.some(alias=>sectionKey(alias)===sectionKey(key)));
    const parent=find(sectionItems(store,'category'),category);
    const child=find(parent?parent.subs:sectionItems(store,'sub'),sub);
    return {category:parent?.id || category,sub:child?.id || sub};
  }
  function renameSection(store, products, kind, oldId, value) {
    if(!['category','sub'].includes(kind))throw Error('Раздел не найден.');
    const items=sectionItems(store,kind);const item=items.find(item=>item.id===oldId);
    if(!item)throw Error('Раздел не найден.');
    const next=typeof value==='string'?sectionKey(value):'';
    if(!idOK(next))throw Error('ID: используйте латинские буквы, цифры, дефис или подчёркивание, до 150 символов.');
    if(['all','category','sub','cat','result','q','search','min','max','sort','page','order','fbclid','gclid','msclkid'].includes(next) || next.startsWith('utm_'))throw Error('Этот ID зарезервирован для адресов сайта. Выберите другой.');
    if(items.some(other=>other!==item && [other.id,...(other.aliases || [])].some(id=>sectionKey(id)===next)))throw Error('Этот ID уже используется разделом или его старой ссылкой.');
    if(next===oldId)return false;
    const aliases=[...new Set([...(item.aliases || []),oldId])].filter(id=>sectionKey(id)!==next);
    if(aliases.length>100)throw Error('Достигнут лимит предыдущих ID: 100.');
    if(kind==='category' && !item.artworkId && artworkIds.includes(oldId))item.artworkId=oldId;
    item.id=next;item.aliases=aliases;
    const replace=list=>[...new Set(list.map(id=>id===oldId?next:id))];
    for(const product of products){const key=kind==='category'?'categories':'subcategories';product[key]=replace(product[key] || []);}
    for(const campaign of store.campaigns || []){const key=kind==='category'?'categoryIds':'subcategoryIds';campaign[key]=replace(campaign[key] || []);}
    if (kind === 'category') for (const block of store.home || []) {
      if (block.type === 'category' && block.sourceId === oldId) block.sourceId = next;
    }
    return true;
  }
  function appearanceErrors(value, category = false) {
    if (value === undefined) return [];
    if (!plain(value)) return ['Оформление: неверная структура.'];
    const errors = [];
    for (const key of category?['backgroundColor','textColor']:['backgroundColor']) if (value[key] !== undefined && !colorOK(value[key])) errors.push('Оформление: используйте цвет #RRGGBB.');
    for (const key of category?['image','backgroundImage']:['image','mobileImage']) if (value[key] !== undefined && value[key] !== '' && !safeImage(value[key])) errors.push('Изображения: используйте HTTPS-ссылку или путь от корня сайта.');
    for (const [key,min,max] of category?[['backgroundOpacity',0,1],['imageSize',20,150],['imageX',0,100],['imageY',0,100]]:[['ratio',1,5],['mobileRatio',0.5,5],['positionX',0,100],['positionY',0,100]]) if (value[key] !== undefined && (!Number.isFinite(value[key]) || value[key]<min || value[key]>max)) errors.push(`Оформление: ${key} — от ${min} до ${max}.`);
    if (category && value.backgroundFit !== undefined && !['tile','cover','contain'].includes(value.backgroundFit)) errors.push('Оформление: проверьте режим фона.');
    if (category && value.showTitle !== undefined && typeof value.showTitle !== 'boolean') errors.push('Оформление: проверьте видимость названия.');
    if (category && value.showIllustration !== undefined && typeof value.showIllustration !== 'boolean') errors.push('Оформление: проверьте видимость иллюстрации.');
    if (category && value.useDefaultImage !== undefined && typeof value.useDefaultImage !== 'boolean') errors.push('Оформление: проверьте стандартную иллюстрацию.');
    if (!category && value.fit !== undefined && !['cover','contain'].includes(value.fit)) errors.push('Оформление: проверьте режим изображения.');
    return errors;
  }
  const active = (item, now = Date.now()) => item.enabled && !item.isTemplate && (!item.startsAt || Date.parse(item.startsAt) <= now) && (!item.endsAt || now < Date.parse(item.endsAt));
  const matches = (product, rule) => !rule.excludeIds?.includes(product.id) && (rule.productIds?.includes(product.id) || rule.categoryIds?.some(id => product.categories?.includes(id)) || rule.subcategoryIds?.some(id => product.subcategories?.includes(id)));
  const centsOf = value => Math.round(Number(String(value).trim().replace(',','.')) * 100);
  const rowAvailable = product => product && centsOf(product.price) > 0 && ['in_stock', 'მარაგშია'].includes(String(product.stockStatus || 'in_stock').trim());
  const discountedCents = (cents, percent) => Math.min(cents, Math.max(100, Math.floor(cents * (100 - percent) / 10000) * 100));
  const campaignPrice = (value, percent) => String(discountedCents(centsOf(value),percent) / 100);
  function applyProducts(products, store, now = Date.now()) {
    const rules = (store?.campaigns || []).filter(rule => active(rule, now));
    return products.map(product => {
      const base = product._enkaBase || { price: product.price, oldPrice: product.oldPrice ?? '' };
      const cents = centsOf(base.price);
      let best = cents; let winner;
      for (const rule of rules) if (matches(product, rule)) {
        const candidate = discountedCents(cents, rule.percent);
        if (candidate < best) { best = candidate; winner = rule; }
      }
      const result = { ...product, price: String(base.price), oldPrice: base.oldPrice };
      delete result._enkaCampaign;
      if (store) result._enkaBase = { ...base };
      if (winner && cents > 0) {
        result.price = String(best / 100);
        // The comparison price is the actual current catalog price before this campaign.
        result.oldPrice = String(cents / 100);
        result._enkaCampaign = winner.id;
      }
      return result;
    });
  }
  function structure(store, locale = 'ka', fallback = {}) {
    return Object.fromEntries((store?.categories || []).filter(c => c.visible !== false).map(category => [category.id, {
      title: text(category.title, locale), icon: fallback[category.icon]?.icon || fallback[category.id]?.icon || '<svg data-animated-icon="grid" data-icon-trigger="auto" class="inline-block align-middle shrink-0 " width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><g data-icon-body><rect height="7" rx="1" width="7" x="3" y="3"/><rect height="7" rx="1" width="7" x="14" y="3"/><rect height="7" rx="1" width="7" x="14" y="14"/><rect height="7" rx="1" width="7" x="3" y="14"/></g></svg>',
      subs: category.subs.filter(s => s.visible !== false).map(sub => ({ id: sub.id, name: text(sub.title, locale) }))
    }]));
  }
  function rows(products, store, now = Date.now(), includeUnplaced = false) {
    return (store?.campaigns || []).filter(rule => active(rule, now) && (rule.showRow || includeUnplaced)).map(rule => ({ ...rule,
      products: [...rule.productIds.map(id=>products.find(p=>p.id===id)), ...products.filter(p=>!rule.productIds.includes(p.id))].filter(p => rowAvailable(p) && matches(p, rule)).slice(0, rule.limit || 8)
    })).filter(row => row.products.length);
  }
  function productCategoryErrors(products, categories, categoryIds = new Set(categories.map(item => item.id)),
    subcategoryIds = new Set(categories.flatMap(item => item.subs.map(sub => sub.id)))) {
    const errors = [];
    for (const product of products) {
      if (product.categories?.some(id => !categoryIds.has(id)) || product.subcategories?.some(id => !subcategoryIds.has(id))) {
        errors.push(`Товар ${product.id}: выбрана несуществующая категория или подкатегория.`);
      }
      if (product.subcategories?.some(id => !categories.some(category => plain(category) && product.categories?.includes(category.id)
        && Array.isArray(category.subs) && category.subs.some(sub => sub?.id === id)))) {
        errors.push(`Товар ${product.id}: подкатегория не принадлежит выбранным категориям.`);
      }
    }
    return errors;
  }
  function validate(store, products) {
    if (!plain(store)) return ['Неверная структура настроек магазина.'];
    const errors = [];
    const productIds = new Set(products.map(p => p.id)); const cats = new Set(); const subs = new Set();
    const list = (value, limit, label) => { if (!Array.isArray(value) || value.length > limit) { errors.push(`${label}: неверный список или превышен лимит ${limit}.`); return []; } return value; };
    for (const category of list(store.categories, 100, 'Категории')) {
      if (!plain(category) || !idOK(category.id) || cats.has(category.id) || !titleOK(category.title) || typeof category.visible !== 'boolean' || !idOK(category.icon)) { errors.push('Категории: проверьте ID, названия, иконку и видимость.'); continue; }
      cats.add(category.id);
      errors.push(...appearanceErrors(category.appearance, true));
      if(category.artworkId!==undefined && !artworkIds.includes(category.artworkId))errors.push('Категории: неверная стандартная иллюстрация.');
      for (const sub of list(category.subs, 200, 'Подкатегории')) {
        if (!plain(sub) || !idOK(sub.id) || subs.has(sub.id) || !titleOK(sub.title) || typeof sub.visible !== 'boolean') errors.push('Подкатегории: ID должны быть уникальными, названия заполнены.');
        else subs.add(sub.id);
        if (!plain(sub)) continue;
        if (sub.imageProductId !== undefined && sub.imageProductId !== '' && (typeof sub.imageProductId !== 'string' || !subcategoryProducts(products, category.id, sub.id).some(p => p.id === sub.imageProductId))) errors.push('Фото подкатегории: выберите товар из этой же категории и подкатегории.');
        if (sub.image !== undefined && sub.image !== '' && !safeImage(sub.image)) errors.push('Фото подкатегории: используйте HTTPS-ссылку или путь от корня сайта.');
        if (sub.imageIndex !== undefined && (!Number.isInteger(sub.imageIndex) || sub.imageIndex < 0 || sub.imageIndex > 49)) errors.push('Фото подкатегории: неверный номер фотографии.');
      }
    }
    // Current and previous IDs share one case-insensitive namespace per section type.
    for(const kind of ['category','sub']) {
      const used=new Set();
      for(const item of sectionItems(store,kind).filter(plain)) {
        const aliases=item.aliases===undefined?[]:list(item.aliases,100,'Предыдущие ID');
        for(const value of [item.id,...aliases]) {
          const key=sectionKey(value);
          if(!idOK(value) || key==='all' || used.has(key))errors.push('ID разделов и их предыдущие ID должны быть корректными и уникальными.');
          used.add(key);
        }
      }
    }
    errors.push(...productCategoryErrors(products, Array.isArray(store.categories) ? store.categories : [], cats, subs));
    const ids = new Set();
    for (const rule of list(store.campaigns, 100, 'Акции')) {
      if (!plain(rule) || !idOK(rule.id) || ids.has(rule.id) || !titleOK(rule.title)) { errors.push('Акции: проверьте ID и заголовки.'); continue; }
      ids.add(rule.id);
      errors.push(...appearanceErrors(rule.appearance,true));
      if(rule.appearance?.patternSize!==undefined && (!Number.isFinite(rule.appearance.patternSize) || rule.appearance.patternSize<16 || rule.appearance.patternSize>1024))errors.push('Размер узора должен быть от 16 до 1024 px.');
      if (typeof rule.enabled !== 'boolean' || (rule.isTemplate !== undefined && typeof rule.isTemplate !== 'boolean') || typeof rule.showRow !== 'boolean' || !Number.isFinite(rule.percent) || rule.percent <= 0 || rule.percent >= 100 || !Number.isInteger(rule.limit) || rule.limit < 1 || rule.limit > 48 || !['cards', 'compact', 'featured'].includes(rule.template)) errors.push(`Акция «${text(rule.title, 'ru')}»: процент должен быть больше 0 и меньше 100; проверьте шаблон и количество (1–48).`);
      for (const key of ['startsAt', 'endsAt']) if (typeof rule[key] !== 'string' || (rule[key] && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(rule[key]) || !Number.isFinite(Date.parse(rule[key]))))) errors.push('Акции: некорректная дата с часовым поясом.');
      if (rule.startsAt && rule.endsAt && Date.parse(rule.startsAt) >= Date.parse(rule.endsAt)) errors.push('Акции: окончание должно быть позже начала.');
      for (const [key, allowed] of [['categoryIds', cats], ['subcategoryIds', subs], ['productIds', productIds], ['excludeIds', productIds]]) {
        if (!Array.isArray(rule[key]) || rule[key].some(id => !allowed.has(id))) errors.push(`Акция «${text(rule.title, 'ru')}»: проверьте выбранные разделы и товары.`);
      }
      if (!['categoryIds','subcategoryIds','productIds'].some(key=>Array.isArray(rule[key]) && rule[key].length)) errors.push('Акции: выберите хотя бы один раздел или товар.');
    }
    const heroIds = new Set();
    errors.push(...bannerErrors(store.heroes, heroIds));
    errors.push(...validateHome(store, productIds, cats, ids, heroIds), ...storeTextErrors(store));
    return [...new Set(errors)];
  }
  function bannerErrors(heroes, heroIds = new Set()) {
    if (!Array.isArray(heroes) || heroes.length > 20) return ['Баннеры: неверный список или превышен лимит 20.'];
    const errors = [];
    for (const hero of heroes) {
      if (!plain(hero) || !idOK(hero.id) || heroIds.has(hero.id) || !titleOK(hero.title) || typeof hero.enabled !== 'boolean') { errors.push('Баннеры: проверьте название и уникальность ID.'); continue; }
      if ((hero.type !== undefined && hero.type !== 'image') || ['productId','buttonLabel','buttonColor','textColor'].some(key=>Object.hasOwn(hero,key))) errors.push('Баннеры: доступны только изображения со ссылкой.');
      if (!safeImage(hero.image) || !safeLink(hero.link)) errors.push('Баннеры: добавьте изображение и корректную ссылку.');
      if (hero.newTab !== undefined && typeof hero.newTab !== 'boolean') errors.push('Баннеры: проверьте открытие ссылки.');
      for (const key of ['image', 'mobileImage']) {
        const width = hero[key + 'Width'];
        const images = globalThis.EnkaCardImages;
        if (width !== undefined && (!images?.originalName(hero[key]) || !images.validWidth(width))) errors.push('Баннеры: проверьте данные миниатюр.');
      }
      errors.push(...appearanceErrors(hero));
      heroIds.add(hero.id);
    }
    return [...new Set(errors)];
  }
  function storeTextErrors(store) {
    const errors = [];
    if (!plain(store.strings) || Object.keys(store.strings).length > 3000) errors.push('Неверный словарь текстов сайта.');
    else for (const [source, values] of Object.entries(store.strings)) if (!source.trim() || source.length > 30000 || !plain(values) || Object.entries(values).some(([locale, value]) => !['ka', 'ru', 'en'].includes(locale) || typeof value !== 'string' || value.length > 30000)) errors.push('Тексты сайта: проверьте языки и длину текста.');
    if (!plain(store.company)) errors.push('Не найдены контакты магазина.');
    else {
      for (const key of ['name', 'legal_name', 'registration', 'address', 'phone', 'phone_link', 'email', 'whatsapp', 'facebook', 'hours']) if (typeof store.company[key] !== 'string' || !store.company[key].trim() || store.company[key].length > 1000) errors.push(`Контакты: заполните поле ${key}.`);
      if (!/^\+?[\d ()-]+$/.test(store.company.phone_link || '')) errors.push('Контакты: некорректный телефон для ссылки.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(store.company.email || '')) errors.push('Контакты: некорректная почта.');
      for (const key of ['whatsapp', 'facebook']) { try { const u = new URL(store.company[key]); if (u.protocol !== 'https:' || u.username || u.password) throw Error(); } catch { errors.push(`Контакты: ${key} должен быть HTTPS-ссылкой.`); } }
    }
    return [...new Set(errors)];
  }
  function storefrontSettings(store, locale) {
    const strings = Object.fromEntries(Object.entries(store.strings || {})
      .filter(([, translations]) => Object.hasOwn(translations, locale))
      .map(([source, translations]) => [source, { [locale]: translations[locale] }]));
    return { ...store, strings };
  }

  globalThis.EnkaStoreEngine = { text, shopName, active, matches, campaignPrice, applyProducts, structure, rows, validate, productCategoryErrors, storeTextErrors, bannerErrors, safeLink, safeImage, categoryAppearance, campaignAppearance, subcategoryProducts, subcategoryImage, migrateBanners, banners, bannerOffers, priorityBanner, renameSection, resolveSection, homeTypes, homeSingletons, homeLimit, defaultHome, homeLayout, homeProducts, detachHomeSource, storefrontSettings };
})();
