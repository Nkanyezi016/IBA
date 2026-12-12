'use strict';
// Run with: npm test   (Node 18+, no dependencies)
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../lib');

const blank = () => ({ version: L.VERSION, stock: [], products: [], tx: [], purchases: [], productions: [], checks: [], movements: [], requests: {} });
const today = L.today();
const addIng = (s, o) => L.createIngredient(s, { tracking: 'exact', unit: 'kg', ...o });
const throwsStatus = (fn, status) => assert.throws(fn, err => err instanceof L.HttpError && err.status === status);
const on = (s, name) => s.stock.find(x => x.name === name);

test('purchase: adds stock and writes one transaction for the whole multi-line purchase', () => {
  const s = blank();
  const flour = addIng(s, { name: 'Flour' });
  const oil = addIng(s, { name: 'Cooking oil', unit: 'l' });
  const p = L.purchase(s, { method: 'EFT', date: today, lines: [{ stockId: flour.id, qty: 5, total: 100 }, { stockId: oil.id, qty: 2, total: 60 }] });
  assert.equal(on(s, 'Flour').onHand, 5);
  assert.equal(on(s, 'Cooking oil').onHand, 2);
  assert.equal(p.total, 160);
  const txs = s.tx.filter(t => t.type === 'purchase');
  assert.equal(txs.length, 1, 'one financial entry for one purchase');
  assert.equal(txs[0].amount, 160);
  assert.equal(txs[0].method, 'EFT', 'payment method is preserved');
});

test('purchase: weighted-average cost (2 kg @ R20 + 3 kg @ R24 = R22.40/kg)', () => {
  const s = blank();
  const f = addIng(s, { name: 'Flour' });
  L.purchase(s, { method: 'Cash', lines: [{ stockId: f.id, qty: 2, total: 40 }] });
  L.purchase(s, { method: 'Cash', lines: [{ stockId: f.id, qty: 3, total: 72 }] });
  assert.equal(on(s, 'Flour').onHand, 5);
  assert.equal(on(s, 'Flour').avgCost, 22.4);
});

test('purchase: missing price keeps the average unknown, never zero', () => {
  const s = blank();
  const f = addIng(s, { name: 'Flour' });
  L.purchase(s, { method: 'Cash', lines: [{ stockId: f.id, qty: 2, total: 40 }] });
  L.purchase(s, { method: 'Cash', lines: [{ stockId: f.id, qty: 2, total: '' }] });
  assert.equal(on(s, 'Flour').avgCost, null);
  assert.equal(on(s, 'Flour').onHand, 4);
});

test('purchase: rejects a duplicate ingredient line and a missing payment method', () => {
  const s = blank();
  const f = addIng(s, { name: 'Flour' });
  throwsStatus(() => L.purchase(s, { method: 'Cash', lines: [{ stockId: f.id, qty: 1, total: 5 }, { stockId: f.id, qty: 1, total: 5 }] }), 422);
  throwsStatus(() => L.purchase(s, { method: 'Credit', lines: [{ stockId: f.id, qty: 1, total: 5 }] }), 422);
  assert.equal(on(s, 'Flour').onHand, 0, 'nothing changed');
});

test('package yield: buying packages adds portions and costs the package price', () => {
  const s = blank();
  const pot = L.createIngredient(s, { name: 'Potatoes', tracking: 'package', unit: 'portion', packSize: 60, packLabel: '10 kg bag' });
  L.purchase(s, { method: 'Cash', lines: [{ stockId: pot.id, qty: 2, total: 240 }] });
  assert.equal(on(s, 'Potatoes').onHand, 120);
  assert.equal(on(s, 'Potatoes').avgCost, 2, 'R2 per portion');
});

test('made-to-order sale deducts the recipe once and stores its cost snapshot', () => {
  const s = blank();
  const bread = addIng(s, { name: 'Bread', unit: 'loaves', tracking: 'exact' });
  const egg = addIng(s, { name: 'Eggs', unit: 'pieces' });
  L.purchase(s, { method: 'Cash', lines: [{ stockId: bread.id, qty: 10, total: 150 }, { stockId: egg.id, qty: 30, total: 90 }] });
  const p = L.createProduct(s, { name: 'Kota', price: 30, prep: 'made', batchIngredients: [{ stockId: bread.id, qty: 0.5, unit: 'loaves' }, { stockId: egg.id, qty: 1, unit: 'pieces' }] });
  const tx = L.recordSale(s, { productId: p.id, qty: 4, method: 'Cash', date: today });
  assert.equal(on(s, 'Bread').onHand, 8);
  assert.equal(on(s, 'Eggs').onHand, 26);
  assert.equal(tx.amount, 120);
  assert.equal(tx.cost, 4 * (0.5 * 15 + 1 * 3));
  assert.equal(s.movements.filter(m => m.refId === tx.id).length, 2);
});

test('recipe can use more than three ingredients', () => {
  const s = blank();
  const ids = ['A', 'B', 'C', 'D', 'E'].map(n => addIng(s, { name: 'Item ' + n, unit: 'g' }).id);
  L.purchase(s, { method: 'Cash', lines: ids.map(id => ({ stockId: id, qty: 1000, total: 10 })) });
  const p = L.createProduct(s, { name: 'Big mix', price: 50, batchIngredients: ids.map(id => ({ stockId: id, qty: 100, unit: 'g' })) });
  assert.equal(p.batchIngredients.length, 5);
  L.recordSale(s, { productId: p.id, qty: 1, method: 'Cash' });
  assert.equal(on(s, 'Item A').onHand, 900, 'stock is in grams, so 1000 g less 100 g per item');
});

test('incompatible units are rejected when the recipe is saved, not at sale time', () => {
  const s = blank();
  const f = addIng(s, { name: 'Flour', unit: 'kg' });
  throwsStatus(() => L.createProduct(s, { name: 'Bad', price: 10, batchIngredients: [{ stockId: f.id, qty: 1, unit: 'ml' }] }), 422);
  throwsStatus(() => L.convert(1, 'loaves', 'kg', 'Flour'), 422);
});

test('made-to-order sale with too little stock is refused and changes nothing', () => {
  const s = blank();
  const f = addIng(s, { name: 'Flour', unit: 'kg' });
  L.purchase(s, { method: 'Cash', lines: [{ stockId: f.id, qty: 0.4, total: 10 }] });
  const p = L.createProduct(s, { name: 'Scone', price: 8, batchIngredients: [{ stockId: f.id, qty: 0.5, unit: 'kg' }] });
  throwsStatus(() => L.recordSale(s, { productId: p.id, qty: 1, method: 'Cash' }), 409);
  assert.equal(on(s, 'Flour').onHand, 0.4);
  assert.equal(s.tx.filter(t => t.type === 'sale').length, 0);
});

test('credit sale deducts stock and creates debt; repayment does not deduct stock', () => {
  const s = blank();
  const f = addIng(s, { name: 'Bread', unit: 'loaves' });
  L.purchase(s, { method: 'Cash', lines: [{ stockId: f.id, qty: 5, total: 75 }] });
  const p = L.createProduct(s, { name: 'Kota', price: 30, batchIngredients: [{ stockId: f.id, qty: 1, unit: 'loaves' }] });
  L.recordSale(s, { productId: p.id, qty: 2, method: 'Credit', customer: 'Thabo' });
  assert.equal(on(s, 'Bread').onHand, 3);
  assert.equal(L.records(s).outstandingTotal, 60);
  L.addEntry(s, { type: 'repayment', amount: 20, customer: 'Thabo', method: 'Cash' });
  assert.equal(on(s, 'Bread').onHand, 3, 'repayment does not touch stock');
  assert.equal(L.records(s).outstandingTotal, 40);
});

test('repayment cannot exceed what the customer owes', () => {
  const s = blank();
  L.addEntry(s, { type: 'credit', amount: 50, customer: 'Lerato', method: 'Credit' });
  throwsStatus(() => L.addEntry(s, { type: 'repayment', amount: 80, customer: 'Lerato', method: 'Cash' }), 422);
  assert.equal(s.tx.length, 1);
});

test('batch production deducts ingredients once; selling from the batch does not deduct again', () => {
  const s = blank();
  const flour = addIng(s, { name: 'Flour', unit: 'kg' });
  const egg = addIng(s, { name: 'Eggs', unit: 'pieces' });
  L.purchase(s, { method: 'Cash', lines: [{ stockId: flour.id, qty: 3, total: 60 }, { stockId: egg.id, qty: 10, total: 30 }] });
  const p = L.createProduct(s, { name: 'Scones', price: 8, prep: 'batch', batchSize: 12, batchIngredients: [{ stockId: flour.id, qty: 0.5, unit: 'kg' }, { stockId: egg.id, qty: 2, unit: 'pieces' }] });
  const rec = L.batch(s, { productId: p.id, batches: 2 });
  assert.equal(on(s, 'Flour').onHand, 2);
  assert.equal(on(s, 'Eggs').onHand, 6);
  assert.equal(rec.produced, 24);
  assert.equal(s.products[0].finished, 24);
  L.recordSale(s, { productId: p.id, qty: 5, method: 'Cash' });
  assert.equal(on(s, 'Flour').onHand, 2, 'selling from the batch does not deduct again');
  assert.equal(s.products[0].finished, 19);
  throwsStatus(() => L.recordSale(s, { productId: p.id, qty: 50, method: 'Cash' }), 409);
});

test('costs: an unknown ingredient price makes the sale cost unknown, and profit is not shown', () => {
  const s = blank();
  const f = addIng(s, { name: 'Flour', unit: 'kg' }); // no purchase, so no price
  L.purchase(s, { method: 'Cash', lines: [{ stockId: f.id, qty: 5, total: '' }] });
  const p = L.createProduct(s, { name: 'Scone', price: 8, batchIngredients: [{ stockId: f.id, qty: 0.5, unit: 'kg' }] });
  const tx = L.recordSale(s, { productId: p.id, qty: 2, method: 'Cash' });
  assert.equal(tx.cost, null, 'unknown is not R0');
  const rec = L.records(s);
  assert.equal(rec.costKnown, false);
  assert.equal(rec.estimatedProfit, null);
  assert.equal(rec.grossProfit, null);
  assert.match(rec.profitNote, /no known food cost/);
});

test('approximate ingredients are not deducted in units and never block a sale', () => {
  const s = blank();
  const oil = L.createIngredient(s, { name: 'Cooking oil', tracking: 'approx', level: 'half', unit: 'bottle' });
  const p = L.createProduct(s, { name: 'Chips', price: 20, batchIngredients: [{ stockId: oil.id, qty: 1, unit: 'bottle' }] });
  L.recordSale(s, { productId: p.id, qty: 3, method: 'Cash' });
  assert.equal(on(s, 'Cooking oil').level, 'half', 'level is only changed by a stock check');
  const rec = L.stockCheck(s, { lines: [{ ingredientId: oil.id, level: 'low' }] });
  assert.equal(on(s, 'Cooking oil').level, 'low');
  assert.equal(rec.lines[0].after, 'low');
});

test('stock check records the difference as history', () => {
  const s = blank();
  const f = addIng(s, { name: 'Flour', unit: 'kg' });
  L.purchase(s, { method: 'Cash', lines: [{ stockId: f.id, qty: 5, total: 100 }] });
  const rec = L.stockCheck(s, { lines: [{ ingredientId: f.id, observed: 4.2, note: 'spilled' }] });
  assert.equal(on(s, 'Flour').onHand, 4.2);
  assert.equal(rec.lines[0].diff, -0.8);
  assert.ok(s.movements.some(m => m.kind === 'check' && m.qty === -0.8 && m.note === 'spilled'));
});

test('reversing a sale restores its stock; a purchase with later use cannot be deleted', () => {
  const s = blank();
  const f = addIng(s, { name: 'Bread', unit: 'loaves' });
  const pr = L.purchase(s, { method: 'Cash', lines: [{ stockId: f.id, qty: 5, total: 75 }] });
  const p = L.createProduct(s, { name: 'Kota', price: 30, batchIngredients: [{ stockId: f.id, qty: 1, unit: 'loaves' }] });
  const sale = L.recordSale(s, { productId: p.id, qty: 2, method: 'Cash' });
  L.deleteTransaction(s, sale.id);
  assert.equal(on(s, 'Bread').onHand, 5);
  assert.equal(s.tx.filter(t => t.type === 'sale').length, 0);
  L.recordSale(s, { productId: p.id, qty: 1, method: 'Cash' });
  const purchaseTx = s.tx.find(t => t.type === 'purchase');
  throwsStatus(() => L.deleteTransaction(s, purchaseTx.id), 409);
  assert.equal(on(s, 'Bread').onHand, 4, 'nothing changed by the refused reversal');
  assert.ok(pr.id);
});

test('an unused purchase can be reversed, which removes its stock and its entry', () => {
  const s = blank();
  const f = addIng(s, { name: 'Eggs', unit: 'pieces' });
  L.purchase(s, { method: 'EFT', lines: [{ stockId: f.id, qty: 12, total: 36 }] });
  const txId = s.tx.find(t => t.type === 'purchase').id;
  L.deleteTransaction(s, txId);
  assert.equal(on(s, 'Eggs').onHand, 0);
  assert.equal(s.tx.length, 0);
  assert.equal(s.purchases.length, 0);
});

test('an ingredient used in a recipe or with history cannot be deleted', () => {
  const s = blank();
  const f = addIng(s, { name: 'Flour', unit: 'kg' });
  L.purchase(s, { method: 'Cash', lines: [{ stockId: f.id, qty: 1, total: 20 }] });
  throwsStatus(() => L.deleteIngredient(s, f.id), 409);
  const e = addIng(s, { name: 'Salt', unit: 'g' });
  L.createProduct(s, { name: 'Bread', price: 20, batchIngredients: [{ stockId: e.id, qty: 5, unit: 'g' }] });
  throwsStatus(() => L.deleteIngredient(s, e.id), 409);
});

test('changing a recipe does not change the cost of past sales', () => {
  const s = blank();
  const f = addIng(s, { name: 'Flour', unit: 'kg' });
  L.purchase(s, { method: 'Cash', lines: [{ stockId: f.id, qty: 10, total: 200 }] });
  const p = L.createProduct(s, { name: 'Scone', price: 8, batchIngredients: [{ stockId: f.id, qty: 1, unit: 'kg' }] });
  const sale = L.recordSale(s, { productId: p.id, qty: 1, method: 'Cash' });
  L.updateProduct(s, p.id, { batchIngredients: [{ stockId: f.id, qty: 2, unit: 'kg' }] });
  assert.equal(s.tx.find(t => t.id === sale.id).cost, 20);
});

test('shopping list combines a shared ingredient and rounds packages up', () => {
  const s = blank();
  const egg = addIng(s, { name: 'Eggs', unit: 'pieces' });
  const pot = L.createIngredient(s, { name: 'Potatoes', tracking: 'package', unit: 'portion', packSize: 60 });
  L.purchase(s, { method: 'Cash', lines: [{ stockId: egg.id, qty: 10, total: 30 }, { stockId: pot.id, qty: 1, total: 120 }] });
  const a = L.createProduct(s, { name: 'Kota', price: 30, batchIngredients: [{ stockId: egg.id, qty: 1, unit: 'pieces' }] });
  const b = L.createProduct(s, { name: 'Egg roll', price: 15, batchIngredients: [{ stockId: egg.id, qty: 2, unit: 'pieces' }] });
  const c = L.createProduct(s, { name: 'Chips', price: 20, batchIngredients: [{ stockId: pot.id, qty: 1, unit: 'portion' }] });
  const sh = L.shopping(s, '2026-01-05', '', { [a.id]: 10, [b.id]: 5, [c.id]: 70 });
  const eggLine = sh.lines.find(l => l.name === 'Eggs');
  assert.equal(eggLine.need, 20, 'shared eggs combined: 10 + 10');
  assert.equal(eggLine.buy, 10);
  const potLine = sh.lines.find(l => l.name === 'Potatoes');
  assert.equal(potLine.need, 70);
  assert.equal(potLine.buy, 60, 'one more whole 60-portion package');
  assert.equal(potLine.packs, 1);
});

test('shopping list shows a shortfall against the budget and flags unknown prices', () => {
  const s = blank();
  const egg = addIng(s, { name: 'Eggs', unit: 'pieces' });
  const oil = L.createIngredient(s, { name: 'Oil', tracking: 'approx', unit: 'bottle', level: 'empty' });
  L.purchase(s, { method: 'Cash', lines: [{ stockId: egg.id, qty: 1, total: 3 }] });
  const a = L.createProduct(s, { name: 'Kota', price: 30, batchIngredients: [{ stockId: egg.id, qty: 1, unit: 'pieces' }, { stockId: oil.id, qty: 1, unit: 'bottle' }] });
  const sh = L.shopping(s, '2026-01-05', 1, { [a.id]: 10 });
  assert.equal(sh.budget, 1);
  assert.equal(sh.incomplete, true);
  assert.ok(sh.shortfall >= 0);
  assert.ok(sh.lines.find(l => l.name === 'Oil').note, 'approximate line is flagged for checking');
});

test('shopping list without enough sales asks for a target instead of guessing', () => {
  const s = blank();
  const egg = addIng(s, { name: 'Eggs', unit: 'pieces' });
  L.createProduct(s, { name: 'Kota', price: 30, batchIngredients: [{ stockId: egg.id, qty: 1, unit: 'pieces' }] });
  const sh = L.shopping(s, '2026-01-05', '', {});
  assert.equal(sh.products[0].source, 'none');
  assert.ok(sh.notes.length >= 1);
});

test('records: money in is grouped by method and credit is not counted as received', () => {
  const s = blank();
  const f = addIng(s, { name: 'Bread', unit: 'loaves' });
  L.purchase(s, { method: 'Cash', lines: [{ stockId: f.id, qty: 20, total: 300 }] });
  const p = L.createProduct(s, { name: 'Kota', price: 30, batchIngredients: [{ stockId: f.id, qty: 1, unit: 'loaves' }] });
  L.recordSale(s, { productId: p.id, qty: 2, method: 'Card' });
  L.recordSale(s, { productId: p.id, qty: 1, method: 'Credit', customer: 'Sipho' });
  const rec = L.records(s);
  assert.equal(rec.sales, 90);
  assert.equal(rec.creditSales, 30);
  assert.equal(rec.moneyReceived, 60);
  assert.equal(rec.moneyIn.find(m => m.method === 'Card').amount, 60);
  assert.equal(rec.outstandingTotal, 30);
  assert.ok(rec.estimatedProfit > 0 && rec.estimatedProfit < rec.sales, 'profit is not equal to cash');
});

test('migration from the v2 format keeps every sale and product', () => {
  const v2 = {
    version: 2,
    stock: [{ id: 'a', name: 'Bread', unit: 'loaves', cost: 15, estPrice: 17, onHand: 3, fullQty: 24, level: 0.125 }],
    products: [{ id: 'p', name: 'Kota', price: 30, batchSize: 1, recipe: [{ stockId: 'a', qty: 0.5 }] }],
    tx: [{ id: 't1', type: 'sale', name: 'Kota', amount: 30, method: 'Cash', date: today, cost: 7.5, qty: 1 }, { id: 't2', type: 'expense', name: 'Gas', amount: 30, method: 'Cash', date: today }],
    batches: []
  };
  const v3 = L.normalize(v2);
  assert.equal(v3.version, 3);
  assert.equal(v3.tx.length, 2);
  assert.equal(v3.products.length, 1);
  assert.equal(v3.stock[0].name, 'Bread');
  assert.equal(v3.tx[0].cost, 7.5, 'historical cost is kept');
  assert.equal(L.records(v3).sales, 30);
});

test('the demo seed is valid and gives a complete records picture', () => {
  const s = L.seed();
  L.normalize(s);
  const rec = L.records(s);
  assert.ok(rec.sales > 0);
  assert.equal(rec.costKnown, true);
  for (const x of s.stock) if (x.tracking !== 'approx') assert.ok(x.onHand >= 0, `${x.name} is not negative`);
});

test('Skhambane demo menu adds products once and deducts every ingredient of a kota', () => {
  const s = L.seed();
  const ev = s.products.find(p => p.name === 'Everything kota');
  assert.ok(ev, 'menu product exists in the demo');
  assert.equal(ev.price, 50);
  assert.deepEqual(L.addDemoMenu(s), { ingredients: 0, products: 0 }, 'loading again adds nothing');
  const before = Object.fromEntries(s.stock.map(x => [x.name, x.onHand]));
  L.recordSale(s, { productId: ev.id, qty: 2, method: 'Cash', date: L.today() });
  for (const name of ['Lengola (bread roll)', 'Achaar (relish)', 'Slap chips', 'Polony', 'Eggs', 'Burger patty']) {
    const now = s.stock.find(x => x.name === name).onHand;
    assert.equal(before[name] - now, 2, name + ' used once per kota');
  }
});
