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
  environment, templateVersion, queuedTemplateVersion = templateVersion, sharedProductShelves = false
}) {
  let job = await repository.claimPublication(queuedTemplateVersion);
  if (!job) return null;
  templateVersion ??= job.template_version;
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
      const sameTemplates = parent?.templateVersion === templateVersion && Boolean(parent?.sharedProductShelves) === sharedProductShelves;
      const changes = sameTemplates ? snapshot.changes : null;
      const routes = await preparePublication({
        bucket, document: snapshot.document, job, changes, build, parent, templateVersion, sharedProductShelves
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

export async function publishStorefrontTemplates({ repository, bucket, build, templateVersion }) {
  const active = await readActiveRelease(bucket);
  if (!active) throw new Error('An active Studio release is required to publish templates');
  const parent = await readReleaseManifest(bucket, active.id);
  if (parent.templateVersion === templateVersion) return parent;

  const snapshot = await repository.snapshot(parent.draftRevision);
  if (snapshot.revision !== parent.draftRevision) throw new Error('The published Studio revision could not be loaded');
  const { document } = snapshot;
  const errors = publicationErrors({ document }, { legacyLimits: false });
  if (errors.length || hasLocalMedia(document)) {
    throw new Error('The published Studio revision failed validation: ' + (errors.join('; ') || 'local media'));
  }

  const job = { id: crypto.randomUUID(), draft_revision: parent.draftRevision, requested_at: new Date().toISOString() };
  await preparePublication({
    bucket, document, job, changes: null, build, parent, templateVersion,
    sharedProductShelves: Boolean(parent.sharedProductShelves), publishedPriceWindows: parent.priceWindows ?? []
  });
  await activateStorefrontRelease(bucket, job.id, active);
  return { id: job.id, draftRevision: job.draft_revision, templateVersion };
}

async function preparePublication({ bucket, document, job, changes, build, parent, templateVersion, sharedProductShelves, publishedPriceWindows }) {
  const { routes, requiredRoutes, complete, priceWindows } = await build(document, job, changes, { sharedProductShelves, publishedPriceWindows });
  for (const route of requiredRoutes) {
    if (!routes[route]?.length) throw new Error('A release artifact was not prepared: ' + route);
  }
  if (publishedPriceWindows && !complete) throw new Error('A template publication requires a full storefront build');
  if (complete && parent) await addRetiredStorefrontRoutes(bucket, parent.id, routes);
  await prepareStorefrontRelease(bucket, {
    id: job.id, parent: parent?.id ?? null, draftRevision: job.draft_revision, templateVersion,
    routes, readBody: readFile, parallelShards: 12, priceWindows, sharedProductShelves
  });
  return routes;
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
