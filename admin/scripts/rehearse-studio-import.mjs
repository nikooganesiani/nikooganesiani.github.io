import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { importStudioBackup, StudioRepository } from '../server/studio-repository.mjs';
import { localStudioDatabase } from './local-studio-database.mjs';
import { PostgresStudioService } from '../server/postgres-studio-service.mjs';
import { prepareStorefrontSearch } from '../server/prepare-storefront-search.mjs';
import { catalogFromStudio } from '../server/storefront-data.mjs';
import { importStudioHistory } from './import-studio-history.mjs';
import { patchStudioProductPricing } from '../server/studio-product-pricing.mjs';
import { saveCatalogWorkspace } from '../server/studio-catalog-editor.mjs';
import { coverage, LOCALES, validateDocument } from '../public/model.js';

const [erpDirectory, backupFile, mode, archivePath] = process.argv.slice(2);
const productCount = mode === '--legacy-history' ? undefined : mode;
if (!erpDirectory || !backupFile) {
  throw new Error('Usage: node admin/scripts/rehearse-studio-import.mjs <ERP checkout> <Studio backup> [synthetic product total | --legacy-history archive.json]');
}

const backup = JSON.parse((await readFile(backupFile, 'utf8')).replace(/^\uFEFF/, ''));
const document = backup.document ?? backup;
if (productCount !== undefined) {
  const total = Number(productCount);
  const originals = document.catalog.products.slice();
  if (!Number.isSafeInteger(total) || total < originals.length) throw new Error('Invalid synthetic product total');
  for (let index = originals.length; index < total; index++) {
    const source = originals[index % originals.length];
    const id = `synthetic-${String(index).padStart(6, '0')}`;
    document.catalog.products.push({ ...source, id, sku: `SYNTHETIC-${index}` });
    for (const language of Object.values(document.translations)) {
      const translations = language.products;
      if (translations?.[source.id]) translations[id] = translations[source.id];
    }
  }
}
const { db, repository, call } = await localStudioDatabase(erpDirectory);
try {
  const editor = 'Studio import rehearsal';
  let interrupted = false;
  const repositoryWithLostResponse = new StudioRepository(async (name, args) => {
    const result = await call(name, args);
    if (name === 'enka_studio_edit' && !interrupted) {
      interrupted = true;
      throw new Error('Simulated lost response');
    }
    return result;
  });
  await assert.rejects(() => importStudioBackup(repositoryWithLostResponse, backup, { editor }), /Simulated lost response/);

  const started = performance.now();
  const imported = await importStudioBackup(repository, backup, { editor });
  const importedMs = performance.now() - started;
  const importedAgain = await importStudioBackup(repository, backup, { editor });
  assert.deepEqual(importedAgain, imported, 'Replaying the same backup must keep every original revision');
  const readStarted = performance.now();
  const snapshot = await repository.snapshot(imported.revision);
  const snapshotMs = performance.now() - readStarted;
  assert.deepEqual(snapshot.document, document);

  const edits = {};
  let search;
  if (mode === '--legacy-history') {
    const archived = await importStudioHistory(repository, archivePath);
    assert.deepEqual(await importStudioHistory(repository, archivePath), archived);
    const { snapshots } = JSON.parse(await readFile(archivePath, 'utf8'));
    const service = new PostgresStudioService(repository, null, { environment: 'staging' });
    assert.equal((await service.history()).filter(row => row.source === 'legacy').length, archived.archived);
    for (const item of snapshots) assert.deepEqual((await repository.legacyHistory(item.revision)).document, item.document);
    const older = snapshots.find(item => item.revision !== archived.draftRevision);
    const restored = await service.restore({ expectedRevision: snapshot.revision, revision: older.revision, source: 'legacy' }, editor);
    assert.deepEqual((await repository.snapshot(restored.revision)).document, older.document);
    assert.deepEqual((await repository.snapshot(snapshot.revision)).document, document);
    edits.legacyHistory = { ...archived, restored: older.revision };
    const page = await repository.catalogPage({ limit: 8 });
    const product = page.entries[0];
    const key = JSON.stringify(['ru', product.product.id]);
    const previousTranslation = await repository.entry('translation', key);
    await repository.edit({ commandId: crypto.randomUUID(), editor, message: 'Catalog directory rehearsal', changes: [{
      kind: 'translation', key, expected_revision: previousTranslation?.revision ?? 0, position: 0,
      content: { value: { fields: { name: { text: 'Уникальное имя для проверки', source: product.product.name, approved: true } }, specs: {} } }
    }] });
    const translated = await repository.catalogPage({ query: 'Уникальное имя' });
    assert.equal(translated.entries.length, 1);
    assert.equal(translated.entries[0].product.id, product.product.id);
    await repository.edit({ commandId: crypto.randomUUID(), editor, message: 'Directory removal rehearsal', changes: [{
      kind: 'product', key: product.product.id, expected_revision: product.revision, position: product.position, content: null
    }] });
    assert.equal((await repository.catalogPage({ query: 'Уникальное имя' })).entries.length, 0);
    assert.equal((await repository.catalogPage()).total, page.total - 1);
    edits.catalogDirectory = 'translation changes update search, removed products leave the directory';
  } else if (productCount === undefined) {
    const archivedDocument = structuredClone(document);
    archivedDocument.catalog.products[0].price = '47';
    const archive = {
      revision: 14, savedAt: '2026-11-28T10:00:00.000Z', savedBy: 'Archive rehearsal',
      message: 'Archived before migration', document: archivedDocument
    };
    assert.deepEqual(await repository.archiveLegacyRevision(archive), { revision: 14 });
    assert.deepEqual(await repository.archiveLegacyRevision(archive), { revision: 14 });
    await assert.rejects(() => repository.archiveLegacyRevision({ ...archive, message: 'Different revision' }), { code: '23505' });
    await db.exec('set role anon');
    await assert.rejects(() => repository.legacyHistory(14), { code: '42501' });
    await db.exec('set role service_role');

    const service = new PostgresStudioService(repository, null, { environment: 'staging' });
    assert.equal((await service.history()).at(-1).source, 'legacy');
    const restored = await service.restore({ expectedRevision: snapshot.revision, revision: archive.revision, source: 'legacy' }, editor);
    assert.equal(restored.revision, snapshot.revision + 1);
    assert.deepEqual(restored.document, archivedDocument);
    assert.deepEqual((await repository.snapshot(snapshot.revision)).document, document);
    edits.legacyHistory = 'exact restore, immutable source, idempotent archive';
  }
  if (productCount !== undefined) {
    const validationStarted = performance.now();
    assert.deepEqual(validateDocument(snapshot.document, true, { legacyLimits: false }), []);
    edits.validationMs = Math.round(performance.now() - validationStarted);
    const pageStarted = performance.now();
    const page = await repository.catalogPage({ limit: 8 });
    const pageMs = Math.round(performance.now() - pageStarted);
    assert.equal(page.total, snapshot.document.catalog.products.length);
    assert.deepEqual(page.entries.map(entry => entry.product.id), snapshot.document.catalog.products.slice(0, 8).map(product => product.id));
    const workspace = await repository.catalogWorkspace({ limit: 8 });
    assert.deepEqual(workspace.page, page);
    assert.equal(workspace.document.catalog.products.length, 0);
    assert.deepEqual(workspace.document.store, snapshot.document.store);
    assert.deepEqual(workspace.document.attributes, snapshot.document.attributes);
    const translationsStarted = performance.now();
    const translations = await repository.catalogPage({ translationOnly: true, limit: 8 });
    const translationMs = Math.round(performance.now() - translationsStarted);
    const needsTranslation = snapshot.document.catalog.products.filter(product =>
      LOCALES.some(locale => coverage(snapshot.document, product, locale).state !== 'approved'));
    assert.equal(translations.filtered, needsTranslation.length);
    assert.deepEqual(translations.entries.map(entry => entry.product.id), needsTranslation.slice(0, 8).map(product => product.id));
    edits.translationPage = { elapsedMs: translationMs, bytes: Buffer.byteLength(JSON.stringify(translations)), pending: translations.filtered };
    const last = snapshot.document.catalog.products.at(-1);
    const exact = await repository.catalogPage({ query: last.sku, limit: 8 });
    assert.ok(exact.entries.some(entry => entry.product.id === last.id));
    edits.catalogPage = { pageMs, products: page.entries.length, bytes: Buffer.byteLength(JSON.stringify(page)), total: page.total };
    const [existing] = page.entries;
    const created = { ...existing.product, id: 'rehearsal-created', sku: 'STUDIO-REHEARSAL' };
    const existingEdit = { ...existing.product, name: existing.product.name + ' revised' };
    const request = {
      commandId: crypto.randomUUID(), expectedRevision: page.revision, attributes: {},
      products: [
        { id: existing.product.id, revision: existing.revision, product: existingEdit, translations: {
          ru: { fields: { name: { text: 'Новая редактура', source: existingEdit.name, approved: true } }, specs: {} }
        } },
        { id: created.id, revision: 0, product: created, translations: {} }
      ]
    };
    const workspaceStarted = performance.now();
    const saved = await saveCatalogWorkspace(repository, request, editor);
    edits.workspaceSave = { elapsedMs: Math.round(performance.now() - workspaceStarted), bytes: Buffer.byteLength(JSON.stringify(request)) };
    assert.deepEqual(await saveCatalogWorkspace(repository, request, editor), saved);
    await assert.rejects(() => saveCatalogWorkspace(repository, { ...request, commandId: crypto.randomUUID() }, editor), { code: '40001' });
    const next = await repository.catalogPage();
    assert.equal(next.entries[0].product.id, created.id);
    assert.equal(next.entries[1].product.name, existingEdit.name);
    assert.equal((await repository.catalogPage({ query: 'Новая редактура' })).entries[0].product.id, existingEdit.id);
    await saveCatalogWorkspace(repository, {
      commandId: crypto.randomUUID(), expectedRevision: next.revision, attributes: {},
      products: [{ id: created.id, revision: next.entries[0].revision, product: null, translations: {} }]
    }, editor);
    assert.equal((await repository.catalogPage()).total, page.total);
    const summaryStarted = performance.now();
    const summary = await repository.publicationReview(page.revision);
    assert.equal(summary.productCount, page.total);
    assert.equal(summary.changedCount, 1);
    assert.equal(summary.addedCount, 0);
    assert.equal(summary.removedCount, 0);
    assert.equal(summary.translationsChanged, true);
    edits.publicationReview = { elapsedMs: Math.round(performance.now() - summaryStarted), bytes: Buffer.byteLength(JSON.stringify(summary)) };
    const settingsBase = await repository.catalogMetadata(summary.revision);
    const source = 'საცდელი ტექსტი გამოშვებისთვის';
    const settingEdit = {
      commandId: crypto.randomUUID(), expectedRevision: settingsBase.revision, products: [], attributes: {},
      settings: {
        company: { ...settingsBase.document.store.company, hours: 'Fixture hours' },
        strings: [{ source, value: { en: 'Release rehearsal text' } }]
      }
    };
    const settingsSaved = await saveCatalogWorkspace(repository, settingEdit, editor);
    const settingsAfter = await repository.catalogMetadata(settingsSaved.revision);
    assert.equal(settingsAfter.document.store.company.hours, 'Fixture hours');
    assert.deepEqual(settingsAfter.document.store.strings[source], { en: 'Release rehearsal text' });
    assert.deepEqual(await saveCatalogWorkspace(repository, settingEdit, editor), settingsSaved);
    const savedRows = await db.query('select kind::text from studio.entry_versions where revision = $1 order by kind::text', [settingsSaved.revision]);
    assert.deepEqual(savedRows.rows, [{ kind: 'company' }, { kind: 'interface_string' }]);
    edits.scopedSettings = { entries: savedRows.rows.length, bytes: Buffer.byteLength(JSON.stringify(settingEdit)) };
    const [article] = settingsAfter.document.blog || [];
    if (article) {
      const articleEdit = {
        commandId: crypto.randomUUID(), expectedRevision: settingsSaved.revision, products: [], attributes: {},
        articles: [{ id: article.id, article: { ...article, author: 'Scoped article rehearsal' } }]
      };
      const articleStarted = performance.now();
      const articleSaved = await saveCatalogWorkspace(repository, articleEdit, editor);
      assert.deepEqual(await saveCatalogWorkspace(repository, articleEdit, editor), articleSaved);
      const savedVersions = await db.query('select kind::text, entity_key from studio.entry_versions where revision = $1', [articleSaved.revision]);
      assert.deepEqual(savedVersions.rows, [{ kind: 'article', entity_key: article.id }]);
      const afterArticles = (await repository.catalogMetadata(articleSaved.revision)).document.blog;
      assert.deepEqual(afterArticles, settingsAfter.document.blog.map(item => item.id === article.id ? articleEdit.articles[0].article : item));
      edits.scopedArticle = { entries: savedVersions.rows.length, bytes: Buffer.byteLength(JSON.stringify(articleEdit)), elapsedMs: Math.round(performance.now() - articleStarted) };
    }
    const recordEdit = async (label, kind, entries, changeValue) => {
      const commandId = crypto.randomUUID();
      const changes = entries.map(entry => ({
        kind, key: entry.key, expected_revision: entry.revision, position: entry.position,
        content: { value: changeValue(entry.content.value) }
      }));
      const started = performance.now();
      const result = await repository.edit({ commandId, editor, message: label, changes });
      const elapsedMs = performance.now() - started;
      const { rows: [totals] } = await db.query(
        'select count(*)::integer as rows from studio.entry_versions where revision = $1',
        [result.revision]
      );
      assert.equal(totals.rows, entries.length);
      return { rows: totals.rows, elapsedMs: Math.round(elapsedMs), payloadBytes: Buffer.byteLength(JSON.stringify(changes)) };
    };
    const [firstProduct] = (await repository.page('product', { limit: 1 })).entries;
    edits.product = await recordEdit('Single product', 'product', [firstProduct], product => ({ ...product, price: '125' }));
    const [firstHero] = (await repository.page('hero', { limit: 1 })).entries;
    if (firstHero) edits.banner = await recordEdit('Banner', 'hero', [firstHero], hero => ({ ...hero, enabled: !hero.enabled }));
    const [company] = (await repository.page('company', { limit: 1 })).entries;
    if (company) edits.contact = await recordEdit('Contact', 'company', [company], value => ({ ...value, hours: 'Fixture hours' }));

    const batches = [];
    let after = null;
    for (let index = 0; index < 5; index++) {
      const page = await repository.page('product', { after, limit: 200 });
      batches.push(page.entries);
      after = page.next;
    }
    const started = performance.now();
    const bulk = [];
    for (const rows of batches) {
      const request = { commandId: crypto.randomUUID(), products: rows.map(row => ({
        id: row.key, revision: row.revision, patch: { price: '119', oldPrice: null, stockStatus: 'out_of_stock' }
      })) };
      const receipt = await patchStudioProductPricing(repository, request, editor);
      const { rows: [totals] } = await db.query(
        'select count(*)::integer as rows from studio.entry_versions where revision = $1 and kind = \'product\'',
        [receipt.revision]
      );
      assert.equal(totals.rows, request.products.length);
      bulk.push({ rows: totals.rows, payloadBytes: Buffer.byteLength(JSON.stringify(request)), request, receipt });
    }
    edits.bulk = {
      rows: bulk.reduce((total, item) => total + item.rows, 0),
      payloadBytes: bulk.reduce((total, item) => total + item.payloadBytes, 0),
      elapsedMs: Math.round(performance.now() - started)
    };
    assert.deepEqual(await patchStudioProductPricing(repository, bulk[0].request, editor), bulk[0].receipt);
    await assert.rejects(() => patchStudioProductPricing(repository, { ...bulk[0].request, commandId: crypto.randomUUID() }, editor), { code: '40001' });
    const firstChanged = bulk[0].request.products[0].id;
    const updated = await repository.catalogPage({ query: firstChanged, limit: 8 });
    assert.equal(updated.entries.find(row => row.product.id === firstChanged)?.product.stockStatus, 'out_of_stock');
    assert.equal((await repository.catalogPage({ query: firstChanged, stockOnly: true })).entries.some(row => row.product.id === firstChanged), false);

    const projected = catalogFromStudio(document, { revision: imported.revision, id: 'synthetic-release' });
    const indexStarted = performance.now();
    const routes = {};
    for (const [locale, { products }] of Object.entries(projected)) {
      const suffix = locale === 'ka' ? '' : `?lang=${locale}`;
      for (const product of products) routes[`/v1/products/${product.id}${suffix}`] = [{ startsAt: null, body: JSON.stringify(product) }];
    }
    await prepareStorefrontSearch(repository, imported.revision, document, routes);
    const elapsedMs = Math.round(performance.now() - indexStarted);
    const sku = document.catalog.products.at(-1).sku;
    const candidates = () => call('enka_studio_search_candidates', {
      p_revision: imported.revision, p_locale: 'ka', p_queries: [sku], p_at: Date.now(), p_limit: 30
    });
    const lookupStarted = performance.now();
    const found = await candidates();
    const lookupMs = Math.round(performance.now() - lookupStarted);
    assert.ok(found.products.some(product => product.sku === sku));
    search = { elapsedMs, lookupMs, responseBytes: Buffer.byteLength(JSON.stringify(found)) };
    const browse = (filters, locale = 'ka') => call('enka_studio_storefront_listing', {
      p_revision: imported.revision, p_locale: locale, p_at: Date.now(), p_filters: { limit: 16, ...filters }
    });
    const listingStarted = performance.now();
    const listing = await browse({});
    const listingMs = Math.round(performance.now() - listingStarted);
    assert.equal(listing.products.length, 16);
    assert.equal(listing.page, 1);
    const second = await browse({ page: 2 });
    assert.ok(second.products.every(item => !listing.products.some(first => first.id === item.id)));
    const selected = listing.products.find(item => item.categories?.length && Number(item.price) > 0);
    const category = selected.categories[0];
    const categoryStarted = performance.now();
    const categoryPage = await browse({ category, sort: 'price-asc', min: 1 }, 'ru');
    const categoryMs = Math.round(performance.now() - categoryStarted);
    assert.ok(categoryPage.products.every(item => item.categories.includes(category) && Number(item.price) > 0));
    for (let index = 1; index < categoryPage.products.length; index++) {
      assert.ok(Number(categoryPage.products[index - 1].price) <= Number(categoryPage.products[index].price));
    }
    assert.ok(categoryPage.facets.brands.length > 0);
    const exactListing = await browse({ terms: [sku] });
    assert.equal(exactListing.products[0].sku, sku);
    edits.storefrontListing = { listingMs, categoryMs, total: listing.total, bytes: Buffer.byteLength(JSON.stringify(categoryPage)) };
  }

  const { rows: sizes } = await db.query(`
    select relname as relation, pg_total_relation_size(c.oid)::integer as bytes,
      pg_indexes_size(c.oid)::integer as index_bytes
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'studio' and c.relkind = 'r'
    order by relname
  `);
  console.log(JSON.stringify({
    ...imported, products: snapshot.document.catalog.products.length,
    importedMs: Math.round(importedMs), snapshotMs: Math.round(snapshotMs),
    replay: 'same revision', roundTrip: 'identical document', edits, search, sizes
  }, null, 2));
} finally {
  await db.close();
}
