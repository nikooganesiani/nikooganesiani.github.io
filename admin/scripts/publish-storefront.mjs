import { fileURLToPath } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import { S3Client } from '@aws-sdk/client-s3';
import { buildStorefrontInWorker } from '../server/build-storefront-worker.mjs';
import { r2PublisherBucket } from '../server/r2-publisher-bucket.mjs';
import { runStorefrontPublication } from '../server/run-storefront-publication.mjs';
import { studioBridgeCall } from '../server/studio-bridge.mjs';
import { StudioRepository } from '../server/studio-repository.mjs';

const env = process.env;
const required = [
  'STUDIO_BRIDGE_URL', 'STUDIO_BRIDGE_SECRET', 'STOREFRONT_TEMPLATE_VERSION',
  'STOREFRONT_R2_ENDPOINT', 'STOREFRONT_R2_BUCKET', 'STOREFRONT_R2_ACCESS_KEY',
  'STOREFRONT_R2_SECRET_KEY', 'STOREFRONT_OFFER_SECRET'
];
for (const variable of required) {
  if (!env[variable]) throw new Error('Missing publication setting ' + variable);
}

const repository = new StudioRepository(studioBridgeCall({
  endpoint: env.STUDIO_BRIDGE_URL, secret: env.STUDIO_BRIDGE_SECRET
}));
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
try {
  const settings = {
    repository,
    bucket,
    indexSearch,
    sharedProductShelves,
    environment: env.STOREFRONT_TARGET,
    templateVersion: env.STOREFRONT_TEMPLATE_VERSION,
    linkErpSkus: env.STOREFRONT_LINK_ERP_SKUS === 'true',
    build(document, pending, changes) {
      if (pending.template_version !== env.STOREFRONT_TEMPLATE_VERSION) {
        throw new Error('The executor does not have the requested template revision');
      }
      return buildStorefrontInWorker(document, pending, changes, {
        root, scratch, indexSearch, sharedProductShelves, offerSecret: env.STOREFRONT_OFFER_SECRET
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
  const drain = process.argv.includes('--drain');
  do {
    const job = await runStorefrontPublication(settings);
    if (!job) break;
    console.log(JSON.stringify({ id: job.id, stage: job.stage, revision: job.draft_revision }));
    if (job.stage === 'failed') process.exitCode = 1;
  } while (drain);
} finally {
  client.destroy();
}
