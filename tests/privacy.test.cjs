const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function browser({ initial = {}, blocked = false, url = 'https://enkashop.ge/', product } = {}) {
  const store = new Map(Object.entries(initial));
  const cookies = new Map();
  const requests = [];
  const listeners = new Map();
  let now = Date.now();
  const fetch = async (url, options) => { requests.push({ url, keepalive: options.keepalive, body: JSON.parse(options.body) }); return new Response('{}'); };
  const location = new URL(url);
  const window = {
    location,
    fetch,
    addEventListener(name, fn) { if (!listeners.has(name)) listeners.set(name, []); listeners.get(name).push(fn); },
    dispatchEvent(event) { for (const fn of listeners.get(event.type) || []) fn(event); }
  };
  const context = vm.createContext({
    window, fetch, Response, URL, navigator: { webdriver: false }, crypto: require('node:crypto').webcrypto,
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options?.detail; } },
    Date: class extends Date { static now() { return now; } },
    location,
    localStorage: {
      getItem(key) { if (blocked) throw Error('blocked'); return store.get(key) ?? null; },
      setItem(key, value) { if (blocked) throw Error('blocked'); store.set(key, value); },
      removeItem(key) { if (blocked) throw Error('blocked'); store.delete(key); }
    },
    document: {
      get cookie() { return [...cookies].map(([key, value]) => key + '=' + value).join('; '); },
      set cookie(value) { const [key, data] = value.split(';')[0].split('='); if (value.includes('Max-Age=0;')) cookies.delete(key); else cookies.set(key, data); },
      referrer: '', getElementById(id) { return id === 'productData' && product ? { dataset: product } : null; }
    },
    console: { warn() {}, error() {}, info() {} }, setTimeout: () => 0, clearTimeout() {}
  });
  const run = file => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context);
  run('assets/js/global/privacy.js');
  run('capi.js');
  return { window, store, cookies, requests, run, advance(ms) { now += ms; } };
}

test('Analytics defaults to off and an old one-button notice does not count as consent', () => {
  const b = browser({ initial: { cookie_consent_accepted: 'true', _fbp: 'old', _capi_last_user: 'private', myOrders: 'keep' } });
  assert.equal(b.window.enkaPrivacy.getChoice(), null);
  assert.equal(b.window.sendCapiEvent('PageView'), null);
  assert.equal(b.requests.length, 0);
  assert.equal(b.cookies.size, 0);
  assert.ok(!b.store.has('_fbp') && !b.store.has('_capi_last_user'));
  assert.equal(b.store.get('myOrders'), 'keep');
});

test('Legacy Meta-only consent does not authorize the new Google notice', () => {
  const b = browser({ initial: { enka_privacy_v1: JSON.stringify({ analytics: true, updatedAt: Date.now() }) } });
  assert.equal(b.window.enkaPrivacy.getChoice(), null);
  assert.equal(b.window.enkaPrivacy.allowsAnalytics(), false);
});

test('Revocation removes Google identifiers while preserving order history', () => {
  const b = browser({ initial: { myOrders: 'keep' } });
  b.window.enkaPrivacy.setChoice(true);
  for (const key of ['_ga', '_ga_TEST123', '_gcl_aw', '_gid']) b.cookies.set(key, 'identifier');
  b.window.enkaPrivacy.setChoice(false);
  assert.equal(b.cookies.size, 0);
  assert.equal(b.store.get('myOrders'), 'keep');
});

test('Explicit consent allows events; revocation purges identifiers and blocks further events', () => {
  const b = browser();
  assert.equal(b.window.enkaPrivacy.setChoice(true), true);
  b.window.sendCapiEvent('PageView');
  assert.equal(b.requests.length, 1);
  assert.ok(b.cookies.has('_fbp') && b.cookies.has('_capi_uid'));
  b.window.sendCapiEvent('Purchase', { content_ids: ['x'] }, 'purchase-1', { name: 'Test', phone: '+995555123456' });
  assert.equal(b.requests.at(-1).body.phone, '+995555123456');
  b.window.enkaPrivacy.setChoice(false);
  assert.equal(b.cookies.size, 0);
  for (const key of ['_fbp', '_capi_uid', '_capi_last_user', '_capi_recent_purchases']) assert.ok(!b.store.has(key), key);
  const count = b.requests.length;
  assert.equal(b.window.sendCapiEvent('Purchase', {}, 'purchase-2'), null);
  assert.equal(b.requests.length, count);
  b.window.enkaPrivacy.setChoice(true);
  b.window.sendCapiEvent('PageView');
  assert.equal(b.requests.length, count + 1);
});

test('Consent expiration, corrupt storage and another tab revoking consent fail closed', () => {
  const b = browser({ initial: { enka_privacy_v1: '{broken' } });
  assert.equal(b.window.enkaPrivacy.allowsAnalytics(), false);
  b.window.enkaPrivacy.setChoice(true);
  b.advance(181 * 86400000);
  assert.equal(b.window.sendCapiEvent('PageView'), null);
  assert.equal(b.window.enkaPrivacy.getChoice(), null);
  b.window.enkaPrivacy.setChoice(true);
  b.store.set('enka_privacy_v1', JSON.stringify({ ...JSON.parse(b.store.get('enka_privacy_v1')), analytics: false }));
  b.window.dispatchEvent({ type: 'storage', key: 'enka_privacy_v1' });
  assert.equal(b.window.enkaPrivacy.getChoice(), false);
  assert.equal(b.window.sendCapiEvent('PageView'), null);
});

test('Blocked storage keeps a choice in memory and never interferes with ordinary orders', async () => {
  const b = browser({ blocked: true });
  assert.equal(b.window.enkaPrivacy.setChoice(false), false);
  assert.equal(b.window.enkaPrivacy.getChoice(), false);
  const response = await b.window.fetch('https://form-handler.enkaelectronics.com.ge', {
    method: 'POST', body: JSON.stringify({ name: 'Test', phone: '+995555123456', product_id: 'x' })
  });
  assert.equal(response.status, 200);
  assert.equal(b.requests.length, 1);
  assert.equal(b.window.enkaPrivacy.setChoice(true), false);
  b.window.sendCapiEvent('PageView');
  assert.equal(b.requests.length, 2);
});

test('A first product view waits for consent and is recorded only once after opting in', () => {
  const b = browser({ product: { id: 'x', sku: 'internal', name: 'Example', price: '89' } });
  b.run('assets/js/global/meta-views.js');
  assert.equal(b.requests.length, 0);
  b.window.enkaPrivacy.setChoice(true);
  assert.deepEqual(b.requests.map(request => request.body.event_name), ['PageView', 'ViewContent']);
  assert.deepEqual(b.requests[1].body.custom_data.content_ids, ['x']);
  assert.equal(b.requests[1].body.custom_data.value, 89);
  b.window.enkaPrivacy.setChoice(false);
  b.window.enkaPrivacy.setChoice(true);
  assert.equal(b.requests.length, 2);
});

test('Non-product landings measure short visits and reloads only with consent', () => {
  const script = 'assets/js/global/meta-views.js';
  const home = browser({ url: 'https://enkashop.ge/?fbclid=ad_click&orderstatus=private#section' });
  home.run(script);
  assert.equal(home.requests.length, 0);
  home.window.enkaPrivacy.setChoice(false);
  assert.equal(home.requests.length, 0);
  home.window.enkaPrivacy.setChoice(true);
  assert.equal(home.requests.length, 1);
  assert.equal(home.requests[0].keepalive, true);
  assert.match(home.requests[0].body.fbc, /^fb\.1\.\d+\.ad_click$/);
  assert.equal(home.requests[0].body.event_source_url, 'https://enkashop.ge/');

  const initial = Object.fromEntries(home.store);
  initial._capi_last_user = JSON.stringify({ name: 'Test', phone: '+995555123456', email: 'test@example.com' });
  const url = 'https://enkashop.ge/en/category/example/?q=private';
  const first = browser({ initial, url });
  const reload = browser({ initial, url });
  for (const page of [first, reload]) {
    page.run(script);
    page.window.dispatchEvent({ type: 'enka:privacy-change' });
    assert.deepEqual(page.requests.map(request => request.body.event_name), ['PageView']);
    const { body } = page.requests[0];
    assert.equal(body.event_source_url, 'https://enkashop.ge/en/category/example/');
    assert.equal(body.fbc, home.requests[0].body.fbc);
    for (const field of ['name', 'phone', 'email']) assert.ok(!(field in body));
  }
  assert.notEqual(first.requests[0].body.event_id, reload.requests[0].body.event_id);
});
