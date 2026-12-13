import test from 'node:test';
import assert from 'node:assert/strict';
import { randomSku, skuErrors } from '../public/sku.js';
import { validateDocument } from '../public/model.js';
import { skuIndex, checkChangedSkus } from '../server/sku-index.mjs';
import { StudioRepository } from '../server/studio-repository.mjs';

test('SKU generation includes both limits and skips used numbers and numeric IDs', () => {
  const end = () => 1 - Number.EPSILON;
  assert.equal(randomSku([], () => 0), '120000');
  assert.equal(randomSku([], end), '180000');
  const products = [{sku:' 120000 '},{sku:'120001'}, {id:'180000',sku:''}];
  assert.equal(randomSku(products, () => 0), '120002');
  assert.equal(randomSku(products, end), '179999');
});
test('SKU generation handles a single remaining number and a full range', () => {
  const full = Array.from({length:60001},(_,i) => ({sku:String(i+120000)}));
  assert.throws(() => randomSku(full), /Свободных/);
  full.splice(48765,1);
  assert.equal(randomSku(full), '168765');
});
test('manual duplicates are rejected in drafts and publication, with both IDs reported', () => {
  const products = [{id:'first',sku:' Abc'}, {id:'second',sku:'ABC '}];
  assert.match(skuErrors(products)[0], /ABC · first \/ second/);
  for (const publishing of [false,true]) {
    assert.ok(validateDocument({catalog:{products}},publishing).some(message => message.includes('SKU ABC')));
  }
  assert.deepEqual(skuErrors([{id:'a',sku:''},{id:'b'}]), []);
});
const row = (key,sku) => ({kind:'product',key,content:{value:{id:key,sku}}});
test('paged writes check other pages of the same revision and can swap two SKUs', async () => {
  const calls = [];
  const repo = new StudioRepository(async (name,params) => {
    assert.equal(name,'enka_studio_page');
    assert.equal(params.p_kind,'product');
    calls.push(params.p_at_revision);
    return params.p_after === null
      ? {revision:5,entries:[row('a','123001')],next:'a'}
      : {revision:5,entries:[row('b','123002')],next:null};
  });
  assert.deepEqual((await skuIndex(repo,null)).products,[{id:'a',sku:'123001'},{id:'b',sku:'123002'}]);
  assert.deepEqual(calls,[null,5]);
  await assert.rejects(checkChangedSkus(repo,[row('a','123002')],5),error => error.status === 422);
  assert.equal(await checkChangedSkus(repo,[row('a','123002'),row('b','123001')],5),5);
  assert.equal(await checkChangedSkus(repo,[row('a','123002'),{kind:'product',key:'b',content:null}],5),5);
  await assert.rejects(skuIndex(repo,6),error=>error.status===409);
  const reads = calls.length;
  await checkChangedSkus(repo,[row('a','123001')],5,[row('a','123001')]);
  assert.equal(calls.length,reads);
});
