import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deliveryRates, deliverySummary, formatDeliverySummary, freeDeliveryRates } from '../public/delivery.js';
import { createDocument, requiredEntries, validateDocument } from '../public/model.js';
import { readPublishedCatalog } from '../server/published.mjs';
import { catalogFromStudio, storefrontDataArtifacts } from '../server/storefront-data.mjs';
import { storefrontRoutePlan } from '../server/storefront-route-plan.mjs';
import defaults from '../public/store-defaults.js';

const standard = { tbilisi: 8, regions: [10, 18], rural: 0 };
const heavy = { tbilisi: 20, regions: 30, rural: [35, 50] };
const product = id => ({ id, name: 'პროდუქტი', price: '50', images: [], categories: [], subcategories: [], specs: {} });
const settings = () => ({
  defaultId: 'standard',
  templates: [
    { id: 'standard', name: 'Standard', rates: structuredClone(standard) },
    { id: 'heavy', name: 'Heavy', rates: structuredClone(heavy) }
  ]
});

test('Delivery headlines use the lowest applicable amount for mixed tariffs and ranges', () => {
  assert.deepEqual(deliverySummary({ tbilisi: 6, regions: 8, rural: [9, 11] }), { minimum: 6, from: true });
  assert.deepEqual(deliverySummary({ tbilisi: 10, regions: 8, rural: [3, 11] }), { minimum: 3, from: true });
  assert.equal(formatDeliverySummary({ tbilisi: 0, regions: 8, rural: [9, 11] }, 'ka', 'უფასო'), '0₾-დან');
  assert.equal(formatDeliverySummary({ tbilisi: 6, regions: 6, rural: 6 }, 'ka', 'უფასო'), '6 ₾');
  assert.equal(formatDeliverySummary(freeDeliveryRates, 'en', 'Free'), 'Free');
  assert.equal(formatDeliverySummary({ tbilisi: [6, 9], regions: [6, 9], rural: [6, 9] }, 'ru', 'Бесплатно'), 'от 6 ₾');
});

test('Legacy delivery starts free and product assignments take precedence over the default', () => {
  const config = settings();
  const inherited = product('inherited');
  const assigned = { ...product('assigned'), delivery: { mode: 'template', templateId: 'heavy' } };
  const custom = { ...product('custom'), delivery: { mode: 'custom', rates: { ...standard, tbilisi: 5 } } };
  const free = { ...product('free'), delivery: { mode: 'free' } };
  assert.deepEqual(deliveryRates(undefined, inherited), freeDeliveryRates);
  assert.deepEqual(deliveryRates(config, inherited), standard);
  assert.deepEqual(deliveryRates(config, assigned), heavy);
  assert.deepEqual(deliveryRates(config, custom), custom.delivery.rates);
  assert.deepEqual(deliveryRates(config, free), freeDeliveryRates);
  config.defaultId = 'heavy';
  assert.deepEqual(deliveryRates(config, inherited), heavy);
  assert.deepEqual(deliveryRates(config, custom), custom.delivery.rates);
  assert.deepEqual(deliveryRates(config, free), freeDeliveryRates);
});

test('Studio validates zonal amounts and references, including in a paged product edit', () => {
  const item = product('device');
  const document = createDocument({ products: [item] });
  document.catalog.products[0].delivery = { mode: 'template', templateId: 'heavy' };
  const config = settings();
  const options = { delivery: config, legacyLimits: false };
  assert.deepEqual(validateDocument(document, false, options), []);
  config.templates.pop();
  assert.match(validateDocument(document, false, options).join(' '), /выбранный шаблон/);
  document.catalog.products[0].delivery = { mode: 'custom', rates: { ...standard, rural: 2.5 } };
  assert.match(validateDocument(document, false, options).join(' '), /проверьте цены доставки/);
  config.templates[0].rates.regions = [18, 10];
  assert.match(validateDocument(document, false, options).join(' '), /цены доставки по зонам/);
  config.templates[0].rates.regions = [0, 10];
  document.catalog.products[0].delivery.rates.rural = 0;
  assert.deepEqual(validateDocument(document, false, options), []);
});

test('A template change refreshes all affected storefront versions and detail APIs resolve the published rates', async () => {
  const item = product('device');
  const config = settings();
  const document = createDocument({ products: [item], _enkaStore: { ...defaults, delivery: config } });
  const scope = storefrontRoutePlan(document, [{ after: { kind: 'store', key: 'root' } }]);
  assert.equal(scope.routes, null);
  const catalogs = catalogFromStudio(document, { id: 'release', revision: 7 });
  const artifacts = storefrontDataArtifacts(catalogs, 'https://enkashop.ge', null);
  for (const lang of ['', '?lang=ru', '?lang=en']) {
    assert.deepEqual(JSON.parse(artifacts['/v1/products/device' + lang].body).deliveryRates, standard);
  }
  assert.equal(JSON.parse(artifacts['/catalog'].body).products[0].deliveryRates, undefined);
  const legacy = await readPublishedCatalog(async () => ({ products: [item], _enkaStore: document.store }));
  assert.deepEqual(legacy.products[0].deliveryRates, standard);
  assert.equal(createDocument(legacy).catalog.products[0].deliveryRates, undefined);
});

test('A release with old Studio texts drops blanket delivery claims and keeps product-specific labels', async () => {
  const retired = 'უფასო მიწოდება მთელ საქართველოში';
  const formerBrand = 'ENKA Electronics-ის უფასო მიწოდება მთელ საქართველოში. თბილისში 1–2, რეგიონებში 1–3 სამუშაო დღე. ადგილზე გადახდა ნაღდი ფულით ან ბარათით და შეკვეთის სტატუსის შემოწმება.';
  const conditional = 'უფასო მიწოდება';
  const standardCopy = 'მიწოდება საქართველოს მასშტაბით. გადახდა მიღებისას.';
  const strings = {
    [retired]: { ru: 'Бесплатная доставка по всей Грузии', en: 'Free delivery throughout Georgia' },
    [formerBrand]: { en: 'Free delivery of ENKA Electronics throughout Georgia.' },
    [conditional]: { ru: 'Бесплатная доставка', en: 'Free delivery' },
    [standardCopy]: { ru: 'Доставка по Грузии. Оплата при получении.' }
  };
  const catalog = { products: [product('device')], _enkaStore: { ...defaults, strings, delivery: settings() } };
  const document = createDocument(catalog);
  const versions = catalogFromStudio(document, { id: 'release', revision: 8 });
  const legacy = await readPublishedCatalog(async () => catalog);
  for (const version of [...Object.values(versions), legacy]) {
    assert.deepEqual(version._enkaStore.strings, { [conditional]: strings[conditional], [standardCopy]: strings[standardCopy] });
    assert.deepEqual(version._enkaStore.delivery, catalog._enkaStore.delivery);
  }
  assert.ok(document.store.strings[retired]);
  assert.ok(catalog._enkaStore.strings[retired]);
});

test('Legacy product text is preserved but excluded from translation tasks and coverage in Studio', () => {
  const source = { ...product('legacy'), description: 'აღწერა', longDescription: 'ვრცელი აღწერა', warranty: 'გარანტია' };
  const document = createDocument({ products: [source] });
  const saved = document.catalog.products[0];
  assert.deepEqual(requiredEntries(document, saved, 'ru').map(entry => entry.key), ['name', 'description']);
  assert.equal(saved.longDescription, source.longDescription);
  assert.equal(saved.warranty, source.warranty);
});
