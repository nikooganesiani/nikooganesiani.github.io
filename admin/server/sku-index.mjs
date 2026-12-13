import { skuErrors, skuKey } from '../public/sku.js';
import { ApiError } from './service.mjs';

export async function skuIndex(repository, revision) {
  const products = [];
  for await (const page of repository.snapshotPages(revision, ['product'])) {
    revision ??= page.revision;
    if (page.revision !== revision) throw new ApiError(409, 'Черновик изменился. Загрузите сохранённую версию.');
    for (const entry of page.entries) {
      if (entry.content) products.push({id:entry.key, sku:skuKey(entry.content.value)});
    }
  }
  return {revision, products};
}

// Check the resulting catalog, allowing a swap or a deletion in the same revision.
// Pin the write to the exact snapshot used for this check.
export async function checkChangedSkus(repository, changes, revision, previous = []) {
  const changed = changes.filter(item => item.kind === 'product');
  const before = new Map(previous.filter(item => item.kind === 'product').map(item => [item.key,skuKey(item.content?.value)]));
  if (!changed.some(item => item.content && skuKey(item.content.value) !== before.get(item.key))) return revision;
  const index = await skuIndex(repository, revision);
  const products = new Map(index.products.map(item => [item.id,item]));
  for (const item of changed) {
    if (item.content === null) products.delete(item.key);
    else products.set(item.key,{ id:item.key, sku:skuKey(item.content.value) });
  }
  const errors = skuErrors(products.values());
  if (errors.length) throw new ApiError(422, 'Проверьте данные черновика.', errors);
  return index.revision;
}
