import { validateProductPricing } from '../public/model.js';
import { ApiError } from './service.mjs';

const identifier = /^[A-Za-z0-9][A-Za-z0-9_-]{0,149}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const fields = new Set(['price', 'oldPrice', 'stockStatus']);

export async function patchStudioProductPricing(repository, body, editor) {
  const { commandId, expectedRevision, products } = body ?? {};
  const invalid = () => new ApiError(422, 'Проверьте цены и параметры сохранения.');
  if (typeof commandId !== 'string' || !uuid.test(commandId) || (expectedRevision != null &&
    (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1)) || !Array.isArray(products)
    || products.length < 1 || products.length > 250) throw invalid();

  const requested = new Map();
  for (const entry of products) {
    const { id, revision, patch } = entry ?? {};
    if (typeof id !== 'string' || !identifier.test(id) || !Number.isSafeInteger(revision) || revision < 1
      || !patch || typeof patch !== 'object' || Array.isArray(patch) || requested.has(id)) throw invalid();
    const pairs = Object.entries(patch);
    if (!pairs.length || pairs.some(([key, value]) => !fields.has(key) || !validPatchValue(key, value))) throw invalid();
    requested.set(id, { key: id, revision, patch });
  }

  const rows = await repository.productVersions([...requested.values()].map(({ key, revision }) => ({ key, revision })));
  if (rows.length !== requested.size) throw new ApiError(409, 'Черновик изменился. Загрузите сохранённую версию.');
  const changes = [];
  const errors = [];
  for (const row of rows) {
    const product = { ...row.content.value, ...requested.get(row.key).patch };
    errors.push(...validateProductPricing(product));
    changes.push({ kind: 'product', key: row.key, expected_revision: row.revision, position: row.position, content: { ...row.content, value: product } });
  }
  if (errors.length) throw new ApiError(422, 'Проверьте данные черновика.', errors.slice(0, 100));
  const result = await repository.edit({ commandId, editor, message: 'Цены и доступность товаров', changes, baseRevision: expectedRevision });
  const [record] = await repository.history({ before: result.revision + 1, limit: 1 });
  return { ...result, updatedAt: record?.saved_at ?? null };
}

function validPatchValue(key, value) {
  if (key === 'stockStatus') return typeof value === 'string' && value.length <= 32;
  return (value === null && key === 'oldPrice') || (typeof value === 'string' && value.length <= 32) || Number.isFinite(value);
}
