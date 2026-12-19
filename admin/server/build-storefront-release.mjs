import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { renderStorefrontRelease, storefrontProductIds } from './render-storefront-release.mjs';
import { storefrontRoutePlan } from './storefront-route-plan.mjs';
import { changedStorefrontShelves } from './product-shelf-plan.mjs';
import { storeEngine } from '../public/model.js';
import { immutableStorefrontAsset } from '../../workers/storefront/release-storage.mjs';

export async function buildStorefrontRelease(document, job, changes, { root, scratch, ruby, offerSecret, indexSearch, sharedProductShelves = false, publishedPriceWindows }) {
  const popularItems = JSON.parse(await readFile(join(root, '_data/popular_items.json'), 'utf8'));
  const { routes: selection, removed } = storefrontRoutePlan(document, changes, popularItems, { sharedProductShelves });
  const changedShelves = sharedProductShelves && selection && changedStorefrontShelves(document.catalog.products, changes, popularItems);
  const requestedAt = Date.parse(job.requested_at);
  const baseline = Math.min(requestedAt, (publishedPriceWindows?.[0] ?? Infinity) - 1);
  const windows = new Set();
  for (const campaign of document.store?.campaigns || []) {
    if (!campaign.enabled || campaign.isTemplate) continue;
    for (const value of [campaign.startsAt, campaign.endsAt]) {
      const time = Date.parse(value);
      if (time > baseline) windows.add(time);
    }
  }

  const priceWindows = publishedPriceWindows ?? [...windows].sort((a, b) => a - b);
  const changedPrices = changedPricesAtBoundaries(document, baseline, priceWindows);
  const priceDependencies = new Map();
  for (const ids of changedPrices.values()) {
    for (const id of ids) if (!priceDependencies.has(id)) priceDependencies.set(id, new Set());
  }
  const dataProductIds = storefrontProductIds(selection);
  await mkdir(scratch, { recursive: true });
  const routes = Object.fromEntries(removed.map(route => [route, null]));
  let requiredRoutes;
  for (const startsAt of [null, ...priceWindows]) {
    let htmlRoutes = selection;
    let priceAffectedShelves;
    if (startsAt !== null) {
      const changed = changedPrices.get(startsAt);
      priceAffectedShelves = new Set(changed);
      const affected = new Set(['/', '/ru/', '/en/']);
      for (const id of changed) for (const route of priceDependencies.get(id)) affected.add(route);
      if (changed.length && requiredRoutes.includes('/llms-full.txt')) affected.add('/llms-full.txt');
      htmlRoutes = [...affected];
    }
    const destination = await mkdtemp(join(scratch, 'html-'));
    const artifacts = await renderStorefrontRelease({
      document, id: job.id, revision: job.draft_revision, now: startsAt ?? baseline,
      root, destination, routes: htmlRoutes, ruby, offerSecret, indexSearch, compressedHtml: true,
      dataProductIds, ...(startsAt === null ? { priceDependencies } : {}),
      sharedProductShelves, selectShelf: shelf => (!changedShelves || changedShelves.has(shelf.route)) &&
        (!priceAffectedShelves || shelf.candidates.some(id => priceAffectedShelves.has(id)))
    });
    if (!requiredRoutes) {
      requiredRoutes = Object.keys(artifacts);
      const productRoutes = selection ?? document.catalog.products.flatMap(({ id }) =>
        ['', '/ru', '/en'].map(prefix => prefix + '/product/' + id + '/'));
      requiredRoutes = [...new Set([...requiredRoutes, ...productRoutes])];
    }
    for (const [route, artifact] of Object.entries(artifacts)) {
      const variants = routes[route] ||= [];
      const previous = variants.at(-1);
      if (previous && sameArtifact(previous, artifact)) continue;
      const immutable = immutableStorefrontAsset(route);
      if (immutable && previous) throw new Error('Conflicting content for an immutable storefront asset');
      variants.push({ startsAt: immutable ? null : startsAt, ...artifact });
    }
  }
  return { routes, requiredRoutes, complete: selection === null, priceWindows };
}

function sameArtifact(previous, current) {
  if (previous.contentType !== current.contentType || JSON.stringify(previous.pageSections) !== JSON.stringify(current.pageSections) ||
    JSON.stringify(previous.shelfBundle) !== JSON.stringify(current.shelfBundle)) return false;
  return current.bodyPath ? previous.hash === current.hash : Buffer.from(previous.body).equals(Buffer.from(current.body));
}

function changedPricesAtBoundaries(document, baseline, windows) {
  const changed = new Map();
  if (!windows.length) return changed;
  const products = document.catalog.products;
  let before = storeEngine.applyProducts(products, document.store, baseline);
  for (const startsAt of windows) {
    const after = storeEngine.applyProducts(products, document.store, startsAt);
    changed.set(startsAt, after.filter(({ price, oldPrice }, index) => price !== before[index].price || oldPrice !== before[index].oldPrice)
      .map(product => product.id));
    before = after;
  }
  return changed;
}
