'use strict';
/* Money and stock rules. Each test that repeats a bug from BUG_REPORT.md carries its number. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const D = require('../../shared/domain');
const A = require('../../shared/analysis');

const now = D.today(), ago = n => D.addDays(now, -n);
let k = 0;
const run = (s, method, path, body = {}) => D.applyChange(s, method, path, { requestId: `t${++k}`, ...body });
const refuses = (fn, re, status) => assert.throws(fn, e => e instanceof D.HttpError && re.test(e.message) && (!status || e.status === status), String(re));
// Flour R20/kg x 10, oil unpriced; scones: batch of 12 from 1 kg flour; kota: made to order from 100 g flour
function shop() {
  const s = D.emptyState();
  const flour = run(s, 'POST', '/api/ingredients', { name: 'Flour', unit: 'kg', tracking: 'exact', onHand: 10, totalCost: 200 });
  const scones = run(s, 'POST', '/api/products', { name: 'Scones', price: 5, prep: 'batch', batchSize: 12, batchIngredients: [{ stockId: flour.id, qty: 1, unit: 'kg' }] });
  const kota = run(s, 'POST', '/api/products', { name: 'Kota', price: 30, prep: 'made', batchSize: 1, batchIngredients: [{ stockId: flour.id, qty: 100, unit: 'g' }] });
  return { s, flour: s.stock[0], scones: s.products.find(p => p.id === scones.id), kota: s.products.find(p => p.id === kota.id) };
}
const sale = (s, p, qty, extra = {}) => run(s, 'POST', '/api/sales', { productId: p.id, qty, method: 'Cash', date: now, ...extra });
const entry = (s, body) => run(s, 'POST', '/api/transactions', { method: 'Cash', date: now, ...body });

/* ---------- money ---------- */
test('cash, card and EFT count as received, credit does not', () => {
  const { s, kota } = shop();
  for (const method of ['Cash', 'Card', 'EFT']) sale(s, kota, 1, { method });
  sale(s, kota, 1, { method: 'Credit', customer: 'Thabo' });
  const t = D.totals(s.tx);
  assert.equal(t.sales, 120); assert.equal(t.moneyReceived, 90); assert.equal(t.creditSales, 30);
  assert.deepEqual(t.moneyIn.map(m => [m.method, m.amount]), [['Cash', 30], ['Card', 30], ['EFT', 30]]);
});
test('part and full repayments, and never more than is owed', () => {
  const { s, kota } = shop();
  sale(s, kota, 2, { method: 'Credit', customer: 'Thabo' });
  entry(s, { type: 'repayment', amount: 25, customer: 'Thabo' });
  assert.equal(D.balanceOf(s, 'Thabo'), 35);
  refuses(() => entry(s, { type: 'repayment', amount: 35.01, customer: 'Thabo' }), /more than the customer owes/);
  entry(s, { type: 'repayment', amount: 35, customer: 'Thabo' });
  assert.deepEqual(D.balances(s.tx), []);
  assert.equal(D.totals(s.tx).sales, 60, 'a repayment is not a new sale');
  assert.equal(D.totals(s.tx).moneyReceived, 60);
});
test('B07: "Thabo" and " thabo " are one customer', () => {
  const { s, kota } = shop();
  sale(s, kota, 1, { method: 'Credit', customer: 'Thabo' });
  sale(s, kota, 1, { method: 'Credit', customer: ' thabo ' });
  assert.deepEqual(D.balances(s.tx), [{ customer: 'Thabo', balance: 60 }]);
});
test('B05: a credit sale that was repaid cannot be deleted into a negative balance', () => {
  const { s, kota } = shop(), c = sale(s, kota, 1, { method: 'Credit', customer: 'Thabo' });
  const r = entry(s, { type: 'repayment', amount: 30, customer: 'Thabo' });
  refuses(() => run(s, 'DELETE', `/api/transactions/${c.id}`), /repayments/i, 409);
  refuses(() => run(s, 'PUT', `/api/transactions/${c.id}`, { qty: 1, amount: 10, method: 'Credit', customer: 'Thabo' }), /more than the customer owes/);
  run(s, 'DELETE', `/api/transactions/${r.id}`); run(s, 'DELETE', `/api/transactions/${c.id}`);
  assert.equal(s.tx.length, 0);
});
test('B01, B02: impossible and future dates are refused', () => {
  const s = D.emptyState();
  refuses(() => entry(s, { type: 'expense', amount: 5, date: '2025-02-30' }), /not a real date/);
  refuses(() => entry(s, { type: 'expense', amount: 5, date: D.addDays(now, 1) }), /future/);
  refuses(() => entry(s, { type: 'expense', amount: 5, date: '01/02/2025' }), /YYYY-MM-DD/);
  assert.equal(D.isDate('2024-02-29'), true); assert.equal(D.isDate('2025-02-29'), false);
});
test('B15: the business day follows Johannesburg, not the server clock', () => {
  assert.equal(D.today(Date.UTC(2026, 0, 31, 22, 30)), '2026-02-01');
  assert.equal(D.today(Date.UTC(2026, 0, 31, 21, 30)), '2026-01-31');
});
test('B08: money is rounded to cents when it is saved, and adds up exactly', () => {
  const s = D.emptyState();
  assert.equal(entry(s, { type: 'expense', amount: 1.005 }).amount, 1.01);
  assert.equal(D.sumMoney([0.1, 0.2]), 0.3);
  for (let i = 0; i < 100; i++) entry(s, { type: 'expense', amount: 0.1 });
  assert.equal(D.totals(s.tx).expenses, 11.01);
});
test('invalid amounts are refused, nothing is saved', () => {
  const s = D.emptyState();
  for (const amount of [0, -5, '', null, 'abc', NaN, Infinity, 1e12, {}, [5], '0x10']) assert.throws(() => entry(s, { type: 'expense', amount }), D.HttpError, JSON.stringify(amount));
  assert.equal(s.tx.length, 0);
});
test('B06: editing an entry keeps its food cost and follows a change of payment', () => {
  const { s, kota } = shop(), x = sale(s, kota, 2);
  const cost = x.cost;
  let e = run(s, 'PUT', `/api/transactions/${x.id}`, { qty: 2, amount: 55, method: 'Cash', date: ago(1) });
  assert.equal(e.cost, cost); assert.equal(e.amount, 55);
  e = run(s, 'PUT', `/api/transactions/${x.id}`, { qty: 2, amount: 55, method: 'Credit', customer: 'Thabo' });
  assert.equal(e.type, 'credit');
  assert.equal(D.totals(s.tx).moneyReceived, 0); assert.equal(D.balanceOf(s, 'Thabo'), 55);
});
test('B09: changing the quantity of a sale corrects the stock, deleting it puts the stock back', () => {
  const { s, flour, kota } = shop(), x = sale(s, kota, 2);
  assert.equal(flour.onHand, 9.8);
  run(s, 'PUT', `/api/transactions/${x.id}`, { qty: 5, amount: 150, method: 'Cash' });
  assert.equal(s.stock[0].onHand, 9.5);
  run(s, 'DELETE', `/api/transactions/${x.id}`);
  assert.equal(s.stock[0].onHand, 10);
  const moved = s.movements.filter(m => m.ingredientId === flour.id).reduce((a, m) => a + m.qty, 0);
  assert.equal(D.r4(moved), 10, 'the stock history adds up to the stock');
});
test('an unknown ingredient price leaves the profit unknown, never R0', () => {
  const { s, kota } = shop();
  const oil = run(s, 'POST', '/api/ingredients', { name: 'Oil', unit: 'l', tracking: 'exact', onHand: 5 });
  run(s, 'PUT', `/api/products/${kota.id}`, { name: 'Kota', price: 30, prep: 'made', batchIngredients: [{ stockId: s.stock[0].id, qty: 100, unit: 'g' }, { stockId: oil.id, qty: 50, unit: 'ml' }] });
  const x = sale(s, s.products.find(p => p.name === 'Kota'), 1), t = D.totals(s.tx);
  assert.equal(x.cost, null); assert.equal(t.costKnown, false); assert.equal(t.estimatedProfit, null); assert.equal(t.grossProfit, null); assert.equal(t.unknownCostCount, 1);
});
test('several entries are saved together or not at all', () => {
  const { s, kota } = shop(), before = JSON.stringify(s), draft = D.clone(s);
  const items = [{ kind: 'sale', productId: kota.id, qty: 1, amount: 30, name: 'Kota', method: 'Cash', date: now }, { kind: 'expense', name: 'Gas', amount: -1, method: 'Cash', date: now }];
  refuses(() => run(draft, 'POST', '/api/bulk', { items }), /Nothing was saved\. Entry 2/);
  assert.equal(JSON.stringify(s), before);
  items[1].amount = 80;
  assert.equal(run(draft, 'POST', '/api/bulk', { items }).saved.length, 2);
});
test('reports only count their own period, and a reversed period is an error (B16)', () => {
  const s = D.emptyState();
  entry(s, { type: 'sale', amount: 10, date: ago(40) }); entry(s, { type: 'sale', amount: 20, date: ago(1) });
  assert.equal(D.records(s, ago(2), now).sales, 20); assert.equal(D.records(s, '', '').sales, 30);
  refuses(() => D.checkRange(now, ago(2)), /before/, 400);
});
test('money owed from before IBA is a debt, not a sale', () => {
  const s = D.emptyState();
  entry(s, { type: 'debt', amount: 80, customer: 'Lindiwe', method: null });
  assert.equal(D.totals(s.tx).sales, 0); assert.equal(D.balanceOf(s, 'Lindiwe'), 80);
});
test('B14: text that a spreadsheet would run as a formula is made harmless in the CSV', () => {
  const s = D.emptyState();
  for (const name of ['=HYPERLINK("http://x","y")', '+1+1', '-2+3', '@SUM(A1)', 'Bread, "fresh"']) entry(s, { type: 'expense', amount: 1, name });
  const csv = D.toCSV(D.records(s));
  assert.doesNotMatch(csv, /(^|,)"?[=+@]/m); assert.match(csv, /"'=HYPERLINK/); assert.match(csv, /"Bread, ""fresh"""/);
  assert.doesNotMatch(csv, /(^|,)"?-2\+3/m);
});

/* ---------- stock ---------- */
test('units convert both ways, "KG" is kg (B10), and grams never become litres', () => {
  assert.equal(D.convert(2.5, 'kg', 'g'), 2500); assert.equal(D.convert(250, 'ml', 'l'), 0.25); assert.equal(D.convert(1, 'KG', 'g'), 1000);
  refuses(() => D.convert(1, 'g', 'ml', 'Flour'), /Cannot convert/);
});
test('the average cost follows each purchase, and deleting one brings the old average back (B04)', () => {
  const { s, flour } = shop();
  const p = run(s, 'POST', '/api/purchases', { method: 'Cash', date: now, lines: [{ stockId: flour.id, qty: 10, unit: 'kg', total: 400 }] });
  assert.equal(s.stock[0].avgCost, 30); assert.equal(s.stock[0].onHand, 20);
  run(s, 'DELETE', `/api/purchases/${p.id}`);
  assert.equal(s.stock[0].avgCost, 20); assert.equal(s.stock[0].onHand, 10); assert.equal(s.tx.length, 0);
});
test('a purchase that was already used cannot be undone', () => {
  const { s, flour, scones } = shop();
  const p = run(s, 'POST', '/api/purchases', { method: 'Cash', date: now, lines: [{ stockId: flour.id, qty: 5, unit: 'kg', total: 100 }] });
  run(s, 'POST', '/api/batches', { productId: scones.id, batches: 12, date: now });
  refuses(() => run(s, 'DELETE', `/api/purchases/${p.id}`), /already been used/, 409);
});
test('B13: a purchase with one unknown amount still records the known money', () => {
  const { s, flour } = shop(), oil = run(s, 'POST', '/api/ingredients', { name: 'Oil', unit: 'l', tracking: 'exact' });
  run(s, 'POST', '/api/purchases', { method: 'Cash', date: now, lines: [{ stockId: flour.id, qty: 1, unit: 'kg', total: 25 }, { stockId: oil.id, qty: 1, unit: 'l' }] });
  const t = D.totals(s.tx);
  assert.equal(t.purchases, 25); assert.equal(t.purchasesIncomplete, 1);
});
test('a shortage names everything that is missing and changes nothing', () => {
  const { s, scones, kota } = shop();
  refuses(() => run(s, 'POST', '/api/batches', { productId: scones.id, batches: 11, date: now }), /Flour: need 11 kg, have 10 kg/, 409);
  refuses(() => sale(s, scones, 1), /Only 0 Scones are ready/, 409);
  assert.equal(s.stock[0].onHand, 10); assert.equal(s.tx.length, 0); assert.ok(kota);
});
test('a batch uses the ingredients once; selling its items uses finished stock only', () => {
  const { s, scones } = shop();
  const b = run(s, 'POST', '/api/batches', { productId: scones.id, batches: 2, date: now });
  assert.equal(s.stock[0].onHand, 8); assert.equal(s.products.find(p => p.id === scones.id).finished, 24); assert.equal(b.cost, 40);
  const x = sale(s, scones, 6);
  assert.equal(s.stock[0].onHand, 8, 'no second deduction'); assert.equal(x.cost, 10);
  refuses(() => run(s, 'DELETE', `/api/batches/${b.id}`), /already sold/, 409);
  run(s, 'DELETE', `/api/transactions/${x.id}`); run(s, 'DELETE', `/api/batches/${b.id}`);
  assert.equal(s.stock[0].onHand, 10); assert.equal(s.products.find(p => p.id === scones.id).finished, 0);
});
test('costing includes packaging, and gives the price for a target margin', () => {
  const { s, kota } = shop();
  run(s, 'PUT', `/api/products/${kota.id}`, { name: 'Kota', price: 30, prep: 'made', packagingCost: 1, batchIngredients: [{ stockId: s.stock[0].id, qty: 100, unit: 'g' }] });
  run(s, 'PUT', '/api/settings', { targetMargin: 50 });
  const c = D.costing(s, s.products.find(p => p.id === kota.id));
  assert.equal(c.ingredientCost, 2); assert.equal(c.total, 3); assert.equal(c.profit, 27); assert.equal(c.suggestedPrice, 6);
  refuses(() => run(s, 'PUT', '/api/settings', { targetMargin: 100 }), /between 0 and 90/);
});
test('a stock check is a correction, not a sale or an expense', () => {
  const { s, flour } = shop();
  run(s, 'POST', '/api/stock-checks', { lines: [{ ingredientId: flour.id, observed: 7, note: 'spilled' }] });
  assert.equal(s.stock[0].onHand, 7); assert.equal(s.tx.length, 0); assert.equal(s.movements.at(-1).qty, -3);
});
test('B11: quantities must be whole for items, and negative costs are refused', () => {
  const { s, kota } = shop();
  refuses(() => sale(s, kota, 2.7), /whole number/);
  refuses(() => run(s, 'PUT', `/api/products/${kota.id}`, { name: 'Kota', price: 30, prep: 'made', packagingCost: -1, batchIngredients: [{ stockId: s.stock[0].id, qty: 1, unit: 'g' }] }), /cannot be negative/);
  refuses(() => run(s, 'POST', '/api/ingredients', { name: 'Salt', unit: 'kg', tracking: 'exact', minQty: -1 }), /minimum cannot be negative/);
});
test('B03: an unused purchase can be undone even when there was opening stock', () => {
  const { s, flour } = shop(), p = run(s, 'POST', '/api/purchases', { method: 'Card', date: now, lines: [{ stockId: flour.id, qty: 1, unit: 'kg', total: 20 }] });
  run(s, 'DELETE', `/api/purchases/${p.id}`);
  assert.equal(s.stock[0].onHand, 10); assert.equal(s.purchases.length, 0);
});
test('B12: the shopping list uses the owner’s number, finished stock and whole packages, inside a budget', () => {
  const { s, flour, scones } = shop();
  const buns = run(s, 'POST', '/api/ingredients', { name: 'Buns', unit: 'bun', tracking: 'package', packSize: 6, packLabel: 'pack', onHand: 0, totalCost: '' });
  run(s, 'POST', '/api/purchases', { method: 'Cash', date: ago(1), lines: [{ stockId: buns.id, qty: 1, total: 18 }] });
  const burger = run(s, 'POST', '/api/products', { name: 'Burger', price: 40, prep: 'made', batchIngredients: [{ stockId: buns.id, qty: 1, unit: 'bun' }] });
  for (let i = 1; i < 30; i++) entry(s, { type: 'sale', amount: 5, date: ago(i) });
  const d = D.shopping(s, D.addDays(now, 1), '30', { [burger.id]: 20, [scones.id]: 0 }, {});
  const line = d.lines.find(l => l.name === 'Buns');
  assert.equal(line.need, 20); assert.equal(line.have, 6);
  assert.equal(line.buyQty, 3, '14 buns short is 3 packs, not 14 packs'); assert.equal(line.cost, 54);
  assert.equal(line.inBudget, false); assert.equal(d.overBudget ?? d.subtotal > d.budget, true);
  assert.equal(d.lines.some(l => l.stockId === flour.id && l.buy > 0), false);
});

/* ---------- whole state ---------- */
test('damaged data is refused with a reason instead of being loaded (B17)', () => {
  const { s, kota } = shop(); sale(s, kota, 1);
  assert.deepEqual(D.validateState(s), []);
  const broken = [x => { x.tx[0].amount = 'R30'; }, x => { x.tx[0].date = '2025-02-30'; }, x => { x.tx[0].type = 'gift'; }, x => { x.stock[0].onHand = -3; }, x => { x.products[0].batchIngredients[0].stockId = 'gone'; }, x => { x.tx.push({ ...x.tx[0] }); }, x => { x.tx = 'none'; }];
  for (const f of broken) { const c = D.clone(s); f(c); assert.throws(() => D.normalize(c), D.HttpError, f.toString()); }
});
test('replaying the same request gives the same ids, so it can never add a second record', () => {
  const a = shop(), b = D.clone(a.s), body = { requestId: 'same', productId: a.kota.id, qty: 1, method: 'Cash', date: now };
  assert.equal(D.applyChange(a.s, 'POST', '/api/sales', body).id, D.applyChange(b, 'POST', '/api/sales', body).id);
});
test('random changes never break the rules: balances, stock history and validation always hold', () => {
  let seed = 7; const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  let { s } = shop(), ok = 0;
  for (let i = 0; i < 600; i++) {
    const draft = D.clone(s), p = draft.products[rnd(2)], t = draft.tx[rnd(Math.max(1, draft.tx.length))], c = ['Thabo', 'Lindiwe'][rnd(2)];
    const ops = [() => sale(draft, p, 1 + rnd(4)), () => sale(draft, p, 1 + rnd(3), { method: 'Credit', customer: c }), () => entry(draft, { type: 'repayment', amount: 1 + rnd(40), customer: c }), () => entry(draft, { type: 'expense', amount: 1 + rnd(90) }),
      () => run(draft, 'POST', '/api/purchases', { method: 'Cash', date: ago(rnd(20)), lines: [{ stockId: draft.stock[0].id, qty: 1 + rnd(5), unit: 'kg', total: 10 + rnd(90) }] }), () => run(draft, 'POST', '/api/batches', { productId: draft.products.find(x => x.prep === 'batch').id, batches: 1, date: now }),
      () => t && run(draft, 'DELETE', `/api/transactions/${t.id}`), () => t && t.productId && run(draft, 'PUT', `/api/transactions/${t.id}`, { qty: 1 + rnd(5), amount: 10 + rnd(50), method: 'Cash' }), () => draft.productions.length && run(draft, 'DELETE', `/api/batches/${draft.productions[0].id}`)];
    try { ops[rnd(ops.length)](); s = draft; ok++; } catch (e) { if (!(e instanceof D.HttpError)) throw e; }
    assert.ok(D.balances(s.tx).every(b => b.balance > 0)); assert.ok(s.stock[0].onHand >= 0);
  }
  assert.ok(ok > 300, `only ${ok} changes were possible`);
  assert.deepEqual(D.validateState(s), []);
  for (const x of s.stock) assert.equal(D.r2(s.movements.filter(m => m.ingredientId === x.id).reduce((a, m) => a + m.qty, 0)), D.r2(x.onHand));
  for (const p of s.products.filter(x => x.prep === 'batch')) assert.equal(s.movements.filter(m => m.productId === p.id).reduce((a, m) => a + m.qty, 0), p.finished);
});
test('the busiest day is an average per open day, and an unfinished week is compared fairly (B18)', () => {
  const s = D.emptyState(), monday = D.addDays(D.weekStart(now), -7);
  for (let w = 0; w < 4; w++) entry(s, { type: 'sale', amount: 50, date: D.addDays(monday, -7 * w) });
  entry(s, { type: 'sale', amount: 120, date: D.addDays(monday, 4) }); // one very good Friday beats four weak Mondays on average
  assert.equal(A.busiestDay(s, now).day, 'Friday');
  assert.equal(A.comparisons(s, now).week.now.sales, 0);
});
test('B37: an unknown price and the package size can be filled in later', () => {
  const { s } = shop();
  const chips = run(s, 'POST', '/api/ingredients', { name: 'Potatoes', unit: 'portion', tracking: 'package', packSize: 50, onHand: 100 });
  run(s, 'PUT', `/api/ingredients/${chips.id}`, { packSize: 60, currentPrice: 120 });
  const now2 = s.stock.find(x => x.id === chips.id);
  assert.equal(now2.packSize, 60); assert.equal(now2.avgCost, 2);
});
