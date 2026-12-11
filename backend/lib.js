'use strict';
/* IBA backend logic: data model, validation, batches, purchases and financial records. */
const { randomUUID } = require('node:crypto');

const TYPES = ['sale', 'credit', 'repayment', 'expense', 'purchase'];
const METHODS = ['Cash', 'Card', 'EFT', 'Credit'];
const SALES = ['sale', 'credit'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const num = v => (v === '' || v == null || !Number.isFinite(Number(v))) ? 0 : Number(v);
const r2 = n => Math.round(n * 100) / 100;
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

/* ---------- costs ---------- */
function batchCost(p, stock) {
  return (p.batchIngredients || []).reduce((a, r) => {
    const s = stock.find(x => x.id === r.stockId);
    return a + (s ? num(r.qty) * num(s.cost) : 0);
  }, 0);
}
function itemCost(p, stock) {
  return r2(batchCost(p, stock) / Math.max(1, num(p.batchSize)));
}

/* ---------- demo data ---------- */
function seed() {
  const now = today();
  const stock = [
    { id: 's1', name: 'Bread', unit: 'loaves', cost: 15, estPrice: 17, onHand: 18, fullQty: 24 },
    { id: 's2', name: 'Potatoes', unit: 'bags', cost: 120, estPrice: 130, onHand: 0.25, fullQty: 1 },
    { id: 's3', name: 'Eggs', unit: 'pieces', cost: 3, estPrice: 3.5, onHand: 90, fullQty: 120 }
  ];
  const products = [
    { id: 'p1', name: 'Standard kota', price: 30, batchSize: 10, batchIngredients: [{ stockId: 's1', qty: 5 }, { stockId: 's3', qty: 10 }] },
    { id: 'p2', name: 'Chips portion', price: 20, batchSize: 60, batchIngredients: [{ stockId: 's2', qty: 1 }] }
  ];
  const mk = (p, qty, method, date, customer = '') => ({
    id: uid(), type: method === 'Credit' ? 'credit' : 'sale', name: p.name, qty,
    amount: r2(p.price * qty), cost: r2(itemCost(p, stock) * qty), method, date, customer
  });
  const tx = [];
  for (let i = 13; i >= 0; i--) {
    const date = addDays(now, -i), wd = (new Date(date + 'T00:00').getDay() + 6) % 7;
    const kotas = wd === 4 || wd === 5 ? 12 : wd === 6 ? 4 : 6 + (i % 3);
    tx.push(mk(products[0], kotas, i % 3 === 0 ? 'Card' : 'Cash', date));
    tx.push(mk(products[1], Math.round(kotas / 2), 'Cash', date));
    if (i % 5 === 0) tx.push({ id: uid(), type: 'expense', name: 'Transport', amount: 40, method: 'Cash', date });
  }
  tx.push(mk(products[0], 2, 'Credit', addDays(now, -8), 'Customer A'));
  tx.push(mk(products[0], 3, 'Credit', now, 'Customer A'));
  tx.push({ id: uid(), type: 'repayment', name: 'Repayment', amount: 30, method: 'Cash', date: addDays(now, -2), customer: 'Customer A' });
  tx.push({ id: uid(), type: 'expense', name: 'Gas', amount: 30, method: 'Cash', date: addDays(now, -3) });
  tx.push({ id: uid(), type: 'purchase', name: 'Potatoes', qty: 1, amount: 120, method: 'Cash', date: addDays(now, -7) });
  return { tx, stock, products, batches: [] };
}

/* ---------- validation and migration ---------- */
function normalize(raw) {
  if (!raw || typeof raw !== 'object') throw new HttpError(400, 'Invalid data.');
  const list = (x, name) => { if (!Array.isArray(x)) throw new HttpError(400, `${name} must be a list.`); return x; };

  const tx = list(raw.tx, 'tx').map(t => {
    if (!t || !TYPES.includes(t.type)) throw new HttpError(400, 'Invalid entry type.');
    if (!DATE_RE.test(String(t.date))) throw new HttpError(400, 'Invalid date.');
    const out = {
      id: str(t.id, 80) || uid(), type: t.type, name: str(t.name, 100), amount: num(t.amount),
      method: METHODS.includes(t.method) ? t.method : 'Cash', date: t.date, customer: str(t.customer, 60),
      cost: t.cost == null || t.cost === '' ? null : num(t.cost)
    };
    if (t.qty) out.qty = num(t.qty);
    return out;
  });

  const stock = list(raw.stock, 'stock').map(s => {
    // Migrate the older format (qty + level %) to on-hand quantity.
    const onHand = s.onHand != null ? num(s.onHand) : num(s.qty) * num(s.level) / 100;
    const fullQty = s.fullQty != null ? num(s.fullQty) : num(s.qty);
    return {
      id: str(s.id, 80) || uid(), name: str(s.name, 60), unit: str(s.unit, 20) || 'units',
      cost: num(s.cost), estPrice: num(s.estPrice),
      onHand: Math.max(0, r2(onHand)), fullQty: Math.max(0, r2(fullQty))
    };
  });

  const products = list(raw.products || [], 'products').filter(p => p && p.name).map(p => ({
    id: str(p.id, 80) || uid(), name: str(p.name, 60), price: num(p.price),
    batchSize: Math.max(1, num(p.batchSize) || 1),
    // Migrate the older per-item recipe to a one-item batch.
    batchIngredients: (p.batchIngredients || p.recipe || [])
      .filter(r => r && r.stockId && num(r.qty) > 0)
      .map(r => ({ stockId: str(r.stockId, 80), qty: num(r.qty) }))
  }));

  const batches = list(raw.batches || [], 'batches').map(b => ({
    id: str(b.id, 80) || uid(), productId: str(b.productId, 80), productName: str(b.productName, 60),
    batches: num(b.batches), items: num(b.items), date: DATE_RE.test(String(b.date)) ? b.date : today(),
    ingredientCost: num(b.ingredientCost)
  }));

  return { tx, stock, products, batches };
}

/* ---------- operations ---------- */
function applyBatch(state, productId, count) {
  const n = Math.floor(num(count));
  if (!(n >= 1)) throw new HttpError(400, 'Enter at least 1 batch.');
  const p = state.products.find(x => x.id === productId);
  if (!p) throw new HttpError(404, 'Product not found.');

  const needs = {};
  for (const r of p.batchIngredients) needs[r.stockId] = (needs[r.stockId] || 0) + num(r.qty) * n;
  const short = [];
  for (const [id, need] of Object.entries(needs)) {
    const s = state.stock.find(x => x.id === id);
    if (!s) short.push('a removed ingredient');
    else if (s.onHand + 1e-9 < need) short.push(`${s.name}: need ${r2(need)} ${s.unit}, have ${r2(s.onHand)}`);
  }
  if (short.length) throw new HttpError(409, 'Not enough ingredients for this batch. ' + short.join('; '));

  for (const [id, need] of Object.entries(needs)) {
    const s = state.stock.find(x => x.id === id);
    s.onHand = Math.max(0, r2(s.onHand - need));
  }
  state.batches.push({
    id: uid(), productId: p.id, productName: p.name, batches: n,
    items: n * num(p.batchSize), date: today(), ingredientCost: r2(batchCost(p, state.stock) * n)
  });
  return state;
}

function applyPurchase(state, body) {
  const s = state.stock.find(x => x.id === body.stockId);
  if (!s) throw new HttpError(404, 'Ingredient not found.');
  const qty = num(body.qty), cost = num(body.cost);
  if (!(qty > 0)) throw new HttpError(400, 'Enter a quantity above zero.');
  if (cost < 0) throw new HttpError(400, 'Price cannot be negative.');
  const date = DATE_RE.test(String(body.date)) ? body.date : today();
  s.onHand = r2(s.onHand + qty);
  s.fullQty = Math.max(s.fullQty, s.onHand);
  s.cost = cost;
  state.tx.push({ id: uid(), type: 'purchase', name: s.name, qty, amount: r2(qty * cost), method: 'Cash', date, customer: '' });
  return state;
}

/* ---------- financial records ---------- */
function balances(list) {
  const bal = {};
  for (const x of list) if (['credit', 'repayment'].includes(x.type))
    bal[x.customer] = (bal[x.customer] || 0) + (x.type === 'credit' ? x.amount : -x.amount);
  return Object.entries(bal).filter(([, v]) => v > 0.001).map(([customer, v]) => ({ customer, balance: r2(v) }));
}
function byName(list, type) {
  const m = {};
  for (const x of list) if (x.type === type) m[x.name || 'Other'] = (m[x.name || 'Other'] || 0) + x.amount;
  return Object.entries(m).map(([name, amount]) => ({ name, amount: r2(amount) })).sort((a, b) => b.amount - a.amount);
}
function records(state, from, to) {
  const inPeriod = x => (!from || x.date >= from) && (!to || x.date <= to);
  const list = state.tx.filter(inPeriod).sort((a, b) => a.date.localeCompare(b.date));
  const sum = types => r2(list.filter(x => types.includes(x.type)).reduce((a, x) => a + x.amount, 0));
  const sales = sum(SALES), costOfSales = r2(list.filter(x => SALES.includes(x.type)).reduce((a, x) => a + num(x.cost), 0));
  const received = sum(['sale', 'repayment']), expenses = sum(['expense']), purchases = sum(['purchase']);
  const moneyIn = METHODS.filter(m => m !== 'Credit').map(m => ({
    method: m, amount: r2(list.filter(x => ['sale', 'repayment'].includes(x.type) && x.method === m).reduce((a, x) => a + x.amount, 0))
  }));
  const asAt = state.tx.filter(x => !to || x.date <= to);
  return {
    period: { from: from || null, to: to || null },
    sales, creditSales: sum(['credit']), moneyReceived: received, repaymentsReceived: sum(['repayment']),
    moneyIn, costOfSales, grossProfit: r2(sales - costOfSales), expenses, purchases,
    expenseBreakdown: byName(list, 'expense'), purchaseBreakdown: byName(list, 'purchase'),
    estimatedProfit: r2(sales - costOfSales - expenses),
    cashPosition: r2(received - expenses - purchases),
    outstandingCredit: balances(asAt),
    outstandingTotal: r2(balances(asAt).reduce((a, x) => a + x.balance, 0)),
    ledger: list.map(x => ({ date: x.date, type: x.type, entry: x.name, qty: x.qty || '', customer: x.customer || '', method: x.method, amount: x.amount, foodCost: x.cost ?? '' }))
  };
}
function toCSV(rec) {
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Date', 'Type', 'Entry', 'Qty', 'Customer', 'Payment', 'Amount (R)', 'Food cost (R)'].map(esc).join(',')];
  for (const l of rec.ledger) rows.push([l.date, l.type, l.entry, l.qty, l.customer, l.method, l.amount, l.foodCost].map(esc).join(','));
  rows.push('');
  rows.push(['Summary', '', '', '', '', '', '', ''].map(esc).join(','));
  for (const [k, v] of [['Sales', rec.sales], ['Food cost of sales', rec.costOfSales], ['Gross profit', rec.grossProfit], ['Expenses', rec.expenses], ['Ingredient purchases', rec.purchases], ['Estimated profit', rec.estimatedProfit], ['Cash position', rec.cashPosition], ['Outstanding credit', rec.outstandingTotal]])
    rows.push([k, v, '', '', '', '', '', ''].map(esc).join(','));
  return rows.join('\r\n');
}

module.exports = { HttpError, seed, normalize, applyBatch, applyPurchase, records, toCSV, today, TYPES, METHODS };
