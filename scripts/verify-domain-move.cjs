const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { parseFragment } = require('parse5');
const { siteOrigin } = require('./storefront-urls.cjs');

const oldOrigin = 'https://enkaelectronics.com.ge';
const sitemapPath = '/sitemap.xml';
const parallelRequests = 6;
const noindex = /\b(?:noindex|none)\b/i;

function urlOnOrigin(value, origin) {
  const url = new URL(value);
  assert.ok(url.origin === origin && !url.username && !url.password && !url.hash, 'Unexpected sitemap URL: ' + value);
  return url;
}

async function get(url) {
  return fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
}

async function requireOk(url) {
  const response = await get(url);
  if (response.status !== 200) {
    await response.body?.cancel();
    throw Error(url + ' returned HTTP ' + response.status + ' (expected 200)');
  }
  return response;
}

function sitemapLocations(xml, origin) {
  const document = parseFragment(xml.trim().replace(/^<\?xml[^>]*\?>\s*/, ''));
  const root = document.childNodes.find(node => node.tagName);
  assert.ok(root?.tagName === 'urlset' || root?.tagName === 'sitemapindex', 'Expected sitemap XML');
  const entryType = root.tagName === 'urlset' ? 'url' : 'sitemap';
  const urls = root.childNodes.filter(node => node.tagName === entryType).map(node => {
    const loc = node.childNodes.find(child => child.tagName === 'loc');
    const value = loc?.childNodes[0]?.value?.trim();
    return urlOnOrigin(value, origin);
  });
  assert.ok(urls.length, 'Empty sitemap');
  return { urls, index: entryType === 'sitemap' };
}

async function sitemapPages(origin) {
  const top = await requireOk(origin + sitemapPath);
  const { urls, index } = sitemapLocations(await top.text(), origin);
  if (!index) return urls;
  const pages = [];
  for (const url of urls) {
    const part = sitemapLocations(await (await requireOk(url)).text(), origin);
    assert.ok(!part.index, 'Sitemap index listed another index: ' + url);
    pages.push(...part.urls);
  }
  return pages;
}

const route = url => url.pathname + url.search;
const attribute = (node, key) => node.attrs.find(item => item.name === key)?.value;

async function checkCanonical(url) {
  const response = await requireOk(url);
  const html = await response.text();
  const headEnd = html.indexOf('</head>');
  assert.ok(headEnd > 0, 'Missing HTML head: ' + url);
  const tags = parseFragment(html.slice(0, headEnd)).childNodes.filter(node => node.tagName);
  const canonicals = tags.filter(node => node.tagName === 'link' && attribute(node, 'rel') === 'canonical');
  assert.deepEqual(canonicals.map(node => attribute(node, 'href')), [url], 'Canonical mismatch: ' + url);
  const robots = tags.filter(node => node.tagName === 'meta' && /^(?:robots|googlebot)$/i.test(attribute(node, 'name') || ''));
  assert.ok(!noindex.test(response.headers.get('X-Robots-Tag') || '') &&
    robots.every(node => !noindex.test(attribute(node, 'content') || '')), 'Indexing disabled: ' + url);
}

async function checkRedirect(from, to) {
  const response = await get(from);
  await response.body?.cancel();
  assert.equal(response.status, 301, 'Expected one HTTP 301 from ' + from);
  assert.equal(new URL(response.headers.get('Location') || '', from).href, to, 'Wrong redirect from ' + from);
}

async function verifyRoutes(routes, verifyRedirects) {
  let cursor = 0;
  const failures = [];
  await Promise.all(Array.from({ length: parallelRequests }, async () => {
    while (cursor < routes.length) {
      const path = routes[cursor++];
      const target = new URL(path, siteOrigin).href;
      try {
        await checkCanonical(target);
        if (verifyRedirects) await checkRedirect(new URL(path, oldOrigin).href, target);
      } catch (error) {
        failures.push(path + ' ' + (error.code === 'ERR_ASSERTION' ? error.message.split('\n')[0] : error.message));
      }
    }
  }));
  if (failures.length) {
    throw Error(failures.length + ' routes failed:\n' + failures.slice(0, 20).join('\n'));
  }
}

async function main(action, baselineFile) {
  assert.ok(baselineFile && ['capture', 'before-redirects', 'after-redirects'].includes(action),
    'Usage: node scripts/verify-domain-move.cjs <capture|before-redirects|after-redirects> <baseline.json>');
  if (action === 'capture') {
    const paths = [...new Set((await sitemapPages(oldOrigin)).map(route))].sort();
    await fs.writeFile(baselineFile, JSON.stringify(paths, null, 2) + '\n', { flag: 'wx' });
    console.log('Captured ' + paths.length + ' legacy sitemap paths.');
    return;
  }

  const baseline = JSON.parse(await fs.readFile(baselineFile));
  assert.ok(Array.isArray(baseline) && baseline.length > 0 && baseline.every(path =>
    typeof path === 'string' && path.startsWith('/') && route(urlOnOrigin(oldOrigin + path, oldOrigin)) === path &&
    new URL(path, siteOrigin).origin === siteOrigin), 'Invalid baseline paths');
  const currentPaths = new Set((await sitemapPages(siteOrigin)).map(route));
  const missing = baseline.filter(path => !currentPaths.has(path));
  assert.ok(missing.length === 0, 'New sitemap lacks ' + missing.length + ' legacy paths: ' + missing.slice(0, 20).join(', '));
  const robots = await (await requireOk(siteOrigin + '/robots.txt')).text();
  assert.ok(robots.split(/\r?\n/).some(line => line.trim() === 'Sitemap: ' + siteOrigin + sitemapPath),
    'robots.txt does not advertise the new sitemap');

  const verifyRedirects = action === 'after-redirects';
  await verifyRoutes(baseline, verifyRedirects);
  if (verifyRedirects) {
    const samplePath = baseline.find(path => path.startsWith('/en/product/')) || '/';
    const sample = new URL(samplePath, siteOrigin);
    for (const key of ['utm_source', 'gclid', 'gbraid', 'wbraid', 'fbclid']) sample.searchParams.set(key, 'migration-probe');
    for (const origin of ['http://enkaelectronics.com.ge', 'https://www.enkaelectronics.com.ge',
      'http://www.enkaelectronics.com.ge', 'https://www.enkashop.ge', 'http://www.enkashop.ge', 'http://enkashop.ge']) {
      await checkRedirect(origin + route(sample), sample.href);
    }
    await checkRedirect(oldOrigin + route(sample), sample.href);
  }
  console.log('Verified ' + baseline.length + ' paths ' + (verifyRedirects ? 'and one-hop redirects.' : 'on the new domain.'));
}

if (require.main === module) {
  main(...process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { main };
