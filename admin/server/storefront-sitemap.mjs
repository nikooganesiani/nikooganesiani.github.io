const maxUrls = 50_000;
const maxBytes = 50 * 1024 * 1024;
const header = '<?xml version="1.0" encoding="UTF-8"?>';
const namespace = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';

export function storefrontSitemaps(xml, site) {
  const entries = xml.match(/<url>[\s\S]*?<\/url>/g) || [];
  if (entries.length <= maxUrls && Buffer.byteLength(xml) <= maxBytes) return { '/sitemap.xml': xml };
  const start = xml.slice(0, xml.indexOf('<url>')).trimEnd() + '\n';
  const end = '\n</urlset>\n';
  const overhead = Buffer.byteLength(start + end);
  const maps = {};
  let chunk = [];
  let bytes = overhead;
  let number = 0;
  const flush = () => {
    maps['/sitemap-' + ++number + '.xml'] = start + chunk.join('\n') + end;
    chunk = [];
    bytes = overhead;
  };
  for (const entry of entries) {
    const size = Buffer.byteLength(entry) + 1;
    if (size + overhead > maxBytes) throw new Error('An entry is too large for a storefront sitemap');
    if (chunk.length === maxUrls || bytes + size > maxBytes) flush();
    chunk.push(entry);
    bytes += size;
  }
  if (chunk.length) flush();
  if (!number) throw new Error('The storefront sitemap has no recognizable entries');
  const index = Object.keys(maps).map(path => '<sitemap><loc>' + new URL(path, site).href + '</loc></sitemap>');
  return { ...maps, '/sitemap.xml': header + '\n<sitemapindex ' + namespace + '>\n' + index.join('\n') + '\n</sitemapindex>\n' };
}
