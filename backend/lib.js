'use strict';
/* IBA backend domain logic (data model v3).
 * Every change is an operation that works on a copy of the state, validates it,
 * and returns the new state. The server saves the copy only if the operation succeeds. */
const { randomUUID } = require('node:crypto');

const VERSION = 3;
const TX_TYPES = ['sale', 'credit', 'repayment', 'expense', 'purchase'];
const PAY_METHODS = ['Cash', 'Card', 'EFT'];
const METHODS = ['Cash', 'Card', 'EFT', 'Credit'];
const TRACKING = ['exact', 'package', 'approx'];
const LEVELS = ['full', 'mostly', 'half', 'low', 'almost', 'empty', 'unknown'];
const SALES = ['sale', 'credit'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const KEEP_REQUESTS = 1000;

// Units that convert into each other. Anything else must match exactly.
const UNITS = { g: { fam: 'mass', f: 1 }, kg: { fam: 'mass', f: 1000 }, ml: { fam: 'vol', f: 1 }, l: { fam: 'vol', f: 1000 } };

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}

const num = v => (v === '' || v == null || !Number.isFinite(Number(v))) ? 0 : Number(v);
const isNum = v => v !== '' && v != null && Number.isFinite(Number(v));
const r2 = n => Math.round(n * 100) / 100;
const r4 = n => Math.round(n * 10000) / 10000;
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const uid = () => randomUUID();

function isoDate(d) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
const today = () => isoDate(new Date());
function addDays(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  return isoDate(new Date(y, m - 1, d + n));
}
function dateOr(v, fallback) {
  if (v == null || v === '') return fallback;
  if (!DATE_RE.test(String(v))) throw new HttpError(422, 'Dates must look like YYYY-MM-DD.');
  return String(v);
}

/* ---------- units ---------- */
function convert(qty, from, to, what = 'this ingredient') {
  if (from === to) return qty;
  const a = UNITS[from], b = UNITS[to];
  if (a && b && a.fam === b.fam) return qty * a.f / b.f;
  throw new HttpError(422, `Cannot convert ${from} to ${to} for ${what}. Use the unit you track ${what} in, or use a compatible unit (g and kg, or ml and l).`);
}

/* ---------- costs (never treat unknown as zero) ---------- */
function ingredientOf(state, id) {
  const s = state.stock.find(x => x.id === id);
  if (!s) throw new HttpError(404, 'Ingredient not found.');
  return s;
}
// Cost of a recipe for one item (made) or one batch (batch). Returns null if any priced ingredient lacks a cost.
function recipeCost(state, product, perUnitOfRecipe = 1) {
  let total = 0, missing = [];
  for (const r of product.batchIngredients || []) {
    const s = state.stock.find(x => x.id === r.stockId);
    if (!s) { missing.push('a removed ingredient'); continue; }
    if (s.tracking === 'approx') { missing.push(`${s.name} (estimated)`); continue; }
    const qty = convert(num(r.qty), r.unit || s.unit, s.unit, s.name) * perUnitOfRecipe;
    if (s.avgCost == null) { missing.push(s.name); continue; }
    total += qty * s.avgCost;
  }
  return { cost: missing.length ? null : r4(total), missing };
}
function perItemCost(state, product) {
  const batch = recipeCost(state, product, 1);
  if (batch.cost == null) return { cost: null, missing: batch.missing };
  return { cost: product.prep === 'batch' ? r4(batch.cost / Math.max(1, num(product.batchSize))) : r4(batch.cost + num(product.packagingCost) + num(product.extraCost)), missing: [] };
}

/* ---------- demo data (fictional; prices are not verified market prices) ---------- */
function seed() {
  const now = today();
  const stock = [
    { id: 's1', name: 'Bread', category: 'Bread', tracking: 'exact', unit: 'loaves', onHand: 18, avgCost: 15, lastPrice: 15, estPrice: 17, minQty: 6 },
    { id: 's2', name: 'Potatoes', category: 'Vegetables', tracking: 'package', unit: 'portion', packSize: 60, packLabel: '10 kg bag', onHand: 35, avgCost: 2, lastPrice: 120, estPrice: 130, minQty: 20 },
    { id: 's3', name: 'Eggs', category: 'Protein', tracking: 'exact', unit: 'pieces', onHand: 90, avgCost: 3, lastPrice: 3, estPrice: 3.5, minQty: 24 },
    { id: 's4', name: 'Cooking oil', category: 'Cooking', tracking: 'approx', unit: 'bottle', level: 'half', avgCost: null, lastPrice: null },
    { id: 's5', name: 'Flour', category: 'Baking', tracking: 'exact', unit: 'kg', onHand: 4, avgCost: 20, lastPrice: 20, estPrice: 22, minQty: 2 }
  ];
  const products = [
    { id: 'p1', name: 'Standard kota', price: 30, prep: 'made', batchSize: 1, batchIngredients: [{ stockId: 's1', qty: 0.5, unit: 'loaves' }, { stockId: 's3', qty: 1, unit: 'pieces' }], packagingCost: 0, extraCost: 0, finished: 0, finishedCost: null, archived: false },
    { id: 'p2', name: 'Chips portion', price: 20, prep: 'made', batchSize: 1, batchIngredients: [{ stockId: 's2', qty: 1, unit: 'portion' }], packagingCost: 0, extraCost: 0, finished: 0, finishedCost: null, archived: false },
    { id: 'p3', name: 'Scones (batch of 12)', price: 8, prep: 'batch', batchSize: 12, batchIngredients: [{ stockId: 's5', qty: 0.5, unit: 'kg' }, { stockId: 's3', qty: 2, unit: 'pieces' }], packagingCost: 0, extraCost: 0, finished: 0, finishedCost: null, archived: false }
  ];
  const state = { version: VERSION, stock, products, tx: [], purchases: [], productions: [], checks: [], movements: [], requests: {} };
  // Start with plenty of opening stock so the two-week history can be generated through the normal sale rules,
  // then a stock check brings each item to the demo's current count (recorded in the movement history).
  const target = { s1: 18, s2: 35, s3: 90, s5: 4 };
  for (const s of stock) {
    if (s.tracking === 'approx') continue;
    state.movements.push({ id: uid(), ts: Date.now() - 1, date: addDays(now, -14), kind: 'opening', ingredientId: s.id, qty: 1000, refId: s.id, exact: true, unit: s.unit });
    s.onHand = 1000;
  }
  // Sales for the last two weeks (made-to-order kota and chips), deducted through the same rules as real sales.
  for (let i = 13; i >= 0; i--) {
    const date = addDays(now, -i), wd = (new Date(date + 'T00:00').getDay() + 6) % 7;
    const kotas = wd === 4 || wd === 5 ? 12 : wd === 6 ? 4 : 6 + (i % 3);
    recordSale(state, { productId: 'p1', qty: kotas, method: i % 3 === 0 ? 'Card' : 'Cash', date }, { skipChecks: true });
    recordSale(state, { productId: 'p2', qty: Math.round(kotas / 2), method: 'Cash', date }, { skipChecks: true });
    if (i % 5 === 0) state.tx.push({ id: uid(), type: 'expense', name: 'Transport', amount: 40, method: 'Cash', date, customer: '', cost: null });
  }
  recordSale(state, { productId: 'p1', qty: 2, method: 'Credit', customer: 'Customer A', date: addDays(now, -8) }, { skipChecks: true });
  recordSale(state, { productId: 'p1', qty: 3, method: 'Credit', customer: 'Customer A', date: now }, { skipChecks: true });
  state.tx.push({ id: uid(), type: 'repayment', name: 'Repayment', amount: 30, method: 'Cash', date: addDays(now, -2), customer: 'Customer A', cost: null });
  state.tx.push({ id: uid(), type: 'expense', name: 'Gas', amount: 30, method: 'Cash', date: addDays(now, -3), customer: '', cost: null });
  for (const s of stock) {
    if (s.tracking === 'approx' || target[s.id] == null) continue;
    const diff = r4(target[s.id] - s.onHand);
    s.onHand = target[s.id];
    if (diff) state.movements.push({ id: uid(), ts: Date.now(), date: now, kind: 'check', ingredientId: s.id, qty: diff, refId: null, exact: true, unit: s.unit, note: 'Demo stock check' });
  }
  for (const s of stock) {
    if (s.tracking !== 'approx' && target[s.id] == null) { s.onHand = 0; }
  }
  addDemoMenu(state);
  return state;
}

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
    createIngredient(state, { name, category: 'Demo menu', tracking: 'exact', unit, onHand, totalCost: r2(onHand * cost) });
    added.ingredients++;
  }
  const row = name => { const ing = find(name); if (!ing) throw new HttpError(422, name + ' is missing from the stock list.'); return { stockId: ing.id, qty: 1, unit: ing.unit }; };
  const exists = name => state.products.some(p => !p.archived && p.name.toLowerCase() === name.toLowerCase());
  for (const [name, price, fillings] of MENU_KOTA) {
    if (exists(name)) continue;
    createProduct(state, { name, price, prep: 'made', batchIngredients: [row('Lengola (bread roll)'), row('Achaar (relish)'), row('Slap chips'), ...fillings.map(row)] });
    added.products++;
  }
  for (const [name, price, filling] of MENU_EXTRAS) {
    if (exists(name)) continue;
    createProduct(state, { name, price, prep: 'made', batchIngredients: [row(filling)] });
    added.products++;
  }
  return added;
}

/* ---------- migration from the v2 format (onHand/fullQty/level/recipe) ---------- */
function migrate(raw) {
  const stock = (raw.stock || []).filter(x => x && typeof x === 'object').map(s => {
    const onHand = s.onHand != null ? num(s.onHand) : num(s.qty) * num(s.level) / 100;
    return {
      id: str(s.id, 80) || uid(), name: str(s.name, 60), category: str(s.category, 40), tracking: 'exact',
      unit: str(s.unit, 20) || 'units', onHand: Math.max(0, r4(onHand)),
      // The v2 cost was a single price, not a verified weighted average. Keep it, but mark it as legacy.
      avgCost: isNum(s.cost) && num(s.cost) > 0 ? num(s.cost) : null, lastPrice: isNum(s.cost) ? num(s.cost) : null,
      estPrice: isNum(s.estPrice) ? num(s.estPrice) : null, minQty: null, legacyCost: true
    };
  });
  const products = (raw.products || []).filter(p => p && p.name).map(p => {
    const batchSize = Math.max(1, Math.floor(num(p.batchSize) || 1));
    return {
      id: str(p.id, 80) || uid(), name: str(p.name, 60), price: num(p.price),
      prep: batchSize > 1 ? 'batch' : 'made', batchSize,
      batchIngredients: (p.batchIngredients || p.recipe || []).filter(r => r && r.stockId && num(r.qty) > 0)
        .map(r => ({ stockId: str(r.stockId, 80), qty: num(r.qty), unit: null })),
      packagingCost: 0, extraCost: 0, finished: 0, finishedCost: null, archived: false
    };
  });
  // Migrated stock units: a legacy recipe quantity has no unit, so it uses the ingredient's unit.
  const productions = (raw.batches || []).map(b => ({
    id: str(b.id, 80) || uid(), productId: str(b.productId, 80), productName: str(b.productName, 60),
    batches: num(b.batches), produced: num(b.items), date: DATE_RE.test(String(b.date)) ? b.date : today(),
    cost: isNum(b.ingredientCost) ? num(b.ingredientCost) : null, legacy: true
  }));
  const tx = (raw.tx || []).filter(t => t && typeof t === 'object' && isNum(t.amount)).map(t => ({
    id: str(t.id, 80) || uid(), type: TX_TYPES.includes(t.type) ? t.type : 'expense', name: str(t.name, 100),
    amount: num(t.amount), method: METHODS.includes(t.method) ? t.method : 'Cash', date: DATE_RE.test(String(t.date)) ? t.date : today(),
    customer: str(t.customer, 60), cost: t.cost == null || t.cost === '' ? null : num(t.cost), qty: t.qty ? num(t.qty) : undefined
  }));
  return { version: VERSION, stock, products, tx, purchases: [], productions, checks: [], movements: [], requests: {}, migratedFrom: 2 };
}

function normalize(raw) {
  if (!raw || typeof raw !== 'object') throw new HttpError(400, 'Invalid data.');
  if (raw.version !== VERSION) return migrate(raw);
  return { ...raw, requests: raw.requests || {} };
}



/* ---------- stock movements ---------- */
function move(state, m) {
  state.movements.push({ id: uid(), ts: Date.now(), ...m, qty: r4(m.qty) });
}

// Weighted-average cost. Unknown cost on either side makes the average unknown (never zero).
function receive(ing, qty, total) {
  const unitPrice = total == null ? null : total / qty;
  const prevQty = num(ing.onHand), prevAvg = ing.avgCost;
  if (prevQty <= 0) ing.avgCost = unitPrice == null ? null : r4(unitPrice);
  else if (prevAvg == null || unitPrice == null) ing.avgCost = null;
  else ing.avgCost = r4((prevQty * prevAvg + qty * unitPrice) / (prevQty + qty));
  ing.onHand = r4(prevQty + qty);
  if (unitPrice != null) ing.lastPrice = r4(unitPrice);
  ing.legacyCost = false;
}

// Collects every shortage first, so the user sees all of them at once.
function checkShortages(state, needs) {
  const short = [];
  for (const [id, need] of Object.entries(needs)) {
    const s = state.stock.find(x => x.id === id);
    if (!s) { short.push({ name: 'a removed ingredient', need: r4(need), have: 0, unit: '' }); continue; }
    if (s.tracking === 'approx') continue; // estimated stock: flagged for checking, never blocks
    if (num(s.onHand) + 1e-9 < need) short.push({ name: s.name, need: r4(need), have: r4(num(s.onHand)), unit: s.unit });
  }
  if (short.length) {
    const text = short.map(s => `${s.name}: need ${s.need} ${s.unit}, have ${s.have} ${s.unit}`.trim()).join('; ');
    throw new HttpError(409, `Not enough stock. ${text}. Do a stock check first if the count is wrong.`, { shortages: short });
  }
}

// Deducts what a recipe needs for `items` finished items and returns the cost snapshot (null if unknown).
function consumeRecipe(state, product, items, refId, date, kind, skipChecks = false) {
  const needs = {};
  for (const r of product.batchIngredients || []) {
    const s = state.stock.find(x => x.id === r.stockId);
    if (!s) throw new HttpError(409, `${product.name} uses an ingredient that no longer exists. Edit the product recipe first.`);
    needs[s.id] = (needs[s.id] || 0) + convert(num(r.qty), r.unit || s.unit, s.unit, s.name) * items;
  }
  if (!skipChecks) checkShortages(state, needs);
  let total = 0, complete = true;
  for (const [id, need] of Object.entries(needs)) {
    const s = state.stock.find(x => x.id === id);
    if (s.tracking === 'approx') { complete = false; continue; }
    if (s.avgCost == null) complete = false; else total += need * s.avgCost;
    s.onHand = r4(num(s.onHand) - need);
    move(state, { date, kind, ingredientId: id, qty: -need, refId, exact: s.tracking !== 'approx', unit: s.unit });
  }
  return complete ? r2(total) : null;
}

/* ---------- sales ---------- */
// Packaging and extra costs are added per item sold, on top of ingredient cost.
const perItemExtras = p => num(p.packagingCost) + num(p.extraCost);
// body: { productId, qty, method, customer, date, amount?, cost? } or { type, name, amount, method, customer, date, cost } for custom entries.
function recordSale(state, body, opts = {}) {
  const date = dateOr(body.date, today());
  const method = METHODS.includes(body.method) ? body.method : 'Cash';
  const type = method === 'Credit' ? 'credit' : 'sale';
  const customer = str(body.customer, 60);
  if (type === 'credit' && !customer) throw new HttpError(422, 'Enter the customer name for a credit sale.');
  const tx = { id: uid(), type, method: type === 'credit' ? 'Credit' : method, date, customer: type === 'credit' ? customer : '' };
  if (body.productId) {
    const p = state.products.find(x => x.id === body.productId && !x.archived);
    if (!p) throw new HttpError(404, 'Product not found.');
    const qty = Math.floor(num(body.qty));
    if (!(qty >= 1)) throw new HttpError(422, 'Enter a quantity of at least 1.');
    let cost;
    if (p.prep === 'batch') {
      if (num(p.finished) < qty) throw new HttpError(409, `Only ${num(p.finished)} ${p.name} are ready. Record a batch first.`);
      p.finished = num(p.finished) - qty;
      cost = p.finishedCost == null ? null : r2(qty * p.finishedCost);
      move(state, { date, kind: 'sell_finished', productId: p.id, qty: -qty, refId: tx.id, exact: true, unit: 'items' });
    } else {
      const ingredientCost = consumeRecipe(state, p, qty, tx.id, date, 'consume_sale', !!opts.skipChecks);
      cost = ingredientCost == null ? null : r2(ingredientCost + qty * perItemExtras(p));
    }
    Object.assign(tx, { name: p.name, qty, productId: p.id, amount: isNum(body.amount) && num(body.amount) > 0 ? num(body.amount) : r2(p.price * qty), cost });
  } else {
    Object.assign(tx, { name: str(body.name, 100) || 'Sale', amount: num(body.amount), cost: body.cost == null || body.cost === '' ? null : num(body.cost) });
  }
  if (!(tx.amount > 0)) throw new HttpError(422, 'Enter an amount above zero.');
  state.tx.push(tx);
  return tx;
}

/* ---------- ingredients ---------- */
function ingredientInput(body, current) {
  const name = str(body.name, 60);
  if (!name) throw new HttpError(422, 'Enter the ingredient name.');
  const tracking = body.tracking || (current && current.tracking) || 'exact';
  if (!TRACKING.includes(tracking)) throw new HttpError(422, 'Choose how you track it: exact, package or approximate.');
  const unit = str(body.unit, 20) || (tracking === 'package' ? 'portion' : 'units');
  const out = { name, category: str(body.category, 40), tracking, unit, minQty: body.minQty === '' || body.minQty == null ? null : num(body.minQty), estPrice: body.estPrice === '' || body.estPrice == null ? null : num(body.estPrice) };
  if (tracking === 'package') {
    const packSize = Math.floor(num(body.packSize));
    if (!(packSize >= 1)) throw new HttpError(422, 'Enter how many portions one package gives, e.g. 60.');
    out.packSize = packSize; out.packLabel = str(body.packLabel, 40);
  }
  return out;
}
function createIngredient(state, body) {
  const data = ingredientInput(body, null);
  if (state.stock.some(s => s.name.toLowerCase() === data.name.toLowerCase())) throw new HttpError(409, `${data.name} is already in your list.`);
  const ing = { id: uid(), ...data, onHand: null, avgCost: null, lastPrice: null, level: null };
  if (data.tracking === 'approx') {
    if (!LEVELS.includes(body.level)) throw new HttpError(422, 'Choose how much is left: full, mostly, half, low, almost, empty or unknown.');
    ing.level = body.level;
  } else {
    const onHand = body.onHand === '' || body.onHand == null ? 0 : num(body.onHand);
    if (onHand < 0) throw new HttpError(422, 'Quantity cannot be negative.');
    ing.onHand = 0;
    if (onHand > 0) {
      const total = isNum(body.totalCost) ? num(body.totalCost) : null;
      receive(ing, onHand, total);
      move(state, { date: today(), kind: 'opening', ingredientId: ing.id, qty: onHand, refId: ing.id, exact: true, unit: ing.unit });
    }
  }
  state.stock.push(ing);
  return ing;
}
function updateIngredient(state, id, body) {
  const ing = ingredientOf(state, id);
  const data = ingredientInput({ ...ing, ...body }, ing);
  const used = state.movements.some(m => m.ingredientId === id && m.kind !== 'opening');
  if (used && data.tracking !== ing.tracking) throw new HttpError(409, 'This ingredient has stock history, so its tracking method cannot change. Add a new ingredient instead.');
  if (used && data.unit !== ing.unit) throw new HttpError(409, 'This ingredient has stock history, so its unit cannot change.');
  Object.assign(ing, data);
  if (ing.tracking === 'approx' && body.level) { if (!LEVELS.includes(body.level)) throw new HttpError(422, 'Invalid level.'); ing.level = body.level; }
  return ing;
}
function deleteIngredient(state, id) {
  const ing = ingredientOf(state, id);
  const inRecipe = state.products.filter(p => (p.batchIngredients || []).some(r => r.stockId === id));
  if (inRecipe.length) throw new HttpError(409, `${ing.name} is used in ${inRecipe.map(p => p.name).join(', ')}. Remove it from those recipes first.`);
  if (state.movements.some(m => m.ingredientId === id)) throw new HttpError(409, `${ing.name} has stock history, so it cannot be deleted. Keep it, or set its quantity to zero.`);
  state.stock = state.stock.filter(s => s.id !== id);
}

/* ---------- purchases (one purchase = one financial entry, all lines together) ---------- */
function purchase(state, body) {
  const date = dateOr(body.date, today());
  const method = PAY_METHODS.includes(body.method) ? body.method : null;
  if (!method) throw new HttpError(422, 'Choose how you paid: Cash, Card or EFT.');
  const lines = Array.isArray(body.lines) ? body.lines : [];
  if (!lines.length) throw new HttpError(422, 'Add at least one ingredient to this purchase.');
  const built = lines.map(l => {
    const ing = ingredientOf(state, l.stockId);
    const total = l.total === '' || l.total == null ? null : num(l.total);
    if (total != null && total < 0) throw new HttpError(422, `The amount paid for ${ing.name} cannot be negative.`);
    if (ing.tracking === 'approx') return { ing, qty: 0, total, approx: true };
    const q = num(l.qty);
    if (!(q > 0)) throw new HttpError(422, `Enter how much ${ing.name} you bought.`);
    let base;
    if (ing.tracking === 'package') base = q * ing.packSize; // qty is packages
    else base = convert(q, str(l.unit, 20) || ing.unit, ing.unit, ing.name);
    return { ing, qty: base, total, approx: false, packs: ing.tracking === 'package' ? q : null };
  });
  const seen = new Set();
  for (const b of built) { if (seen.has(b.ing.id)) throw new HttpError(422, `${b.ing.name} is listed twice. Combine the lines.`); seen.add(b.ing.id); }
  const lineRecords = built.map(b => {
    if (b.approx) { b.ing.level = 'full'; move(state, { date, kind: 'purchase', ingredientId: b.ing.id, qty: 0, refId: null, exact: false, unit: b.ing.unit }); }
    else receive(b.ing, b.qty, b.total);
    if (!b.approx) move(state, { date, kind: 'purchase', ingredientId: b.ing.id, qty: b.qty, refId: null, exact: true, unit: b.ing.unit });
    return { stockId: b.ing.id, name: b.ing.name, qty: r4(b.qty), packs: b.packs, unit: b.ing.unit, total: b.total, unitPrice: b.total != null && b.qty > 0 ? r4(b.total / b.qty) : null };
  });
  const known = lineRecords.every(l => l.total != null);
  const total = known ? r2(lineRecords.reduce((a, l) => a + l.total, 0)) : null;
  const p = { id: uid(), date, method, supplier: str(body.supplier, 60), notes: str(body.notes, 200), lines: lineRecords, total };
  state.purchases.push(p);
  if (total != null) {
    const tx = { id: uid(), type: 'purchase', name: lineRecords.length === 1 ? lineRecords[0].name : `${lineRecords.length} ingredients`, amount: total, method, date, customer: '', cost: null, purchaseId: p.id };
    state.tx.push(tx);
    p.txId = tx.id;
  }
  // Every line is linked to the purchase so the movements can be traced.
  state.movements.filter(m => m.kind === 'purchase' && m.date === date && !m.refId).forEach(m => { m.refId = p.id; });
  return p;
}

/* ---------- stock checks (reconciliation, not a financial transaction) ---------- */
function stockCheck(state, body) {
  const date = dateOr(body.date, today());
  const lines = Array.isArray(body.lines) ? body.lines : [];
  if (!lines.length) throw new HttpError(422, 'Enter at least one ingredient to check.');
  const record = { id: uid(), date, lines: [] };
  for (const l of lines) {
    const ing = ingredientOf(state, l.ingredientId);
    if (ing.tracking === 'approx') {
      if (!LEVELS.includes(l.level)) throw new HttpError(422, `Choose how much ${ing.name} is left.`);
      record.lines.push({ ingredientId: ing.id, name: ing.name, before: ing.level, after: l.level, diff: null, exact: false, note: str(l.note, 120) });
      ing.level = l.level;
      continue;
    }
    if (l.observed === '' || l.observed == null || !isNum(l.observed)) throw new HttpError(422, `Enter how much ${ing.name} you have now.`);
    const observed = num(l.observed);
    if (observed < 0) throw new HttpError(422, `${ing.name} cannot be negative.`);
    const before = num(ing.onHand), diff = r4(observed - before);
    ing.onHand = r4(observed);
    record.lines.push({ ingredientId: ing.id, name: ing.name, before, after: r4(observed), diff, exact: ing.tracking !== 'approx', unit: ing.unit, note: str(l.note, 120) });
    if (diff !== 0) move(state, { date, kind: 'check', ingredientId: ing.id, qty: diff, refId: record.id, exact: true, unit: ing.unit, note: str(l.note, 120) });
  }
  state.checks.push(record);
  return record;
}

/* ---------- batch production ---------- */
function batch(state, body) {
  const p = state.products.find(x => x.id === body.productId && !x.archived);
  if (!p) throw new HttpError(404, 'Product not found.');
  if (p.prep !== 'batch') throw new HttpError(422, `${p.name} is made to order, so there is no batch to record.`);
  const n = Math.floor(num(body.batches));
  if (!(n >= 1)) throw new HttpError(422, 'Enter at least 1 batch.');
  const date = dateOr(body.date, today());
  const produced = body.produced === '' || body.produced == null ? n * num(p.batchSize) : Math.floor(num(body.produced));
  if (!(produced >= 0)) throw new HttpError(422, 'Items produced cannot be negative.');
  const id = uid();
  const needs = {};
  for (const r of p.batchIngredients || []) {
    const s = state.stock.find(x => x.id === r.stockId);
    if (!s) throw new HttpError(409, `${p.name} uses an ingredient that no longer exists.`);
    needs[s.id] = (needs[s.id] || 0) + convert(num(r.qty), r.unit || s.unit, s.unit, s.name) * n;
  }
  checkShortages(state, needs);
  let total = 0, complete = true;
  for (const [sid, need] of Object.entries(needs)) {
    const s = state.stock.find(x => x.id === sid);
    if (s.tracking === 'approx') { complete = false; continue; }
    if (s.avgCost == null) complete = false; else total += need * s.avgCost;
    s.onHand = r4(num(s.onHand) - need);
    move(state, { date, kind: 'consume_batch', ingredientId: sid, qty: -need, refId: id, exact: true, unit: s.unit });
  }
  const cost = complete ? r2(total) : null;
  const unitCost = cost != null && produced > 0 ? r4(cost / produced + perItemExtras(p)) : null;
  // Finished-stock valuation: weighted average of what is ready to sell.
  const prevN = num(p.finished), prevC = p.finishedCost;
  p.finished = prevN + produced;
  if (produced === 0) { /* nothing produced: value unchanged */ }
  else if (prevN <= 0) p.finishedCost = unitCost;
  else if (prevC == null || unitCost == null) p.finishedCost = null;
  else p.finishedCost = r4((prevN * prevC + produced * unitCost) / (prevN + produced));
  move(state, { date, kind: 'produce', productId: p.id, qty: produced, refId: id, exact: true, unit: 'items' });
  const rec = { id, productId: p.id, productName: p.name, batches: n, produced, date, cost, unitCost };
  state.productions.push(rec);
  return rec;
}

/* ---------- products ---------- */
function productInput(state, body, current) {
  const name = str(body.name, 60);
  if (!name) throw new HttpError(422, 'Enter the product name.');
  const price = num(body.price);
  if (!(price > 0)) throw new HttpError(422, 'Enter a selling price above zero.');
  const prep = body.prep || (current && current.prep) || 'made';
  if (!['made', 'batch'].includes(prep)) throw new HttpError(422, 'Choose made to order or batch production.');
  const batchSize = prep === 'batch' ? Math.floor(num(body.batchSize)) : 1;
  if (prep === 'batch' && !(batchSize >= 1)) throw new HttpError(422, 'Enter how many items one batch makes.');
  const rows = Array.isArray(body.batchIngredients) ? body.batchIngredients : [];
  const batchIngredients = rows.filter(r => r && r.stockId).map(r => {
    const ing = ingredientOf(state, r.stockId);
    if (!(num(r.qty) > 0)) throw new HttpError(422, `Enter how much ${ing.name} one ${prep === 'batch' ? 'batch' : 'item'} uses.`);
    const unit = str(r.unit, 20) || ing.unit;
    convert(1, unit, ing.unit, ing.name); // rejects incompatible units now, not at sale time
    return { stockId: ing.id, qty: num(r.qty), unit };
  });
  if (!batchIngredients.length) throw new HttpError(422, 'Add at least one ingredient to the recipe.');
  return { name, price, prep, batchSize, batchIngredients, packagingCost: num(body.packagingCost), extraCost: num(body.extraCost) };
}
function createProduct(state, body) {
  const data = productInput(state, body, null);
  if (state.products.some(p => !p.archived && p.name.toLowerCase() === data.name.toLowerCase())) throw new HttpError(409, `${data.name} already exists.`);
  const p = { id: uid(), ...data, finished: 0, finishedCost: null, archived: false };
  state.products.push(p);
  return p;
}
function updateProduct(state, id, body) {
  const p = state.products.find(x => x.id === id);
  if (!p) throw new HttpError(404, 'Product not found.');
  const data = productInput(state, { ...p, ...body }, p);
  if (data.prep !== p.prep && num(p.finished) > 0) throw new HttpError(409, 'Sell or record the finished items before changing how this product is made.');
  // Recipe changes affect future production and sales only: past sales keep their cost snapshot.
  Object.assign(p, data);
  return p;
}
function deleteProduct(state, id) {
  const p = state.products.find(x => x.id === id);
  if (!p) throw new HttpError(404, 'Product not found.');
  if (state.tx.some(t => t.productId === id) || state.productions.some(b => b.productId === id)) p.archived = true; // keep history
  else state.products = state.products.filter(x => x.id !== id);
}

/* ---------- transactions that do not move stock ---------- */
function addEntry(state, body) {
  const type = body.type;
  if (!['expense', 'repayment', 'credit', 'sale'].includes(type)) throw new HttpError(422, 'Choose an entry type.');
  if (type === 'sale' || type === 'credit') return recordSale(state, { ...body, productId: null, name: body.name, method: type === 'credit' ? 'Credit' : body.method });
  const amount = num(body.amount);
  if (!(amount > 0)) throw new HttpError(422, 'Enter an amount above zero.');
  const method = type === 'repayment' ? (PAY_METHODS.includes(body.method) ? body.method : 'Cash') : (METHODS.includes(body.method) && body.method !== 'Credit' ? body.method : 'Cash');
  const tx = { id: uid(), type, name: str(body.name, 100) || LABEL_FALLBACK[type], amount: r2(amount), method, date: dateOr(body.date, today()), customer: str(body.customer, 60), cost: null };
  if (type === 'repayment' && !tx.customer) throw new HttpError(422, 'Enter the customer name for a repayment.');
  state.tx.push(tx);
  const bad = owesError(state.tx);
  if (bad) { state.tx.pop(); throw new HttpError(422, bad); }
  return tx;
}
const LABEL_FALLBACK = { expense: 'Expense', repayment: 'Repayment', credit: 'Credit sale', sale: 'Sale' };

function owesError(list) {
  const bal = {};
  for (const t of list) if (['credit', 'repayment'].includes(t.type))
    bal[t.customer] = (bal[t.customer] || 0) + (t.type === 'credit' ? num(t.amount) : -num(t.amount));
  return Object.values(bal).some(v => v < -0.001) ? 'Repayments cannot be more than the customer owes.' : '';
}

/* ---------- reversing and editing ---------- */
function deleteTransaction(state, id) {
  const t = state.tx.find(x => x.id === id);
  if (!t) throw new HttpError(404, 'Entry not found.');
  if (t.type === 'purchase' && t.purchaseId) {
    const p = state.purchases.find(x => x.id === t.purchaseId);
    for (const l of p.lines) {
      const ing = state.stock.find(s => s.id === l.stockId);
      const later = state.movements.some(m => m.ingredientId === l.stockId && m.ts > (p.ts || 0) && !(m.refId === p.id) && m.kind !== 'purchase');
      if (ing && (later || (ing.tracking !== 'approx' && num(ing.onHand) + 1e-9 < l.qty)))
        throw new HttpError(409, `${l.name} from this purchase has already been used or checked. Record a stock correction instead of deleting the purchase.`);
    }
    for (const l of p.lines) {
      const ing = state.stock.find(s => s.id === l.stockId);
      if (ing && ing.tracking !== 'approx') { ing.onHand = r4(num(ing.onHand) - l.qty); if (ing.onHand < 0.0001) ing.onHand = 0; }
      if (ing) move(state, { date: today(), kind: 'reverse', ingredientId: ing.id, qty: -l.qty, refId: p.id, exact: ing.tracking !== 'approx', unit: ing.unit });
    }
    state.purchases = state.purchases.filter(x => x.id !== p.id);
    state.tx = state.tx.filter(x => x.id !== id);
    return;
  }
  if (t.productId && SALES.includes(t.type)) {
    const prod = state.products.find(p => p.id === t.productId);
    const own = state.movements.filter(m => m.refId === t.id);
    if (prod && prod.prep === 'batch') {
      prod.finished = num(prod.finished) + num(t.qty);
    }
    for (const m of own) {
      if (m.ingredientId) {
        const ing = state.stock.find(s => s.id === m.ingredientId);
        if (ing && ing.tracking !== 'approx') ing.onHand = r4(num(ing.onHand) - m.qty);
        if (ing) move(state, { date: today(), kind: 'reverse', ingredientId: ing.id, qty: -m.qty, refId: t.id, exact: ing.tracking !== 'approx', unit: ing.unit });
      }
    }
    state.tx = state.tx.filter(x => x.id !== id);
    return;
  }
  if (t.type === 'credit' || t.type === 'repayment') {
    const rest = state.tx.filter(x => x.id !== id);
    const bad = owesError(rest);
    if (bad) throw new HttpError(409, 'Remove the repayments linked to this customer first.');
  }
  state.tx = state.tx.filter(x => x.id !== id);
}
function updateTransaction(state, id, body) {
  const t = state.tx.find(x => x.id === id);
  if (!t) throw new HttpError(404, 'Entry not found.');
  if (t.purchaseId || t.productId) throw new HttpError(409, 'This entry is linked to stock. Delete it and record it again so the stock stays correct.');
  const next = { ...t, name: str(body.name, 100) || t.name, amount: isNum(body.amount) ? r2(num(body.amount)) : t.amount, date: dateOr(body.date, t.date), method: METHODS.includes(body.method) ? body.method : t.method, customer: str(body.customer, 60), cost: body.cost === '' || body.cost == null ? null : num(body.cost) };
  if (!(next.amount > 0)) throw new HttpError(422, 'Enter an amount above zero.');
  const bad = owesError(state.tx.map(x => x.id === id ? next : x));
  if (bad) throw new HttpError(422, bad);
  Object.assign(t, next);
  return t;
}

/* ---------- shopping list (demand-based, budget-aware) ---------- */
// Demand per weekday comes from the last 4 weeks of product sales. With fewer than two weeks of data, the owner's manual target is used instead.
function shopping(state, day, budget, targets = {}) {
  const d = dateOr(day, addDays(today(), 1));
  const weekday = (new Date(d + 'T00:00').getDay() + 6) % 7;
  const back = Array.from({ length: 28 }, (_, i) => addDays(d, -(i + 1))).filter(x => (new Date(x + 'T00:00').getDay() + 6) % 7 === weekday);
  const products = [];
  const needs = {};
  const notes = [];
  for (const p of state.products.filter(x => !x.archived)) {
    const days = new Set(state.tx.filter(t => t.productId === p.id && SALES.includes(t.type) && back.includes(t.date)).map(t => t.date));
    const sold = state.tx.filter(t => t.productId === p.id && SALES.includes(t.type) && back.includes(t.date)).reduce((a, t) => a + num(t.qty), 0);
    let demand, source;
    if (back.length && days.size >= 2) { demand = Math.ceil(sold / back.length); source = 'sales'; }
    else if (targets[p.id] != null && targets[p.id] !== '') { demand = Math.max(0, Math.floor(num(targets[p.id]))); source = 'target'; }
    else { demand = 0; source = 'none'; notes.push(`Not enough sales for ${p.name} on ${weekdayName(weekday)}s yet. Enter a target to include it.`); }
    if (demand === 0) { products.push({ productId: p.id, name: p.name, demand, source, items: 0 }); continue; }
    let items = demand;
    if (p.prep === 'batch') {
      const fromStock = Math.min(num(p.finished), items);
      items = items - fromStock;
      const batches = Math.ceil(items / Math.max(1, p.batchSize));
      for (const r of p.batchIngredients) { const s = state.stock.find(x => x.id === r.stockId); if (s) needs[s.id] = (needs[s.id] || 0) + convert(num(r.qty), r.unit || s.unit, s.unit, s.name) * batches; }
      products.push({ productId: p.id, name: p.name, demand, source, fromStock, batches, items: batches * p.batchSize });
    } else {
      for (const r of p.batchIngredients) { const s = state.stock.find(x => x.id === r.stockId); if (s) needs[s.id] = (needs[s.id] || 0) + convert(num(r.qty), r.unit || s.unit, s.unit, s.name) * items; }
      products.push({ productId: p.id, name: p.name, demand, source, items });
    }
  }
  const lines = [];
  for (const [id, need] of Object.entries(needs)) {
    const s = state.stock.find(x => x.id === id);
    if (s.tracking === 'approx') { lines.push({ stockId: id, name: s.name, unit: s.unit, need: r2(need), have: null, buy: null, price: null, cost: null, note: 'Check this one by hand: its quantity is estimated.' }); continue; }
    const have = num(s.onHand);
    let buy = Math.max(0, r4(need - have));
    if (s.tracking === 'package' && buy > 0) buy = Math.ceil(buy / s.packSize) * s.packSize; // buy whole packages
    const price = s.lastPrice ?? s.avgCost;
    const packPrice = s.tracking === 'package' && price != null ? price * s.packSize : price;
    const cost = buy > 0 && packPrice != null ? (s.tracking === 'package' ? (buy / s.packSize) * packPrice : buy * price) : (buy > 0 ? null : 0);
    lines.push({ stockId: id, name: s.name, unit: s.unit, need: r2(need), have: r2(have), buy: r2(buy), packs: s.tracking === 'package' ? Math.ceil(buy / s.packSize) : null, price: packPrice == null ? null : r2(packPrice), cost: cost == null ? null : r2(cost), note: null });
  }
  const priced = lines.filter(l => l.buy > 0);
  const known = priced.filter(l => l.cost != null).reduce((a, l) => a + l.cost, 0);
  const unknownCount = priced.filter(l => l.cost == null).length;
  const b = budget === '' || budget == null ? null : num(budget);
  return {
    day: d, products, lines: lines.sort((a, b) => a.name.localeCompare(b.name)), notes,
    subtotal: r2(known), incomplete: unknownCount > 0 || lines.some(l => l.buy === null), unknownCount,
    budget: b, remaining: b == null ? null : r2(b - known),
    shortfall: b == null ? null : r2(Math.max(0, known - b))
  };
}
const weekdayName = i => ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][i];


/* ---------- financial records (unknown costs stay unknown: profit is shown only when complete) ---------- */
function byName(list, type) {
  const m = {};
  for (const x of list.filter(t => t.type === type)) m[x.name] = r2((m[x.name] || 0) + x.amount);
  return Object.entries(m).map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount);
}
function balances(list) {
  const bal = {};
  for (const t of list) if (['credit', 'repayment'].includes(t.type))
    bal[t.customer] = (bal[t.customer] || 0) + (t.type === 'credit' ? num(t.amount) : -num(t.amount));
  return Object.entries(bal).filter(([, v]) => Math.abs(v) > 0.001).map(([customer, balance]) => ({ customer, balance: r2(balance) }));
}

function records(state, from, to) {
  const inPeriod = x => (!from || x.date >= from) && (!to || x.date <= to);
  const list = state.tx.filter(inPeriod).sort((a, b) => a.date.localeCompare(b.date));
  const sum = types => r2(list.filter(x => types.includes(x.type)).reduce((a, x) => a + x.amount, 0));
  const sales = sum(SALES);
  const salesRows = list.filter(x => SALES.includes(x.type));
  const unknownCostCount = salesRows.filter(x => x.cost == null).length;
  const costKnown = unknownCostCount === 0;
  const costOfSales = r2(salesRows.reduce((a, x) => a + num(x.cost), 0));
  const expenses = sum(['expense']), purchases = sum(['purchase']);
  const received = sum(['sale', 'repayment']);
  const moneyIn = PAY_METHODS.map(m => ({
    method: m, amount: r2(list.filter(x => ['sale', 'repayment'].includes(x.type) && x.method === m).reduce((a, x) => a + x.amount, 0))
  }));
  const asAt = state.tx.filter(x => !to || x.date <= to);
  const grossProfit = costKnown ? r2(sales - costOfSales) : null;
  const estimatedProfit = costKnown ? r2(sales - costOfSales - expenses) : null;
  return {
    period: { from: from || null, to: to || null },
    sales, creditSales: sum(['credit']), moneyReceived: received, repaymentsReceived: sum(['repayment']),
    moneyIn, costOfSales, costKnown, unknownCostCount,
    grossProfit, estimatedProfit,
    profitNote: costKnown ? '' : `${unknownCostCount} sale(s) have no known food cost, so profit is not shown. Add ingredient prices to see it.`,
    expenses, purchases,
    expenseBreakdown: byName(list, 'expense'), purchaseBreakdown: byName(list, 'purchase'),
    cashPosition: r2(received - expenses - purchases),
    outstandingCredit: balances(asAt),
    outstandingTotal: r2(balances(asAt).reduce((a, x) => a + x.balance, 0)),
    ledger: list.map(x => ({ date: x.date, type: x.type, entry: x.name, qty: x.qty || '', customer: x.customer || '', method: x.method, amount: x.amount, foodCost: x.cost == null ? 'unknown' : x.cost }))
  };
}

function toCSV(rec) {
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const show = v => v == null ? 'not known' : v;
  const rows = [['Date', 'Type', 'Entry', 'Qty', 'Customer', 'Payment', 'Amount (R)', 'Food cost (R)'].map(esc).join(',')];
  for (const l of rec.ledger) rows.push([l.date, l.type, l.entry, l.qty, l.customer, l.method, l.amount, l.foodCost].map(esc).join(','));
  rows.push('');
  rows.push(['Summary'].map(esc).join(','));
  for (const [k, v] of [['Sales', rec.sales], ['Food cost of sales', show(rec.costKnown ? rec.costOfSales : null)], ['Gross profit', show(rec.grossProfit)], ['Expenses', rec.expenses], ['Ingredient purchases', rec.purchases], ['Estimated profit', show(rec.estimatedProfit)], ['Cash position', rec.cashPosition], ['Outstanding credit', rec.outstandingTotal]])
    rows.push([k, v].map(esc).join(','));
  if (rec.profitNote) rows.push(esc(rec.profitNote));
  return rows.join('\r\n');
}

module.exports = {
  VERSION, TX_TYPES, PAY_METHODS, METHODS, TRACKING, LEVELS, SALES, DATE_RE, KEEP_REQUESTS, UNITS,
  HttpError, num, isNum, r2, r4, str, uid, today, addDays, dateOr, convert, ingredientOf,
  recipeCost, perItemCost, seed, normalize, migrate,
  receive, checkShortages, consumeRecipe, recordSale, ingredientInput, createIngredient, updateIngredient, deleteIngredient,
  purchase, stockCheck, batch, productInput, createProduct, updateProduct, deleteProduct,
  addDemoMenu, addEntry, deleteTransaction, updateTransaction, owesError, shopping, records, toCSV, balances
};
