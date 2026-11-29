import { materializeStudioDocument, partitionStudioDocument } from './studio-document.mjs';

export const studioKinds = [
  'catalog', 'product', 'translation', 'attribute', 'store', 'category',
  'campaign', 'hero', 'home_block', 'interface_string', 'company', 'article', 'media'
];

export class StudioRepository {
  constructor(call) {
    this.call = call;
  }

  page(kind, { after = null, limit = 100, revision = null } = {}) {
    return this.call('enka_studio_page', {
      p_kind: kind, p_after: after, p_limit: limit, p_at_revision: revision
    });
  }

  entry(kind, key, revision = null) {
    return this.call('enka_studio_entry', { p_kind: kind, p_key: key, p_at_revision: revision });
  }

  productVersions(entries) {
    return this.call('enka_studio_product_versions', { p_entries: entries });
  }

  catalogPage({ page = 1, limit = 8, query = '', category = '', stockOnly = false, sort = 'default', translationOnly = false } = {}) {
    return this.call('enka_studio_catalog_page', {
      p_page: page, p_limit: limit, p_query: query, p_category: category, p_stock_only: stockOnly, p_sort: sort,
      p_translation_only: translationOnly
    });
  }

  async catalogWorkspace(options) {
    const page = await this.catalogPage(options);
    const { document } = await this.catalogMetadata(page.revision);
    return { revision: page.revision, document, page };
  }

  async catalogMetadata(revision) {
    const value = await this.call('enka_studio_catalog_metadata', { p_at_revision: revision });
    return { ...value, document: materializeStudioDocument(value.entries) };
  }

  productScope(ids, revision, includePosition, checkRemaining) {
    return this.call('enka_studio_product_scope', { p_ids: ids, p_at_revision: revision, p_include_position: includePosition, p_check_remaining: checkRemaining });
  }

  edit({ commandId, editor, message, changes, baseRevision = null }) {
    return this.call('enka_studio_edit', {
      p_command_id: commandId, p_editor: editor, p_message: message, p_changes: changes, p_base_revision: baseRevision
    });
  }

  history({ before = null, limit = 50 } = {}) {
    return this.call('enka_studio_history', { p_before: before, p_limit: limit });
  }

  legacyHistory(revision = null) {
    return this.call('enka_studio_legacy_history', { p_revision: revision });
  }

  archiveLegacyRevision({ revision, savedAt, savedBy, message, document }) {
    return this.call('enka_studio_archive_legacy_revision', {
      p_revision: revision, p_saved_at: savedAt, p_saved_by: savedBy, p_message: message, p_document: document
    });
  }

  changes(after, atRevision) {
    return this.call('enka_studio_changes', { p_after: after, p_at_revision: atRevision });
  }

  linkSkus(products) {
    return this.call('enka_studio_link_skus', { p_products: products });
  }

  prepareSearch(revision, cards) {
    return this.call('enka_studio_prepare_search', { p_revision: revision, p_cards: cards });
  }

  enqueuePublication({ id, revision, templateVersion, active, editor }) {
    return this.call('enka_studio_enqueue_publication', {
      p_id: id, p_draft_revision: revision, p_template_version: templateVersion,
      p_parent_release_id: active?.id ?? null, p_parent_etag: active?.etag ?? null, p_requested_by: editor
    });
  }

  publication(id) {
    return this.call('enka_studio_publication', { p_id: id });
  }

  publicationReview(publishedRevision) {
    return this.call('enka_studio_publication_review', { p_published_revision: publishedRevision });
  }

  claimPublication(templateVersion) {
    return this.call('enka_studio_claim_publication', templateVersion ? { p_template_version: templateVersion } : {});
  }

  renewPublication(job) {
    return this.call('enka_studio_renew_publication', { p_id: job.id, p_lease_id: job.lease_id });
  }

  checkpointPublication(job, stage, result = null) {
    return this.call('enka_studio_checkpoint_publication', {
      p_id: job.id, p_lease_id: job.lease_id, p_stage: stage, p_result: result
    });
  }

  async *snapshotPages(revision = null, kinds = studioKinds) {
    let selected = revision;
    for (const kind of kinds) {
      let after = null;
      do {
        const page = await this.page(kind, { after, revision: selected, limit: 200 });
        selected = page.revision;
        yield { revision: selected, kind, entries: page.entries };
        after = page.next;
      } while (after !== null);
    }
  }

  async snapshot(revision = null, base = null, kinds = studioKinds) {
    if (base && Number.isSafeInteger(revision) && base.revision <= revision) {
      const byKey = new Map(base.entries.map(entry => [entityKey(entry), entry]));
      const changes = [];
      let cursor = base.revision;
      while (cursor < revision) {
        const next = await this.changes(cursor, revision);
        if (!next.revision || next.revision <= cursor) throw new Error('A Studio snapshot change is missing');
        for (const entry of next.entries) {
          const key = entityKey(entry);
          changes.push({ before: byKey.get(key) ?? null, after: entry });
          if (entry.content === null) byKey.delete(key);
          else byKey.set(key, entry);
        }
        cursor = next.revision;
      }
      const entries = [...byKey.values()];
      return { revision, entries, changes, document: materializeStudioDocument(entries) };
    }
    let selected = revision;
    const entries = [];
    for await (const page of this.snapshotPages(revision, kinds)) {
      selected = page.revision;
      entries.push(...page.entries.map(entry => ({ ...entry, kind: page.kind })));
    }
    return { revision: selected, entries, changes: null, document: materializeStudioDocument(entries) };
  }
}

// The backup's command IDs are deterministic for a given source and batch. A lost
// response leaves the completed batches safe to replay when the importer restarts.
export async function importStudioBackup(repository, backup, { editor, onProgress } = {}) {
  if (typeof editor !== 'string' || !editor.trim()) throw new Error('A Studio import requires an editor');
  const document = backup.document ?? backup;
  const entries = await partitionStudioDocument(document);
  const keys = new Set(entries.map(entityKey));
  if (keys.size !== entries.length) throw new Error('Duplicate entity in Studio backup');
  const bytes = new TextEncoder().encode(JSON.stringify(backup));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const fingerprint = hex(new Uint8Array(digest));
  const batchSize = 100;
  let revision = 0;
  for (let offset = 0; offset < entries.length; offset += batchSize) {
    const batch = entries.slice(offset, offset + batchSize);
    const changes = batch.map(entry => ({ ...entry, expected_revision: 0 }));
    const commandId = await backupCommandId(fingerprint, offset / batchSize);
    const saved = await repository.edit({
      commandId, editor, message: `Импорт резервной копии Studio · ${fingerprint.slice(0, 12)}`, changes
    });
    revision = saved.revision;
    onProgress?.({ revision, imported: offset + batch.length, total: entries.length });
  }
  return { revision, imported: entries.length, fingerprint };
}

const hex = bytes => Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
const entityKey = entry => JSON.stringify([entry.kind, entry.key]);

async function backupCommandId(fingerprint, batchIndex) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`studio-backup:${fingerprint}:${batchIndex}`));
  const bytes = new Uint8Array(digest, 0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const value = hex(bytes);
  return [value.slice(0, 8), value.slice(8, 12), value.slice(12, 16), value.slice(16, 20), value.slice(20)].join('-');
}
