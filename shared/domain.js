/* IBA domain rules (data model v3). The single place where money and stock are calculated.
 * The server runs this code to validate and save every change, and it is the authority. The browser loads the same
 * file so that figures shown offline come from the same rules, never from a second set of calculations.
 *
 * Every operation edits the state it is given and throws HttpError if the change is not allowed. Callers always pass
 * a copy, and keep it only when the operation succeeds. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.IBADomain = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
'use strict';

const VERSION = 3;
// 'debt' is money a customer already owed before IBA: it counts in their balance but is not a sale.
const TX_TYPES = ['sale', 'credit', 'repayment', 'expense', 'purchase', 'debt'];
const PAY_METHODS = ['Cash', 'Card', 'EFT'];
const METHODS = ['Cash', 'Card', 'EFT', 'Credit'];
const TRACKING = ['exact', 'package', 'approx'];
const LEVELS = ['full', 'mostly', 'half', 'low', 'almost', 'empty', 'unknown'];
const LOW_LEVELS = ['low', 'almost', 'empty'];
const SALES = ['sale', 'credit'];
const OWING = ['credit', 'debt'];
const DAY_STATUS = ['closed', 'zero', 'partial'];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[\w.:-]{1,100}$/;
const MAX_AMOUNT = 10000000; // R10 million: anything larger is a typing mistake for this kind of business
const MAX_QTY = 1000000;
const MAX_BULK = 20;
const DEFAULT_MARGIN = 40;

// Units that convert into each other. Anything else must match exactly.
const UNITS = { g: { fam: 'mass', f: 1 }, kg: { fam: 'mass', f: 1000 }, ml: { fam: 'vol', f: 1 }, l: { fam: 'vol', f: 1000 } };
const UNIT_WORDS = { gram: 'g', grams: 'g', gr: 'g', kgs: 'kg', kilo: 'kg', kilos: 'kg', kilogram: 'kg', kilograms: 'kg', litre: 'l', litres: 'l', liter: 'l', liters: 'l', lt: 'l', millilitre: 'ml', millilitres: 'ml', mls: 'ml' };

// Amounts people use in a kitchen. They are kept as the owner says them, and never turned into grams.
// "whole" counts whole things: a quarter of a loaf is 0.25 whole. "little" and "handful" cannot be counted at all.
const MEASURES = ['whole', 'pieces', 'spoon', 'cup', 'packet', 'bottle', 'little', 'handful'];
const LOOSE = ['little', 'handful'];
const PIECES = ['piece', 'pieces', 'unit', 'units', 'item', 'items', 'each'];
const WHOLE_UNITS = ['loaves', 'pieces', 'packet', 'bottle']; // a shop does not sell half of these
// The English word that fits the number: 1 loaf, 2 loaves.
const unitWord = (u, n) => (n > 1 ? { packet: 'packets', bottle: 'bottles', portion: 'portions' }[u] || u : { loaves: 'loaf', pieces: 'piece' }[u] || u);
const LOAF_PER_KOTA = 0.25; // a kota is a quarter ("kota") of a full loaf: 1 loaf makes 4

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
const fail = (message, status = 422, extra) => { throw new HttpError(status, message, extra); };

/* ---------- numbers and money ---------- */
// A number, or text that is a plain decimal number. Lists, "0x10" and "1e5" are not amounts an owner types.
const isNum = v => (typeof v === 'number' ? Number.isFinite(v) : typeof v === 'string' && /^\s*[-+]?(\d+\.?\d*|\.\d+)\s*$/.test(v));
const num = v => (isNum(v) ? Number(v) : 0);
// Money is added up in whole cents, so R0.10 + R0.20 is exactly R0.30.
const cents = v => Math.round(Number((num(v) * 100).toPrecision(15)));
const r2 = n => cents(n) / 100;
const r4 = n => Math.round(Number((num(n) * 10000).toPrecision(15))) / 10000;
const sumMoney = list => list.reduce((a, v) => a + cents(v), 0) / 100;
const str = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
// R1 234.50: a fixed format, so the same amount always looks the same on the server and on every phone.
const fmtR = v => { const [whole, part] = Math.abs(r2(v)).toFixed(2).split('.'); return (r2(v) < 0 ? '-R' : 'R') + whole.replace(/\B(?=(\d{3})+$)/g, '\u00a0') + (part === '00' ? '' : '.' + part); };

function moneyInput(v, what, { allowZero = false } = {}) {
  if (!isNum(v)) fail(`Enter ${what} as a number, for example 25 or 25.50.`);
  const n = Number(v);
  if (n < 0) fail(`${cap(what)} cannot be negative.`);
  const amount = r2(n);
  if (!allowZero && !(amount > 0)) fail('Enter an amount above zero.');
  if (amount > MAX_AMOUNT) fail(`${cap(what)} looks too large. Check the number.`);
  return amount;
}
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const blank = v => v === '' || v == null;
const moneyOrNull = (v, what) => (blank(v) ? null : moneyInput(v, what, { allowZero: true }));
function qtyInput(v, message, { whole = false, allowZero = false } = {}) {
  if (!isNum(v)) fail(message);
  const n = Number(v);
  if (n < 0 || (!allowZero && !(n > 0))) fail(message);
  if (whole && !Number.isInteger(n)) fail('Use a whole number, for example 1, 2 or 3.');
  if (n > MAX_QTY) fail('That quantity looks too large. Check the number.');
  return n;
}

/* ---------- ids. A request id makes every id predictable, so a retry or an offline copy gets the same ids ---------- */
let idSource = null;
function randomId() {
  const c = globalThis.crypto;
  if (c && c.randomUUID) return c.randomUUID();
  const b = c.getRandomValues(new Uint8Array(16)); // randomUUID is missing on plain-http addresses
  b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
const uid = () => (idSource ? idSource() : randomId());
function withRequest(requestId, fn) {
  if (!requestId) return fn();
  let n = 0;
  idSource = () => (n++ === 0 ? requestId : `${requestId}.${n - 1}`);
  try { return fn(); } finally { idSource = null; }
}

/* ---------- dates: always the South African calendar day (UTC+2, no daylight saving) ---------- */
const SAST_MS = 2 * 3600 * 1000;
const today = (now = Date.now()) => new Date(now + SAST_MS).toISOString().slice(0, 10);
const hourNow = (now = Date.now()) => new Date(now + SAST_MS).getUTCHours();
const timeOf = ts => new Date(ts + SAST_MS).toISOString().slice(11, 16);
const utc = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
function isDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const t = utc(s);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s && s >= '2000-01-01' && s <= '2100-12-31';
}
const addDays = (s, n) => new Date(utc(s) + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / 86400000);
const weekdayOf = s => (new Date(utc(s)).getUTCDay() + 6) % 7; // Monday = 0
const weekStart = s => addDays(s, -weekdayOf(s));
const monthStart = s => s.slice(0, 8) + '01';
function dateOr(v, fallback) {
  if (blank(v)) return fallback;
  if (typeof v !== 'string' || !DATE_RE.test(v)) fail('Dates must look like YYYY-MM-DD.');
  if (!isDate(v)) fail(`${v} is not a real date. Check the day and month.`);
  return v;
}
// Something that already happened cannot have a future date.
function entryDate(v) {
  const d = dateOr(v, today());
  if (d > today()) fail('That date is in the future. Use today or an earlier date.');
  return d;
}
function checkRange(from, to) {
  const a = dateOr(from, ''), b = dateOr(to, '');
  if (a && b && a > b) fail('The “from” date must be before the “to” date.', 400);
  return { from: a, to: b };
}

/* ---------- units ---------- */
function normUnit(u) {
  const s = str(u, 20), k = s.toLowerCase();
  return UNITS[k] ? k : UNIT_WORDS[k] || s;
}
function convert(qty, from, to, what = 'this ingredient') {
  const f = normUnit(from), t = normUnit(to);
  if (f === t) return qty;
  const a = UNITS[f], b = UNITS[t];
  if (a && b && a.fam === b.fam) return qty * a.f / b.f;
  return fail(`Cannot convert ${from} to ${to} for ${what}. Use the unit you track ${what} in, or use a compatible unit (g and kg, or ml and l).`);
}

// How much of an ingredient a recipe line takes, in the unit the ingredient is counted in. Null when that is not known:
// the owner has not filled it in, or it is a spoon, a handful or another amount that does not convert. Null is never zero.
const one = u => (u === 'loaf' ? 'loaves' : u === 'loaves' ? u : u.replace(/s$/, ''));
function amountIn(r, s) {
  if (!(num(r.qty) > 0)) return null;
  const f = normUnit(r.unit) || s.unit, t = normUnit(s.unit);
  if (LOOSE.includes(f)) return null;
  if (f === t || one(f.toLowerCase()) === one(t.toLowerCase()) || (PIECES.includes(f) && PIECES.includes(t))) return num(r.qty);
  if (UNITS[f] && UNITS[t] && UNITS[f].fam === UNITS[t].fam) return num(r.qty) * UNITS[f].f / UNITS[t].f;
  return f === 'whole' && !UNITS[t] && t !== 'portion' ? num(r.qty) : null;
}

/* ---------- costs (never treat unknown as zero) ---------- */
const findStock = (state, id) => state.stock.find(x => x.id === id);
const findProduct = (state, id) => state.products.find(x => x.id === id);
function ingredientOf(state, id) {
  return findStock(state, id) || fail('Ingredient not found.', 404);
}
// Cost of one recipe. Null if any ingredient lacks a cost: an estimate is never presented as a measurement.
function recipeCost(state, product, times = 1) {
  let total = 0, estimated = false;
  const missing = [], noAmount = [], noPrice = [], rows = product.batchIngredients || [];
  if (!rows.length) missing.push('the recipe');
  for (const r of rows) {
    const s = findStock(state, r.stockId);
    if (!s) { missing.push('a removed ingredient'); continue; }
    const amount = amountIn(r, s);
    if (amount == null) noAmount.push(s.name);
    if (s.tracking === 'approx') { missing.push(`${s.name} (estimated)`); if (amount != null) noPrice.push(s.name); continue; }
    if (s.avgCost == null) noPrice.push(s.name);
    if (amount == null || s.avgCost == null) { missing.push(s.name); continue; }
    if (r.est) estimated = true;
    total += amount * times * s.avgCost;
  }
  return { cost: missing.length ? null : r4(total), missing, noAmount, noPrice, estimated };
}
// Packaging and extra costs are added per item sold, on top of ingredient cost.
const perItemExtras = p => r2(num(p.packagingCost) + num(p.extraCost));
const priceForMargin = (cost, margin) => (cost == null || !(margin >= 0 && margin < 100) ? null : r2(cost / (1 - margin / 100)));
// Everything the Products page shows about one product, from current ingredient prices.
function costing(state, p) {
  const margin = targetMargin(state);
  const { cost: recipe, missing, noAmount, noPrice, estimated } = recipeCost(state, p);
  const items = p.prep === 'batch' ? Math.max(1, num(p.batchSize)) : 1;
  const ingredients = recipe == null ? null : r4(recipe / items);
  const total = ingredients == null ? null : r4(ingredients + perItemExtras(p));
  const profit = total == null ? null : r2(num(p.price) - total);
  return {
    ingredientCost: ingredients == null ? null : r2(ingredients), batchCost: p.prep === 'batch' && recipe != null ? r2(recipe) : null,
    extras: perItemExtras(p), total: total == null ? null : r2(total), missing: [...new Set(missing)], noAmount, noPrice, noRecipe: !(p.batchIngredients || []).length,
    estimated, // true when an amount in the recipe is the owner's guess or IBA's, so the cost is one too
    profit, marginPercent: profit != null && p.price > 0 ? Math.round(profit / p.price * 100) : null,
    targetMargin: margin, suggestedPrice: priceForMargin(total, margin)
  };
}
function perItemCost(state, p) {
  const c = costing(state, p);
  return { cost: c.total, missing: c.missing };
}
const targetMargin = state => (state.settings && isNum(state.settings.targetMargin) ? Number(state.settings.targetMargin) : DEFAULT_MARGIN);

/* ---------- stock status ---------- */
function stockStatus(s) {
  if (s.tracking === 'approx') return s.level === 'unknown' ? 'unknown' : s.level === 'empty' ? 'out' : LOW_LEVELS.includes(s.level) ? 'low' : 'ok';
  if (s.counted === false) return 'unknown'; // never counted or bought yet, which is not the same as empty
  if (num(s.onHand) <= 0) return 'out';
  return s.minQty != null && num(s.onHand) <= num(s.minQty) ? 'low' : 'ok';
}
function stockValue(state) {
  let value = 0, incomplete = false, approx = false;
  for (const s of state.stock) {
    if (s.archived) continue;
    if (s.tracking === 'approx') { approx = true; continue; }
    if (num(s.onHand) > 0) { if (s.avgCost == null) incomplete = true; else value += num(s.onHand) * s.avgCost; }
  }
  return { value: r2(value), incomplete, approx };
}

/* ---------- migration from the v2 format (onHand/fullQty/level/recipe) ---------- */
function migrate(raw) {
  const stock = (raw.stock || []).filter(x => x && typeof x === 'object').map(s => {
    const onHand = s.onHand != null ? num(s.onHand) : num(s.qty) * num(s.level) / 100;
    return {
      id: str(s.id, 80) || uid(), name: str(s.name, 60), category: str(s.category, 40), tracking: 'exact',
      unit: normUnit(s.unit) || 'units', onHand: Math.max(0, r4(onHand)),
      // The v2 cost was a single price, not a verified weighted average. Keep it, but mark it as legacy.
      avgCost: isNum(s.cost) && num(s.cost) > 0 ? r4(s.cost) : null, lastPrice: isNum(s.cost) ? r4(s.cost) : null,
      estPrice: isNum(s.estPrice) ? r4(s.estPrice) : null, minQty: null, level: null, legacyCost: true, archived: false
    };
  });
  const products = (raw.products || []).filter(p => p && p.name).map(p => {
    const batchSize = Math.max(1, Math.floor(num(p.batchSize) || 1));
    return {
      id: str(p.id, 80) || uid(), name: str(p.name, 60), price: r2(p.price),
      prep: batchSize > 1 ? 'batch' : 'made', batchSize,
      batchIngredients: (p.batchIngredients || p.recipe || []).filter(r => r && r.stockId && num(r.qty) > 0)
        .map(r => ({ stockId: str(r.stockId, 80), qty: num(r.qty), unit: null })),
      packagingCost: 0, extraCost: 0, finished: 0, finishedCost: null, archived: false
    };
  });
  const productions = (raw.batches || []).map(b => ({
    id: str(b.id, 80) || uid(), productId: str(b.productId, 80), productName: str(b.productName, 60),
    batches: num(b.batches), produced: num(b.items), date: isDate(b.date) ? b.date : today(),
    cost: isNum(b.ingredientCost) ? r2(b.ingredientCost) : null, unitCost: null, legacy: true
  }));
  const tx = (raw.tx || []).filter(t => t && typeof t === 'object').map(t => {
    const type = TX_TYPES.includes(t.type) ? t.type : 'expense';
    return {
      id: str(t.id, 80) || uid(), type, name: str(t.name, 100) || 'Entry', amount: r2(t.amount),
      method: type === 'credit' ? 'Credit' : PAY_METHODS.includes(t.method) ? t.method : 'Cash', date: isDate(t.date) ? t.date : today(),
      customer: str(t.customer, 60) || (['credit', 'repayment'].includes(type) ? 'Unnamed' : ''), cost: blank(t.cost) ? null : r2(t.cost), qty: t.qty ? num(t.qty) : undefined
    };
  });
  return withDefaults({ version: VERSION, stock, products, tx, productions, migratedFrom: 2 });
}

const emptyState = () => ({ version: VERSION, stock: [], products: [], tx: [], purchases: [], productions: [], checks: [], movements: [], days: {}, settings: { targetMargin: DEFAULT_MARGIN }, requests: {} });
const withDefaults = raw => ({ ...emptyState(), ...raw, requests: raw.requests || {}, days: raw.days || {}, settings: { targetMargin: DEFAULT_MARGIN, ...(raw.settings || {}) } });
// Accepts any known format, converts it and refuses anything that breaks the rules below.
function normalize(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('Invalid data.', 400);
  const state = raw.version === VERSION ? withDefaults(raw) : migrate(raw);
  // Files written before purchases could be partly priced have no known total yet.
  for (const p of Array.isArray(state.purchases) ? state.purchases : []) if (p && p.knownTotal == null && Array.isArray(p.lines)) p.knownTotal = p.total ?? sumMoney(p.lines.map(l => l && l.total));
  const problems = validateState(state);
  if (problems.length) fail(`The data does not pass validation: ${problems.slice(0, 5).join(' ')}${problems.length > 5 ? ` (${problems.length - 5} more)` : ''}`, 422, { problems });
  return state;
}

/* ---------- whole-state validation: run before every save ---------- */
function validateState(state) {
  const out = [];
  const bad = (what, x, why) => out.push(`${what} ${x && (x.name || x.id) ? `“${x.name || x.id}” ` : ''}${why}.`);
  for (const k of ['stock', 'products', 'tx', 'purchases', 'productions', 'checks', 'movements'])
    if (!Array.isArray(state[k])) out.push(`${k} must be a list.`);
  if (out.length) return out;
  const index = (list, what) => {
    const m = new Map();
    for (const x of list) {
      if (!x || typeof x !== 'object') { out.push(`${what} has an empty record.`); continue; }
      if (typeof x.id !== 'string' || !ID_RE.test(x.id)) bad(what, x, 'has an invalid id');
      else if (m.has(x.id)) bad(what, x, 'uses an id that is already taken');
      m.set(x.id, x);
    }
    return m;
  };
  const money = (v, zero = true) => typeof v === 'number' && Number.isFinite(v) && (zero ? v >= 0 : v > 0) && v <= MAX_AMOUNT;
  const qty = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  const stock = index(state.stock, 'Ingredient'), products = index(state.products, 'Product');
  const purchases = index(state.purchases, 'Purchase');
  index(state.tx, 'Entry'); index(state.productions, 'Batch'); index(state.checks, 'Stock check'); index(state.movements, 'Stock movement');
  for (const s of stock.values()) {
    if (typeof s.name !== 'string' || !s.name) bad('Ingredient', s, 'has no name');
    if (!TRACKING.includes(s.tracking)) bad('Ingredient', s, 'has an unknown tracking method');
    else if (s.tracking === 'approx') { if (!LEVELS.includes(s.level)) bad('Ingredient', s, 'has an unknown level'); }
    else if (!qty(s.onHand)) bad('Ingredient', s, 'has a negative or invalid quantity');
    if (s.tracking === 'package' && !(Number.isInteger(s.packSize) && s.packSize >= 1)) bad('Ingredient', s, 'needs the number of portions in one package');
    if (typeof s.unit !== 'string' || !s.unit) bad('Ingredient', s, 'has no unit');
    for (const k of ['avgCost', 'lastPrice', 'estPrice']) if (s[k] != null && !money(s[k])) bad('Ingredient', s, 'has an invalid price');
    if (s.minQty != null && !qty(s.minQty)) bad('Ingredient', s, 'has an invalid minimum');
  }
  for (const p of products.values()) {
    if (typeof p.name !== 'string' || !p.name) bad('Product', p, 'has no name');
    if (!money(p.price, false)) bad('Product', p, 'needs a price above zero');
    if (!['made', 'batch'].includes(p.prep)) bad('Product', p, 'must be made to order or made in batches');
    if (!(Number.isInteger(p.batchSize) && p.batchSize >= 1)) bad('Product', p, 'has an invalid batch size');
    if (!(Number.isInteger(num(p.finished)) && num(p.finished) >= 0)) bad('Product', p, 'has an invalid number of finished items');
    for (const k of ['packagingCost', 'extraCost', 'finishedCost']) if (p[k] != null && !money(p[k])) bad('Product', p, 'has an invalid cost');
    for (const r of p.batchIngredients || []) {
      const s = stock.get(r.stockId);
      if (!s) { bad('Product', p, 'uses an ingredient that does not exist'); continue; }
      if (r.qty == null) continue; // the owner does not know it yet
      if (!(qty(r.qty) && r.qty > 0)) bad('Product', p, `has an invalid amount of ${s.name}`);
      else if (!MEASURES.includes(r.unit) && amountIn(r, s) == null) bad('Product', p, `measures ${s.name} in a unit that does not match`);
    }
  }
  for (const t of state.tx) {
    if (!t || typeof t !== 'object') continue;
    if (!TX_TYPES.includes(t.type)) bad('Entry', t, 'has an unknown type');
    if (!money(t.amount, false)) bad('Entry', t, 'needs an amount above zero');
    if (!isDate(t.date)) bad('Entry', t, 'has an invalid date');
    if (OWING.includes(t.type) ? t.method !== 'Credit' : !PAY_METHODS.includes(t.method)) bad('Entry', t, 'has a payment method that does not match its type');
    if ([...OWING, 'repayment'].includes(t.type) && !t.customer) bad('Entry', t, 'needs a customer name');
    if (t.cost != null && !money(t.cost)) bad('Entry', t, 'has an invalid food cost');
    if (t.productId) {
      if (!products.has(t.productId)) bad('Entry', t, 'is for a product that does not exist');
      if (!(Number.isInteger(t.qty) && t.qty >= 1)) bad('Entry', t, 'needs a whole quantity');
    }
    if (t.purchaseId && !purchases.has(t.purchaseId)) bad('Entry', t, 'belongs to a purchase that does not exist');
  }
  for (const p of purchases.values()) {
    if (!isDate(p.date) || !PAY_METHODS.includes(p.method) || !Array.isArray(p.lines) || !p.lines.length) { bad('Purchase', p, 'is incomplete'); continue; }
    for (const l of p.lines) if (!stock.has(l.stockId) || !qty(l.qty) || (l.total != null && !money(l.total))) bad('Purchase', p, 'has an invalid line');
  }
  for (const b of state.productions) if (b && (!isDate(b.date) || !qty(b.produced) || (!b.legacy && !products.has(b.productId)))) bad('Batch', b, 'is invalid');
  for (const m of state.movements) {
    if (!m) continue;
    if (!isDate(m.date) || typeof m.qty !== 'number' || !Number.isFinite(m.qty)) bad('Stock movement', m, 'is invalid');
    if (m.ingredientId ? !stock.has(m.ingredientId) : !products.has(m.productId)) bad('Stock movement', m, 'is not linked to an item');
  }
  for (const [d, v] of Object.entries(state.days || {})) if (!isDate(d) || !DAY_STATUS.includes(v)) out.push(`The day ${d} has an invalid status.`);
  if (!(targetMargin(state) >= 0 && targetMargin(state) <= 90)) out.push('The target margin must be between 0 and 90.');
  if (!out.length && owesError(state.tx)) out.push(owesError(state.tx));
  return out;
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
  delete ing.counted;
}

// Collects every shortage first, so the user sees all of them at once.
function checkShortages(state, needs) {
  const short = [];
  for (const [id, need] of Object.entries(needs)) {
    const s = findStock(state, id);
    if (!s) { short.push({ name: 'a removed ingredient', need: r4(need), have: 0, unit: '' }); continue; }
    if (s.tracking === 'approx' || s.counted === false) continue; // estimated or never counted: flagged for checking, never blocks
    if (num(s.onHand) + 1e-9 < need) short.push({ name: s.name, need: r4(need), have: r4(s.onHand), unit: s.unit });
  }
  if (short.length) {
    const text = short.map(s => `${s.name}: need ${s.need} ${s.unit}, have ${s.have} ${s.unit}`.trim()).join('; ');
    fail(`Not enough stock. ${text}. Do a stock check first if the count is wrong.`, 409, { shortages: short, short: true });
  }
}

function recipeNeeds(state, product, times) {
  const needs = {};
  for (const r of product.batchIngredients || []) {
    const s = findStock(state, r.stockId);
    if (!s) fail(`${product.name} uses an ingredient that no longer exists. Edit the product recipe first.`, 409);
    const amount = amountIn(r, s);
    if (amount != null) needs[s.id] = (needs[s.id] || 0) + amount * times;
  }
  return needs;
}
// Deducts what a recipe needs and returns the cost snapshot (null if unknown).
// allowShort: the food was really sold although the count says there is too little. What is there is taken, never more.
function consumeRecipe(state, product, times, refId, date, kind, allowShort = false) {
  const needs = recipeNeeds(state, product, times), rows = product.batchIngredients || [];
  if (!allowShort) checkShortages(state, needs);
  let total = 0, complete = rows.length > 0 && rows.every(r => amountIn(r, findStock(state, r.stockId)) != null);
  const guessed = new Set(rows.filter(r => r.est).map(r => r.stockId));
  for (const [id, need] of Object.entries(needs)) {
    const s = findStock(state, id);
    if (s.tracking === 'approx') { complete = false; continue; }
    if (s.avgCost == null) complete = false; else total += need * s.avgCost;
    if (s.counted === false) continue; // there is no count to take it from
    const take = Math.min(need, num(s.onHand));
    s.onHand = r4(num(s.onHand) - take);
    if (take > 0) move(state, { date, kind, ingredientId: id, qty: -take, refId, exact: s.tracking === 'exact' && !guessed.has(id) && take === need, unit: s.unit });
  }
  return complete ? r2(total) : null;
}

/* ---------- customers: “thabo” and “Thabo ” are the same person ---------- */
const customerKey = name => String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();
function customerName(state, v) {
  const name = str(v, 60).replace(/\s+/g, ' ');
  if (!name) return '';
  const known = state.tx.find(t => t.customer && customerKey(t.customer) === customerKey(name));
  return known ? known.customer : name;
}
function methodInput(v, type) {
  if (OWING.includes(type)) return 'Credit';
  if (blank(v)) return 'Cash';
  if (!PAY_METHODS.includes(v)) fail('Choose how it was paid: Cash, Card or EFT.');
  return v;
}

/* ---------- sales ---------- */
// body: { productId, qty, method, customer, date, amount? } or { name, amount, method, customer, date, cost } for custom entries.
// allowShort: true saves a sale that really happened although the stock count is too low.
function recordSale(state, body) {
  const date = entryDate(body.date);
  if (!blank(body.method) && !METHODS.includes(body.method)) fail('Choose how it was paid: Cash, Card, EFT or Credit.');
  const type = body.method === 'Credit' ? 'credit' : 'sale';
  const customer = customerName(state, body.customer);
  if (type === 'credit' && !customer) fail('Enter the customer name for a credit sale.');
  const tx = { id: uid(), type, method: methodInput(body.method, type), date, customer: type === 'credit' ? customer : '' };
  if (body.productId) {
    const p = state.products.find(x => x.id === body.productId && !x.archived) || fail('Product not found.', 404);
    const qty = qtyInput(body.qty, 'Enter a quantity of at least 1.', { whole: true });
    const amount = blank(body.amount) ? r2(p.price * qty) : moneyInput(body.amount, 'the amount');
    let cost;
    if (p.prep === 'batch') {
      if (num(p.finished) < qty && body.allowShort !== true) fail(`Only ${num(p.finished)} ${p.name} are ready. Record a batch first.`, 409, { short: true });
      const take = Math.min(qty, num(p.finished));
      p.finished = num(p.finished) - take;
      cost = p.finishedCost == null ? null : r2(qty * p.finishedCost);
      if (take > 0) move(state, { date, kind: 'sell_finished', productId: p.id, qty: -take, refId: tx.id, exact: take === qty, unit: 'items' });
    } else {
      const ingredientCost = consumeRecipe(state, p, qty, tx.id, date, 'consume_sale', body.allowShort === true);
      cost = ingredientCost == null ? null : r2(ingredientCost + qty * perItemExtras(p));
    }
    Object.assign(tx, { name: p.name, qty, productId: p.id, amount, cost });
  } else {
    Object.assign(tx, { name: str(body.name, 100) || 'Sale', amount: moneyInput(body.amount, 'the amount'), cost: moneyOrNull(body.cost, 'the food cost') });
  }
  state.tx.push(tx);
  return tx;
}

/* ---------- ingredients ---------- */
function ingredientInput(body, current) {
  const name = str(body.name, 60) || fail('Enter the ingredient name.');
  const tracking = body.tracking || (current && current.tracking) || 'exact';
  if (!TRACKING.includes(tracking)) fail('Choose how you track it: exact, package or approximate.');
  const unit = normUnit(body.unit) || (tracking === 'package' ? 'portion' : 'units');
  const out = {
    name, category: str(body.category, 40), tracking, unit,
    minQty: blank(body.minQty) ? null : r4(qtyInput(body.minQty, 'The minimum cannot be negative.', { allowZero: true })),
    estPrice: blank(body.estPrice) ? null : r4(moneyInput(body.estPrice, 'the estimated price', { allowZero: true }))
  };
  if (tracking === 'package') {
    out.packSize = qtyInput(body.packSize, 'Enter how many portions one package gives, e.g. 60.', { whole: true });
    out.packLabel = str(body.packLabel, 40);
  }
  return out;
}
const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
function createIngredient(state, body) {
  const data = ingredientInput(body, null);
  const twin = state.stock.find(s => sameName(s.name, data.name));
  if (twin) fail(twin.archived ? `${data.name} is in your archived ingredients. Restore it instead.` : `${data.name} is already in your list.`, 409);
  const ing = { id: uid(), ...data, onHand: null, avgCost: null, lastPrice: null, level: null, archived: false };
  if (data.tracking === 'approx') {
    if (!LEVELS.includes(body.level)) fail('Choose how much is left: full, mostly, half, low, almost, empty or unknown.');
    ing.level = body.level;
  } else {
    const onHand = blank(body.onHand) ? 0 : qtyInput(body.onHand, 'Quantity cannot be negative.', { allowZero: true });
    ing.onHand = 0;
    if (blank(body.onHand)) ing.counted = false;
    if (onHand > 0) {
      receive(ing, onHand, moneyOrNull(body.totalCost, 'what you paid'));
      move(state, { date: today(), kind: 'opening', ingredientId: ing.id, qty: onHand, refId: ing.id, exact: data.tracking === 'exact', unit: ing.unit });
    }
  }
  state.stock.push(ing);
  return ing;
}
function updateIngredient(state, id, body) {
  const ing = ingredientOf(state, id);
  const data = ingredientInput({ ...ing, ...body }, ing);
  if (state.stock.some(s => s.id !== id && sameName(s.name, data.name))) fail(`${data.name} is already in your list.`, 409);
  const used = state.movements.some(m => m.ingredientId === id && m.kind !== 'opening');
  // Something followed by level has no counted history, so the owner can start counting it at any time.
  const uncounted = ing.tracking === 'approx' && data.tracking !== 'approx';
  if (used && data.tracking !== ing.tracking && !uncounted) fail('This ingredient has stock history, so its tracking method cannot change. Add a new ingredient instead.', 409);
  if (data.unit !== ing.unit && !uncounted && (used || num(ing.onHand) > 0 || state.products.some(p => (p.batchIngredients || []).some(r => r.stockId === id))))
    fail('This ingredient has stock history, so its unit cannot change.', 409);
  if (data.tracking !== ing.tracking) {
    if (data.tracking === 'approx') { ing.onHand = null; ing.level = LEVELS.includes(body.level) ? body.level : 'unknown'; ing.avgCost = null; delete ing.counted; }
    else if (ing.tracking === 'approx') { ing.onHand = 0; ing.level = null; ing.counted = false; }
  }
  Object.assign(ing, data);
  if (ing.tracking === 'approx' && !blank(body.level)) { if (!LEVELS.includes(body.level)) fail('Choose how much is left from the list.'); ing.level = body.level; }
  // The owner can state today's price (per unit, or per package). It fills in an unknown cost for future sales only.
  if (ing.tracking !== 'approx' && !blank(body.currentPrice)) {
    const price = r4(moneyInput(body.currentPrice, 'the price') / (ing.tracking === 'package' ? ing.packSize : 1));
    ing.avgCost = price; ing.lastPrice = price; ing.legacyCost = false;
  }
  return ing;
}
const recipesUsing = (state, id) => state.products.filter(p => !p.archived && (p.batchIngredients || []).some(r => r.stockId === id));
function archiveIngredient(state, id, body) {
  const ing = ingredientOf(state, id);
  if (body.archived !== false) {
    const used = recipesUsing(state, id);
    if (used.length) fail(`${ing.name} is used in ${used.map(p => p.name).join(', ')}. Remove it from those recipes first.`, 409);
  }
  ing.archived = body.archived !== false;
  return ing;
}
function deleteIngredient(state, id) {
  const ing = ingredientOf(state, id);
  const inRecipe = state.products.filter(p => (p.batchIngredients || []).some(r => r.stockId === id));
  if (inRecipe.length) fail(`${ing.name} is used in ${inRecipe.map(p => p.name).join(', ')}. Remove it from those recipes first.`, 409);
  if (state.movements.some(m => m.ingredientId === id && m.kind !== 'opening')) fail(`${ing.name} has stock history, so it cannot be deleted. Archive it instead.`, 409);
  if (state.checks.some(c => c.lines.some(l => l.ingredientId === id)) || state.purchases.some(p => p.lines.some(l => l.stockId === id)))
    fail(`${ing.name} has stock history, so it cannot be deleted. Archive it instead.`, 409);
  state.movements = state.movements.filter(m => m.ingredientId !== id); // only its opening count, added by mistake
  state.stock = state.stock.filter(s => s.id !== id);
  return { deleted: id };
}

/* ---------- purchases (one purchase = one financial entry, all lines together) ---------- */
function purchase(state, body) {
  const date = entryDate(body.date);
  const method = PAY_METHODS.includes(body.method) ? body.method : fail('Choose how you paid: Cash, Card or EFT.');
  const lines = Array.isArray(body.lines) ? body.lines : [];
  if (!lines.length) fail('Add at least one ingredient to this purchase.');
  const built = lines.map(l => {
    const ing = l && !l.stockId && !blank(l.name) ? ingredientNamed(state, l) : ingredientOf(state, l && l.stockId);
    if (ing.archived) fail(`${ing.name} is archived. Restore it first.`, 409);
    const total = blank(l.total) ? null : moneyInput(l.total, `the amount paid for ${ing.name}`, { allowZero: true });
    if (ing.tracking === 'approx') return { ing, qty: 0, total, approx: true, packs: null };
    const q = qtyInput(l.qty, `Enter how much ${ing.name} you bought.`);
    const base = ing.tracking === 'package' ? q * ing.packSize : convert(q, blank(l.unit) ? ing.unit : l.unit, ing.unit, ing.name); // package qty is packages
    if (!(r4(base) > 0)) fail(`Enter how much ${ing.name} you bought.`);
    return { ing, qty: r4(base), total, approx: false, packs: ing.tracking === 'package' ? q : null };
  });
  const seen = new Set();
  for (const b of built) { if (seen.has(b.ing.id)) fail(`${b.ing.name} is listed twice. Combine the lines.`); seen.add(b.ing.id); }
  const p = { id: uid(), date, method, supplier: str(body.supplier, 60), notes: str(body.notes, 200), lines: [], total: null, knownTotal: 0 };
  p.lines = built.map(b => {
    const before = { onHand: b.ing.onHand ?? null, avgCost: b.ing.avgCost ?? null, lastPrice: b.ing.lastPrice ?? null, level: b.ing.level ?? null, ...(b.ing.counted === false ? { counted: false } : {}) };
    if (b.approx) b.ing.level = 'full'; else receive(b.ing, b.qty, b.total);
    move(state, { date, kind: 'purchase', ingredientId: b.ing.id, qty: b.qty, refId: p.id, exact: b.ing.tracking === 'exact', unit: b.ing.unit });
    return { stockId: b.ing.id, name: b.ing.name, qty: b.qty, packs: b.packs, unit: b.ing.unit, total: b.total, unitPrice: b.total != null && b.qty > 0 ? r4(b.total / b.qty) : null, before };
  });
  // Money that is known is always recorded. A line without an amount is flagged, not guessed.
  p.knownTotal = sumMoney(p.lines.map(l => l.total));
  const complete = p.lines.every(l => l.total != null);
  if (complete) p.total = p.knownTotal;
  state.purchases.push(p);
  if (p.knownTotal > 0) {
    const tx = { id: uid(), type: 'purchase', name: p.lines.length === 1 ? p.lines[0].name : `${p.lines.length} ingredients`, amount: p.knownTotal, method, date, customer: '', cost: null, purchaseId: p.id };
    if (!complete) tx.incomplete = true;
    state.tx.push(tx);
    p.txId = tx.id;
  }
  return p;
}
function deletePurchase(state, id) {
  const p = state.purchases.find(x => x.id === id) || fail('Purchase not found.', 404);
  const reversed = new Set(state.movements.filter(m => m.kind === 'reverse').map(m => m.refId));
  const laterOf = l => {
    const at = state.movements.findIndex(m => m.refId === p.id && m.ingredientId === l.stockId);
    return at < 0 ? [] : state.movements.slice(at + 1).filter(m => m.ingredientId === l.stockId && m.kind !== 'reverse' && !reversed.has(m.refId));
  };
  for (const l of p.lines) {
    const ing = findStock(state, l.stockId);
    if (!ing) continue;
    if (laterOf(l).some(m => m.kind !== 'purchase') || (ing.tracking !== 'approx' && num(ing.onHand) + 1e-9 < l.qty))
      fail(`${l.name} from this purchase has already been used or checked. Record a stock correction instead of deleting the purchase.`, 409);
  }
  for (const l of p.lines) {
    const ing = findStock(state, l.stockId);
    if (!ing) continue;
    const boughtAgain = laterOf(l).length > 0;
    if (ing.tracking === 'approx') { if (!boughtAgain && l.before && l.before.level) ing.level = l.before.level; }
    else {
      const left = Math.max(0, r4(num(ing.onHand) - l.qty));
      // Take this purchase back out of the average cost as well as the quantity.
      if (!boughtAgain && l.before) { ing.avgCost = l.before.avgCost; ing.lastPrice = l.before.lastPrice; }
      else if (left > 0 && ing.avgCost != null && l.total != null) ing.avgCost = Math.max(0, r4((num(ing.onHand) * ing.avgCost - l.total) / left));
      ing.onHand = left;
      if (!boughtAgain && l.before && l.before.counted === false) ing.counted = false;
    }
    move(state, { date: today(), kind: 'reverse', ingredientId: ing.id, qty: -l.qty, refId: p.id, exact: ing.tracking === 'exact', unit: ing.unit });
  }
  state.purchases = state.purchases.filter(x => x.id !== p.id);
  state.tx = state.tx.filter(x => x.purchaseId !== p.id);
  return { deleted: id };
}

/* ---------- stock checks (reconciliation, not a financial transaction) ---------- */
function stockCheck(state, body) {
  const date = entryDate(body.date);
  const lines = Array.isArray(body.lines) ? body.lines : [];
  if (!lines.length) fail('Enter at least one ingredient to check.');
  const record = { id: uid(), date, lines: [] };
  for (const l of lines) {
    const ing = ingredientOf(state, l && l.ingredientId);
    const note = str(l.note, 120);
    if (ing.tracking === 'approx') {
      if (!LEVELS.includes(l.level)) fail(`Choose how much ${ing.name} is left.`);
      record.lines.push({ ingredientId: ing.id, name: ing.name, before: ing.level, after: l.level, diff: null, exact: false, note });
      ing.level = l.level;
      continue;
    }
    const observed = r4(qtyInput(l.observed, isNum(l.observed) ? `${ing.name} cannot be negative.` : `Enter how much ${ing.name} you have now.`, { allowZero: true }));
    const before = num(ing.onHand), diff = r4(observed - before);
    ing.onHand = observed; delete ing.counted;
    record.lines.push({ ingredientId: ing.id, name: ing.name, before, after: observed, diff, exact: ing.tracking === 'exact', unit: ing.unit, note });
    if (diff !== 0) move(state, { date, kind: 'check', ingredientId: ing.id, qty: diff, refId: record.id, exact: ing.tracking === 'exact', unit: ing.unit, note });
  }
  state.checks.push(record);
  return record;
}

/* ---------- batch production ---------- */
// Average cost of finished items, when some are added or returned. Unknown on either side stays unknown.
function addFinished(p, n, unitCost) {
  const have = num(p.finished);
  if (n > 0) {
    if (have <= 0) p.finishedCost = unitCost;
    else if (p.finishedCost == null || unitCost == null) p.finishedCost = null;
    else p.finishedCost = r4((have * p.finishedCost + n * unitCost) / (have + n));
  }
  p.finished = have + n;
}
function batch(state, body) {
  const p = state.products.find(x => x.id === body.productId && !x.archived) || fail('Product not found.', 404);
  if (p.prep !== 'batch') fail(`${p.name} is made to order, so there is no batch to record.`);
  const n = qtyInput(body.batches, 'Enter at least 1 batch.', { whole: true });
  const date = entryDate(body.date);
  const produced = blank(body.produced) ? n * num(p.batchSize) : qtyInput(body.produced, 'Items produced cannot be negative.', { whole: true, allowZero: true });
  const id = uid();
  const cost = consumeRecipe(state, p, n, id, date, 'consume_batch');
  const unitCost = cost != null && produced > 0 ? r4(cost / produced + perItemExtras(p)) : null;
  addFinished(p, produced, unitCost);
  move(state, { date, kind: 'produce', productId: p.id, qty: produced, refId: id, exact: true, unit: 'items' });
  const rec = { id, productId: p.id, productName: p.name, batches: n, produced, date, cost, unitCost };
  state.productions.push(rec);
  return rec;
}
// Puts the ingredients behind a sale or batch back, using what was actually recorded.
function returnStock(state, refId) {
  const net = {};
  for (const m of state.movements) if (m.refId === refId && m.ingredientId) net[m.ingredientId] = r4((net[m.ingredientId] || 0) + m.qty);
  for (const [id, qty] of Object.entries(net)) {
    const ing = findStock(state, id);
    if (!ing || ing.tracking === 'approx' || qty === 0) continue;
    ing.onHand = Math.max(0, r4(num(ing.onHand) - qty));
    move(state, { date: today(), kind: 'reverse', ingredientId: id, qty: -qty, refId, exact: ing.tracking === 'exact', unit: ing.unit });
  }
}
function deleteProduction(state, id) {
  const b = state.productions.find(x => x.id === id) || fail('Batch not found.', 404);
  const p = findProduct(state, b.productId);
  if (b.legacy || !p) fail('This batch was recorded in an older version and cannot be undone.', 409);
  if (num(p.finished) < b.produced) fail(`Some ${p.name} from this batch are already sold. Delete those sales first.`, 409);
  const left = num(p.finished) - b.produced;
  if (left > 0 && p.finishedCost != null && b.unitCost != null) p.finishedCost = Math.max(0, r4((num(p.finished) * p.finishedCost - b.produced * b.unitCost) / left));
  else if (left === 0) p.finishedCost = null;
  p.finished = left;
  returnStock(state, id);
  move(state, { date: today(), kind: 'reverse', productId: p.id, qty: -b.produced, refId: id, exact: true, unit: 'items' });
  state.productions = state.productions.filter(x => x.id !== id);
  return { deleted: id };
}

/* ---------- products ---------- */
// A recipe line with a name instead of an id: the ingredient with that name, or a new one without stock and without a price.
// It is added together with the product, so either both are saved or neither.
function ingredientNamed(state, r) {
  const name = str(r.name, 60), found = state.stock.find(s => !s.archived && sameName(s.name, name));
  if (found) return found;
  const said = normUnit(r.unit), bread = /\b(bread|loaf|bohobe|borotho)\b/i.test(name);
  // What people buy, not what one portion takes: a spoon of sugar comes from a packet.
  const unit = { g: 'kg', ml: 'l', spoon: 'packet', cup: 'packet', little: 'packet', handful: 'packet', whole: bread ? 'loaves' : 'pieces', pieces: 'pieces' }[said] || said || (bread ? 'loaves' : 'pieces');
  return createIngredient(state, { name, tracking: 'exact', unit });
}
function productInput(state, body, current) {
  const name = str(body.name, 100) || fail('Enter the product name.');
  if (!(num(body.price) > 0)) fail('Enter a selling price above zero.');
  const price = moneyInput(body.price, 'the selling price');
  const prep = body.prep || (current && current.prep) || 'made';
  if (!['made', 'batch'].includes(prep)) fail('Choose made to order or batch production.');
  const batchSize = prep === 'batch' ? qtyInput(body.batchSize, 'Enter how many items one batch makes.', { whole: true }) : 1;
  const rows = Array.isArray(body.batchIngredients) ? body.batchIngredients : [];
  const batchIngredients = rows.filter(r => r && (r.stockId || !blank(r.name))).map(r => {
    const ing = r.stockId ? ingredientOf(state, r.stockId) : ingredientNamed(state, r);
    if (blank(r.qty) && !LOOSE.includes(r.unit)) return { stockId: ing.id, qty: null, unit: ing.unit }; // not known yet: it can be filled in later
    const qty = LOOSE.includes(r.unit) ? 1 : qtyInput(r.qty, `Enter how much ${ing.name} one ${prep === 'batch' ? 'batch' : 'item'} uses.`);
    let unit = normUnit(r.unit) || ing.unit;
    if (unit === 'whole' && amountIn({ qty: 1, unit }, ing) != null) unit = ing.unit;
    if (!MEASURES.includes(unit) && amountIn({ qty: 1, unit }, ing) == null) convert(1, unit, ing.unit, ing.name); // rejects incompatible units now, not at sale time
    return { stockId: ing.id, qty, unit, ...(r.est === true ? { est: true } : {}) };
  });
  if (new Set(batchIngredients.map(r => r.stockId)).size !== batchIngredients.length) fail('An ingredient is listed twice in the recipe. Combine the lines.');
  return { name, price, prep, batchSize, batchIngredients, packagingCost: moneyOrNull(body.packagingCost, 'the packaging cost') ?? 0, extraCost: moneyOrNull(body.extraCost, 'the other cost') ?? 0, note: str(body.note, 160) };
}
function createProduct(state, body) {
  const data = productInput(state, body, null);
  if (state.products.some(p => !p.archived && sameName(p.name, data.name))) fail(`${data.name} already exists.`, 409);
  const p = { id: uid(), ...data, finished: 0, finishedCost: null, archived: false };
  state.products.push(p);
  return p;
}
function updateProduct(state, id, body) {
  const p = findProduct(state, id) || fail('Product not found.', 404);
  const data = productInput(state, { ...p, ...body }, p);
  if (state.products.some(x => x.id !== id && !x.archived && sameName(x.name, data.name))) fail(`${data.name} already exists.`, 409);
  if (data.prep !== p.prep && num(p.finished) > 0) fail('Sell or record the finished items before changing how this product is made.', 409);
  // Recipe changes affect future production and sales only: past sales keep their cost snapshot.
  Object.assign(p, data);
  return p;
}
function deleteProduct(state, id) {
  const p = findProduct(state, id) || fail('Product not found.', 404);
  const used = state.tx.some(t => t.productId === id) || state.productions.some(b => b.productId === id) || state.movements.some(m => m.productId === id);
  if (used) p.archived = true; // keep history
  else state.products = state.products.filter(x => x.id !== id);
  return { deleted: id, archived: used };
}

/* ---------- entries that do not move stock ---------- */
const LABEL_FALLBACK = { expense: 'Expense', repayment: 'Repayment', credit: 'Credit sale', sale: 'Sale', purchase: 'Ingredients', debt: 'Money owed from before' };
const ENTRY_TYPES = Object.keys(LABEL_FALLBACK);
function buildEntry(state, body, current) {
  const type = body.type;
  if (!ENTRY_TYPES.includes(type)) fail('Choose an entry type.');
  const customer = [...OWING, 'repayment'].includes(type) ? customerName(state, body.customer) : '';
  if (!customer && type === 'repayment') fail('Enter the customer name for a repayment.');
  if (!customer && OWING.includes(type)) fail('Enter the customer name for a credit sale.');
  // "Credit" left over in the form from another entry type is not a way money can arrive or leave.
  const method = body.method === 'Credit' && ['sale', 'expense', 'purchase', 'repayment'].includes(type) ? fail('Choose how it was paid: Cash, Card or EFT.') : methodInput(OWING.includes(type) ? null : body.method, type);
  return {
    type, name: str(body.name, 100) || LABEL_FALLBACK[type], amount: moneyInput(body.amount, 'the amount'), method,
    date: current && body.date === current.date ? current.date : entryDate(body.date), customer,
    cost: SALES.includes(type) ? moneyOrNull(body.cost, 'the food cost') : null
  };
}
function addEntry(state, body) {
  const type = body.type === 'sale' && body.method === 'Credit' ? 'credit' : body.type;
  const tx = { id: uid(), ...buildEntry(state, { ...body, type }) };
  const bad = owesError([...state.tx, tx]);
  if (bad) fail(bad);
  state.tx.push(tx);
  return tx;
}

function balanceMap(list) {
  const m = new Map();
  for (const t of list) {
    if (!OWING.includes(t.type) && t.type !== 'repayment') continue;
    const k = customerKey(t.customer), e = m.get(k) || { customer: t.customer, cents: 0 };
    e.cents += t.type === 'repayment' ? -cents(t.amount) : cents(t.amount);
    m.set(k, e);
  }
  return [...m.values()];
}
function owesError(list) {
  return balanceMap(list).some(b => b.cents < 0) ? 'Repayments cannot be more than the customer owes.' : '';
}
const balances = list => balanceMap(list).filter(b => b.cents !== 0).map(b => ({ customer: b.customer, balance: b.cents / 100 })).sort((a, b) => b.balance - a.balance);
const balanceOf = (state, name) => (balances(state.tx).find(b => customerKey(b.customer) === customerKey(name)) || { balance: 0 }).balance;

/* ---------- reversing and editing ---------- */
function deleteTransaction(state, id) {
  const t = state.tx.find(x => x.id === id) || fail('Entry not found.', 404);
  if (t.purchaseId) { deletePurchase(state, t.purchaseId); return { deleted: id }; }
  const rest = state.tx.filter(x => x.id !== id);
  if (owesError(rest)) fail('Remove the repayments linked to this customer first.', 409);
  if (t.productId && SALES.includes(t.type)) {
    const p = findProduct(state, t.productId);
    if (p && state.movements.some(m => m.refId === t.id && m.productId === p.id)) {
      addFinished(p, num(t.qty), t.cost == null ? null : r4(t.cost / t.qty));
      move(state, { date: today(), kind: 'reverse', productId: p.id, qty: num(t.qty), refId: t.id, exact: true, unit: 'items' });
    }
    returnStock(state, t.id);
  }
  state.tx = rest;
  return { deleted: id };
}
function updateTransaction(state, id, body) {
  const t = state.tx.find(x => x.id === id) || fail('Entry not found.', 404);
  let next;
  if (t.purchaseId) {
    for (const k of ['type', 'amount', 'name']) if (!blank(body[k]) && String(body[k]) !== String(t[k])) fail('This entry belongs to an ingredient purchase. You can change its date and payment here. To change amounts, delete the purchase and record it again.', 409);
    next = { ...t, date: body.date === t.date ? t.date : entryDate(body.date || t.date), method: methodInput(body.method || t.method, 'purchase') };
    const p = state.purchases.find(x => x.id === t.purchaseId);
    if (p) Object.assign(p, { date: next.date, method: next.method });
  } else if (t.productId) next = editProductSale(state, t, body);
  else {
    const wanted = body.type || t.type;
    const type = wanted === 'sale' && body.method === 'Credit' ? 'credit' : wanted;
    const merged = { ...t, ...body, type };
    if (type !== t.type && body.method == null && t.method === 'Credit') merged.method = 'Cash';
    next = { ...t, ...buildEntry(state, merged, t) };
  }
  if (owesError(state.tx.map(x => (x.id === id ? next : x)))) fail('Repayments cannot be more than the customer owes.');
  return Object.assign(t, next);
}
// Changing the quantity of a product sale moves exactly the difference in stock, at the original cost per item.
function editProductSale(state, t, body) {
  if (!blank(body.type) && !SALES.includes(body.type)) fail('This sale is linked to stock. Delete it if it was not a sale.', 409);
  const method = blank(body.method) ? t.method : body.method;
  if (!METHODS.includes(method)) fail('Choose how it was paid: Cash, Card, EFT or Credit.');
  const type = method === 'Credit' ? 'credit' : 'sale';
  const customer = type === 'credit' ? customerName(state, blank(body.customer) ? t.customer : body.customer) : '';
  if (type === 'credit' && !customer) fail('Enter the customer name for a credit sale.');
  const qty = blank(body.qty) ? t.qty : qtyInput(body.qty, 'Enter a quantity of at least 1.', { whole: true });
  const amount = blank(body.amount) ? r2(t.amount / t.qty * qty) : moneyInput(body.amount, 'the amount');
  const date = blank(body.date) || body.date === t.date ? t.date : entryDate(body.date);
  const diff = qty - t.qty;
  if (diff !== 0) {
    const p = findProduct(state, t.productId);
    const own = state.movements.filter(m => m.refId === t.id);
    const needs = {};
    for (const m of own) if (m.ingredientId) needs[m.ingredientId] = (needs[m.ingredientId] || 0) - m.qty / t.qty * diff;
    checkShortages(state, needs);
    if (own.some(m => m.productId)) {
      if (diff > 0 && num(p.finished) < diff) fail(`Only ${num(p.finished)} ${p.name} are ready. Record a batch first.`, 409);
      if (diff > 0) p.finished = num(p.finished) - diff; else addFinished(p, -diff, t.cost == null ? null : r4(t.cost / t.qty));
      move(state, { date, kind: diff > 0 ? 'sell_finished' : 'reverse', productId: p.id, qty: -diff, refId: t.id, exact: true, unit: 'items' });
    }
    for (const [sid, need] of Object.entries(needs)) {
      const s = findStock(state, sid);
      if (!s || s.tracking === 'approx') continue;
      s.onHand = Math.max(0, r4(num(s.onHand) - need));
      move(state, { date, kind: diff > 0 ? 'consume_sale' : 'reverse', ingredientId: sid, qty: -need, refId: t.id, exact: s.tracking === 'exact', unit: s.unit });
    }
  }
  return { ...t, type, method, customer, qty, amount, date, cost: t.cost == null ? null : r2(t.cost / t.qty * qty) };
}

/* ---------- several entries at once: all of them, or none ---------- */
// item: { kind: sale|credit|repayment|expense|purchase|debt|batch, productId?, stockId?, qty?, unit?, amount?, name?, method?, customer?, date? }
function recordItem(state, it) {
  if (!it || typeof it !== 'object') fail('Choose an entry type.');
  const method = it.kind === 'credit' ? 'Credit' : it.method;
  if (it.kind === 'batch') return batch(state, { productId: it.productId, batches: it.qty, date: it.date });
  if (SALES.includes(it.kind) && it.productId) return recordSale(state, { productId: it.productId, qty: it.qty, amount: it.amount, method, customer: it.customer, date: it.date, allowShort: it.allowShort });
  if (it.kind === 'purchase' && it.stockId) {
    const ing = ingredientOf(state, it.stockId);
    if (ing.tracking === 'approx' || !blank(it.qty)) return purchase(state, { date: it.date, method: method || 'Cash', lines: [{ stockId: it.stockId, qty: it.qty, unit: it.unit, total: it.amount }] });
  }
  return addEntry(state, { type: it.kind, name: it.name, amount: it.amount, method, customer: it.customer, date: it.date });
}
function bulk(state, body) {
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) fail('There is nothing to save yet.');
  if (items.length > MAX_BULK) fail(`Save at most ${MAX_BULK} entries at a time.`);
  return { saved: items.map((it, i) => {
    try { return recordItem(state, it); }
    catch (e) {
      if (!(e instanceof HttpError) || items.length === 1) throw e;
      throw new HttpError(e.status, `Nothing was saved. Entry ${i + 1}${it && it.name ? ` (${str(it.name, 60)})` : ''}: ${e.message}`, { ...(e.extra || {}), index: i });
    }
  }) };
}

/* ---------- days and settings ---------- */
// Tells the forecast why a day has no sales: the business was closed, it was open with no sales, or it stopped early.
function setDay(state, body) {
  const date = blank(body.date) ? fail('Choose a day.') : entryDate(body.date);
  state.days = state.days || {};
  if (blank(body.status)) { delete state.days[date]; return { date, status: null }; }
  if (!DAY_STATUS.includes(body.status)) fail('Choose closed, no sales or part of the day.');
  if (body.status !== 'partial' && state.tx.some(t => SALES.includes(t.type) && t.date === date)) fail('There are sales on that day, so it was not closed or empty.', 409);
  state.days[date] = body.status;
  return { date, status: body.status };
}
function updateSettings(state, body) {
  if (!isNum(body.targetMargin) || Number(body.targetMargin) < 0 || Number(body.targetMargin) > 90) fail('Choose a target margin between 0 and 90 percent.');
  state.settings = { ...(state.settings || {}), targetMargin: Math.round(Number(body.targetMargin)) };
  return state.settings;
}

/* ---------- shopping list (demand-based, budget-aware) ---------- */
// Demand per product: the owner's own number first, then the forecast, then recent sales on that weekday.
// With none of these the product is left out and the owner is asked. Nothing is guessed.
function shopping(state, day, budget, targets = {}, forecast = null) {
  const d = dateOr(day, addDays(today(), 1));
  const b = blank(budget) ? null : moneyInput(budget, 'the budget', { allowZero: true });
  const weekday = weekdayOf(d);
  const sameDays = Array.from({ length: 4 }, (_, i) => addDays(d, -7 * (i + 1)));
  const products = [], needs = {}, notes = [], open = new Set();
  for (const p of state.products.filter(x => !x.archived)) {
    const rows = state.tx.filter(t => t.productId === p.id && SALES.includes(t.type) && sameDays.includes(t.date));
    const days = new Set(rows.map(t => t.date));
    let demand, source;
    if (targets && !blank(targets[p.id])) { demand = qtyInput(targets[p.id], `Enter how many ${p.name} you expect to sell.`, { whole: true, allowZero: true }); source = 'target'; }
    else if (forecast && isNum(forecast[p.id])) { demand = Math.ceil(num(forecast[p.id]) - 1e-9); source = 'forecast'; }
    else if (days.size >= 2) { demand = Math.ceil(rows.reduce((a, t) => a + num(t.qty), 0) / days.size); source = 'sales'; } // a week without records is unknown, not zero
    else { demand = 0; source = 'none'; notes.push(`Not enough sales for ${p.name} on ${WEEKDAYS[weekday]}s yet. Enter a target to include it.`); }
    const fromStock = p.prep === 'batch' ? Math.min(num(p.finished), demand) : 0;
    const batches = p.prep === 'batch' ? Math.ceil((demand - fromStock) / Math.max(1, p.batchSize)) : null;
    const items = p.prep === 'batch' ? batches * p.batchSize : demand;
    const times = p.prep === 'batch' ? batches : items;
    if (times > 0) for (const r of p.batchIngredients) {
      const s = findStock(state, r.stockId), amount = s && amountIn(r, s);
      if (amount != null) needs[s.id] = (needs[s.id] || 0) + amount * times; else if (s && !s.archived) open.add(s.id);
    }
    products.push({ productId: p.id, name: p.name, demand, source, items, ...(p.prep === 'batch' ? { fromStock, batches } : {}) });
  }
  const lines = [];
  for (const s of state.stock) {
    if (s.archived) continue;
    const need = needs[s.id] || 0, low = ['low', 'out'].includes(stockStatus(s));
    if (s.tracking === 'approx') {
      if (need > 0 || low) lines.push({ stockId: s.id, name: s.name, unit: s.unit, tracking: s.tracking, need: r2(need), have: null, level: s.level, buy: null, buyUnit: s.unit, price: null, cost: null, reason: need > 0 ? 'plan' : 'low', note: 'Check this one by hand: its quantity is estimated.' });
      continue;
    }
    if (s.counted === false) {
      if (need > 0) lines.push({ stockId: s.id, name: s.name, unit: s.unit, tracking: s.tracking, need: r2(need), have: null, level: 'unknown', buy: null, buyUnit: s.unit, price: null, cost: null, reason: 'plan', note: 'Not counted yet.' });
      continue;
    }
    const have = num(s.onHand), keep = s.minQty == null ? 0 : num(s.minQty);
    const short = r4(need + keep - have);
    if (!(need > 0) && !(short > 0 && low)) continue;
    const pack = s.tracking === 'package';
    const packs = pack ? Math.ceil(Math.max(0, short) / s.packSize - 1e-9) : null;
    const buy = pack ? packs * s.packSize : WHOLE_UNITS.includes(s.unit) ? Math.ceil(Math.max(0, short) - 1e-9) : Math.max(0, short);
    const unitPrice = s.lastPrice ?? s.avgCost ?? s.estPrice ?? null;
    const price = unitPrice == null ? null : r2(pack ? unitPrice * s.packSize : unitPrice);
    const cost = buy <= 0 ? 0 : unitPrice == null ? null : r2(unitPrice * buy);
    lines.push({
      stockId: s.id, name: s.name, unit: s.unit, tracking: s.tracking, need: r2(need), have: r2(have), buy: r2(buy), packs,
      // What the owner enters and what a purchase expects: packages for package items, otherwise the unit itself.
      buyQty: pack ? packs : r2(buy), buyUnit: pack ? (s.packLabel || 'package') : s.unit,
      price, cost, reason: need - have > 0 ? 'plan' : 'low', note: null
    });
  }
  // What the plan needs comes before topping up the shelf; cheaper lines first, so a small budget covers more of the plan.
  lines.sort((x, y) => (x.reason === y.reason ? 0 : x.reason === 'plan' ? -1 : 1) || (x.cost ?? Infinity) - (y.cost ?? Infinity) || x.name.localeCompare(y.name));
  let spent = 0;
  for (const l of lines) if (b != null && l.buy > 0) { l.inBudget = l.cost == null ? null : cents(spent) + cents(l.cost) <= cents(b); if (l.inBudget) spent = r2(spent + l.cost); }
  const priced = lines.filter(l => l.buy > 0);
  const known = sumMoney(priced.map(l => l.cost));
  const unknownCount = priced.filter(l => l.cost == null).length;
  return {
    day: d, products, lines, notes,
    // Used by what is planned, but how much is not known. The owner looks at the shelf.
    lookAt: [...open].filter(id => !lines.some(l => l.stockId === id)).map(id => findStock(state, id).name),
    subtotal: known, incomplete: unknownCount > 0 || lines.some(l => l.buy === null), unknownCount,
    budget: b, remaining: b == null ? null : r2(b - known), shortfall: b == null ? null : r2(Math.max(0, known - b))
  };
}

/* ---------- financial records (unknown costs stay unknown: profit is shown only when complete) ---------- */
function byName(list, type) {
  const m = new Map();
  for (const x of list) if (x.type === type) { const k = x.name.toLowerCase(); const e = m.get(k) || { name: x.name, c: 0 }; e.c += cents(x.amount); m.set(k, e); }
  return [...m.values()].map(e => ({ name: e.name, amount: e.c / 100 })).sort((a, b) => b.amount - a.amount);
}
// The single calculation behind Home, Money, Insights, the statement, the CSV and the assistant.
function totals(list) {
  const sum = types => sumMoney(list.filter(x => types.includes(x.type)).map(x => x.amount));
  const salesRows = list.filter(x => SALES.includes(x.type));
  const unknown = salesRows.filter(x => x.cost == null);
  const sales = sum(SALES), expenses = sum(['expense']), purchases = sum(['purchase']);
  const costOfSales = sumMoney(salesRows.map(x => x.cost));
  const costKnown = unknown.length === 0;
  const unknownCostSales = sumMoney(unknown.map(x => x.amount));
  const moneyReceived = sum(['sale', 'repayment']);
  return {
    sales, creditSales: sum(['credit']), salesPaidNow: sum(['sale']), moneyReceived, repaymentsReceived: sum(['repayment']),
    moneyIn: PAY_METHODS.map(m => ({ method: m, amount: sumMoney(list.filter(x => ['sale', 'repayment'].includes(x.type) && x.method === m).map(x => x.amount)) })),
    costOfSales, costKnown, unknownCostCount: unknown.length, unknownCostSales,
    grossProfit: costKnown ? r2(sales - costOfSales) : null,
    estimatedProfit: costKnown ? r2(sales - costOfSales - expenses) : null,
    // Profit on the sales whose food cost is known, so one unpriced sale does not hide everything.
    knownGrossProfit: r2(sales - unknownCostSales - costOfSales),
    expenses, purchases, moneyPaidOut: r2(expenses + purchases),
    netCashMovement: r2(moneyReceived - expenses - purchases),
    purchasesIncomplete: list.filter(x => x.incomplete).length
  };
}
function records(state, from, to) {
  const list = state.tx.filter(x => (!from || x.date >= from) && (!to || x.date <= to)).sort((a, b) => a.date.localeCompare(b.date));
  const t = totals(list);
  const asAt = balances(state.tx.filter(x => !to || x.date <= to));
  return {
    period: { from: from || null, to: to || null }, ...t,
    profitNote: t.costKnown ? '' : `${t.unknownCostCount} sale(s) have no known food cost, so profit is not shown. Add ingredient prices to see it.`,
    expenseBreakdown: byName(list, 'expense'), purchaseBreakdown: byName(list, 'purchase'),
    outstandingCredit: asAt, outstandingTotal: sumMoney(asAt.map(x => x.balance)),
    ledger: list.map(x => ({ date: x.date, type: x.type, entry: x.name, qty: x.qty || '', customer: x.customer || '', method: x.method, amount: x.amount, foodCost: !SALES.includes(x.type) ? '' : x.cost == null ? 'unknown' : x.cost }))
  };
}

function toCSV(rec) {
  // A cell that starts with = + - @ could run as a formula in a spreadsheet. Text is neutralised; numbers are left alone.
  const esc = v => {
    const s = String(v ?? '');
    const safe = typeof v !== 'number' && /^[\s]*[=+\-@\t\r]/.test(s) ? "'" + s : s;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const show = v => (v == null ? 'not known' : v);
  const rows = [['Date', 'Type', 'Entry', 'Qty', 'Customer', 'Payment', 'Amount (R)', 'Food cost (R)'].map(esc).join(',')];
  for (const l of rec.ledger) rows.push([l.date, l.type, l.entry, l.qty, l.customer, l.method, l.amount, l.foodCost].map(esc).join(','));
  rows.push('', ['Summary'].map(esc).join(','));
  for (const [k, v] of [['Sales', rec.sales], ['Credit sales (included in sales)', rec.creditSales], ['Money received', rec.moneyReceived], ['Food cost of sales', show(rec.costKnown ? rec.costOfSales : null)], ['Gross profit', show(rec.grossProfit)], ['Operating expenses', rec.expenses], ['Ingredient purchases', rec.purchases], ['Estimated profit', show(rec.estimatedProfit)], ['Net cash movement (not a bank balance)', rec.netCashMovement], ['Outstanding credit', rec.outstandingTotal]])
    rows.push([k, v].map(esc).join(','));
  if (rec.profitNote) rows.push(esc(rec.profitNote));
  return rows.join('\r\n');
}

/* ---------- one table of changes, used by the server and by the offline copy in the browser ---------- */
const ID = '([\\w.:-]{1,100})';
const ROUTES = [
  ['POST', '/api/sales', (s, b) => recordSale(s, b), true],
  ['POST', '/api/transactions', (s, b) => addEntry(s, b), true],
  ['POST', '/api/bulk', (s, b) => bulk(s, b), true],
  ['POST', '/api/purchases', (s, b) => purchase(s, b), true],
  ['POST', '/api/stock-checks', (s, b) => stockCheck(s, b), true],
  ['POST', '/api/batches', (s, b) => batch(s, b), true],
  ['POST', '/api/ingredients', (s, b) => createIngredient(s, b), true],
  ['POST', '/api/products', (s, b) => createProduct(s, b), true],
  ['POST', '/api/days', (s, b) => setDay(s, b), true],
  ['PUT', '/api/settings', (s, b) => updateSettings(s, b), false],
  ['PUT', '/api/ingredients/' + ID, (s, b, id) => updateIngredient(s, id, b), false],
  ['PUT', '/api/ingredients/' + ID + '/archive', (s, b, id) => archiveIngredient(s, id, b), false],
  ['DELETE', '/api/ingredients/' + ID, (s, b, id) => deleteIngredient(s, id), false],
  ['PUT', '/api/products/' + ID, (s, b, id) => updateProduct(s, id, b), false],
  ['DELETE', '/api/products/' + ID, (s, b, id) => deleteProduct(s, id), false],
  ['PUT', '/api/transactions/' + ID, (s, b, id) => updateTransaction(s, id, b), false],
  ['DELETE', '/api/transactions/' + ID, (s, b, id) => deleteTransaction(s, id), false],
  ['DELETE', '/api/purchases/' + ID, (s, b, id) => deletePurchase(s, id), false],
  ['DELETE', '/api/batches/' + ID, (s, b, id) => deleteProduction(s, id), false]
].map(([method, p, run, offline]) => ({ method, re: new RegExp('^' + p + '$'), run, offline }));
function findRoute(method, path) {
  for (const r of ROUTES) { const m = r.method === method && r.re.exec(path); if (m) return { ...r, id: m[1] }; }
  return null;
}
// Applies one change to `state` (a copy). The same request id always produces the same record ids.
function applyChange(state, method, path, body = {}) {
  const r = findRoute(method, path) || fail('Not found.', 404);
  return withRequest(body.requestId, () => r.run(state, body, r.id));
}
const clone = v => (typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v)));
// Tries a list of proposed entries on a copy. Nothing is saved. Used for the assistant's preview.
function previewItems(state, items) {
  const draft = clone(state);
  return items.map(it => {
    const trial = clone(draft);
    try {
      const r = recordItem(trial, it);
      Object.assign(draft, trial);
      return { ok: true, amount: r.amount ?? r.total ?? null, cost: r.cost ?? null, produced: r.produced ?? null };
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      return { ok: false, error: e.message, short: !!(e.extra && e.extra.short) };
    }
  });
}

return {
  VERSION, TX_TYPES, ENTRY_TYPES, PAY_METHODS, METHODS, TRACKING, LEVELS, LOW_LEVELS, SALES, OWING, DAY_STATUS, WEEKDAYS, DATE_RE, ID_RE, UNITS, MAX_BULK, DEFAULT_MARGIN, LABEL_FALLBACK, unitWord, MEASURES, LOOSE, LOAF_PER_KOTA,
  HttpError, num, isNum, r2, r4, cents, sumMoney, str, uid, randomId, withRequest, clone, fmtR,
  today, hourNow, timeOf, isDate, addDays, daysBetween, weekdayOf, weekStart, monthStart, dateOr, entryDate, checkRange,
  normUnit, convert, amountIn, ingredientOf, findStock, findProduct, recipeCost, perItemCost, costing, perItemExtras, priceForMargin, targetMargin, stockStatus, stockValue,
  normalize, migrate, emptyState, withDefaults, validateState,
  move, receive, checkShortages, recipeNeeds, consumeRecipe, recordSale, ingredientInput, createIngredient, updateIngredient, archiveIngredient, deleteIngredient,
  purchase, deletePurchase, stockCheck, batch, deleteProduction, productInput, createProduct, updateProduct, deleteProduct,
  addEntry, deleteTransaction, updateTransaction, owesError, customerKey, customerName, balanceOf, recordItem, bulk, setDay, updateSettings,
  shopping, totals, records, toCSV, balances, findRoute, applyChange, previewItems
};
});
