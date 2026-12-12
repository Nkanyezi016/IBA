'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const D = require('../../shared/domain');
const F = require('../../shared/forecast');

const now = '2026-06-15'; // a Monday
const sale = (date, amount, extra = {}) => ({ id: `s${date}${Math.round(amount * 100)}${extra.productId || ''}`, type: 'sale', name: 'Sale', amount, method: 'Cash', customer: '', date, ...extra });
// `fn(date, weekday, days before now)` gives the sales of a day, or null for a day without records
function history(days, fn) {
  const s = D.emptyState();
  for (let i = days; i >= 1; i--) { const d = D.addDays(now, -i), v = fn(d, D.weekdayOf(d), i); if (v != null) s.tx.push(sale(d, v)); }
  return s;
}
const WEEK = [200, 220, 210, 230, 500, 450, 90];

test('too little history gives an explanation and no numbers', () => {
  const f = F.forecast(history(F.NEEDED_DAYS - 1, () => 100), now);
  assert.equal(f.sufficient, false); assert.equal(f.total, null); assert.deepEqual(f.days, []);
  assert.equal(f.observedDays, F.NEEDED_DAYS - 1);
  assert.equal(F.brief(f).available, false);
  assert.equal(F.forecast(D.emptyState(), now).sufficient, false);
});
test('a weekly pattern is found, tested on the past, and beats the plain average', () => {
  const f = F.forecast(history(56, (d, w, i) => WEEK[w] + (i % 5) * 6 - 12), now);
  assert.equal(f.days.length, 7);
  assert.ok(f.method.mae < f.method.baselineMae * 0.5, `${f.method.mae} against ${f.method.baselineMae}`);
  assert.ok(f.method.rmse >= f.method.mae);
  for (const d of f.days) { assert.ok(Math.abs(d.revenue - WEEK[d.weekday]) < 40, `${d.date}: ${d.revenue}`); assert.ok(d.low <= d.revenue && d.revenue <= d.high); }
  assert.deepEqual(f.days.filter(d => d.demand === 'busy').map(d => d.weekday).sort(), [4, 5]);
  assert.equal(f.total.revenue, D.sumMoney(f.days.map(d => d.revenue)));
});
test('without a pattern the plain average is kept: a complicated method must earn its place', () => {
  let x = 11; const f = F.forecast(history(56, () => { x = (x * 48271) % 2147483647; return 200 + x % 100; }), now);
  assert.ok(f.method.mae <= f.method.baselineMae);
});
test('a clear change in sales is followed', () => {
  const f = F.forecast(history(60, (d, w, i) => (i > 20 ? 100 : 300)), now);
  assert.ok(f.days[0].revenue > 250, String(f.days[0].revenue));
});
test('days without records are never counted as R0, confirmed days without sales are', () => {
  const gaps = history(56, (d, w) => (w === 6 ? null : 100)), f = F.forecast(gaps, now);
  assert.equal(f.missingDays, 8); assert.equal(f.zeroDays, 0);
  assert.equal(f.days.find(d => d.weekday === 6).revenue, null, 'never traded on Sundays, so no guess');
  assert.equal(f.days.find(d => d.weekday === 0).revenue, 100);
  for (let i = 1; i <= 56; i++) { const d = D.addDays(now, -i); if (D.weekdayOf(d) === 6) gaps.days[d] = i < 30 ? 'zero' : 'closed'; }
  const g = F.forecast(gaps, now);
  assert.equal(g.zeroDays, 5); assert.equal(g.closedDays, 3); assert.equal(g.missingDays, 0);
  assert.ok(g.days.find(d => d.weekday === 6).revenue < 100);
});
test('a part day is left out of the pattern', () => {
  const s = history(30, () => 100); s.tx.at(-1).amount = 5; s.days[D.addDays(now, -1)] = 'partial';
  const f = F.forecast(s, now);
  assert.equal(f.partialDays, 1); assert.equal(f.days[0].revenue, 100);
});
test('today and future-dated entries cannot influence the forecast', () => {
  const s = history(40, (d, w) => WEEK[w]), clean = JSON.stringify(F.forecast(s, now).days);
  s.tx.push(sale(now, 99999), sale(D.addDays(now, 3), 99999));
  assert.equal(JSON.stringify(F.forecast(s, now).days), clean);
});
test('the test on the past only uses earlier days (no data leakage)', () => {
  const past = [], spy = { key: 'spy', label: 'spy', run: p => { past.push(p.at(-1).n); return 1; } };
  const series = Array.from({ length: 30 }, (_, i) => ({ date: D.addDays('2026-01-01', i), y: 1, n: i, wd: i % 7 }));
  const r = F.backtest(series, spy);
  assert.ok(r.tests > 0);
  // the predictions start after the last day each one could see
  let call = 0; const seen = { run: p => { call = p.at(-1).n; return 0; } };
  for (const d of F.backtest(series, seen).nextDay) assert.ok(D.daysBetween('2026-01-01', d.date) > 0);
  assert.ok(Math.max(...past) < 29 && call < 29);
  // changing the last day does not change any earlier prediction
  const changed = series.map((p, i) => (i === 29 ? { ...p, y: 1e6 } : p));
  for (const m of F.METHODS) assert.deepEqual(F.backtest(changed, m).nextDay.slice(0, -1), F.backtest(series, m).nextDay.slice(0, -1), m.key);
});
test('predictions are never negative or infinite', () => {
  const falling = F.forecast(history(40, (d, w, i) => Math.max(0.01, (i - 4) * 5)), now);
  for (const f of [falling, F.forecast(history(40, () => 0.01), now)]) for (const d of f.days) for (const v of [d.revenue, d.low, d.high]) assert.ok(v == null || (Number.isFinite(v) && v >= 0));
});
test('per product: units are separate from rand, finished items count, batches are whole, and nothing is saved', () => {
  const s = history(40, () => 10);
  s.stock.push({ id: 'f', name: 'Flour', unit: 'kg', tracking: 'exact', onHand: 1, avgCost: 20, lastPrice: 20, level: null, packSize: null, packLabel: '', minQty: null, category: '', archived: false });
  s.products.push({ id: 'p', name: 'Scones', price: 5, prep: 'batch', batchSize: 12, finished: 10, batchIngredients: [{ stockId: 'f', qty: 2, unit: 'kg' }] });
  for (let i = 40; i >= 1; i--) s.tx.push(sale(D.addDays(now, -i), 150, { productId: 'p', qty: 30 }));
  const before = JSON.stringify(s), f = F.forecast(s, now), p = f.products[0];
  assert.equal(p.tomorrow, 30); assert.equal(p.make, 20); assert.equal(p.batches, 2);
  assert.deepEqual(f.ingredients.map(i => [i.name, i.need, i.short]), [['Flour', 4, 3]]);
  assert.equal(F.demandFor(f, D.addDays(now, 1)).p, 30);
  assert.equal(JSON.stringify(s), before);
});
