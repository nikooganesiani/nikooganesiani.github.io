import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { studioBridgeCall } from '../server/studio-bridge.mjs';
import { StudioRepository } from '../server/studio-repository.mjs';

const readJson = async path => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));

export async function importStudioHistory(repository, archivePath) {
  const { index: { revisions, draftRevision, publishedRevision }, snapshots } = await readJson(archivePath);
  const ids = revisions?.map(row => row.revision);
  if (!ids?.length || ids.length !== new Set(ids).size || ids.some(id => !Number.isSafeInteger(id) || id < 1)
    || !ids.includes(draftRevision) || (publishedRevision && !ids.includes(publishedRevision))
    || !Array.isArray(snapshots) || snapshots.length !== revisions.length) {
    throw new Error('Invalid Studio history inventory');
  }

  for (const [position, metadata] of revisions.entries()) {
    const snapshot = snapshots[position];
    if (snapshot.revision !== metadata.revision || snapshot.savedAt !== metadata.savedAt
      || snapshot.savedBy !== metadata.savedBy || snapshot.message !== metadata.message || !snapshot.document?.catalog) {
      throw new Error(`Studio history metadata mismatch for revision ${metadata.revision}`);
    }
  }
  for (const snapshot of snapshots) await repository.archiveLegacyRevision(snapshot);
  return { archived: snapshots.length, draftRevision, publishedRevision };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [archivePath] = process.argv.slice(2);
  if (!archivePath) throw new Error('Usage: node admin/scripts/import-studio-history.mjs <legacy history archive.json>');
  const repository = new StudioRepository(studioBridgeCall({
    endpoint: process.env.STUDIO_BRIDGE_URL, secret: process.env.STUDIO_BRIDGE_SECRET
  }));
  console.log(JSON.stringify(await importStudioHistory(repository, archivePath)));
}
