// The publishing service uses the product ID when no explicit SKU was supplied.
export function skuKey(product) {
  const value = typeof product?.sku === 'string' ? product.sku.trim() : '';
  return (value || String(product?.id || '').trim()).normalize('NFKC').toUpperCase();
}

export function skuErrors(products) {
  const seen = new Map();
  const errors = [];
  for (const product of products) {
    const key = skuKey(product);
    if (!key) continue;
    if (seen.has(key)) errors.push(`Артикул уже используется. SKU ${key} · ${seen.get(key)} / ${product.id}`);
    else seen.set(key,product.id);
  }
  return errors;
}

export function randomSku(products, random = Math.random) {
  const first = 120000, last = 180000;
  const taken = new Set();
  for (const product of products) {
    const key = skuKey(product);
    if (/^\d{6}$/.test(key) && Number(key) >= first && Number(key) <= last) taken.add(Number(key));
  }
  // Pick the rank of a free number so even the last remaining slot can be found.
  const free = last - first + 1 - taken.size;
  if (!free) throw new Error('Свободных артикулов в диапазоне 120000–180000 нет.');
  let rank = Math.floor(random() * free);
  for (let sku = first; sku <= last; sku++) {
    if (!taken.has(sku) && rank-- === 0) return String(sku);
  }
}
