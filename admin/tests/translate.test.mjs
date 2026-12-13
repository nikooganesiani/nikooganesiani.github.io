import test from 'node:test';
import assert from 'node:assert/strict';
import { handleTranslation, translationParts } from '../server/translate.mjs';
import { productTranslationPlan, applyProductSuggestions, requestSuggestions } from '../public/auto-translate.js';
import { approveProduct, localizedProduct, translationFor, updateEntry } from '../public/model.js';

const translate = (locale,texts,ai) => handleTranslation(new Request('https://studio.test/api/translate',{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({locale,texts})
}),ai);
test('translation accepts only Georgian to Russian or English and bounded batches', async () => {
  assert.equal((await handleTranslation(new Request('https://studio.test/'))).status,405);
  assert.equal((await handleTranslation(new Request('https://studio.test/',{method:'POST',body:'{}'}))).status,415);
  for (const [locale, texts] of [['ka',['ტექსტი']],['ru',[]],['en',[null]],['ru',[' ']],['en',['ა'.repeat(30001)]],['ru',Array(129).fill('ა')]]) {
    assert.equal((await translate(locale,texts)).status,422);
  }
});
test('translation memory works offline, preserving model numbers and unknown manual fields', async () => {
  const response = await translate('ru',['ბრენდი','ORM-9011','უცნობი ტექსტი 89733']);
  assert.deepEqual((await response.json()).translations,['Бренд','ORM-9011',null]);
  assert.equal((await translate('en',['უცნობი ტექსტი 89733'])).status,503);
});
test('model receives the correct languages, deduplicates lines, and preserves whitespace', async () => {
  for (const locale of ['ru','en']) {
    const calls = [];
    const ai = {async run(model,body) {
      calls.push({model,body});
      return {translated_text:locale === 'ru' ? 'Пример' : 'Example'};
    }};
    const line = 'უცნობი ტექსტი 89733';
    const response = await translate(locale,[line, line+'\n\n  '+line],ai);
    const value = locale === 'ru' ? 'Пример' : 'Example';
    assert.deepEqual((await response.json()).translations,[value,value+'\n\n  '+value]);
    assert.deepEqual(calls,[{ model:'@cf/meta/m2m100-1.2b',body:{text:line,source_lang:'ka',target_lang:locale} }]);
  }
  const long = 'სათაური. '.repeat(500)+'\n\nტექსტი';
  const parts = translationParts(long);
  assert.equal(parts.join(''),long);
  assert.ok(parts.every(text => text.length<=460));
});
test('failed model responses leave the form unchanged', async () => {
  for (const run of [async()=>({}),async()=>{throw new Error('service detail');}]) {
    const response = await translate('en',['უცნობი ტექსტი 89733'],{run});
    assert.equal(response.status,502);
    assert.doesNotMatch(await response.text(),/service detail/);
  }
  await assert.rejects(requestSuggestions(async()=>({translations:['']}),'ru',['ტექსტი']));
});
test('auto-fill respects manual work, changed originals, shared labels and explicit approval', () => {
  const doc = { translations:{ru:{products:{}}}, attributes:{color:{source:'ფერი',labels:{}}} };
  const product = {id:'a', name:'სახელი', description:'აღწერა', specs:{'ფერი':'თეთრი'}};
  const target = translationFor(doc,'a','ru');
  updateEntry(target.fields,'name','Вручную',product.name);
  const plan = () => productTranslationPlan(doc,product,'ru','missing');
  assert.equal(applyProductSuggestions(doc,product,'ru',plan(),['Описание','Цвет','Белый']),3);
  assert.equal(target.fields.name.text,'Вручную');
  assert.equal(localizedProduct(doc,product,'ru').description,product.description);
  approveProduct(doc,product,'ru');
  assert.equal(localizedProduct(doc,product,'ru').specs['Цвет'],'Белый');
  product.description = 'ახალი აღწერა';
  assert.deepEqual(plan(),[]);
  const stale = productTranslationPlan(doc,product,'ru','refresh');
  assert.equal(stale.length,1);
  assert.ok(productTranslationPlan(doc,product,'ru','replace').every(item=>item.kind!=='label'));
  updateEntry(target.fields,'description','Правка во время запроса',product.description);
  assert.equal(applyProductSuggestions(doc,product,'ru',stale,['Замена']),0);
  assert.equal(target.fields.description.text,'Правка во время запроса');
});
test('client deduplicates batches and returns suggestions in the original order', async () => {
  const input = [...Array.from({length:45},(_,i)=>'x'+i),'x0'];
  const batches = [];
  const values = await requestSuggestions(async (_,request) => {
    const {texts} = JSON.parse(request.body);
    batches.push(texts.length);
    return {translations:texts.map(t=>t+'!')};
  },'ru',input);
  assert.deepEqual(batches,[40,5]);
  assert.deepEqual(values,input.map(t=>t+'!'));
});
