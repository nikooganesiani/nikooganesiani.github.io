import { mkdir, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { renderStorefrontRelease } from './render-storefront-release.mjs';
import { storefrontRoutePlan } from './storefront-route-plan.mjs';
import { immutableStorefrontAsset } from '../../workers/storefront/release-storage.mjs';

export async function buildStorefrontRelease(document, job, changes, { root, scratch, ruby, offerSecret, indexSearch }) {
  const { routes: selection, removed } = storefrontRoutePlan(document, changes);
  const baseline = Date.parse(job.requested_at);
  const windows = new Set();
  for (const campaign of document.store?.campaigns || []) {
    if (!campaign.enabled || campaign.isTemplate) continue;
    for (const value of [campaign.startsAt, campaign.endsAt]) {
      const time = Date.parse(value);
      if (time > baseline) windows.add(time);
    }
  }

  const priceWindows = [...windows].sort((a, b) => a - b);
  await mkdir(scratch, { recursive: true });
  const routes = Object.fromEntries(removed.map(route => [route, null]));
  let requiredRoutes;
  for (const startsAt of [null, ...priceWindows]) {
    const destination = await mkdtemp(join(scratch, 'html-'));
    const artifacts = await renderStorefrontRelease({
      document, id: job.id, revision: job.draft_revision, now: startsAt ?? baseline,
      root, destination, routes: selection, ruby, offerSecret, indexSearch, compressedHtml: true
    });
    if (!requiredRoutes) {
      requiredRoutes = Object.keys(artifacts);
      for (const route of selection || []) {
        if (!(route in artifacts) && /^\/(?:ru|en)\/product\//.test(route)) routes[route] = null;
      }
    }
    for (const [route, artifact] of Object.entries(artifacts)) {
      const variants = routes[route] ||= [];
      const previous = variants.at(-1);
      if (previous && previous.contentType === artifact.contentType && (artifact.bodyPath
        ? previous.hash === artifact.hash : Buffer.from(previous.body).equals(Buffer.from(artifact.body)))) continue;
      const immutable = immutableStorefrontAsset(route);
      if (immutable && previous) throw new Error('Conflicting content for an immutable storefront asset');
      variants.push({ startsAt: immutable ? null : startsAt, ...artifact });
    }
  }
  return { routes, requiredRoutes, complete: selection === null, priceWindows };
}
