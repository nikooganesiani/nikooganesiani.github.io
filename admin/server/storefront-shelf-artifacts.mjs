import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

const shelfMarker = /<!--enka-shelf:(\/_shelves\/[A-Za-z0-9/_-]+)-->/g;
const html = 'text/html; charset=utf-8';

export function prepareShelfFiles(shelves) {
  return shelves.map((shelf, index) => {
    const owners = [null, ...new Set(shelf.candidates.slice(0, shelf.cap))];
    return { ...shelf, variants: owners.map((owner, position) => ({
      owner, file: `_shared-shelves/${index}-${position}.fragment`
    })) };
  });
}

function pack(members) {
  const gzip = members.map(member => gzipSync(member));
  return { body: Buffer.concat(gzip), lengths: gzip.map(member => member.length) };
}

export async function shelfBundleArtifact(shelf, output) {
  const pieces = await Promise.all(shelf.variants.map(({ file }) => readFile(join(output, file))));
  const { body, lengths } = pack(pieces);
  const excluded = Object.fromEntries(shelf.variants.slice(1).map(({ owner }, index) => [owner, index + 1]));
  return { body, contentType: html, encoding: 'gzip', shelfBundle: { lengths, excluded } };
}

export async function storefrontProductPageArtifact(bodyPath, source) {
  const markup = gunzipSync(source).toString('utf8');
  const references = [...markup.matchAll(shelfMarker)];
  if (!references.length) return null;
  const parts = [];
  let start = 0;
  for (const marker of references) {
    parts.push(markup.slice(start, marker.index));
    start = marker.index + marker[0].length;
  }
  parts.push(markup.slice(start));
  // A substring of the markup can retain the entire page through the route manifest.
  const shelves = references.map(([, path]) => Buffer.from(path).toString());
  const { body, lengths } = pack(parts);
  // The render directory is private to this publication. Keep one copy of each page on disk.
  await writeFile(bodyPath, body);
  return {
    bodyPath, hash: createHash('sha256').update(body).digest('hex'), encoding: 'gzip', contentType: html,
    pageSections: { lengths, shelves }
  };
}
