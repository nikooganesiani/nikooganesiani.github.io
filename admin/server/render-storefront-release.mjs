import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { catalogFromStudio, storefrontDataArtifacts } from './storefront-data.mjs';
import { storefrontSitemaps } from './storefront-sitemap.mjs';
import { prepareOrderOffers } from '../../workers/storefront/order-offers.mjs';
import { categoryBrowseSize } from '../../workers/storefront/category-browse.mjs';
import { categoryBrowseGroups } from './category-browse-plan.mjs';
import { productShelfGroups, storefrontShelfPlan } from './product-shelf-plan.mjs';
import { prepareShelfFiles, shelfBundleArtifact, storefrontProductPageArtifact } from './storefront-shelf-artifacts.mjs';
import storefrontUrls from '../../scripts/storefront-urls.cjs';

const require = createRequire(import.meta.url);
const { generatePages } = require('../../generate_pages.js');
const { renderStorefrontLocales } = require('../../scripts/render-storefront-locales.cjs');
const { optimizeSite } = require('../../scripts/optimize-site.cjs');
const renderer = fileURLToPath(new URL('../../scripts/render-studio-routes.rb', import.meta.url));

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8'
};

export function storefrontProductIds(routes) {
  return routes && new Set(routes.flatMap(route => {
    const match = route.match(/^\/(?:ru\/|en\/)?product\/([A-Za-z0-9_-]+)\/$/);
    return match ? [match[1]] : [];
  }));
}

export async function renderStorefrontRelease({
  document, id, revision, now = Date.now(), root, destination, routes, site = storefrontUrls.siteOrigin,
  ruby = 'ruby', includePublicData = true, offerSecret, indexSearch = false, compressedHtml = false,
  dataProductIds = storefrontProductIds(routes), priceDependencies, sharedProductShelves = false, selectShelf
}) {
  const output = resolve(destination);
  await mkdir(output, { recursive: true });
  if ((await readdir(output)).length) throw new Error('The release render destination must be empty');
  if (routes !== null && (!Array.isArray(routes) || !routes.length)) throw new Error('The release render needs a route selection');
  if (sharedProductShelves && !compressedHtml) throw new Error('Shared product shelves require compressed HTML');

  const catalogs = catalogFromStudio(document, { id, revision, now });
  if (indexSearch) for (const catalog of Object.values(catalogs)) catalog._enkaPublication.search = true;
  if (includePublicData) catalogs.ka._enkaPublication.homeSnapshot = id + ':' + now;
  const offers = offerSecret ? await prepareOrderOffers(catalogs, id, offerSecret, dataProductIds) : {};
  const productsFile = join(output, 'generated-products.json');
  {
    const virtualProducts = {
      georgian: [], localized: [], selectedIds: storefrontProductIds(routes), catalogText: routes?.includes('/llms-full.txt')
    };
    await generatePages({ catalogs, root, now, virtualProducts });
    await writeFile(productsFile, JSON.stringify({ georgian: virtualProducts.georgian, localized: virtualProducts.localized }));
  }
  const routePlan = join(output, 'routes.json');
  const inventoryFile = join(output, 'inventory.json');
  const shelves = productShelfGroups(catalogs.ka.products);
  const sharedShelves = sharedProductShelves ? storefrontShelfPlan(catalogs.ka.products, shelves,
    JSON.parse(await readFile(join(root, '_data/popular_items.json'), 'utf8'))) : [];
  const shelfFiles = prepareShelfFiles(selectShelf ? sharedShelves.filter(selectShelf) : sharedShelves);
  await writeFile(routePlan, JSON.stringify({
    routes, site, inventory: inventoryFile, compressed_html: compressedHtml, products: productsFile,
    ...(priceDependencies?.size ? { price_products: [...priceDependencies.keys()] } : {}),
    category_browse: Object.fromEntries(categoryBrowseGroups(catalogs.ka.products)), browse_size: categoryBrowseSize,
    related_categories: Object.fromEntries(shelves.byCategory), related_subcategories: Object.fromEntries(shelves.bySubcategory),
    related_size: shelves.size, shared_shelf_routes: sharedShelves.map(({ route }) => route), shared_shelves: shelfFiles
  }));
  const rendering = spawnSync(ruby, ['-S', 'bundle', 'exec', 'ruby', renderer, resolve(root), output, routePlan], {
    cwd: root, encoding: 'utf8'
  });
  if (rendering.error) throw rendering.error;
  if (rendering.status !== 0) throw new Error(rendering.stderr || rendering.stdout || 'Storefront render failed');

  await cp(join(root, 'assets'), join(output, 'assets'), { recursive: true });
  const inventory = JSON.parse(await readFile(inventoryFile, 'utf8'));
  if (priceDependencies?.size) {
    for (const { route, priceProducts } of inventory) {
      for (const id of priceProducts || []) priceDependencies.get(id).add(route);
    }
  }
  const sharedBrowserData = renderStorefrontLocales(output, root, {
    routeInventory: inventory, compactProductRoutes: true, compressedHtml, shareBrowserData: true,
    fragments: shelfFiles.flatMap(shelf => shelf.variants.map(({ file }) => ({ file, locale: shelf.locale, origin: site })))
  });
  const buildAssets = optimizeSite(output, { compressedHtml, sharedBrowserData });
  return collectPreparedStorefrontArtifacts(output, inventory, {
    root, site, buildAssets, shelfFiles, compressedHtml, sharedProductShelves,
    publicData: includePublicData && { catalogs, dataProductIds, now, offers }
  });
}

export async function collectPreparedStorefrontArtifacts(output, inventory, {
  root, site, buildAssets, shelfFiles, compressedHtml, sharedProductShelves, publicData
}) {
  const artifacts = {};
  const readArtifact = async (route, file) => {
    const extension = file.slice(file.lastIndexOf('.'));
    if (!contentTypes[extension]) throw new Error('Unknown type for storefront route ' + route);
    if (compressedHtml && extension === '.html') {
      const bodyPath = join(output, file + '.gz');
      const body = await readFile(bodyPath);
      if (sharedProductShelves && storefrontProductIds([route]).size) {
        const assembled = await storefrontProductPageArtifact(bodyPath, body);
        if (assembled) {
          artifacts[route] = assembled;
          return;
        }
      }
      const hash = createHash('sha256').update(body).digest('hex');
      artifacts[route] = { bodyPath, hash, encoding: 'gzip', contentType: contentTypes[extension] };
      return;
    }
    artifacts[route] = {
      body: await readFile(join(output, file)), contentType: contentTypes[extension]
    };
  };
  for (const { route, file, selected } of inventory) {
    if (!selected) continue;
    if (route === '/sitemap.xml') {
      for (const [path, body] of Object.entries(storefrontSitemaps(await readFile(join(output, file), 'utf8'), site))) {
        artifacts[path] = { body, contentType: contentTypes['.xml'] };
      }
    } else await readArtifact(route, file);
  }
  for (const shelf of shelfFiles) artifacts[shelf.route] = await shelfBundleArtifact(shelf, output);
  const compiled = new Set([
    ...Object.keys(buildAssets.bundles), ...Object.values(buildAssets.styles), ...buildAssets.data
  ]);
  for (const url of compiled) await readArtifact(url, url.slice(1));
  const languages = JSON.parse(await readFile(join(root, '_data/i18n.json'), 'utf8'));
  for (const url of Object.values(languages)) await readArtifact(url, url.slice(1));
  await readArtifact('/assets/js/global/order-intake.js', 'assets/js/global/order-intake.js');
  const publicArtifacts = publicData
    ? { ...artifacts, ...storefrontDataArtifacts(publicData.catalogs, site, publicData.dataProductIds, publicData.now) }
    : artifacts;
  for (const artifact of Object.values(publicArtifacts)) {
    if (artifact.bodyPath || artifact.encoding) continue;
    if (Buffer.byteLength(artifact.body) < 512) continue;
    artifact.body = gzipSync(artifact.body);
    artifact.encoding = 'gzip';
  }
  return { ...publicArtifacts, ...publicData?.offers };
}
