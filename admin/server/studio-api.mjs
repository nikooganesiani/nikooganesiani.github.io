import { checkChangedSkus, skuIndex } from './sku-index.mjs';
import { ApiError, json, requestJson } from './service.mjs';
import { StudioBridgeError, studioBridgeCall } from './studio-bridge.mjs';
import { StudioRepository } from './studio-repository.mjs';
import { patchStudioProductPricing } from './studio-product-pricing.mjs';
import { saveCatalogWorkspace } from './studio-catalog-editor.mjs';
import { PostgresStudioService } from './postgres-studio-service.mjs';

const integer = (value, fallback = null) => value === null ? fallback : Number(value);

export async function handleStudioApi(request, env, identity) {
  const { pathname, searchParams } = new URL(request.url);
  try {
    const repository = new StudioRepository(studioBridgeCall({
      endpoint: env.STUDIO_BRIDGE_URL, secret: env.STUDIO_BRIDGE_SECRET
    }));
    if (pathname === '/api/studio/skus' && request.method === 'GET') {
      const revision = integer(searchParams.get('revision'));
      if (!Number.isSafeInteger(revision) || revision < 1) throw new ApiError(422, 'Проверьте данные черновика.');
      return json(await skuIndex(repository, revision));
    }
    if (['/api/studio/catalog-page', '/api/studio/catalog-workspace'].includes(pathname) && request.method === 'GET') {
      const options = {
        page: integer(searchParams.get('page'), 1), limit: integer(searchParams.get('limit'), 8),
        query: searchParams.get('query') ?? '', category: searchParams.get('category') ?? '',
        stockOnly: searchParams.get('stock') === 'in_stock', sort: searchParams.get('sort') ?? 'default',
        translationOnly: searchParams.get('stock') === 'translation'
      };
      if (pathname.endsWith('catalog-page')) return json(await repository.catalogPage(options));
      const workspace = await repository.catalogWorkspace(options);
      const service = new PostgresStudioService(repository, env.STOREFRONT_RELEASES, {});
      const state = await service.view({ ...workspace, productRevisions: {} });
      return json({ ...state, page: workspace.page });
    }
    if (pathname === '/api/studio/catalog-workspace' && request.method === 'PUT') {
      return json(await saveCatalogWorkspace(repository, await requestJson(request), identity));
    }
    if (pathname === '/api/studio/products/pricing' && request.method === 'PUT') {
      return json(await patchStudioProductPricing(repository, await requestJson(request), identity));
    }
    if (pathname === '/api/studio/entries' && request.method === 'GET') {
      const kind = searchParams.get('kind');
      const key = searchParams.get('key');
      const revision = integer(searchParams.get('revision'));
      const entries = key === null
        ? await repository.page(kind, { revision, after: searchParams.get('after'), limit: integer(searchParams.get('limit'), 100) })
        : await repository.entry(kind, key, revision);
      return json(entries);
    }
    if (pathname === '/api/studio/entries' && request.method === 'PUT') {
      const { commandId, changes, message } = await requestJson(request);
      if (!Array.isArray(changes)) throw new ApiError(422, 'Проверьте данные черновика.');
      const baseRevision = await checkChangedSkus(repository, changes, null);
      return json(await repository.edit({ commandId, changes, baseRevision, message: message || 'Сохранение черновика', editor: identity }));
    }
    if (pathname === '/api/studio/history' && request.method === 'GET') {
      return json({ revisions: await repository.history({
        before: integer(searchParams.get('before')), limit: integer(searchParams.get('limit'), 50)
      }) });
    }
    if (pathname === '/api/studio/publications' && request.method === 'GET') {
      const job = await repository.publication(searchParams.get('id'));
      return job ? json(job) : json({ error: 'Публикация не найдена.' }, 404);
    }
    return json({ error: 'Маршрут не найден.' }, 404);
  } catch (error) {
    if (error instanceof ApiError || error instanceof StudioBridgeError) {
      return json({ error: error.message, ...(error.details ? { details: error.details } : {}) }, error.status);
    }
    return json({ error: 'Хранилище Studio временно недоступно.' }, 503);
  }
}
