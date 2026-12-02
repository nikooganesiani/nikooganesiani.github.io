export const storefrontOrigin = 'https://enkashop.ge';
export const legacyStorefrontOrigin = 'https://enkaelectronics.com.ge';
export const storefrontOrigins = new Set([
  storefrontOrigin,
  'https://www.enkashop.ge',
  legacyStorefrontOrigin,
  'https://www.enkaelectronics.com.ge'
]);

export function storefrontPage(value, fallback, expectedOrigin) {
  try {
    const url = new URL(value);
    if (storefrontOrigins.has(url.origin) && (!expectedOrigin || url.origin === expectedOrigin) &&
        url.pathname.length <= 500) return url.origin + url.pathname;
  } catch { /* Use the fallback when the page URL is absent or invalid. */ }
  return fallback + '/';
}
