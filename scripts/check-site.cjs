const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { parse } = require('parse5');
const root = path.resolve(__dirname, '../_site');
const cssDirectory = path.resolve(__dirname, '../assets/css');
const cssInput = fs.readFileSync(path.join(cssDirectory, 'input.css'), 'utf8');
assert.deepEqual(fs.readdirSync(cssDirectory).sort(), ['home.css', 'home.generated.css', 'input.css', 'style.css'], 'Storefront CSS contains two Tailwind entry points and their built stylesheets');
assert.ok(!/@apply\b|@layer\s+components\b/.test(cssInput), 'Component styling belongs in Tailwind classes on markup');
const manifestPath = path.join(root, 'assets/build-manifest.json');
const assetManifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : null;
if (assetManifest) {
  const { digest } = require('./optimize-site.cjs');
  for (const url of [...Object.keys(assetManifest.bundles), ...Object.values(assetManifest.styles), ...Object.values(assetManifest.lazy ?? {}), ...assetManifest.data]) {
    const content = fs.readFileSync(path.join(root, url));
    assert.equal(path.basename(url).split('.')[0], digest(content), 'Compiled asset content matches its cache key: ' + url);
  }
}
function readPage(file) {
  let value = fs.readFileSync(file, 'utf8');
  if (!assetManifest) return value;
  // Verify actual emitted files, then inspect the original ordered controllers
  // using the build manifest so existing behavioral contracts cover both builds.
  value = value.replace(/<script data-enka-source="([^"]+)">([\s\S]*?)<\/script>/g, (_, source, code) => {
    assert.equal(require('./optimize-site.cjs').digest(code), assetManifest.inline[source], 'Inline critical controller integrity');
    return `<script src="${source}"></script>`;
  });
  value = value.replace(/<script src="(\/assets\/compiled\/[^"?]+\.js)" defer><\/script>/g, (_, url) => {
    if (assetManifest.data.includes(url)) return `<script src="${url}" defer></script>`;
    assert.ok(assetManifest.bundles[url]?.length, 'Known compiled script: ' + url);
    return assetManifest.bundles[url].map(source => `<script src="${source}" defer></script>`).join('\n');
  });
  for (const [source, url] of Object.entries(assetManifest.styles)) value = value.replaceAll(`href="${url}"`, `href="${source}"`);
  for (const [source, url] of Object.entries(assetManifest.lazy ?? {})) value = value.replaceAll(`data-catalog-search-src="${url}"`, `data-catalog-search-src="${source}"`);
  return value;
}
const html = readPage(path.join(root, 'index.html'));
const footerOf = value => value.match(/<footer\b(?=[^>]*\bdata-site-footer\b)[^>]*>[\s\S]*?<\/footer>/)?.[0];
const sharedFooter = footerOf(html);
const footerWithoutLanguageTargets = value => footerOf(value)?.replace(/(<a href=")[^"]+(" class="language-option )/g, '$1$2');
for (const page of ['terms', 'faq']) {
  assert.ok(sharedFooter.includes('href="/info/' + page + '"'), 'Footer links to ' + page);
}
function verifyHeader(value, label, { home = false, listing = false } = {}) {
  const stylesheets = [...value.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)].map(match => match[1]);
  const stylesheet = home ? 'home.generated.css' : 'style.css';
  assert.deepEqual(stylesheets, ['/assets/css/' + stylesheet], label + ': one compiled Tailwind stylesheet');
  const catalogSearch = '/assets/js/global/catalog-search.js';
  assert.equal(value.includes(`src="${catalogSearch}" defer`), listing, label + ': listing loads the search ranker with its other controllers');
  assert.equal(value.includes(`data-catalog-search-src="${catalogSearch}"`), !listing, label + ': search ranker available on demand');
  assert.ok(!/<style\b/i.test(value), label + ': no inline CSS overlays');
  assert.equal((value.match(/id="site-header"/g) || []).length, 1, label + ': one shared header');
  const header = value.match(/<header\b(?=[^>]*\bid="site-header")[^>]*>[\s\S]*?<\/header>/)?.[0];
  assert.ok(header, label + ': shared header markup');
  assert.equal((value.match(/data-theme-toggle\b/g) || []).length, 1, label + ': a single theme switch');
  assert.match(footerOf(value), /data-theme-toggle/, label + ': theme switch is only in footer');
  assert.match(footerOf(value), /type="checkbox" role="switch"/, label + ': accessible native theme switch');
  const themeScript = value.match(/<script\b[^>]*src="\/assets\/js\/global\/theme.js"[^>]*>/g) || [];
  assert.equal(themeScript.length, 1, label + ': one theme controller');
  assert.ok(!/\b(?:defer|async)\b/.test(themeScript[0]), label + ': theme applies before first paint');
  assert.ok(value.indexOf(themeScript[0]) < value.indexOf('rel="stylesheet"'), label + ': theme initializes before CSS');
  assert.match(header, /<form[^>]+role="search"[^>]+action="\/search\/"[^>]+method="get"/, label + ': native search navigation');
  assert.match(header, /<input[^>]+name="result"[^>]+id="searchInput"/, label + ': named search field');
  assert.ok(!header.includes('header-utility'), label + ': compact header without utility strip');
  assert.match(footerOf(value), /href="tel:\+995551178990"/, label + ': direct contact in footer');
  assert.equal((value.match(/src="\/assets\/js\/global\/header.js"/g) || []).length, 1, label + ': one header controller');
  assert.equal((value.match(/src="\/assets\/js\/main\/photo-search.js"/g) || []).length, 1, label + ': one photo search controller');
  assert.equal((value.match(/id="photoSearchModal"/g) || []).length, 1, label + ': one shared photo search dialog');
  assert.match(header, /data-photo-search/, label + ': photo search in the shared header');
  const interfaceIcons = [...value.matchAll(/<svg\b[^>]*\bdata-animated-icon="([^"]+)"[^>]*>[\s\S]*?<\/svg>/g)];
  assert.ok(interfaceIcons.length > 0, label + ': animated interface icons');
  for (const [icon, name] of interfaceIcons) {
    assert.match(icon, /fill="none" stroke="currentColor"/, label + ': outlined icon ' + name);
    assert.match(icon, /<g data-icon-body>\s*<(?:path|circle|rect|line|polygon|polyline)\b/, label + ': icon artwork ' + name);
  }
  for (const file of ['icon-markup', 'animated-icons']) assert.equal((value.match(new RegExp('src="/assets/js/global/' + file + '\\.js"', 'g')) || []).length, 1, label + ': one ' + file + ' script');
  const breadcrumbs = value.match(/<nav\b[^>]*\bdata-breadcrumbs\b[^>]*>[\s\S]*?<\/nav>/)?.[0];
  if (breadcrumbs) {
    for (const [crumb] of breadcrumbs.matchAll(/<li\b[^>]*\bitemprop="itemListElement"[^>]*>[\s\S]*?<\/li>/g)) {
      if (crumb.includes('data-breadcrumb-home')) assert.match(crumb, /data-animated-icon="home"/, label + ': home breadcrumb icon');
      else assert.ok(!/<svg\b/.test(crumb), label + ': text-only category and page breadcrumbs');
    }
    assert.ok(!breadcrumbs.includes('data-breadcrumb-icon'), label + ': no category icon templates');
  }
  assert.ok(!/<script\b[^>]*src="[^"]*\/(?:tf|mobilenet)\.min\.js"/.test(value), label + ': recognition libraries load only after choosing a photo');
  assert.equal((value.match(/data-language-picker\b/g) || []).length, 2, label + ': language selection in header and footer');
  assert.equal((value.match(/src="\/assets\/js\/global\/languages.js"/g) || []).length, 1, label + ': one shared translation controller');
  assert.equal((value.match(/id="site-translation-engine"/g) || []).length, 1, label + ': one translation engine');
  assert.ok(!value.includes('translate.google.com/translate?'), label + ': forms remain on the store origin');
}
verifyHeader(html, 'Homepage', { home: true });
for (const locale of ['ru', 'en']) {
  const localized = readPage(path.join(root, locale, 'index.html'));
  assert.match(localized, /rel="stylesheet" href="\/assets\/css\/home\.generated\.css"/, locale + ' homepage uses the homepage stylesheet');
  assert.match(localized, /data-catalog-search-src="\/assets\/js\/global\/catalog-search\.js"/, locale + ' homepage loads the ranker on demand');
}
assert.ok(sharedFooter, 'Homepage must use the shared footer');
assert.ok(!/{%|{{/.test(html), 'Unrendered Liquid on homepage');
assert.equal((html.match(/<h1\b/g) || []).length, 1, 'Homepage needs one h1');
const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(match => match[1]);
assert.equal(new Set(scripts).size, scripts.length, 'Duplicate scripts');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
assert.equal(new Set(ids).size, ids.length, 'Duplicate DOM IDs');
let checked = 0;
for (const [, resource] of html.matchAll(/(?:href|src)="(\/(?!\/)[^"#]*)"/g)) {
  let resourcePath = resource.split('?')[0];
  if (!resourcePath) resourcePath = '/';
  const file = path.join(root, decodeURIComponent(resourcePath));
  assert.ok([file, file + '.html', path.join(file, 'index.html')].some(candidate => fs.existsSync(candidate)), 'Missing homepage resource: ' + resource);
  checked++;
}
const attribute = (node, name) => node.attrs?.find(item => item.name === name)?.value;
function* descendants(node) {
  yield node;
  for (const child of node.childNodes || []) yield* descendants(child);
}
function verifyRecommendationFeed(scriptingEnabled) {
  const document = parse(html, { scriptingEnabled });
  const feed = [...descendants(document)].find(node => attribute(node, 'id') === 'recommendationFeed');
  const initial = feed?.childNodes.find(node => attribute(node, 'data-recommendation-initial') !== undefined);
  assert.ok(initial && attribute(initial, 'hidden') === undefined, 'The recommendation feed starts with visible HTML');
  const cards = [...descendants(initial)].filter(node => node.tagName === 'article' &&
    attribute(node, 'class')?.split(/\s+/).includes('product-card')).map(node => attribute(node, 'data-product-id'));
  assert.ok(cards.length > 0 && cards.length <= 32 && cards.every(Boolean), 'The initial recommendation cards have a bounded set of product IDs');
  return new Set(cards);
}
const initialRecommendations = verifyRecommendationFeed(true);
assert.deepEqual(verifyRecommendationFeed(false), initialRecommendations, 'The same initial products render with and without JavaScript');
assert.ok(!/data-personalization-controls|id="recommendationInterests"|data-recommendation-hide/.test(html), 'Homepage recommendations must not require configuring interests');
const recommendationCatalog = JSON.parse(html.match(/id="recommendationCatalog">([\s\S]*?)<\/script>/)?.[1] || 'null');
assert.ok(Array.isArray(recommendationCatalog) && recommendationCatalog.length > 0, 'Offline recommendations contain a valid embedded catalog');
assert.equal(new Set(recommendationCatalog.map(product => String(product.id))).size, recommendationCatalog.length, 'Embedded recommendation IDs are unique');
assert.deepEqual(new Set(recommendationCatalog.map(product => String(product.id))), initialRecommendations, 'Offline recommendation data matches the rendered cards');
assert.ok(!html.includes('Halloween'), 'Outdated promo campaign on homepage');
for (const forbidden of ['admin', 'node_modules', 'scripts', 'tests', 'vendor', '.local', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) {
  assert.ok(!fs.existsSync(path.join(root, forbidden)), 'Development file published: ' + forbidden);
}
console.log('Homepage artifact verified: ' + checked + ' local references, unique scripts and IDs, rendered product fallback.');

const productsDir = path.join(root, 'product');
let productCount = 0;
for (const entry of fs.readdirSync(productsDir, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const file = path.join(productsDir, entry.name, 'index.html');
  const productHtml = readPage(file);
  const label = 'Product ' + entry.name + ': ';
  verifyHeader(productHtml, label);
  assert.equal(footerWithoutLanguageTargets(productHtml), footerWithoutLanguageTargets(html), label + 'footer must match the shared homepage footer');
  assert.match(productHtml, /<nav\b[^>]*\sdata-breadcrumbs\b/, label + 'shared breadcrumbs');
  assert.ok(!/{%|{{/.test(productHtml), label + 'unrendered Liquid');
  assert.equal((productHtml.match(/<h1\b/g) || []).length, 1, label + 'needs one h1');
  const productIds = [...productHtml.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(productIds).size, productIds.length, label + 'duplicate DOM IDs');
  const productScripts = [...productHtml.matchAll(/<script[^>]+src="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(productScripts).size, productScripts.length, label + 'duplicate scripts');
  const head = productHtml.match(/<head>[\s\S]*?<\/head>/)?.[0];
  for (const property of ['og:title', 'og:type', 'og:image', 'og:url']) assert.equal((head.match(new RegExp('property="' + property + '"', 'g')) || []).length, 1, label + property + ' must be unique in head');
  assert.match(head, /property="og:type" content="product"/, label + 'product social metadata');
  assert.match(head, /rel="preload" as="image"/, label + 'preload primary image in head');
  const schema = JSON.parse(productHtml.match(/<script type="application\/ld\+json" id="productSchema">([\s\S]*?)<\/script>/)[1]);
  assert.equal(schema['@type'], 'Product', label + 'product schema');
  assert.ok(schema.name && schema.sku, label + 'schema identity');
  assert.ok(schema.image.length && schema.image.every(img => /^https?:\/\//.test(img) && !img.includes('youtube.com')), label + 'schema photo URLs');
  if (schema.offers) {
    assert.ok(Number(schema.offers.price) > 0, label + 'positive offer price');
    assert.equal(schema.offers.priceCurrency, 'GEL');
    const stock = productHtml.match(/id="productData"[^>]+data-stock="([^"]*)"/)?.[1];
    const canBuy = stock === 'in_stock' || stock === 'მარაგშია';
    assert.equal(schema.offers.availability, 'https://schema.org/' + (canBuy ? 'InStock' : 'OutOfStock'), label + 'availability matches purchase state');
  }
  for (const id of ['inlineName', 'inlinePhone', 'inlineOrderError', 'submitInlineOrderBtn', 'productAvailability', 'imageZoomModal']) assert.ok(productIds.includes(id), label + 'missing ' + id);
  assert.match(productHtml, /<label for="inlineName"/, label + 'name label');
  assert.match(productHtml, /<form\b[^>]*id="inlineOrderForm"[\s\S]*?href="\/info\/terms"[\s\S]*?<\/form>/, label + 'purchase terms linked from the order form');
  assert.match(productHtml, /<label for="inlinePhone"/, label + 'phone label');
  assert.ok(!productHtml.includes('/img/no-image.png'), label + 'broken fallback image');
  for (const [, resource] of productHtml.matchAll(/(?:href|src)="(\/(?!\/)[^"#]*)"/g)) {
    const localPath = decodeURIComponent(resource.split('?')[0] || '/');
    const target = path.join(root, localPath);
    assert.ok([target, target + '.html', path.join(target, 'index.html')].some(candidate => fs.existsSync(candidate)), label + 'missing local resource ' + resource);
  }
  productCount++;
}
assert.ok(productCount > 0, 'No product pages built');
const notFound = readPage(path.join(root, '404.html'));
verifyHeader(notFound, '404');
assert.equal(footerWithoutLanguageTargets(notFound), footerWithoutLanguageTargets(html), '404 uses the shared footer');
assert.match(notFound, /<meta name="robots" content="noindex, follow">/, '404 stays out of the index');
for (const file of fs.readdirSync(root, { recursive: true })) {
  assert.doesNotMatch(path.basename(file), /^HANDOFF-.*\.md$/i, 'Internal document published: ' + file);
}
const guide = fs.readFileSync(path.join(root, 'llms.txt'), 'utf8');
for (const [, href] of guide.matchAll(/\]\((https:\/\/enkaelectronics\.com\.ge\/[^)]+)\)/g)) {
  const target = path.join(root, new URL(href).pathname);
  const files = [target, target + '.html', path.join(target, 'index.html')];
  assert.ok(files.some(file => fs.statSync(file, { throwIfNoEntry: false })?.isFile()), 'Broken llms.txt link: ' + href);
}
const catalogText = fs.readFileSync(path.join(root, 'llms-full.txt'), 'utf8');
const catalogEntries = catalogText.split(/^### /m).slice(1);
assert.equal(catalogEntries.length, productCount, 'Text catalog must include every product');
for (const entry of catalogEntries) {
  assert.match(entry, /^- \*\*კატეგორია\*\*:[ \t]+[^\s/]/m, 'Missing category: ' + entry.split('\n')[0]);
}
console.log('Verified ' + productCount + ' product pages: metadata, schema, availability, forms, unique scripts/IDs and local links.');
for (const page of ['category', 'search']) {
  const pageHtml = readPage(path.join(root, page, 'index.html'));
  verifyHeader(pageHtml, page, { listing: true });
  assert.equal(footerWithoutLanguageTargets(pageHtml), footerWithoutLanguageTargets(html), page + ': footer must match the shared homepage footer');
  assert.ok(!/{%|{{/.test(pageHtml), page + ': rendered Liquid');
  assert.equal((pageHtml.match(/<h1\b/g) || []).length, 1, page + ': one h1');
  const listingIds = [...pageHtml.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(listingIds).size, listingIds.length, page + ': unique IDs');
  const listingScripts = [...pageHtml.matchAll(/<script[^>]+src="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(listingScripts).size, listingScripts.length, page + ': unique scripts');
  assert.ok(listingScripts.includes('/assets/js/main/catalog-listing.js'), page + ': shared listing controller');
  assert.ok(listingScripts.includes('/assets/js/main/' + page + 'page.js'), page + ': correct page entry');
  assert.ok(!listingScripts.includes('/assets/js/main/' + (page === 'search' ? 'category' : 'search') + 'page.js'), page + ': no unrelated page controller');
  assert.match(pageHtml, /id="listingStatus"[^>]+role="status"/, page + ': announced results');
  assert.match(pageHtml, /<input type="radio" name="listing-sort"/, page + ': accessible sorting choices');
  assert.match(pageHtml, /<div\b(?=[^>]*\bid="mobileFilterModal")(?=[^>]*\brole="dialog")(?=[^>]*\baria-labelledby="mobileFilterTitle")[^>]*>/, page + ': shared filter dialog');
  for (const id of ['minPrice', 'maxPrice']) assert.ok(pageHtml.includes('for="' + id + '"'), page + ': label for ' + id);
  for (const id of ['minPrice', 'maxPrice']) assert.match(pageHtml, new RegExp('<input id="' + id + '"[^>]+inputmode="numeric"[^>]+step="1"'), page + ': whole lari input ' + id);
  assert.match(pageHtml, /id="listingMobileFacets"/, page + ': shared facets can move into the mobile dialog');
  assert.match(pageHtml, new RegExp('rel="canonical" href="https://enkaelectronics.com.ge/' + page + '/"'), page + ': canonical URL');
  assert.ok(pageHtml.match(/<meta name="description" content="([^"]+)"/)?.[1].length > 60, page + ': useful description');
  assert.doesNotMatch(pageHtml, /<nav\b[^>]*\sdata-breadcrumbs\b|schema\.org\/BreadcrumbList/, page + ': no breadcrumb navigation');
  if (page === 'search') {
    assert.match(pageHtml, /<meta name="robots" content="noindex, follow">/, page + ': search excluded from indexing');
    assert.ok(!fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8').includes('/search/'), page + ': search excluded from sitemap');
    assert.ok(!pageHtml.includes('id="listingSearchForm"'), 'Search uses the shared storefront search');
  } else assert.match(pageHtml, /<noscript>[\s\S]*class="product-card(?:\s|")/, page + ': usable catalog without JavaScript');
  for (const [, resource] of pageHtml.matchAll(/(?:href|src)="(\/(?!\/)[^"#]*)"/g)) {
    const target = path.join(root, decodeURIComponent(resource.split('?')[0] || '/'));
    assert.ok([target, target + '.html', path.join(target, 'index.html')].some(candidate => fs.existsSync(candidate)), page + ': missing local resource ' + resource);
  }
}
assert.ok(!html.includes('/assets/js/main/catalog-listing.js'), 'Homepage must not load listing controllers');
console.log('Shared footer verified on product, category and search pages. Breadcrumbs verified on product pages.');
const infoDescriptions = new Set();
for (const page of ['about', 'contacts', 'delivery', 'warranty', 'terms', 'faq', 'privacy']) {
  const value = readPage(path.join(root, 'info', page + '.html'));
  const label = 'Info ' + page;
  verifyHeader(value, label);
  assert.ok(!/{%|{{/.test(value), label + ': rendered Liquid');
  assert.equal((value.match(/<h1\b/g) || []).length, 1, label + ': one h1');
  const infoIds = [...value.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(infoIds).size, infoIds.length, label + ': unique IDs');
  const infoScripts = [...value.matchAll(/<script[^>]+src="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(infoScripts).size, infoScripts.length, label + ': unique scripts');
  assert.ok(infoScripts.indexOf('/assets/js/global/privacy.js') < infoScripts.indexOf('/capi.js'), label + ': consent loads before analytics');
  assert.match(value, /href="\/assets\/css\/style.css"/, label + ': shared Tailwind stylesheet');
  assert.ok(!/href="\/assets\/css\/(?:info|product)\.css"/.test(value), label + ': no standalone component stylesheet');
  assert.match(value, /<nav\b[^>]*\sdata-breadcrumbs\b/, label + ': shared breadcrumbs');
  const nav = value.match(/<nav\b(?=[^>]*\bdata-info-nav\b)[^>]*>[\s\S]*?<\/nav>/)?.[0];
  assert.equal((nav?.match(/aria-current="page"/g) || []).length, 1, label + ': one active information link');
  assert.match(nav, new RegExp('href="/info/' + page + '" aria-current="page"'), label + ': correct active page');
  if (page === 'terms') {
    const seller = value.match(/<section\b[^>]*aria-labelledby="terms-contact"[\s\S]*?<\/section>/)?.[0];
    const changes = value.match(/<section\b[^>]*aria-labelledby="terms-changes"[\s\S]*?<\/section>/)?.[0];
    assert.match(seller, /href="mailto:[^"]+"/, label + ': seller email');
    assert.match(changes, /href="tel:[^"]+"/, label + ': order changes phone number');
  }
  const description = value.match(/<meta name="description" content="([^"]+)"/)?.[1];
  assert.ok(description?.length > 40, label + ': useful description');
  assert.ok(!infoDescriptions.has(description), label + ': distinct description');
  infoDescriptions.add(description);
  assert.match(value, new RegExp('rel="canonical" href="https://enkaelectronics.com.ge/info/' + page + '"'), label + ': canonical URL resolves directly');
  for (const [, href] of value.matchAll(/(?:href|src)="(\/(?!\/)[^"]*)"/g)) {
    const url = new URL(href.replace(/&amp;/g, '&'), 'https://enkaelectronics.com.ge');
    const target = path.join(root, decodeURIComponent(url.pathname));
    const resolved = [target, target + '.html', path.join(target, 'index.html')].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
    assert.ok(resolved, label + ': missing resource ' + href);
    if (url.hash) assert.ok(fs.readFileSync(resolved, 'utf8').includes('id="' + url.hash.slice(1) + '"'), label + ': missing anchor ' + href);
  }
  for (const [, fragment] of value.matchAll(/href="#([^"]+)"/g)) assert.ok(infoIds.includes(fragment), label + ': missing in-page anchor ' + fragment);
  for (const [, attributes] of value.matchAll(/<a\b([^>]*target="_blank"[^>]*)>/g)) assert.match(attributes, /rel="noopener noreferrer"/, label + ': safe external link');
}
console.log('Information pages verified: metadata, navigation, unique IDs/scripts, local resources, anchors and download.');
console.log('Shared header and native search verified on homepage, all products, category, search and information pages.');
