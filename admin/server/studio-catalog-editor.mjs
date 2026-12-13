import { checkChangedSkus } from './sku-index.mjs';
import { clone, detachProductReferences, LOCALES, storeEngine, validateDocument } from '../public/model.js';
import { applyBlogWorkspaceChanges, applyCatalogWorkspaceSettings } from '../public/catalog-workspace.js';
import { validateBlog } from '../public/blog-model.js';
import { ApiError } from './service.mjs';
import { changesFromStudioDocument } from './diff-studio-document.mjs';
import { materializeStudioDocument } from './studio-document.mjs';

const identifier = /^[A-Za-z0-9][A-Za-z0-9_-]{0,149}$/;
const attributeId = /^attribute-[a-z0-9-]+$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export async function saveCatalogWorkspace(repository, body, editor) {
  const { expectedRevision, commandId, products, attributes, settings, articles } = body ?? {};
  const invalid = () => new ApiError(422, 'Проверьте данные черновика.');
  if (typeof commandId !== 'string' || !uuid.test(commandId) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1
    || !Array.isArray(products) || products.length > 250 || !record(attributes)
    || Object.keys(attributes).some(id => !attributeId.test(id))) throw invalid();
  if (settings !== undefined) {
    if (!record(settings) || Object.keys(settings).some(key => !['company', 'strings', 'heroes'].includes(key))
      || Object.hasOwn(settings, 'company') && !record(settings.company)) throw invalid();
    if (Object.hasOwn(settings, 'heroes')) {
      const errors = storeEngine.bannerErrors(settings.heroes);
      if (errors.length) throw new ApiError(422, 'Проверьте данные черновика.', errors);
    }
    if (Object.hasOwn(settings, 'strings')) {
      if (!Array.isArray(settings.strings) || settings.strings.length > 3000
        || settings.strings.some(item => !record(item) || typeof item.source !== 'string' || !item.source.trim()
          || item.source.length > 30000 || item.value !== null && !record(item.value))
        || new Set(settings.strings.map(item => item.source)).size !== settings.strings.length) throw invalid();
    }
  }
  if (articles !== undefined && (!Array.isArray(articles) || articles.length > 1000
    || articles.some(item => !record(item) || typeof item.id !== 'string' || !uuid.test(item.id)
      || item.article !== null && (!record(item.article) || item.article.id !== item.id))
    || new Set(articles.map(item => item.id)).size !== articles.length)) throw invalid();

  const ids = new Set();
  for (const item of products) {
    if (!record(item) || typeof item.id !== 'string' || !identifier.test(item.id) || ids.has(item.id)
      || !Number.isSafeInteger(item.revision) || item.revision < 0
      || (item.product !== null && (!record(item.product) || item.product.id !== item.id))
      || !record(item.translations) || Object.keys(item.translations).some(locale => !LOCALES.includes(locale))) throw invalid();
    ids.add(item.id);
  }

  const removingScope = products.length > 0 && products.every(item => item.product === null);
  const [metadata, scope] = await Promise.all([
    repository.catalogMetadata(expectedRevision),
    repository.productScope([...ids], expectedRevision, products.some(item => item.revision === 0), removingScope)
  ]);
  const entries = [...metadata.entries, ...scope.entries];
  const existing = new Map(scope.entries.filter(row => row.kind === 'product').map(row => [row.key, row.revision]));
  const document = materializeStudioDocument(clone(entries));
  const changesById = new Map(products.map(item => [item.id, item]));
  const created = products.filter(item => item.revision === 0 && item.product !== null);
  document.catalog.products = [...created.map(item => item.product), ...document.catalog.products
    .map(product => changesById.get(product.id)?.product ?? null).filter(Boolean)];
  Object.assign(document.attributes, attributes);
  if (settings) {
    if (!record(document.store)) throw invalid();
    applyCatalogWorkspaceSettings(document.store, settings);
  }
  if (articles?.length) applyBlogWorkspaceChanges(document, articles);

  for (const item of products) {
    if ((existing.get(item.id) ?? 0) !== item.revision || (item.revision === 0 && item.product === null)) {
      throw new ApiError(409, 'Черновик изменился. Загрузите сохранённую версию.');
    }
    if (!item.product) {
      if (document.store?.campaigns?.some(campaign => campaign.productIds.includes(item.id) || campaign.excludeIds.includes(item.id))) {
        throw new ApiError(422, 'Товар используется в составе акции. Сначала уберите его оттуда.');
      }
      detachProductReferences(document, item.id);
    }
    for (const locale of LOCALES) {
      const target = document.translations[locale].products;
      if (!item.product || item.translations[locale] === null) delete target[item.id];
      else if (Object.hasOwn(item.translations, locale)) target[item.id] = item.translations[locale];
    }
  }

  const { catalog, translations } = document;
  const errors = validateDocument({ catalog, translations, attributes: document.attributes }, false, {
    legacyLimits: false, allowEmpty: !removingScope || scope.hasOtherProduct, delivery: document.store?.delivery
  });
  if (settings?.company || settings?.strings) errors.push(...storeEngine.storeTextErrors(document.store));
  if (articles?.length) errors.push(...validateBlog(document.blog));
  if (!errors.length && Array.isArray(document.store?.categories)) {
    errors.push(...storeEngine.productCategoryErrors(catalog.products, document.store.categories));
    const changedProducts = new Map(catalog.products.map(product => [product.id, product]));
    for (const category of document.store.categories) for (const subcategory of category.subs) {
      const product = changedProducts.get(subcategory.imageProductId);
      if (product && (!product.categories.includes(category.id) || !product.subcategories.includes(subcategory.id))) {
        errors.push('Фото подкатегории: выберите товар из этой же категории и подкатегории.');
      }
    }
  }
  if (errors.length) throw new ApiError(422, 'Проверьте данные черновика.', errors);
  const changes = await changesFromStudioDocument(document, entries);
  await checkChangedSkus(repository, changes, expectedRevision, scope.entries);
  const positions = new Map(created.map((item, index) => [item.id, scope.firstPosition - (created.length - index) * 1024]));
  for (const change of changes) if (change.kind === 'product' && positions.has(change.key)) change.position = positions.get(change.key);
  if (!changes.length) return { revision: expectedRevision };
  const metadataOnly = !products.length && !Object.keys(attributes).length;
  const message = metadataOnly && articles?.length ? 'Редактирование блога'
    : metadataOnly && settings ? (settings.heroes ? 'Настройки витрины' : 'Тексты и контакты магазина') : 'Карточки и переводы';
  const result = await repository.edit({ commandId, editor, message, changes, baseRevision: expectedRevision });
  return result;
}
