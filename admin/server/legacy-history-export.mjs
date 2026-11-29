import { json } from './service.mjs';

export function legacyHistoryExport(store, params) {
  const state = store.getState();
  if (!state) return json({ error: 'История каталога отсутствует.' }, 404);
  const revisions = store.exportHistory();
  const index = { revisions, draftRevision: state.revision, publishedRevision: state.publishedRevision };
  const download = filename => ({ 'Content-Disposition': `attachment; filename="${filename}"` });
  if (params.get('archive') === '1') {
    const encoder = new TextEncoder();
    let cursor = -1;
    const body = new ReadableStream({
      pull(controller) {
        if (cursor === -1) {
          controller.enqueue(encoder.encode(`{"index":${JSON.stringify(index)},"snapshots":[`));
        } else if (cursor < revisions.length) {
          const metadata = revisions[cursor];
          const document = store.revisionJson(metadata.revision);
          if (!document) throw new Error('Incomplete legacy Studio history');
          controller.enqueue(encoder.encode(`${cursor === 0 ? '' : ','}${JSON.stringify(metadata).slice(0, -1)},"document":${document}}`));
        } else {
          controller.enqueue(encoder.encode(']}'));
          controller.close();
        }
        cursor++;
      }
    });
    return new Response(body, { headers: {
      ...download('enka-studio-history-archive.json'), 'Content-Type': 'application/json; charset=utf-8'
    } });
  }
  const selected = params.get('revision');
  if (selected === null) return json(index, 200, download('enka-studio-history.json'));
  const revision = Number(selected);
  const metadata = revisions.find(item => item.revision === revision);
  const snapshot = metadata && store.getRevision(revision);
  return snapshot ? json({ ...metadata, document: snapshot.document }, 200, download(`enka-studio-revision-${revision}.json`))
    : json({ error: 'Версия не найдена.' }, 404);
}
