const { imageOrigin } = require('./storefront-urls.cjs');

const useLegacyBuildOrigins = process.env.STOREFRONT_BUILD_LEGACY_ORIGINS === 'true';
const catalogBuildUrl = process.env.STOREFRONT_CATALOG_URL || (useLegacyBuildOrigins
  ? 'https://api.enkaelectronics.com.ge/catalog'
  : 'https://api.enkashop.ge/catalog');

function imageBuildUrl(value) {
  if (useLegacyBuildOrigins && value.startsWith(imageOrigin + '/')) {
    return 'https://img.enkaelectronics.com.ge' + value.slice(imageOrigin.length);
  }
  return value;
}

module.exports = { catalogBuildUrl, imageBuildUrl };
