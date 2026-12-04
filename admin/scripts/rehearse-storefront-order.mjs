import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { proxyOrder } from '../../workers/capi/order-proxy.mjs';
import { prepareOrderOffers } from '../../workers/storefront/order-offers.mjs';
import { activateStorefrontRelease, prepareStorefrontRelease } from '../../workers/storefront/release-storage.mjs';
import { localStudioDatabase } from './local-studio-database.mjs';

const [erpDirectory, origin = 'https://enkashop.ge'] = process.argv.slice(2);
if (!erpDirectory) throw new Error('Usage: node admin/scripts/rehearse-storefront-order.mjs <ERP checkout> [storefront origin]');

const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler/package.json'))('miniflare');
const runtime = new Miniflare(convertV4MiniflareOptions({
  modules: true, script: 'export default { fetch() { return new Response(null) } }',
  compatibilityDate: '2026-11-01', r2Buckets: { STOREFRONT_RELEASES: 'order-rehearsal' }
}));
const { db } = await localStudioDatabase(erpDirectory, { operational: true });
const orderSecret = 'local order rehearsal measurement secret';
const offerSecret = 'local order rehearsal storefront secret';
const acceptedOrderIds = [];
let simulatedLostResponse = false;
let intake;
let rpcFailure;

try {
  await db.exec(`
    reset role;
    create schema vault;
    create table vault.decrypted_secrets (name text primary key, decrypted_secret text not null);
    insert into vault.decrypted_secrets values ('enka_capi_order_webhook_secret', '${orderSecret}');
    create schema net;
    create table net._http_response (id bigint, status_code integer, content text);
    create schema cron;
    create function cron.schedule(text, text, text) returns bigint language sql as 'select 0::bigint';
    insert into enka.products (sku, name, price, active, attributes) values
      ('ORDER-OPEN', 'Order fixture open', 89, false, '{"site_id":"order-open"}'),
      ('ORDER-CLOSED', 'Order fixture closed', 99, true, '{"site_id":"order-closed"}');
    insert into enka.stock_balances (sku, location, on_hand) values
      ('ORDER-OPEN', 'MAIN', 0), ('ORDER-CLOSED', 'MAIN', 3);
  `);
  for (const file of ['supabase-outbox.sql', 'supabase-connect.sql', 'supabase-measurement.sql', 'supabase-google-lead.sql']) {
    await db.exec(await readFile(new URL('../../workers/capi/' + file, import.meta.url), 'utf8'));
  }
  const domainMigration = await readFile(new URL('../../workers/capi/supabase-storefront-domain.sql', import.meta.url), 'utf8');
  await db.exec(domainMigration);
  await db.exec(domainMigration);
  const { rows: [dispatcher] } = await db.query(`
    select pg_get_functiondef('enka.dispatch_purchases()'::regprocedure) as definition
  `);
  assert.ok(dispatcher.definition.includes('https://capi.enkashop.ge/server/order-created'));
  assert.ok(!dispatcher.definition.includes('https://capi.enkaelectronics.com.ge'));
  await db.exec('update public.enka_measurement_settings set google_lead_enabled = true; set role service_role;');
  const env = {
    ENKA_WEB_INTAKE_ENABLED: 'true', ENKA_STUDIO_REQUIRE_QUOTE: 'true', ENKA_TURNSTILE_SECRET: 'fixture-turnstile',
    SUPABASE_URL: 'https://erp.example', SUPABASE_SERVICE_ROLE_KEY: 'fixture-service-role'
  };
  const edgeSource = await readFile(resolve(erpDirectory, 'supabase/functions/enka-intake/index.ts'), 'utf8');
  runInNewContext(stripTypeScriptTypes(edgeSource), {
    Deno: { env: { get: key => env[key] }, serve: callback => { intake = callback; } },
    fetch: async (url, { body }) => {
      if (url === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
        assert.equal(JSON.parse(body).response, 'isolated-token');
        return Response.json({ success: true, hostname: new URL(origin).hostname, action: 'enka_order' });
      }
      assert.equal(url, 'https://erp.example/rest/v1/rpc/enka_studio_web_intake');
      const { p_key, p_name, p_phone, p_source, p_items, p_attribution } = JSON.parse(body);
      try {
        const { rows: [row] } = await db.query(
          'select public.enka_studio_web_intake($1, $2, $3, $4, $5::jsonb, $6::jsonb) as order_record',
          [p_key, p_name, p_phone, p_source, JSON.stringify(p_items), JSON.stringify(p_attribution)]
        );
        acceptedOrderIds.push(row.order_record.id);
        return Response.json(row.order_record);
      } catch (error) {
        rpcFailure = `Fixture order RPC failed (${error.code}): ${error.message}`;
        return Response.json({ code: error.code }, { status: 400 });
      }
    }, Request, Response, URL, Headers, AbortSignal, TextDecoder, TextEncoder, crypto, console
  });

  const bucket = await runtime.getR2Bucket('STOREFRONT_RELEASES');
  async function publish(id, parent, price) {
    const catalogs = { ka: { products: [
      { id: 'order-open', sku: 'ORDER-OPEN', price },
      { id: 'order-closed', sku: 'ORDER-CLOSED', price: 99, stockStatus: 'out_of_stock' }
    ] } };
    const offers = await prepareOrderOffers(catalogs, id, offerSecret);
    const routes = Object.fromEntries(Object.entries(offers).map(([route, body]) => [route, [{ ...body, startsAt: null }]]));
    await prepareStorefrontRelease(bucket, { id, parent: parent?.id ?? null, draftRevision: parent ? 2 : 1, templateVersion: 'order-fixture', routes });
    const active = await activateStorefrontRelease(bucket, id, parent);
    return { active, token: catalogs.ka.products[0].offer_id };
  }
  const sale = await publish('sale', null, 49);
  await publish('after-sale', sale.active, 69);

  const browserSource = await readFile(new URL('../../assets/js/global/order-intake.js', import.meta.url), 'utf8');
  const inlineOrderSource = await readFile(new URL('../../assets/js/product/inline-order.js', import.meta.url), 'utf8');
  const tabStorage = new Map();
  const elements = new Map();
  const handlers = new Map();
  const confirmations = [];
  const browserPurchases = [];
  const metaPurchases = [];
  const orderGuards = [];
  for (const id of [
    'inlineOrderForm', 'inlineName', 'inlinePhone', 'submitInlineOrderBtn', 'inlineOrderButtonText',
    'inlineOrderError', 'inlineOrderFields', 'inlineEmailHp', 'inlineNameError', 'inlinePhoneError'
  ]) {
    elements.set(id, {
      id, value: '', hidden: true, disabled: false, dataset: {}, append() {},
      setAttribute() {}, removeAttribute() {}, toggleAttribute() {},
      addEventListener(type, callback) { handlers.set(id + ':' + type, callback); }
    });
  }
  const window = {
    ENKA_TURNSTILE_SITE_KEY: 'fixture-widget',
    enkaGoogleAnalytics: {
      supportsServerDelivery: true,
      orderAccepted(product, eventId, delivery) { browserPurchases.push({ price: Number(product.price), eventId, delivery }); }
    },
    sendCapiEvent(event) { metaPurchases.push(event); },
    showOrderConfirm(order) { confirmations.push(Number(order.price)); },
    enkaMeasurement: {
      snapshot: async () => ({
        consent: { analytics_storage: 'granted', ad_user_data: 'granted' },
        google: { client_id: 'test.01', session_id: '123' }
      })
    },
    turnstile: {
      render(_view, { callback }) { queueMicrotask(() => callback('isolated-token')); return 1; },
      execute() {}, remove() {}
    }
  };
  runInNewContext(browserSource + '\n' + inlineOrderSource, {
    window,
    document: {
      createElement: () => ({ remove() {} }),
      getElementById: id => elements.get(id),
      addEventListener(type, callback) {
        assert.equal(type, 'DOMContentLoaded');
        callback();
      }
    },
    checkOrderSpamGuard: (_name, phone) => ({ allowed: true, exactSignature: phone }),
    recordSuccessfulOrder: signature => { orderGuards.push(signature); },
    sessionStorage: {
      getItem: key => tabStorage.get(key), setItem: (key, value) => tabStorage.set(key, value),
      removeItem: key => tabStorage.delete(key)
    },
    fetch: async (url, options) => {
      assert.equal(url, 'https://capi.enkashop.ge/orders');
      const response = await proxyOrder(new Request(url, { ...options, headers: { ...options.headers, Origin: origin } }), {
        ORDER_WEBHOOK_SECRET: orderSecret, STOREFRONT_OFFER_SECRET: offerSecret, STOREFRONT_RELEASES: bucket
      }, (upstream, init) => intake(new Request(upstream, init)));
      if (!simulatedLostResponse) {
        assert.equal(response.status, 200, rpcFailure);
        simulatedLostResponse = true;
        throw new Error('Simulated response lost after the ERP transaction');
      }
      return response;
    }, AbortSignal, TextEncoder, crypto, setTimeout, clearTimeout
  });

  const form = elements.get('inlineOrderForm');
  form.dataset.available = 'true';
  const data = { name: 'Isolated order', phone: '+995555000021', product_id: 'order-open', offer: sale.token };
  elements.get('inlineName').value = data.name;
  elements.get('inlinePhone').value = data.phone;
  window.currentProduct = { id: data.product_id, name: 'Order fixture open', price: '49', stockStatus: 'in_stock', offer_id: sale.token };
  const submit = () => handlers.get('inlineOrderForm:submit')({
    preventDefault() {}, submitter: elements.get('submitInlineOrderBtn')
  });
  await submit();
  assert.equal(simulatedLostResponse, true, rpcFailure);
  assert.equal(elements.get('inlineOrderError').hidden, false);
  assert.deepEqual(confirmations, []);
  window.currentProduct = { ...window.currentProduct, price: '69', offer_id: undefined };
  await submit();
  assert.equal(elements.get('inlineOrderError').hidden, true, rpcFailure || elements.get('inlineOrderError').textContent);
  assert.deepEqual(confirmations, [49]);
  assert.equal(acceptedOrderIds[0], acceptedOrderIds[1]);
  elements.get('inlinePhone').value = '+995555000022';
  await submit();
  assert.deepEqual(confirmations, [49, 69]);
  assert.deepEqual(orderGuards, [data.phone, '+995555000022']);
  assert.deepEqual(browserPurchases, [
    { price: 49, eventId: 'purchase_' + acceptedOrderIds[0], delivery: 'server' },
    { price: 69, eventId: 'purchase_' + acceptedOrderIds[2], delivery: 'server' }
  ]);
  assert.deepEqual(metaPurchases, []);
  elements.get('inlinePhone').value = '+995555000024';
  window.currentProduct = { ...window.currentProduct, price: '49', offer_id: undefined };
  await submit();
  assert.equal(elements.get('inlineOrderError').textContent, window.enkaOrderConflictMessage(409, 'catalog_changed'));
  assert.deepEqual(confirmations, [49, 69]);
  const closed = await window.submitEnkaOrder(form, { ...data, phone: '+995555000023', product_id: 'order-closed', offer: undefined });
  assert.equal(closed.status, 422);

  await db.exec('reset role');
  const { rows: [totals] } = await db.query(`
    select (select count(*)::integer from enka.order_items where sku = 'ORDER-OPEN') as stored,
      (select count(*)::integer from enka.order_events where action = 'created') as created,
      (select on_hand::integer from enka.stock_balances where sku = 'ORDER-OPEN' and location = 'MAIN') as open_stock,
      (select on_hand::integer from enka.stock_balances where sku = 'ORDER-CLOSED' and location = 'MAIN') as closed_stock
  `);
  assert.deepEqual(totals, { stored: 2, created: 2, open_stock: 0, closed_stock: 3 });
  const { rows: outbox } = await db.query("select (payload->>'value')::double precision as value, payload->>'google_delivery' as delivery from public.enka_purchase_outbox order by value");
  assert.deepEqual(outbox, [{ value: 49, delivery: 'server' }, { value: 69, delivery: 'server' }]);
  console.log(JSON.stringify({ ...totals, formConfirmations: confirmations, afterReplay: 'same order', closedStatus: closed.status, outbox }));
} finally {
  await db.close();
  await runtime.dispose();
}
