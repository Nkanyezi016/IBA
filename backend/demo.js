'use strict';
/* Demo data. Everything here is fictional: names, sales, costs and stock. It is only ever loaded into a business that
 * is marked as a demo, so it can never mix with real records. */
const D = require('../shared/domain');
const { uid, today, addDays, weekdayOf, r2, r4, HttpError } = D;

const HISTORY_DAYS = 56; // eight weeks, enough for the sales forecast to be tested against its own past

function seed() {
  const now = today();
  const ing = o => ({ level: null, archived: false, legacyCost: false, ...o });
  const stock = [
    ing({ id: 's1', name: 'Bread', category: 'Bread', tracking: 'exact', unit: 'loaves', onHand: 18, avgCost: 15, lastPrice: 15, estPrice: 17, minQty: 6 }),
    ing({ id: 's2', name: 'Potatoes', category: 'Vegetables', tracking: 'package', unit: 'portion', packSize: 60, packLabel: '10 kg bag', onHand: 35, avgCost: 2, lastPrice: 2, estPrice: null, minQty: 20 }),
    ing({ id: 's3', name: 'Eggs', category: 'Protein', tracking: 'exact', unit: 'pieces', onHand: 90, avgCost: 3, lastPrice: 3, estPrice: 3.5, minQty: 24 }),
    ing({ id: 's4', name: 'Cooking oil', category: 'Cooking', tracking: 'approx', unit: 'bottle', onHand: null, level: 'half', avgCost: null, lastPrice: null, estPrice: null, minQty: null }),
    ing({ id: 's5', name: 'Flour', category: 'Baking', tracking: 'exact', unit: 'kg', onHand: 4, avgCost: 20, lastPrice: 20, estPrice: 22, minQty: 2 })
  ];
  const product = o => ({ packagingCost: 0, extraCost: 0, finished: 0, finishedCost: null, archived: false, ...o });
  const products = [
    product({ id: 'p1', name: 'Standard kota', price: 30, prep: 'made', batchSize: 1, batchIngredients: [{ stockId: 's1', qty: 0.5, unit: 'loaves' }, { stockId: 's3', qty: 1, unit: 'pieces' }] }),
    product({ id: 'p2', name: 'Chips portion', price: 20, prep: 'made', batchSize: 1, batchIngredients: [{ stockId: 's2', qty: 1, unit: 'portion' }] }),
    product({ id: 'p3', name: 'Scones (batch of 12)', price: 8, prep: 'batch', batchSize: 12, batchIngredients: [{ stockId: 's5', qty: 0.5, unit: 'kg' }, { stockId: 's3', qty: 2, unit: 'pieces' }] })
  ];
  const state = { ...D.emptyState(), stock, products };
  // Start with plenty of opening stock so the history can be generated through the normal sale rules,
  // then a stock check brings each item to the demo's current count (recorded in the movement history).
  const target = { s1: 18, s2: 35, s3: 90, s5: 4 };
  for (const s of stock) {
    if (s.tracking === 'approx') continue;
    D.move(state, { date: addDays(now, -HISTORY_DAYS), kind: 'opening', ingredientId: s.id, qty: 1000, refId: s.id, exact: true, unit: s.unit });
    s.onHand = 1000;
  }
  const entry = (type, name, amount, date, customer = '') => state.tx.push({ id: uid(), type, name, amount, method: 'Cash', date, customer, cost: null });
  for (let i = HISTORY_DAYS - 1; i >= 0; i--) {
    const date = addDays(now, -i), wd = weekdayOf(date);
    if (i === 24 || i === 38) { state.days[date] = 'closed'; continue; } // two days the demo stall did not open
    const wobble = ((i * 7919 + 13) % 11) % 7 - 3; // uneven but repeatable, so the demo looks like real trading
    const kotas = Math.max(2, (wd === 4 || wd === 5 ? 12 : wd === 6 ? 4 : 7) + wobble);
    D.recordSale(state, { productId: 'p1', qty: kotas, method: i % 3 === 0 ? 'Card' : 'Cash', date });
    D.recordSale(state, { productId: 'p2', qty: Math.max(1, Math.round(kotas / 2)), method: i % 7 === 0 ? 'EFT' : 'Cash', date });
    if (wd < 5) {
      if (products[2].finished < 12) D.batch(state, { productId: 'p3', batches: 1, date });
      D.recordSale(state, { productId: 'p3', qty: Math.min(products[2].finished, 8 + ((i * 31) % 5)), method: 'Cash', date });
    }
    if (i % 5 === 0) entry('expense', 'Transport', 40, date);
    if (i % 14 === 3) entry('expense', 'Gas', i < 14 ? 180 : 150, date);
    if (i === 34) D.purchase(state, { method: 'Cash', date, lines: [{ stockId: 's5', qty: 10, total: 200 }, { stockId: 's2', qty: 2, total: 240 }] });
    if (i === 5) D.purchase(state, { method: 'Card', date, lines: [{ stockId: 's5', qty: 10, total: 240 }, { stockId: 's3', qty: 60, total: 180 }] });
  }
  D.recordSale(state, { productId: 'p1', qty: 2, method: 'Credit', customer: 'Customer A', date: addDays(now, -8) });
  D.recordSale(state, { productId: 'p1', qty: 3, method: 'Credit', customer: 'Customer A', date: now });
  D.recordSale(state, { productId: 'p1', qty: 1, method: 'Credit', customer: 'Customer B', date: addDays(now, -5) });
  entry('repayment', 'Repayment', 30, addDays(now, -2), 'Customer A');
  for (const s of stock) {
    if (s.tracking === 'approx') continue;
    const diff = r4(target[s.id] - s.onHand);
    s.onHand = target[s.id];
    if (diff) D.move(state, { date: now, kind: 'check', ingredientId: s.id, qty: diff, refId: null, exact: true, unit: s.unit, note: 'Demo stock check' });
  }
  addDemoMenu(state);
  return state;
}
// Records created by any version of the demo carry this note, so an old demo file is recognised when it is imported.
const looksLikeDemo = state => state.movements.some(m => m.note === 'Demo stock check');

/* ---------- Skhambane menu (demo data, fictional costs). Every kota includes lengola, achaar and slap chips. ---------- */
// [name, unit, demo cost per unit, opening stock]
const MENU_INGREDIENTS = [
  ['Lengola (bread roll)', 'pieces', 3.5, 60], ['Achaar (relish)', 'portion', 1.5, 60], ['Slap chips', 'portion', 6, 60],
  ['Polony', 'pieces', 2.5, 60], ['Cheese', 'pieces', 3, 60], ['Special sauce', 'portion', 1.5, 60],
  ['Vienna', 'pieces', 3.5, 60], ['Russian', 'pieces', 6, 60], ['Burger patty', 'pieces', 6, 40], ['Eggs', 'pieces', 3, 60]
];
// [product name, price, filling ingredients]
const MENU_KOTA = [
  ['Polony kota', 16, ['Polony']],
  ['Polony & cheese kota', 23, ['Polony', 'Cheese']],
  ['Polony, cheese & special kota', 25, ['Polony', 'Cheese', 'Special sauce']],
  ['Vienna kota', 27, ['Vienna']],
  ['Cheese, egg & special kota', 28, ['Cheese', 'Eggs', 'Special sauce']],
  ['Vienna & cheese kota', 28, ['Vienna', 'Cheese']],
  ['Vienna, cheese & special kota', 30, ['Vienna', 'Cheese', 'Special sauce']],
  ['Burger, cheese & egg kota', 35, ['Burger patty', 'Cheese', 'Eggs']],
  ['Russian & cheese kota', 40, ['Russian', 'Cheese']],
  ['Burger, cheese & Russian kota', 45, ['Burger patty', 'Cheese', 'Russian']],
  ['Everything kota', 50, ['Polony', 'Special sauce', 'Cheese', 'Eggs', 'Vienna', 'Russian', 'Burger patty']]
];
// Extras sold on their own: [product name, price, ingredient]
const MENU_EXTRAS = [
  ['Extra special', 3, 'Special sauce'], ['Extra polony', 2, 'Polony'], ['Extra cheese', 5, 'Cheese'], ['Extra egg', 5, 'Eggs'],
  ['Extra vienna', 15, 'Vienna'], ['Extra russian', 20, 'Russian'], ['Extra burger', 15, 'Burger patty'], ['Extra lengola', 1, 'Lengola (bread roll)']
];
// Adds only what is missing. Existing ingredients, products and history are never changed or removed.
function addDemoMenu(state) {
  const added = { ingredients: 0, products: 0 };
  const find = name => state.stock.find(s => s.name.toLowerCase() === name.toLowerCase());
  for (const [name, unit, cost, onHand] of MENU_INGREDIENTS) {
    if (find(name)) continue;
    D.createIngredient(state, { name, category: 'Demo menu', tracking: 'exact', unit, onHand, totalCost: r2(onHand * cost) });
    added.ingredients++;
  }
  const row = name => { const i = find(name); if (!i) throw new HttpError(422, name + ' is missing from the stock list.'); return { stockId: i.id, qty: 1, unit: i.unit }; };
  const exists = name => state.products.some(p => !p.archived && p.name.toLowerCase() === name.toLowerCase());
  for (const [name, price, fillings] of MENU_KOTA) {
    if (exists(name)) continue;
    D.createProduct(state, { name, price, prep: 'made', batchIngredients: [row('Lengola (bread roll)'), row('Achaar (relish)'), row('Slap chips'), ...fillings.map(row)] });
    added.products++;
  }
  for (const [name, price, filling] of MENU_EXTRAS) {
    if (exists(name)) continue;
    D.createProduct(state, { name, price, prep: 'made', batchIngredients: [row(filling)] });
    added.products++;
  }
  return added;
}

module.exports = { seed, addDemoMenu, looksLikeDemo, HISTORY_DAYS };
