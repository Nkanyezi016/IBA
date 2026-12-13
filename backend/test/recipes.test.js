'use strict';
/* Product drafts: IBA fills in the form, the owner checks and saves. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../lib');
const shop = require('./fixtures/shop');
const assistant = require('../assistant');
const A = require('../../shared/assistant');
const R = require('../../shared/recipes');

const now = L.today(), demo = shop.seed(), empty = L.emptyState(), before = JSON.stringify(demo);
const ask = (message, s = demo) => A.localReply({ message, lang: 'auto', fallback: 'en' }, s, now);
const rows = d => Object.fromEntries(d.rows.map(r => [r.name, [r.qty, r.unit, r.guess]]));
const env = { ANTHROPIC_API_KEY: 'test' };
const claude = body => { const calls = []; return { env, retryWaitMs: 1, calls, fetch: async (u, o) => { calls.push(JSON.parse(o.body)); return typeof body === 'number' ? { ok: false, status: body, json: async () => ({}) } : { ok: true, status: 200, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(body) }] }) }; } }; };

test('a new kota starts from the owner’s own most similar kota, without the filling it does not have', () => {
  const d = ask('Add a product: Russian kota R35').draft;
  assert.deepEqual([d.name, d.price, d.prep, d.source], ['Russian kota', 35, 'made', 'similar']);
  assert.ok(d.rows.every(r => r.stockId && r.guess)); assert.ok(d.rows.some(r => r.name === 'Russian')); assert.ok(!d.rows.some(r => r.name === 'Cheese'));
  assert.equal(JSON.stringify(demo), before, 'a draft changes nothing');
});
test('what the owner says is used exactly, and is not marked as a guess', () => {
  const d = ask('add a new product called scones R5 with 500g flour, 2 eggs, half a cup sugar and 250 ml milk, makes 12').draft;
  assert.deepEqual([d.name, d.price, d.prep, d.batchSize, d.source], ['Scones', 5, 'batch', 12, 'said']);
  assert.deepEqual(rows(d), { Flour: [500, 'g', false], Eggs: [2, 'pieces', false], Sugar: [0.5, 'cup', false], Milk: [250, 'ml', false] });
});
test('a typical recipe is marked as a guess, follows the batch size, and never has a price', () => {
  const twenty = ask('I made 2 batches of vetkoek', empty), forty = ask('Add magwinya R2, makes 40', empty).draft;
  assert.equal(twenty.kind, 'product'); assert.match(twenty.text, /not in your products yet/); assert.match(twenty.text, /selling price/);
  assert.equal(twenty.draft.price, null); assert.ok(twenty.draft.rows.every(r => r.guess));
  assert.deepEqual([twenty.draft.batchSize, rows(twenty.draft).Flour[0], forty.batchSize, rows(forty).Flour[0]], [20, 1, 40, 2]);
});
test('Sesotho works, an unknown food stays empty, and an amount that does not fit the unit is left open', () => {
  const st = ask('Kenya sehlahiswa se setjha: kota ya vienna ka R28'); assert.equal(st.lang, 'st'); assert.equal(st.draft.price, 28); assert.ok(st.draft.rows.some(r => r.name === 'Vienna'));
  const odd = ask('Add product Zibby R10').draft; assert.deepEqual([odd.name, odd.source, odd.rows.length], ['Zibby', 'none', 0]);
  const grams = ask('Add product Egg toast R15 with 300 g eggs').draft; assert.equal(grams.rows.find(r => r.name === 'Eggs').qty, null);
});
test('other messages that start with "add" are not products', () => {
  for (const m of ['Add expense R50 transport', 'Add 10 kg flour R240', 'Add a sale of 2 standard kota R60', 'Should I add drinks?', 'add customer', 'add it', 'add more']) assert.notEqual(ask(m).kind, 'product', m);
  assert.equal(ask('add ginger beer R10 with 2 l water and sugar').draft.name, 'Ginger beer');
});
test('saving adds the missing ingredients and the product together, or nothing at all', () => {
  const s = L.clone(empty), body = d => ({ requestId: 'x1', name: d.name, price: 2, prep: d.prep, batchSize: d.batchSize, batchIngredients: d.rows.map(r => ({ ...(r.stockId ? { stockId: r.stockId } : { name: r.name }), qty: r.qty, unit: r.unit })) });
  const full = ask('Add magwinya', s).draft;
  const p = L.applyChange(s, 'POST', '/api/products', body(full));
  assert.equal(p.name, 'Magwinya'); assert.equal(s.stock.length, full.rows.length);
  const flour = s.stock.find(x => x.name === 'Flour'), yeast = s.stock.find(x => x.name === 'Yeast');
  assert.deepEqual([flour.unit, flour.onHand, flour.avgCost, yeast.unit], ['kg', 0, null, 'kg']); assert.equal(L.costing(s, p).total, null, 'an unknown price stays unknown');
  // the same name again uses the ingredient that is there
  L.applyChange(s, 'POST', '/api/products', { requestId: 'x2', name: 'Scones', price: 5, prep: 'batch', batchSize: 12, batchIngredients: [{ name: 'flour', qty: 500, unit: 'g' }] });
  assert.equal(s.stock.filter(x => /flour/i.test(x.name)).length, 1);
  L.validateState && assert.doesNotThrow(() => L.normalize(L.clone(s)));
});
test('with Claude: its recipe is a guess, the owner’s words win, and a price it makes up is ignored', async () => {
  const d = claude({ name: 'Ginger beer', prep: 'batch', batchSize: 20, price: 99, ingredients: [{ name: 'Ginger', qty: 100, unit: 'g' }, { name: 'Sugar', qty: 500, unit: 'g' }, { name: 'Flour', qty: -5, unit: 'g' }, { name: '', qty: 1, unit: 'g' }] });
  const r = await assistant.reply({ message: 'Add product ginger beer with 300 g sugar', lang: 'en' }, demo, d);
  assert.deepEqual([r.kind, r.engine, r.draft.source, r.draft.price, r.draft.batchSize], ['product', 'claude', 'ai', null, 20]);
  assert.deepEqual(rows(r.draft), { Sugar: [300, 'g', false], Ginger: [100, 'g', true], Flour: [1, 'kg', true] }); assert.match(r.text, /AI estimated/);
  assert.equal(JSON.stringify(demo), before);
});
test('the owner’s own recipe needs no AI, and a failing AI still gives the built-in draft', async () => {
  const unused = claude(500); await assistant.draftProduct({ text: 'Russian kota R35' }, demo, unused); assert.equal(unused.calls.length, 0);
  const r = await assistant.draftProduct({ text: 'vetkoek R2' }, empty, claude(401)); assert.equal(r.draft.source, 'typical'); assert.match(r.fallback.message, /did not accept/);
  await assert.rejects(assistant.draftProduct({ text: ' ' }, demo, {}), e => e.status === 422);
});
test('strange input never breaks the draft', () => {
  for (const t of ['R', 'with', 'add product with with and and', '½ ¼ & & R0', '<b>x</b> R5 with <i>', 'a'.repeat(900), '0 0 0 makes 0', 'product R5 makes 99999999']) { const d = R.draft(t, demo); assert.ok(Array.isArray(d.rows), t); assert.ok(d.price === null || d.price > 0); assert.ok(d.name.length <= 60); }
});
