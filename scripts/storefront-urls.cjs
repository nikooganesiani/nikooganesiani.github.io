const siteOrigin = 'https://enkashop.ge';
const imageOrigin = 'https://img.enkashop.ge';
const legacyUrl = /https?:\/\/(?:(www|img)\.)?enkaelectronics\.com\.ge(?=[/?#\s"'<>]|$)/gi;

function migrateStorefrontUrls(value) {
  if (typeof value === 'string') {
    return value.replace(legacyUrl, (_, subdomain) => subdomain?.toLowerCase() === 'img'
      ? imageOrigin
      : siteOrigin);
  }
  if (Array.isArray(value)) return value.map(migrateStorefrontUrls);
  if (!value || typeof value !== 'object') return value;
  // Thumbnail variants use the original image URL as an object key.
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    migrateStorefrontUrls(key), migrateStorefrontUrls(item)
  ]));
}

module.exports = { siteOrigin, imageOrigin, migrateStorefrontUrls };
