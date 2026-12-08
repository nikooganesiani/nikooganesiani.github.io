const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto').webcrypto;
function browser(snapshot, search = "") {
  const requests = [], store = new Map(); let accept = false;
  const window = { ENKA_TURNSTILE_SITE_KEY: 'test', enkaMeasurement: { snapshot },
    turnstile: { render(node, options) { options.callback('challenge'); return 1; }, execute() {}, remove() {} } };
  const context = { window, crypto, TextEncoder, AbortSignal, URLSearchParams, setTimeout, clearTimeout,
    location: { search },
    sessionStorage: { getItem: k => store.get(k), setItem: (k,v) => store.set(k,v), removeItem: k => store.delete(k) },
    document: { createElement: () => ({ remove() {} }) },
    fetch: async (url, options) => { requests.push({ url, options }); return Response.json(accept ? { id: 'order', order_no: 1 } : { error: 'retry' }, { status: accept ? 200 : 503 }); } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../assets/js/global/order-intake.js'), 'utf8'), context);
  return { requests, submit: (expected_price) => window.submitEnkaOrder({ append() {} }, {
    name: ' Test ', phone: '+995555000000', product_id: 'product', expected_price,
  }), conflictMessage: window.enkaOrderConflictMessage, accept() { accept = true; } };
}
test('Order proxy receives challenge and context; retries retain the order key', async () => {
  const b = browser(async () => ({ version: 1, consent: { analytics_storage: 'denied' } }));
  await b.submit(); b.accept(); await b.submit();
  assert.equal(b.requests[0].url, 'https://capi.enkashop.ge/orders');
  assert.equal(b.requests[0].options.headers['Idempotency-Key'], b.requests[1].options.headers['Idempotency-Key']);
  const body = JSON.parse(b.requests[0].options.body);
  assert.equal(body.turnstile_token, 'challenge'); assert.equal(body.measurement.version, 1);
  assert.deepEqual(body.items, [{ site_id: 'product', quantity: 1 }]);
});
test('Unavailable measurement never blocks the order', async () => {
  const b = browser(async () => { throw Error('blocked'); }); b.accept();
  assert.equal((await b.submit()).status, 200);
  assert.equal(JSON.parse(b.requests[0].options.body).measurement, undefined);
});
test('A refreshed quote carries the new price and retains the unresolved request key', async () => {
  const b = browser(async () => undefined);
  await b.submit(59);
  b.accept();
  await b.submit(60);
  assert.deepEqual(b.requests.map(request => JSON.parse(request.options.body).items[0].expected_price), [59, 60]);
  assert.equal(b.requests[0].options.headers['Idempotency-Key'], b.requests[1].options.headers['Idempotency-Key']);
  assert.notEqual(b.conflictMessage(409, 'catalog_changed'), b.conflictMessage(409, 'idempotency_conflict'));
  assert.equal(b.conflictMessage(503, 'catalog_changed'), '');
});

test('Checkout and Worker forward only current URL tags under every banner choice', async () => {
  const { proxyOrder } = await import('../workers/capi/order-proxy.mjs');
  const utm = { utm_source: 'social', utm_medium: 'paid', utm_campaign: 'New year', utm_id: '123',
    utm_content: 'video square', utm_term: 'smart watch' };
  const search = '?' + new URLSearchParams({ ...utm, fbclid: 'unrelated', email: 'fixture@example.com' });
  for (const consent of [undefined, 'denied', 'granted']) {
    for (const hasTags of [true, false]) {
      const b = browser(async () => ({
        consent: { analytics_storage: consent, ad_storage: consent },
        utm: { utm_source: 'stale' }, clicks: { gclid: 'click' }, google: { client_id: '123.456' }, meta: { fbp: 'fb.1.1.1' },
      }), hasTags ? search : '');
      await b.submit();
      const { url, options } = b.requests[0];
      const result = await proxyOrder(new Request(url, {
        ...options, headers: { ...options.headers, Origin: 'https://enkashop.ge' },
      }), { ORDER_WEBHOOK_SECRET: 'secret' }, async (_url, upstream) => {
        const { __enka_measurement, __enka_signature, __enka_timestamp, ...attr } = JSON.parse(upstream.body).attribution;
        const context = JSON.parse(__enka_measurement);
        assert.deepEqual(attr, hasTags ? utm : {});
        assert.deepEqual(context.utm, attr);
        assert.equal(context.consent.analytics_storage, consent ?? 'denied');
        assert.equal(context.clicks?.gclid, consent === 'granted' ? 'click' : undefined);
        assert.equal(context.google?.client_id, consent === 'granted' ? '123.456' : undefined);
        assert.equal(context.meta?.fbp, consent === 'granted' ? 'fb.1.1.1' : undefined);
        return Response.json({ id: 'test', order_no: 1 });
      });
      assert.equal(result.status, 200);
    }
  }
});

test('Checkout sends URL tags when the measurement snapshot fails', async () => {
  const b = browser(async () => { throw Error('blocked'); }, '?utm_source=fixture');
  await b.submit();
  assert.deepEqual(JSON.parse(b.requests[0].options.body).measurement.utm, { utm_source: 'fixture' });
});
