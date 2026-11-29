const pricingFields = ['price', 'oldPrice', 'stockStatus'];
const sameJson = (left, right) => JSON.stringify(left) === JSON.stringify(right);

export function priceAndAvailabilityChanges(before, after, revisions) {
  if (!revisions) return null;
  const { catalog: oldCatalog, ...oldDocument } = before;
  const { catalog: newCatalog, ...newDocument } = after;
  const { products: oldProducts, ...oldMetadata } = oldCatalog;
  const { products: newProducts, ...newMetadata } = newCatalog;
  if (oldProducts.length !== newProducts.length || !sameJson(oldDocument, newDocument) || !sameJson(oldMetadata, newMetadata)) return null;

  const products = [];
  for (const [index, product] of newProducts.entries()) {
    const prior = oldProducts[index];
    if (sameJson(prior, product)) continue;
    if (prior.id !== product.id || !Object.hasOwn(revisions, product.id)) return null;
    const oldDetails = { ...prior };
    const newDetails = { ...product };
    const patch = {};
    for (const field of pricingFields) {
      if (prior[field] !== product[field]) {
        if (!Object.hasOwn(product, field)) return null;
        patch[field] = product[field];
      }
      delete oldDetails[field];
      delete newDetails[field];
    }
    if (!Object.keys(patch).length || !sameJson(oldDetails, newDetails)) return null;
    products.push({ id: product.id, revision: revisions[product.id], patch });
    if (products.length > 250) return null;
  }
  return products.length ? products : null;
}
