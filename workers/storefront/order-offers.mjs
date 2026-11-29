import { readActiveRelease } from './release-storage.mjs';
import { readReleaseJson } from './release-reader.mjs';

export const currentOfferPath = id => '/_offers/current/' + id;
const safeId = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,149}$/;
const tokenPattern = /^([a-zA-Z0-9_-]{1,100})\.([1-9]\d{0,11})\.([a-f0-9]{64})$/;
const utf8 = new TextEncoder();
const offerPayload = (release, id, sku, amount) => utf8.encode(JSON.stringify(['enka-offer-v1', release, id, sku, amount]));

export async function prepareOrderOffers(catalogs, releaseId, secret, productIds = null) {
  if (productIds?.size === 0) return {};
  const key = await crypto.subtle.importKey('raw', utf8.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const tokens = new Map();
  const artifacts = {};
  const offerArtifact = value => ({ body: JSON.stringify(value), contentType: 'application/json' });
  for (const product of catalogs.ka.products) {
    if (productIds && !productIds.has(product.id)) continue;
    const amount = Number(String(product.price).replace(',', '.'));
    const orderable = Number.isSafeInteger(amount) && amount > 0 && amount <= 999999999999
      && ['in_stock', 'მარაგშია'].includes(String(product.stockStatus || 'in_stock').trim());
    const offer = { site_id: product.id, sku: String(product.sku || product.id).trim().toUpperCase(), orderable };
    if (orderable) {
      const signature = await crypto.subtle.sign('HMAC', key, offerPayload(releaseId, offer.site_id, offer.sku, amount));
      const digest = Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, '0')).join('');
      offer.unit_price = amount;
      tokens.set(product.id, releaseId + '.' + amount + '.' + digest);
    }
    artifacts[currentOfferPath(product.id)] = offerArtifact(offer);
  }
  for (const catalog of Object.values(catalogs)) {
    catalog.products = catalog.products.map(product => {
      const token = tokens.get(product.id);
      return token ? { ...product, offer_id: token } : product;
    });
  }
  return artifacts;
}

export async function storefrontOrderOffer(bucket, secret, item, offerId, now = Date.now()) {
  if (!bucket) return null;
  const active = await readActiveRelease(bucket);
  if (!active) return null;
  const id = item?.site_id;
  if (typeof id !== 'string' || !safeId.test(id) || item.quantity !== 1) return { orderable: false };
  const current = await readReleaseJson(bucket, active.id, currentOfferPath(id), now);
  if (!current?.orderable || current.site_id !== id) return { orderable: false, site_id: id };

  let amount = current.unit_price;
  const prior = typeof offerId === 'string' ? tokenPattern.exec(offerId) : null;
  if (secret && prior) {
    const [, releaseId, displayed, digest] = prior;
    const key = await crypto.subtle.importKey('raw', utf8.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const bytes = Uint8Array.from(digest.match(/../g), pair => Number.parseInt(pair, 16));
    const price = Number(displayed);
    if (await crypto.subtle.verify('HMAC', key, bytes, offerPayload(releaseId, id, current.sku, price))) amount = price;
  }
  return { orderable: true, site_id: id, sku: current.sku, unit_price: amount, quantity: 1 };
}
