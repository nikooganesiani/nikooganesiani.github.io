const productId = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const productPage = /^\/(?:(?:ru|en)\/)?product\/([A-Za-z0-9][A-Za-z0-9_-]*)\/$/;
const shelfRoute = /^\/_shelves\/(ka|ru|en)\/(?:popular|category\/[A-Za-z0-9_-]+|subcategory\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+)$/;

export const privateShelfPath = route => route.startsWith('/_shelves/');

function gzipLengths(lengths, bytes) {
  if (!Array.isArray(lengths) || !lengths.length) return false;
  let offset = 0;
  for (const length of lengths) {
    if (!Number.isSafeInteger(length) || length < 20 || offset + length > bytes.byteLength ||
      bytes[offset] !== 0x1f || bytes[offset + 1] !== 0x8b || bytes[offset + 2] !== 8) return false;
    offset += length;
  }
  return offset === bytes.byteLength;
}

export function productShelfMetadata(route, artifact) {
  const { shelfBundle, pageSections, encoding, status = 200, contentType, body } = artifact;
  if (!shelfBundle && !pageSections && !privateShelfPath(route)) return {};
  if (encoding !== 'gzip' || status !== 200 || !(body instanceof Uint8Array)) {
    throw new Error('Product shelf artifacts must contain gzip members');
  }
  if (privateShelfPath(route)) {
    const excluded = shelfBundle?.excluded;
    if (!shelfRoute.test(route) || pageSections || !gzipLengths(shelfBundle?.lengths, body) ||
      !excluded || typeof excluded !== 'object' || Array.isArray(excluded) ||
      Object.entries(excluded).some(([id, index]) => !productId.test(id) || !Number.isSafeInteger(index) ||
        index < 1 || index >= shelfBundle.lengths.length)) throw new Error('Invalid product shelf bundle');
    return { shelfBundle };
  }
  const owner = productPage.exec(route)?.[1];
  const locale = /^\/(ru|en)\//.exec(route)?.[1] ?? 'ka';
  const { lengths, shelves } = pageSections ?? {};
  if (shelfBundle || !owner || !contentType.startsWith('text/html') || !gzipLengths(lengths, body) ||
    !Array.isArray(shelves) || !shelves.length || shelves.length > 3 || lengths.length !== shelves.length + 1 ||
    shelves.some(path => typeof path !== 'string' || shelfRoute.exec(path)?.[1] !== locale)) {
    throw new Error('Invalid product page sections');
  }
  return { pageSections };
}

export function productShelfSlice(route, { excluded, lengths }) {
  const owner = productPage.exec(route)?.[1];
  const selected = Object.hasOwn(excluded, owner) ? excluded[owner] : 0;
  const start = lengths.slice(0, selected).reduce((offset, length) => offset + length, 0);
  return { start, length: lengths[selected] };
}

export function sliceGzipMembers(bytes, lengths) {
  let start = 0;
  return lengths.map(length => {
    const member = bytes.subarray(start, start + length);
    if (member.byteLength !== length) throw new Error('Truncated storefront HTML object');
    start += length;
    return member;
  });
}

export function streamGzipMembers(members, gzip) {
  if (!gzip) return ReadableStream.from((async function* () {
    for (const bytes of members) {
      yield* new Response(bytes).body.pipeThrough(new DecompressionStream('gzip'));
    }
  })());
  return ReadableStream.from(members);
}
