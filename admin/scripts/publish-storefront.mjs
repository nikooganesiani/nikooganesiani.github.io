import { fileURLToPath } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import { S3Client } from '@aws-sdk/client-s3';
import { r2PublisherBucket } from '../server/r2-publisher-bucket.mjs';
import { publishStorefrontTemplates, runStorefrontPublication } from '../server/run-storefront-publication.mjs';
import { studioBridgeCall } from '../server/studio-bridge.mjs';
import { StudioRepository } from '../server/studio-repository.mjs';
import { readActiveRelease, readReleaseManifest } from '../../workers/storefront/release-storage.mjs';

const env = process.env;
const activeTemplate = process.argv.includes('--active-template');
const templatesOnly = process.argv.includes('--templates-only');
const required = [
  'STOREFRONT_R2_ENDPOINT', 'STOREFRONT_R2_BUCKET', 'STOREFRONT_R2_ACCESS_KEY', 'STOREFRONT_R2_SECRET_KEY'
];
if (!activeTemplate) required.push('STUDIO_BRIDGE_URL', 'STUDIO_BRIDGE_SECRET', 'STOREFRONT_TEMPLATE_VERSION', 'STOREFRONT_OFFER_SECRET');
for (const variable of required) {
  if (!env[variable]) throw new Error('Missing publication setting ' + variable);
}

const client = new S3Client({
  region: 'auto', endpoint: env.STOREFRONT_R2_ENDPOINT, forcePathStyle: true,
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
  credentials: {
    accessKeyId: env.STOREFRONT_R2_ACCESS_KEY,
    secretAccessKey: env.STOREFRONT_R2_SECRET_KEY
  }
});
const bucket = r2PublisherBucket(client, env.STOREFRONT_R2_BUCKET);
const cacheKey = id => 'studio-private/snapshots/' + id + '.json.gz';
const root = fileURLToPath(new URL('../../', import.meta.url));
const scratch = fileURLToPath(new URL('../../.local/release-builds/', import.meta.url));
const indexSearch = env.STOREFRONT_INDEX_SEARCH === 'true';
const sharedProductShelves = env.STOREFRONT_SHARED_PRODUCT_SHELVES === 'true';
const queuedTemplateVersion = env.STOREFRONT_QUEUED_TEMPLATE_VERSION || env.STOREFRONT_TEMPLATE_VERSION;
try {
  await publish();
} finally {
  client.destroy();
}

async function publish() {
  if (activeTemplate) {
    const pointer = await readActiveRelease(bucket);
    if (pointer) console.log((await readReleaseManifest(bucket, pointer.id)).templateVersion);
    return;
  }
  const { buildStorefrontInWorker } = await import('../server/build-storefront-worker.mjs');
  const repository = new StudioRepository(studioBridgeCall({
    endpoint: env.STUDIO_BRIDGE_URL, secret: env.STUDIO_BRIDGE_SECRET
  }));
  const settings = {
    repository,
    bucket,
    indexSearch,
    sharedProductShelves,
    environment: env.STOREFRONT_TARGET,
    templateVersion: env.STOREFRONT_TEMPLATE_VERSION,
    queuedTemplateVersion,
    linkErpSkus: env.STOREFRONT_LINK_ERP_SKUS === 'true',
    build(document, pending, changes, rendering) {
      if (!templatesOnly && pending.template_version !== queuedTemplateVersion) {
        throw new Error('The executor does not have the requested template revision');
      }
      return buildStorefrontInWorker(document, pending, changes, {
        root, scratch, indexSearch, ...rendering, offerSecret: env.STOREFRONT_OFFER_SECRET
      });
    },
    async getCachedSnapshot(id) {
      const object = await bucket.get(cacheKey(id));
      return object ? JSON.parse(gunzipSync(await object.bytes())) : null;
    },
    async cacheSnapshot(id, snapshot) {
      await bucket.put(cacheKey(id), gzipSync(JSON.stringify(snapshot)), {
        onlyIf: new Headers({ 'If-None-Match': '*' })
      });
    }
  };
  if (templatesOnly) {
    if (env.STOREFRONT_TARGET !== 'production') throw new Error('Template publication requires the production target');
    const manifest = await publishStorefrontTemplates(settings);
    console.log(JSON.stringify({ id: manifest.id, revision: manifest.draftRevision, templateVersion: manifest.templateVersion }));
    await verifyProductionRelease(manifest.id);
    return;
  }
  const drain = process.argv.includes('--drain');
  do {
    const job = await runStorefrontPublication(settings);
    if (!job) break;
    console.log(JSON.stringify({ id: job.id, stage: job.stage, revision: job.draft_revision }));
    if (job.stage === 'failed') process.exitCode = 1;
  } while (drain);
}

async function verifyProductionRelease(id) {
  const urls = ['https://enkashop.ge/', 'https://enkashop.ge/ru/', 'https://enkashop.ge/en/', 'https://api.enkashop.ge/catalog'];
  let results;
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt) await delay(5000);
    results = await Promise.all(urls.map(async url => {
      try {
        const response = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(10000) });
        return { url, status: response.status, release: response.headers.get('X-Enka-Publication') };
      } catch {
        return { url, status: 'unreachable', release: null };
      }
    }));
    if (results.every(result => result.status === 200 && result.release === id)) return;
  }
  throw new Error('Production endpoints did not confirm release ' + id + ': ' + JSON.stringify(results));
}
