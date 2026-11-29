import { catalogDiff, validateDocument } from '../public/model.js';
import { blogLocales } from '../public/blog-model.js';
import { readActiveRelease, readReleaseManifest } from '../../workers/storefront/release-storage.mjs';
import { ApiError, publicationErrors } from './service.mjs';
import { changesFromStudioDocument } from './diff-studio-document.mjs';

function productRevisions(entries) {
  return Object.fromEntries(entries.filter(row => row.kind === 'product').map(row => [row.key, row.revision]));
}

export class PostgresStudioService {
  constructor(repository, bucket, { environment, templateVersion, allowPublish, dispatch, pagedCatalog = false }) {
    this.repository = repository;
    this.bucket = bucket;
    this.environment = environment;
    this.templateVersion = templateVersion;
    this.allowPublish = allowPublish;
    this.dispatch = dispatch;
    this.pagedCatalog = pagedCatalog;
    this.store = {
      history: async () => (await repository.history()).map(row => ({
        revision: row.revision, savedAt: row.saved_at, savedBy: row.editor, message: row.message
      }))
    };
  }

  async view(draft) {
    const [snapshot, published, history] = await Promise.all([
      draft ?? this.repository.snapshot(), this.published(), this.store.history()
    ]);
    return {
      document: snapshot.document, revision: snapshot.revision,
      productRevisions: snapshot.productRevisions ?? productRevisions(snapshot.entries),
      publishedRevision: published.manifest?.draftRevision ?? 0,
      publishedAt: published.active?.activatedAt ?? null,
      updatedAt: history[0]?.savedAt ?? null, updatedBy: history[0]?.savedBy ?? null,
      pending: null
    };
  }

  async published() {
    const active = this.bucket ? await readActiveRelease(this.bucket) : null;
    return { active, manifest: active ? await readReleaseManifest(this.bucket, active.id) : null };
  }

  async history() {
    const [current, legacy] = await Promise.all([this.store.history(), this.repository.legacyHistory()]);
    return [...current, ...legacy.map(row => ({ ...row, source: 'legacy' }))];
  }

  async checkedDraft(expectedRevision) {
    const draft = await this.repository.snapshot();
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== draft.revision) {
      throw new ApiError(409, 'Каталог уже изменён в другой вкладке. Загрузите свежую версию.', {
        currentRevision: draft.revision, code: 'REVISION_CONFLICT'
      });
    }
    return draft;
  }

  async save(body, identity) {
    const current = await this.checkedDraft(body.expectedRevision);
    const errors = validateDocument(body.document);
    if (errors.length) throw new ApiError(422, 'Проверьте данные черновика.', errors);
    const changes = await changesFromStudioDocument(body.document, current.entries);
    if (changes.length === 0) return this.view(current);
    const result = await this.repository.edit({
      commandId: body.commandId || crypto.randomUUID(),
      editor: identity, message: String(body.message || 'Сохранение черновика').slice(0, 300),
      baseRevision: current.revision, changes
    });
    const revisions = productRevisions(current.entries);
    for (const { kind, key, content } of changes) {
      if (kind !== 'product') continue;
      if (content === null) delete revisions[key];
      else revisions[key] = result.revision;
    }
    return this.view({ document: body.document, revision: result.revision, productRevisions: revisions });
  }

  async restore(body, identity) {
    const revision = Number(body.revision);
    const legacy = body.source === 'legacy';
    if (!Number.isSafeInteger(revision) || revision < 1 || (!legacy && revision > body.expectedRevision)) {
      throw new ApiError(422, 'Выберите сохранённую версию.');
    }
    const saved = legacy ? await this.repository.legacyHistory(revision) : await this.repository.snapshot(revision);
    if (!saved) throw new ApiError(404, 'Версия не найдена.');
    const { document } = saved;
    return this.save({ ...body, document, message: 'Восстановление версии ' + revision + ' в черновик' }, identity);
  }

  async review(draft) {
    if (this.pagedCatalog && !draft) {
      const published = await this.published();
      const publishedRevision = published.manifest?.draftRevision ?? 0;
      const summary = await this.repository.publicationReview(publishedRevision);
      const [current, previous] = await Promise.all([
        this.repository.catalogMetadata(summary.revision),
        publishedRevision ? this.repository.catalogMetadata(publishedRevision) : null
      ]);
      const { storeChanges, blogChanges } = catalogDiff(previous?.document, current.document);
      return { ...summary, storeChanges, blogChanges, publishedRevision, errors: [] };
    }
    const [snapshot, published] = await Promise.all([draft ?? this.repository.snapshot(), this.published()]);
    const publishedRevision = published.manifest?.draftRevision ?? 0;
    const previous = publishedRevision ? (await this.repository.snapshot(publishedRevision)).document : null;
    const blogSlugs = Object.fromEntries((previous?.blog || []).filter(article => article.status === 'published').map(article => [article.id, article.slug]));
    const errors = publicationErrors({ document: snapshot.document, blogSlugs }, { legacyLimits: false });
    return {
      ...catalogDiff(previous, snapshot.document), errors, revision: snapshot.revision, publishedRevision,
      productCount: snapshot.document.catalog.products.length
    };
  }

  async publish(body, identity) {
    if (!this.allowPublish || !this.bucket || !this.templateVersion) {
      throw new ApiError(503, 'Публикация готовых страниц ещё не подключена.');
    }
    if (!body.publicationId) throw new ApiError(422, 'Отсутствует идентификатор публикации.');
    const existing = await this.repository.publication(body.publicationId);
    if (existing) {
      await this.dispatch?.(existing);
      return { publication: existing };
    }
    const draft = this.pagedCatalog ? await this.repository.page('catalog', { limit: 1 }) : await this.checkedDraft(body.expectedRevision);
    if (draft.revision !== body.expectedRevision) throw new ApiError(409, 'Каталог уже изменён в другой вкладке. Загрузите свежую версию.');
    if (!this.pagedCatalog) {
      const review = await this.review(draft);
      if (review.errors.length) throw new ApiError(422, 'Проверьте черновик перед публикацией.', review.errors);
      if (this.environment === 'production' && hasLocalMedia(draft.document)) {
        throw new ApiError(422, 'Загрузите тестовые изображения в рабочее хранилище перед публикацией.');
      }
    }
    const { active } = await this.published();
    const publication = await this.repository.enqueuePublication({
      id: body.publicationId, revision: draft.revision, active, editor: identity, templateVersion: this.templateVersion
    });
    await this.dispatch?.(publication);
    return { publication };
  }
}

export function hasLocalMedia(document) {
  const local = value => new URL(value || '/', 'https://local.invalid').pathname.startsWith('/media/');
  return document.catalog.products.some(product => product.images.some(local))
    || document.blog?.some(article => article.status === 'published' && (local(article.cover)
      || blogLocales.some(locale => {
        const edition = article.editions[locale];
        return (locale === 'ka' || edition?.enabled) && edition.blocks.some(block => block.type === 'image' && local(block.url));
      })));
}
