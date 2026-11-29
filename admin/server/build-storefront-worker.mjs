import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { buildStorefrontRelease } from './build-storefront-release.mjs';

export function buildStorefrontInWorker(document, job, changes, options) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { document, job, changes, options } });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', code => reject(new Error(`Storefront renderer exited with ${code} before returning artifacts`)));
  });
}

if (!isMainThread) {
  const { document, job, changes, options } = workerData;
  parentPort.postMessage(await buildStorefrontRelease(document, job, changes, options));
}
