import { readFile } from 'node:fs/promises';
import { publicationErrors } from './service.mjs';
import { hasLocalMedia } from './postgres-studio-service.mjs';
import { prepareStorefrontSearch } from './prepare-storefront-search.mjs';
import { StudioBridgeError } from './studio-bridge.mjs';
import {
  activateStorefrontRelease, addRetiredStorefrontRoutes, prepareStorefrontRelease,
  readActiveRelease, readReleaseManifest, StorefrontActivationConflict
} from '../../workers/storefront/release-storage.mjs';

export async function runStorefrontPublication({
  repository, bucket, build, getCachedSnapshot, cacheSnapshot, linkErpSkus = false, indexSearch = false,
  environment, templateVersion, sharedProductShelves = false
}) {
  let job = await repository.claimPublication(templateVersion);
  if (!job) return null;
  const expected = job.parent_release_id ? { id: job.parent_release_id, etag: job.parent_etag } : null;
  const renew = async () => {
    if (!await repository.renewPublication(job)) throw new Error('Studio publication lease expired');
  };
  const heartbeat = setInterval(() => renew().catch(() => {}), 60000);
  try {
    if (job.stage === 'building') {
      const active = await readActiveRelease(bucket);
      if ((active?.etag ?? null) !== (expected?.etag ?? null)) {
        throw new StorefrontActivationConflict('The storefront changed after publication was requested');
      }
      const base = expected ? await getCachedSnapshot?.(expected.id) : null;
      const snapshot = await repository.snapshot(job.draft_revision, base);
      const parent = expected ? await readReleaseManifest(bucket, expected.id) : null;
      const previousArticles = parent ? (await repository.catalogMetadata(parent.draftRevision)).document.blog : [];
      const blogSlugs = Object.fromEntries((previousArticles || []).filter(article => article.status === 'published').map(article => [article.id, article.slug]));
      const errors = publicationErrors({ document: snapshot.document, blogSlugs }, { legacyLimits: false });
      if (!errors.length && environment === 'production' && hasLocalMedia(snapshot.document)) {
        errors.push('Загрузите тестовые изображения в рабочее хранилище перед публикацией.');
      }
      if (errors.length) {
        return await repository.checkpointPublication(job, 'failed', JSON.stringify({ validationErrors: errors }));
      }
      const sameTemplates = parent?.templateVersion === job.template_version && Boolean(parent?.sharedProductShelves) === sharedProductShelves;
      const changes = sameTemplates ? snapshot.changes : null;
      const { routes, requiredRoutes, complete, priceWindows } = await build(snapshot.document, job, changes);
      for (const route of requiredRoutes) {
        if (!routes[route]?.length) throw new Error('A release artifact was not prepared: ' + route);
      }
      if (complete && expected) await addRetiredStorefrontRoutes(bucket, expected.id, routes);
      await prepareStorefrontRelease(bucket, {
        id: job.id, parent: expected?.id ?? null, draftRevision: job.draft_revision,
        templateVersion: job.template_version, routes, readBody: readFile, parallelShards: 12, priceWindows, sharedProductShelves
      });
      if (indexSearch) {
        const positions = new Map(snapshot.entries.filter(row => row.kind === 'product').map(row => [row.key, row.position]));
        await prepareStorefrontSearch(repository, job.draft_revision, snapshot.document, routes, positions);
      }
      if (linkErpSkus) {
        const error = await linkProducts(repository, snapshot);
        if (error) return await repository.checkpointPublication(job, 'failed', JSON.stringify({ validationErrors: [error] }));
      }
      await cacheSnapshot?.(job.id, { revision: snapshot.revision, entries: snapshot.entries });
      job = await repository.checkpointPublication(job, 'prepared');
    }

    await renew();
    const active = await activateStorefrontRelease(bucket, job.id, expected);
    return await repository.checkpointPublication(job, 'published', active.activation);
  } catch (error) {
    if (error instanceof StorefrontActivationConflict) {
      return await repository.checkpointPublication(job, 'failed', error.message);
    }
    throw error;
  } finally {
    clearInterval(heartbeat);
  }
}

async function linkProducts(repository, snapshot) {
  const changed = snapshot.changes && new Set(snapshot.changes.filter(({ after }) => after.kind === 'product').map(({ after }) => after.key));
  const mappings = snapshot.document.catalog.products
    .filter(product => (!changed || changed.has(product.id)) && Number(String(product.price).replace(',', '.')) > 0)
    .map(product => ({
      site_id: product.id, sku: String(product.sku || product.id).trim().toUpperCase(),
      name: product.name, price: Number(String(product.price).replace(',', '.'))
    }));
  for (let offset = 0; offset < mappings.length; offset += 100) {
    try {
      await repository.linkSkus(mappings.slice(offset, offset + 100));
    } catch (error) {
      if (!(error instanceof StudioBridgeError)) throw error;
      if (error.status === 409) return 'ERP: артикул уже связан с другим товаром или товар связан с другим артикулом. Проверьте пары ID и SKU.';
      if (error.status === 422) return 'ERP: проверьте артикул, название и цену новых товаров.';
      throw error;
    }
  }
}
