import assert from 'node:assert/strict';
import test from 'node:test';
import { materializeStudioDocument, partitionStudioDocument } from '../server/studio-document.mjs';
import { priceAndAvailabilityChanges } from '../public/product-pricing.js';
import { catalogWorkspaceChanges, copyWorkspaceDraft, keepCatalogPage } from '../public/catalog-workspace.js';

test('Blog workspace carries only changed articles when moving to the full editor', () => {
  const first = { id: 'first', author: 'Same' };
  const edited = { id: 'edited', author: 'Before' };
  const removed = { id: 'removed', author: 'Delete' };
  const created = { id: 'created', author: 'Add' };
  const before = { catalog: { products: [] }, attributes: {}, translations: {}, blog: [first, edited, removed] };
  const after = { ...before, blog: [first, { ...edited, author: 'After' }, created] };
  const changes = catalogWorkspaceChanges(before, after, {});
  assert.deepEqual(changes, { products: [], attributes: {}, articles: [
    { id: 'edited', article: after.blog[1] }, { id: 'removed', article: null }, { id: 'created', article: created }
  ] });
  const full = { ...structuredClone(before), catalog: { products: [{ id: 'outside-the-page' }] } };
  assert.deepEqual(copyWorkspaceDraft(full, changes).blog, after.blog);
  assert.deepEqual(full.catalog.products, [{ id: 'outside-the-page' }]);
});

test('Studio backup split preserves translations, ordering, media and unknown fields', async () => {
  const longSource = 'ტექსტი '.repeat(200);
  const document = {
    schemaVersion: 1,
    unknown: { saved: true },
    catalog: {
      unknown: ['future field'],
      products: [{ id: 'z', cardImages: { 'original.webp': 640 } }, { id: 'a' }]
    },
    attributes: { 'attribute-1': { source: 'Voltage', labels: {} } },
    translations: {
      ru: { products: { z: { fields: { name: { approved: false, text: 'Черновик' } } } }, unknown: 4 },
      en: { products: {} }
    },
    blog: [{ id: 'article', status: 'draft', cover: '/media/original.webp' }],
    store: {
      version: 1,
      categories: [{ id: 'category', subs: [{ id: 'subcategory' }], aliases: ['old'] }],
      campaigns: [{ id: 'campaign' }],
      heroes: [{ id: 'banner', mobileImage: '/media/banner.webp' }],
      home: [{ id: 'shelf' }],
      strings: { [longSource]: { en: 'Translation' } },
      company: { phone: 'test' },
      unknown: 2
    }
  };
  const rows = await partitionStudioDocument(document);
  assert.equal(rows.find(row => row.kind === 'interface_string').key.length, 64);
  assert.equal(rows.filter(row => row.kind === 'product').length, 2);
  assert.deepEqual(materializeStudioDocument(rows.reverse()), document);
});

test('optional store and blog remain absent in a legacy backup', async () => {
  const document = { schemaVersion: 1, catalog: { products: [{ id: 'product' }] }, attributes: {}, translations: {} };
  assert.deepEqual(materializeStudioDocument(await partitionStudioDocument(document)), document);
});

test('Studio pricing dirty check sends only changed prices and keeps mixed edits together', () => {
  const before = { catalog: { products: [{ id: 'a', price: '90', images: [] }, { id: 'b', price: '80' }] }, blog: [] };
  const after = structuredClone(before);
  after.catalog.products[0].price = '99';
  after.catalog.products[0].stockStatus = 'out_of_stock';
  const revisions = { a: 5, b: 2 };
  assert.deepEqual(priceAndAvailabilityChanges(before, after, revisions), [{ id: 'a', revision: 5, patch: { price: '99', stockStatus: 'out_of_stock' } }]);
  after.blog.push({ id: 'draft' });
  assert.equal(priceAndAvailabilityChanges(before, after, revisions), null);
  after.blog = [];
  after.catalog.products[0].images.push('https://example.test/product.webp');
  assert.equal(priceAndAvailabilityChanges(before, after, revisions), null);
});

test('Studio moving pages retains unsaved cards and deletions and discards clean cards', () => {
  const server = {
    document: {
      catalog: { products: [{ id: 'a', name: 'A' }, { id: 'b' }, { id: 'c' }] },
      translations: { ru: { products: {} }, en: { products: {} } },
      attributes: {}
    },
    productRevisions: { a: 2, b: 3, c: 4 }
  };
  const document = structuredClone(server.document);
  document.catalog.products[0].name = 'A revised';
  document.catalog.products.splice(1, 1);
  const page = { entries: [{ product: { id: 'd' }, revision: 5, translations: {} }] };
  keepCatalogPage(server, document, page);
  assert.deepEqual(document.catalog.products.map(item => item.id), ['a', 'd']);
  assert.deepEqual(server.productRevisions, { a: 2, b: 3, d: 5 });
  keepCatalogPage(server, document, { entries: [{ product: { id: 'b' }, revision: 3, translations: {} }] });
  assert.deepEqual(document.catalog.products.map(item => item.id), ['a']);
  assert.deepEqual(catalogWorkspaceChanges(server.document, document, server.productRevisions), {
    products: [
      { id: 'a', revision: 2, product: { id: 'a', name: 'A revised' }, translations: {} },
      { id: 'b', revision: 3, product: null, translations: {} }
    ],
    attributes: {}
  });
});

test('Studio settings keep only edited text rows when moving to the full editor', () => {
  const before = {
    catalog: { products: [] }, translations: { ru: { products: {} }, en: { products: {} } }, attributes: {},
    store: { company: { hours: 'Old' }, strings: { Old: { en: 'Existing' }, Keep: { en: 'Same' } } }
  };
  const draft = structuredClone(before);
  draft.store.company.hours = 'New';
  delete draft.store.strings.Old;
  draft.store.strings.Added = { en: 'Translation' };
  const edits = catalogWorkspaceChanges(before, draft, {});
  assert.deepEqual(edits, { products: [], attributes: {}, settings: { company: { hours: 'New' }, strings: [
    { source: 'Old', value: null }, { source: 'Added', value: { en: 'Translation' } }
  ] } });
  assert.deepEqual(copyWorkspaceDraft(structuredClone(before), edits), draft);
});

test('Studio banner workspace derives the change to a linked home block', () => {
  const before = {
    catalog: { products: [{ id: 'product' }] },
    translations: { ru: { products: {} }, en: { products: {} } },
    attributes: {},
    store: {
      heroes: [{ id: 'first' }, { id: 'second' }],
      home: [
        { id: 'all', type: 'banner', enabled: true, sourceId: '' },
        { id: 'specific', type: 'banner', enabled: true, sourceId: 'first' },
        { id: 'campaign', type: 'campaign', enabled: true, sourceId: 'first' }
      ]
    }
  };
  const draft = structuredClone(before);
  draft.store.heroes.shift();
  Object.assign(draft.store.home[1], { enabled: false, sourceId: '' });
  const edits = catalogWorkspaceChanges(before, draft, { product: 1 });
  assert.deepEqual(edits, { products: [], attributes: {}, settings: { heroes: [{ id: 'second' }] } });
  assert.deepEqual(copyWorkspaceDraft(structuredClone(before), edits), draft);
});
