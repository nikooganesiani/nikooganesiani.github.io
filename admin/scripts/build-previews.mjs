// Run after the normal storefront build. Only inert markup, presentation classes
// and the card renderer enter Studio. No storefront scripts, orders or analytics.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { parse, serializeOuter } from 'parse5';
import { transformSync } from 'esbuild';

const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const emit = (file, value) => writeFileSync(new URL('../public/assets/' + file, import.meta.url), value);
const attr = (node, key) => node.attrs?.find(item => item.name === key)?.value;
const walk = function* (root) {
  yield root;
  for (const child of root.childNodes || []) yield* walk(child);
};
const find = (node, predicate) => [...walk(node)].find(predicate);
const id = (node, key) => find(node, item => attr(item, 'id') === key);
const has = (node, key) => find(node, item => attr(item, key) !== undefined);
const cls = (node, key) => find(node, item => attr(item,'class')?.split(' ').includes(key));
const tag = (node, name) => find(node, item => item.tagName === name);
const remove = node => { if (node) node.parentNode.childNodes = node.parentNode.childNodes.filter(item => item !== node); };
const empty = node => { if (node) node.childNodes = []; };
const firstOnly = node => { node.childNodes = [node.childNodes.find(n => n.tagName)]; };
const site = '_site/';
const products = readdirSync(new URL('../../_site/product/', import.meta.url), { withFileTypes:true });
for (const locale of ['ka','ru','en']) {
  let overview;
  for (const directory of products.filter(entry => entry.isDirectory())) {
    const route = site + (locale === 'ka' ? '' : locale + '/') + 'product/' + directory.name + '/index.html';
    const candidate = has(parse(read(route)), 'data-product-overview');
    if (candidate && id(candidate,'thumbStrip') && id(candidate,'galleryDots') && cls(candidate,'product-highlights') &&
        tag(cls(candidate,'product-intro'),'a')?.parentNode.tagName === 'p' && !id(candidate,'productVideo')) {
      overview = candidate;
      break;
    }
  }
  if (!overview) throw new Error('Build a product with photos, brand and specs for ' + locale);
  const shell = overview.parentNode;
  shell.childNodes = [overview];
  remove(id(overview,'productData'));
  remove(id(overview,'productFaq'));
  remove(tag(overview,'noscript'));
  remove(has(overview,'data-product-stock'));
  for (const node of [...walk(cls(overview,'product-section-nav'))]) {
    if (node.tagName === 'a' && !['#productDescription','#productSpecifications'].includes(attr(node,'href'))) remove(node);
  }
  for (const name of ['thumbStrip','mainGalleryTrack','galleryDots']) firstOnly(id(overview,name));
  firstOnly(tag(id(overview,'specsBlock'),'dl'));
  for (const node of [tag(has(overview,'data-product-sku'),'span'), has(overview,'data-product-name'),
    tag(cls(overview,'product-intro'),'a'), cls(overview,'product-highlights'), id(overview,'galleryCounter'),
    has(overview,'data-product-price'),has(overview,'data-product-old-price'),id(overview,'saleBadge'),
    id(overview,'productAvailability'),cls(overview,'product-description'),tag(id(overview,'specsBlock'),'dt'),
    tag(id(overview,'specsBlock'),'dd'),tag(has(overview,'data-product-offer').parentNode.childNodes.find(n=>n.tagName==='a'),'strong')]) empty(node);
  for (const node of walk(shell)) {
    if (!node.attrs) continue;
    if (attr(node, 'data-delivery-value') !== undefined || attr(node, 'data-delivery-summary') !== undefined) empty(node);
    if (node.tagName === 'form') node.tagName = node.nodeName = 'div';
    node.attrs = node.attrs.filter(({name}) => !/^(on|src|href|name$|value$|style$|alt$|title$|aria-label$|data-compare-toggle|data-original|data-src)/.test(name));
    if (node.tagName === 'input') node.attrs.push({ name:'readonly', value:'' });
  }
  const html = serializeOuter(shell).replace(/>\s+</g,'><').trim();
  if (/https?:\/\/(?!www.w3.org)|<script|<form|<iframe|<style|[0-9a-f]{64}\.webp/i.test(html)) throw new Error('Unexpected content in preview shell');
  emit('preview-' + locale + '.html', html);
}

const css = read('assets/css/style.css').replaceAll(/\/fonts\/GoogleSansVariable(?:Core|Full)-v1\.woff2/g, '/assets/GoogleSansVariable.woff2');
emit('preview.css',css);
emit('no-image.svg',read('img/no-image.svg'));
const source = read('assets/js/product/card.js');
const renderer = source.slice(source.indexOf('const FALLBACK_IMAGE'),source.indexOf('function loadCardSlide'));
if (!renderer.includes('window.createProductCardHTML')) throw new Error('Update the Studio card renderer extractor');
const icons = JSON.parse(read('_data/icons.json'));
const getClass = (path,pattern) => read(path).match(pattern)[1];
const styles = {
  categorySection: getClass('_includes/homepage/mini-categories.html',/<section class="([^"]+)"/),
  categories: getClass('_includes/homepage/mini-categories.html',/<ul class="([^"]+)"/),
  allCategories: getClass('_includes/homepage/mini-categories.html',/data-all-categories[^]*?class="([^"]+)"/),
  home: getClass('index.html',/data-home-layout class="([^"]+)"/)
};
const subset = Object.fromEntries(['expand','heart','compare','menu','chevron-down','chevron-left','chevron-right'].map(key => [key,icons[key]]));
const card = `export const classes = ${JSON.stringify(styles)};
const icons = ${JSON.stringify(subset)};
export function storefrontIcon(name,size) {
  return '<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[name]+'</svg>';
}
export function makeCardRenderer(window) {
  ${renderer.replace(/ (?:onclick|onerror)="[^"]*"/g,'')}
  return window.createProductCardHTML;
}`;
emit('preview-card.js', '// Generated by admin/scripts/build-previews.mjs from the storefront.\n' + transformSync(card,{format:'esm',charset:'utf8'}).code.replace(/^[ \t]+$/gm, ''));
