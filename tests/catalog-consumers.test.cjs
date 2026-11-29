const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const product = { id: 'coffee-maker', sku: '1010', name: 'Coffee maker', price: 79, images: [], specs: { Power: '500 W' } };
const flush = () => new Promise(resolve => setImmediate(resolve));
const forbiddenCatalog = async () => assert.fail('A prepared storefront must read individual products');

function storage(initial) {
  const items = new Map(Object.entries(initial));
  return { getItem: key => items.get(key) ?? null, setItem: (key, value) => items.set(key, value) };
}

test('Favorite toggling on prepared releases reads only product hints and keeps existing saved items', async () => {
  const localStorage = storage({ myFavs: '[{"id":"saved"}]' });
  const lookups = [];
  const window = {
    ENKA_RELEASE_CATALOG: true, location: { pathname: '/product/coffee-maker/' },
    addEventListener() {}, fetchCatalogCached: forbiddenCatalog,
    async fetchCatalogSelection(ids) { lookups.push([...ids]); return ids.map(id => id === product.id ? product : null); }
  };
  const document = { readyState: 'loading', addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] };
  vm.runInNewContext(fs.readFileSync('assets/js/global/favorites.js', 'utf8'), { window, document, localStorage, URL, console });
  const button = {
    dataset: {}, classList: { add() {}, remove() {} }, closest: () => null,
    getAttribute: name => ({ 'data-id': product.id, 'data-sku': product.sku })[name] ?? null
  };
  window.toggleFav(null, button);
  await flush();
  assert.deepEqual(lookups, [[product.id, product.sku]]);
  assert.deepEqual(JSON.parse(localStorage.getItem('myFavs')).map(item => item.id), [product.id, 'saved']);
  window.toggleFav(null, button);
  assert.deepEqual(JSON.parse(localStorage.getItem('myFavs')).map(item => item.id), ['saved']);
  assert.equal(lookups.length, 1);
});

test('Prepared comparison resolves the selected IDs, including additions during lookup', async () => {
  const events = {}, elements = new Map(), requests = [];
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      dataset: {}, innerHTML: '', classList: { contains: value => value === 'active' },
      style: { setProperty() {} }, addEventListener: (event, action) => { events[id + ':' + event] = action; },
      querySelector: () => element('panel'), querySelectorAll: () => [], replaceChildren() {}, scrollTo() {}
    });
    return elements.get(id);
  }
  const localStorage = storage({ enka_compare: '["coffee-maker"]' });
  const document = { documentElement: { dataset: {} }, activeElement: { dataset: {} },
    addEventListener() {}, getElementById: id => id === 'productData' ? null : element(id),
    querySelector: () => element('footer'), querySelectorAll: () => [] };
  const window = {
    ENKA_RELEASE_CATALOG: true, enkaI18n: { locale: 'en' },
    escapeHTML: String, safeProductImage: () => '/image.webp', safeProductLink: value => value,
    EnkaIcons: { render: () => '' }, productPrice: Number, fetchCatalogCached: forbiddenCatalog,
    addEventListener: (event, action) => { events[event] = action; },
    fetchCatalogSelection: ids => new Promise(resolve => requests.push({ ids: [...ids], resolve }))
  };
  vm.runInNewContext(fs.readFileSync('assets/js/global/compare.js', 'utf8'), { window, document, localStorage, Intl });
  events['compareModal:modal:open']();
  assert.deepEqual(requests[0].ids, [product.id]);
  localStorage.setItem('enka_compare', '["coffee-maker","grinder"]');
  events.storage({ key: 'enka_compare', storageArea: localStorage });
  requests[0].resolve([product]);
  await flush();
  assert.deepEqual(requests[1].ids, [product.id, 'grinder']);
  requests[1].resolve([product, { ...product, id: 'grinder', name: 'Grinder' }]);
  await flush();
  assert.match(element('compareResults').innerHTML, /Coffee maker/);
  assert.match(element('compareResults').innerHTML, /Grinder/);
});
