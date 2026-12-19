const fs = require('node:fs');
const path = require('node:path');
const { parse } = require('parse5');
const createTranslator = require('../assets/js/global/i18n.js');
const { readHtml, writeHtml } = require('./storefront-html.cjs');

const languages = ['ka', 'ru', 'en'];
const localizedAttributes = new Set(['placeholder', 'aria-label', 'aria-roledescription', 'title', 'alt', 'data-count-label', 'data-name', 'data-title', 'content']);
const exactContent = new Set(['product-specs', 'product-highlights', 'product-name']);
const escapeText = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttribute = value => escapeText(value).replace(/"/g, '&quot;');
const attr = (node, name) => node.attrs?.find(attribute => attribute.name === name)?.value;
const parseHTML = html => parse(html, { sourceCodeLocationInfo: true, scriptingEnabled: false });

function* descendants(node) {
  yield node;
  for (const child of node.childNodes || []) yield* descendants(child);
}

function* pages(directory, suffix) {
  for (const file of fs.readdirSync(directory, { withFileTypes: true })) {
    const target = path.join(directory, file.name);
    if (file.isDirectory() && file.name !== 'assets') yield* pages(target, suffix);
    else if (file.isFile() && file.name.endsWith(suffix)) yield target;
  }
}

function renderStorefrontLocales(destination = path.resolve(__dirname, '../_site'), source = path.resolve(__dirname, '..'), {
  routeInventory = [], compactProductRoutes = false, compressedHtml = false, shareBrowserData = false, fragments = []
} = {}) {
  if (fs.existsSync(path.join(destination, 'assets/build-manifest.json'))) return;
  const dictionary = JSON.parse(fs.readFileSync(path.join(source, 'assets/i18n/translations.json'), 'utf8'));
  const studioPath = path.join(source, '_data/studio.json');
  const store = fs.existsSync(studioPath) ? JSON.parse(fs.readFileSync(studioPath, 'utf8')).store : undefined;
  const translators = Object.fromEntries(languages.map(locale => [locale, createTranslator(locale, dictionary, store)]));

  const routes = new Map();
  const registered = new Map();
  const groups = new Map();
  const register = (route, canonical, locale, noindex) => {
    const base = locale === 'ka' ? canonical : canonical.slice(locale.length + 1) || '/';
    if (!languages.includes(locale)) return base;
    registered.set(route, { base, locale, noindex });
    if (canonical === route) {
      if (!groups.has(base)) groups.set(base, {});
      groups.get(base)[locale] = route;
    }
    return base;
  };
  const rendered = routeInventory.filter(page => page.selected && page.file.endsWith('.html'));
  const useInventory = rendered.length > 0 && rendered.every(page => page.canonicalUrl);
  for (const page of routeInventory) {
    const { route, canonical, canonicalUrl, locale, selected, noindex } = page;
    const url = canonicalUrl ? new URL(canonicalUrl) : null;
    const base = register(route, url?.pathname ?? canonical, locale, noindex);
    if (useInventory && selected && url && languages.includes(locale)) {
      const file = path.join(destination, page.file + (compressedHtml ? '.gz' : ''));
      routes.set(route, { file, url, base, locale, noindex, canonical: url.pathname === route });
    }
  }
  if (!useInventory) {
    for (const file of pages(destination, compressedHtml ? '.html.gz' : '.html')) {
      const html = readHtml(file);
      const headEnd = html.indexOf('</head>');
      if (headEnd < 0) continue;
      const nodes = [...descendants(parse(html.slice(0, headEnd + 7)))];
      const locale = attr(nodes.find(node => node.tagName === 'html'), 'data-enka-locale');
      if (!languages.includes(locale)) continue;
      const canonical = nodes.find(node => node.tagName === 'link' && attr(node, 'rel') === 'canonical');
      const url = new URL(attr(canonical, 'href'));
      const relative = path.relative(destination, compressedHtml ? file.slice(0, -3) : file).split(path.sep).join('/');
      const route = '/' + relative.replace(/(^|\/)index\.html$/, '$1').replace(/^((?:(?:ru|en)\/)?info\/.+)\.html$/, '$1');
      const noindex = nodes.some(node => node.tagName === 'meta' && attr(node, 'name') === 'robots' && /\bnoindex\b/i.test(attr(node, 'content')));
      const base = register(route, url.pathname, locale, noindex);
      routes.set(route, { file, url, base, locale, noindex, canonical: url.pathname === route });
    }
  }
  for (const { file, locale, origin } of fragments) {
    routes.set(file, { file: path.join(destination, file), url: new URL(origin), locale, noindex: true, canonical: false });
  }
  const linksByLocale = {};
  const serializedRoutes = {};
  const serializedProducts = {};
  const georgianProducts = compactProductRoutes
    ? [...registered].filter(([route, page]) => page.locale === 'ka' && route.startsWith('/product/')).map(([route]) => route)
    : [];
  for (const locale of languages.slice(1)) {
    linksByLocale[locale] = Object.fromEntries([...registered].flatMap(([route, page]) => {
      const target = groups.get(page.base)?.[locale];
      if (page.locale !== 'ka' || !target || /\/_browse\/\d+\/$/.test(route)) return [];
      return route.startsWith('/info/') ? [[route, target], [route + '.html', target]] : [[route, target]];
    }));
    const browserLinks = compactProductRoutes
      ? Object.fromEntries(Object.entries(linksByLocale[locale]).filter(([route]) => !route.startsWith('/product/')))
      : linksByLocale[locale];
    serializedRoutes[locale] = JSON.stringify(browserLinks).replace(/</g, '\\u003c');
    if (compactProductRoutes) {
      const available = georgianProducts.filter(route => Object.hasOwn(linksByLocale[locale], route));
      const defaultAvailable = available.length >= georgianProducts.length / 2;
      const exceptions = defaultAvailable
        ? georgianProducts.filter(route => !Object.hasOwn(linksByLocale[locale], route))
        : available;
      serializedProducts[locale] = JSON.stringify({ defaultAvailable, exceptions }).replace(/</g, '\\u003c');
    }
  }
  for (const [route, page] of routes) {
    const { file, url, base, locale, noindex } = page;
    const html = readHtml(file);
    const document = parseHTML(html);
    const alternates = groups.get(base);
    const browsePage = route.match(/\/_browse\/(\d+)\/$/)?.[1];
    const t = translators[locale].t;
    const edits = [];
    const rewriteAttribute = (node, attribute, value) => {
      const start = node.sourceCodeLocation?.attrs?.[attribute.name];
      if (start && attribute.value !== value) edits.push({ ...start, replacement: attribute.name + '="' + escapeAttribute(value) + '"' });
    };

    function visit(node, excluded = false) {
      const tag = node.tagName;
      const location = node.sourceCodeLocation;
      const classes = attr(node, 'class')?.split(/\s+/) || [];
      const skip = excluded || ['script', 'style', 'textarea'].includes(tag) || attr(node, 'translate') === 'no' ||
        classes.includes('notranslate') || classes.some(value => exactContent.has(value)) ||
        attr(node, 'data-catalog-content') !== undefined || attr(node, 'data-product-name') !== undefined;
      if (node.nodeName === '#text' && location && !skip && locale !== 'ka') {
        const translated = t(node.value);
        if (translated !== node.value) edits.push({ ...location, replacement: escapeText(translated) });
      }
      if (tag === 'head' && location?.endTag && page.canonical && !noindex && alternates &&
          !node.childNodes.some(child => child.tagName === 'link' && attr(child, 'hreflang'))) {
        const entries = languages.filter(code => alternates[code] && !registered.get(alternates[code]).noindex)
          .map(code => [code, alternates[code]]);
        if (entries.length > 1) {
          if (entries.some(([code]) => code === 'ka')) entries.push(['x-default', alternates.ka]);
          const replacement = entries.map(([code, target]) =>
            '    <link rel="alternate" hreflang="' + code + '" href="' + escapeAttribute(new URL(target, url).href) + '">\n'
          ).join('');
          edits.push({ startOffset: location.endTag.startOffset, endOffset: location.endTag.startOffset, replacement });
        }
      }
      if (!shareBrowserData && tag === 'script' && locale !== 'ka' && node.childNodes[0]?.value?.trimStart().startsWith('window.CATALOG_STRUCTURE =')) {
        const productRoutes = compactProductRoutes
          ? 'window.ENKA_NATIVE_PRODUCT_ROUTES = ' + serializedProducts[locale] + ';\n' : '';
        edits.push({ startOffset: location.endTag.startOffset, endOffset: location.endTag.startOffset,
          replacement: 'window.ENKA_LOCALIZED_ROUTES = ' + serializedRoutes[locale] + ';\n' + productRoutes });
      }
      for (const attribute of node.attrs || []) {
        const { name, value } = attribute;
        if (tag === 'a' && name === 'href' && attr(node, 'data-language') !== undefined) {
          const code = attr(node, 'data-language');
          const destination = alternates?.[code];
          rewriteAttribute(node, attribute, destination && browsePage ? destination + '?browse=' + browsePage : destination || value);
        } else if (locale !== 'ka' && (name === 'href' && tag === 'a' || name === 'action' && tag === 'form') && !attr(node, 'hreflang')) {
          if (!/^(?:\/[^/]|\/$|https?:)/i.test(value) || !URL.canParse(value, url)) continue;
          const link = new URL(value, url);
          if (link.origin !== url.origin) continue;
          let target = linksByLocale[locale][link.pathname] || linksByLocale[locale][link.pathname + '/'];
          if (attr(node, 'download') !== undefined && link.pathname === '/assets/documents/withdrawal-form.txt') {
            target = '/assets/documents/withdrawal-form.' + locale + '.txt';
          }
          if (target) rewriteAttribute(node, attribute, target + link.search + link.hash);
        } else if (locale !== 'ka' && localizedAttributes.has(name) && (!skip || tag === 'img' && name === 'alt' && !excluded)) {
          rewriteAttribute(node, attribute, t(value));
        }
      }
      for (const child of node.childNodes || []) visit(child, skip);
    }
    visit(document);
    if (edits.length) {
      let last = 0;
      const parts = [];
      for (const edit of edits.sort((a, b) => a.startOffset - b.startOffset)) {
        parts.push(html.slice(last, edit.startOffset), edit.replacement);
        last = edit.endOffset;
      }
      parts.push(html.slice(last));
      writeHtml(file, parts.join(''));
    }
  }
  console.log('Rendered ' + [...routes.values()].filter(page => page.locale !== 'ka').length + ' RU/EN HTML pages.');
  if (shareBrowserData) {
    const labels = fs.readFileSync(path.join(source, '_data/storefront_products.json'), 'utf8').replace(/</g, '\\u003c');
    return Object.fromEntries(languages.map(locale => [locale, [
      'window.ENKA_CATALOG_LABELS_BY_LOCALE = ' + labels + ';',
      'window.ENKA_CATALOG_LABELS = window.ENKA_CATALOG_LABELS_BY_LOCALE[' + JSON.stringify(locale) + '];',
      ...(locale === 'ka' ? [] : [
        'window.ENKA_LOCALIZED_ROUTES = ' + serializedRoutes[locale] + ';',
        'window.ENKA_NATIVE_PRODUCT_ROUTES = ' + serializedProducts[locale] + ';'
      ])
    ].join('\n')]));
  }
}

module.exports = { renderStorefrontLocales };
if (require.main === module) renderStorefrontLocales();
