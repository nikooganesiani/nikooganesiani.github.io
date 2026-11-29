const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { transformSync } = require('esbuild');
const { readHtml, writeHtml } = require('./storefront-html.cjs');

const digest = value => crypto.createHash('sha256').update(value).digest('hex').slice(0, 16);
// The default script format preserves top-level identifiers for other scripts and HTML handlers.
const minify = code => transformSync(code, { minify: true, charset: 'utf8', target: 'es2020', legalComments: 'inline' }).code;
function optimizeSite(root = path.resolve(__dirname, '../_site'), { compressedHtml = false, sharedBrowserData } = {}) {
  const manifestPath = path.join(root, 'assets/build-manifest.json');
  const index = path.join(root, compressedHtml ? 'index.html.gz' : 'index.html');
  if (fs.existsSync(manifestPath) && fs.existsSync(index) && readHtml(index).includes('data-enka-source=')) {
    return JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  }
  const directory = path.join(root, 'assets/compiled');
  fs.mkdirSync(directory, { recursive: true });
  const manifest = { bundles: {}, styles: {}, lazy: {}, inline: {}, data: [] };
  const transformed = new Map();
  const emitted = new Set();
  const storefrontScripts = new Map();
  function emit(code, extension, sources) {
    const url = '/assets/compiled/' + digest(code) + '.' + extension;
    if (!emitted.has(url)) {
      fs.writeFileSync(path.join(root, url), code);
      emitted.add(url);
    }
    if (sources) manifest.bundles[url] = sources;
    return url;
  }
  const ranker = '/assets/js/global/catalog-search.js';
  const emitRanker = () => manifest.lazy[ranker] ||= emit(minify(fs.readFileSync(path.join(root, ranker), 'utf8')), 'js', [ranker]);
  for (const name of ['style.css', 'home.generated.css']) {
    const source = '/assets/css/' + name;
    const file = path.join(root, source);
    if (name === 'style.css' || fs.existsSync(file)) manifest.styles[source] = emit(fs.readFileSync(file), 'css');
  }
  // Local service mocks and the analytics script's DOM identity stay intact.
  const excluded = new Set(['/assets/js/main/config.js', '/assets/js/global/order-intake.js', '/capi.js']);
  const boundaries = new Set(['/assets/js/main/catalog-listing.js', '/assets/js/global/mobile-nav.js', '/assets/js/global/recommendation-engine.js']);
  const script = /<script src="(\/[^"?]+\.js)" defer><\/script>/g;
  let pages = 0;
  function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (entry.name !== 'assets') visit(file); continue; }
      if (!entry.name.endsWith(compressedHtml ? '.html.gz' : '.html')) continue;
      let html = readHtml(file);
      html = html.replaceAll(`data-catalog-search-src="${ranker}"`, () => `data-catalog-search-src="${emitRanker()}"`)
        .replaceAll(`<script src="${ranker}" defer></script>`, () => `<script src="${emitRanker()}" defer></script>`);
      const standalone = new Set([...excluded, ...Object.values(manifest.lazy)]);
      const locale = sharedBrowserData ? html.match(/<html\b[^>]*\bdata-enka-locale="(ka|ru|en)"/)?.[1] : '';
      // Shared build-time store data belongs in the browser cache, rather than
      // being parsed from a fresh copy of every product and information page.
      html = html.replace(/<script>\s*(window\.CATALOG_STRUCTURE\s*=[\s\S]*?)<\/script>/g, (_, code) => {
        const key = (locale || '') + '\n' + code;
        if (!storefrontScripts.has(key)) {
          const url = emit(minify(code + '\n' + (sharedBrowserData?.[locale] || '')), 'js');
          storefrontScripts.set(key, url);
          if (!manifest.data.includes(url)) manifest.data.push(url);
        }
        const url = storefrontScripts.get(key);
        return `<script src="${url}" defer></script>`;
      });
      const theme = '/assets/js/global/theme.js';
      const themeTag = `<script src="${theme}"></script>`;
      if (html.includes(themeTag)) {
        const code = minify(fs.readFileSync(path.join(root, theme), 'utf8')).replace(/<\/script/gi, '<\\/script');
        manifest.inline[theme] = digest(code);
        html = html.replace(themeTag, () => `<script data-enka-source="${theme}">${code}</script>`);
      }
      const matches = [...html.matchAll(script)];
      const groups = []; let group = [];
      for (const match of matches) {
        const previous = group.at(-1);
        if (standalone.has(match[1]) || manifest.data.includes(match[1]) || boundaries.has(match[1]) || (previous && html.slice(previous.index + previous[0].length, match.index).trim())) {
          if (group.length) groups.push(group);
          group = [];
        }
        if (!standalone.has(match[1]) && !manifest.data.includes(match[1])) group.push(match);
      }
      if (group.length) groups.push(group);
      for (const items of groups.reverse()) {
        const sources = items.map(match => match[1]);
        const key = sources.join('\n');
        if (!transformed.has(key)) transformed.set(key, minify(sources.map(source => fs.readFileSync(path.join(root, source), 'utf8')).join('\n;\n')));
        const code = transformed.get(key);
        const url = emit(code, 'js', sources);
        const start = items[0].index; const last = items.at(-1);
        html = html.slice(0, start) + `<script src="${url}" defer></script>` + html.slice(last.index + last[0].length);
      }
      html = html.replace(/href="(\/assets\/css\/[^"]+\.css)"/g, (attribute, source) => (
        manifest.styles[source] ? `href="${manifest.styles[source]}"` : attribute
      ));
      writeHtml(file, html); pages++;
    }
  }
  visit(root);
  fs.writeFileSync(path.join(root, 'assets/build-manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`Optimized ${pages} pages; ${Object.keys(manifest.bundles).length} shared JavaScript bundles.`);
  return manifest;
}
module.exports = { optimizeSite, digest };
if (require.main === module) optimizeSite();
