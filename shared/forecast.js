/* Sales forecasting for small businesses with little data. Simple statistical methods only: each one is tested against
 * the business's own past (rolling backtest: predict days using only the days before them) and the one with the smallest
 * average error is used. When there is not enough history the result says so, and no numbers are made up. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./domain'));
  else root.IBAForecast = factory(root.IBADomain);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D) {
'use strict';

const NEEDED_DAYS = 14;   // recorded trading days before a forecast is shown
const HISTORY = 180;      // older days say little about next week
const HORIZON = 7;
const MAX_ORIGINS = 35;   // how many past days the backtest starts from
const MIN_TRAIN = 7;
const ALPHA = 0.3;        // weight of the newest day in exponential smoothing

const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

/* ---------- daily history ---------- */
// Every past day gets one status: sales, zero (owner confirmed), closed, partial, or missing. Missing is never treated as zero.
// Today is left out because it is not finished, and future-dated entries are ignored.
function dailySeries(state, now = D.today()) {
  const last = D.addDays(now, -1);
  const sales = state.tx.filter(t => D.SALES.includes(t.type) && t.date <= last);
  const marks = Object.entries(state.days || {}).filter(([d]) => d <= last);
  const firstSale = sales.reduce((a, t) => (!a || t.date < a ? t.date : a), null);
  if (!firstSale) return { days: [], from: null, to: null };
  const from = [firstSale, D.addDays(now, -HISTORY)].sort()[1];
  const byDay = new Map();
  for (const t of sales) {
    if (t.date < from) continue;
    const e = byDay.get(t.date) || { amounts: [], units: {} };
    e.amounts.push(t.amount);
    if (t.productId) e.units[t.productId] = (e.units[t.productId] || 0) + D.num(t.qty);
    byDay.set(t.date, e);
  }
  const marked = new Map(marks), days = [];
  for (let d = from; d <= last; d = D.addDays(d, 1)) {
    const e = byDay.get(d), m = marked.get(d);
    days.push({ date: d, status: m === 'partial' ? 'partial' : e ? 'sales' : m || 'missing', revenue: e ? D.sumMoney(e.amounts) : 0, units: e ? e.units : {} });
  }
  return { days, from, to: last };
}

/* ---------- methods. Each takes past points {n: day number, wd: weekday, y} (oldest first) and the weekday to predict ---------- */
const EPOCH = '2000-01-01';
const point = (date, y) => ({ date, y, n: D.daysBetween(EPOCH, date), wd: D.weekdayOf(date) });
const sameWeekday = (past, wd) => past.filter(p => p.wd === wd);
const average = past => mean(past.slice(-28).map(p => p.y));
function smooth(values) { let level = values[0]; for (const v of values.slice(1)) level = ALPHA * v + (1 - ALPHA) * level; return level; }
const METHODS = [
  { key: 'average', label: 'average of recent days', run: average },
  { key: 'moving', label: 'average of the last 7 trading days', run: past => mean(past.slice(-7).map(p => p.y)) },
  { key: 'weighted', label: 'average of the last 10 trading days, newest counting most', run: past => { const a = past.slice(-10); let s = 0, w = 0; a.forEach((p, i) => { s += p.y * (i + 1); w += i + 1; }); return w ? s / w : 0; } },
  { key: 'smoothing', label: 'exponential smoothing', run: past => smooth(past.slice(-60).map(p => p.y)) },
  { key: 'weekday', label: 'average of the same weekday in recent weeks', run: (past, wd) => { const a = sameWeekday(past, wd).slice(-4); return a.length >= 2 ? mean(a.map(p => p.y)) : average(past); } },
  { key: 'weekdaySmoothing', label: 'recent level adjusted for the weekday', run: (past, wd) => {
    const base = mean(past.map(p => p.y));
    if (!(base > 0)) return 0;
    const f = Array.from({ length: 7 }, (_, w) => { const a = sameWeekday(past, w); return a.length >= 2 ? mean(a.map(p => p.y)) / base : 1; });
    return smooth(past.slice(-60).map(p => (f[p.wd] > 0 ? p.y / f[p.wd] : base))) * f[wd];
  } }
];
const predict = (method, past, wd) => { const v = method.run(past, wd); return Number.isFinite(v) && v > 0 ? v : 0; };

/* ---------- rolling backtest ---------- */
// From each starting point, predicts the next 7 days using only earlier days, and compares with what really happened.
function backtest(series, method) {
  const errors = [], nextDay = [], weekSums = [];
  const start = Math.max(MIN_TRAIN, series.length - MAX_ORIGINS);
  for (let i = start; i < series.length; i++) {
    const past = series.slice(0, i), end = series[i].n + HORIZON - 1;
    let diff = 0, n = 0;
    for (let j = i; j < series.length && series[j].n <= end; j++) {
      const p = predict(method, past, series[j].wd);
      errors.push(series[j].y - p); diff += series[j].y - p; n++;
      if (j === i) nextDay.push({ date: series[j].date, actual: series[j].y, predicted: p });
    }
    if (n >= 5) weekSums.push(diff / n);
  }
  const abs = errors.map(Math.abs);
  return { mae: mean(abs), rmse: Math.sqrt(mean(errors.map(e => e * e))), errors, weekSums, nextDay, tests: errors.length };
}
function chooseMethod(series) {
  const results = METHODS.map(m => ({ method: m, ...backtest(series, m) }));
  const baseline = results[0];
  let best = baseline;
  // A more complicated method must clearly beat the plain average (by more than 2%) to be used.
  for (const r of results.slice(1)) if (r.tests && r.mae < best.mae && r.mae < baseline.mae * 0.98) best = r;
  return { best, baseline, results };
}
function quantile(sorted, q) {
  const i = (sorted.length - 1) * q, lo = Math.floor(i);
  return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (i - lo);
}
// The middle 80% of past errors, added to the prediction. Not shown when there are too few errors to trust it.
function range(value, errors, times = 1) {
  if (errors.length < 10) return { low: null, high: null };
  const s = [...errors].sort((a, b) => a - b);
  return { low: Math.max(0, Math.min(value, value + quantile(s, 0.1) * times)), high: Math.max(value, value + quantile(s, 0.9) * times) };
}

/* ---------- the forecast ---------- */
function forecast(state, now = D.today()) {
  const { days, from, to } = dailySeries(state, now);
  const open = days.filter(d => d.status === 'sales' || d.status === 'zero');
  const count = s => days.filter(d => d.status === s).length;
  const base = {
    asOf: now, from, to, observedDays: open.length, neededDays: NEEDED_DAYS,
    missingDays: count('missing'), closedDays: count('closed'), zeroDays: count('zero'), partialDays: count('partial'),
    recentMissing: days.filter(d => d.status === 'missing' && d.date >= D.addDays(now, -14)).map(d => d.date).reverse(),
    records: state.tx.filter(t => D.SALES.includes(t.type) && from && t.date >= from && t.date <= to).length
  };
  if (open.length < NEEDED_DAYS) return { ...base, sufficient: false, confidence: 'none', days: [], total: null, method: null, backtest: [], products: [], ingredients: [] };

  const series = open.map(d => point(d.date, d.revenue));
  const { best, baseline } = chooseMethod(series);
  // A weekday the business has never traded on has no history to predict from.
  const traded = new Set(open.map(d => D.weekdayOf(d.date)));
  const dates = Array.from({ length: HORIZON }, (_, i) => D.addDays(now, i + 1));
  const out = dates.map(date => {
    const weekday = D.weekdayOf(date);
    if (!traded.has(weekday)) return { date, weekday, revenue: null, low: null, high: null, demand: 'unknown' };
    const v = predict(best.method, series, weekday), r = range(v, best.errors);
    return { date, weekday, revenue: D.r2(v), low: r.low == null ? null : D.r2(r.low), high: r.high == null ? null : D.r2(r.high), demand: 'normal' };
  });
  const known = out.filter(d => d.revenue != null), avg = mean(known.map(d => d.revenue));
  for (const d of known) d.demand = avg > 0 && d.revenue >= avg * 1.15 ? 'busy' : avg > 0 && d.revenue <= avg * 0.85 ? 'quiet' : 'normal';
  const sum = D.sumMoney(known.map(d => d.revenue)), week = range(sum, best.weekSums, known.length);
  const products = productForecasts(state, open, dates, traded);
  return {
    ...base, sufficient: true, confidence: open.length >= 56 ? 'good' : open.length >= 28 ? 'fair' : 'low',
    days: out, unknownDays: out.filter(d => d.revenue == null).map(d => d.date),
    total: { revenue: sum, low: week.low == null ? null : D.r2(week.low), high: week.high == null ? null : D.r2(week.high), days: known.length },
    method: { key: best.method.key, label: best.method.label, mae: D.r2(best.mae), rmse: D.r2(best.rmse), baselineMae: D.r2(baseline.mae), tests: best.tests },
    backtest: best.nextDay.slice(-14).map(d => ({ date: d.date, actual: D.r2(d.actual), predicted: D.r2(d.predicted) })),
    products, ingredients: ingredientNeeds(state, products)
  };
}

// Units per product. A day the business recorded sales but none of this product is a real zero for the product.
function productForecasts(state, open, dates, traded) {
  const out = [];
  for (const p of state.products.filter(x => !x.archived)) {
    const first = open.findIndex(d => d.units[p.id]);
    const series = first < 0 ? [] : open.slice(first).map(d => point(d.date, d.units[p.id] || 0));
    const soldDays = series.filter(s => s.y > 0).length;
    const finished = p.prep === 'batch' ? D.num(p.finished) : 0;
    if (series.length < NEEDED_DAYS || soldDays < 5) { if (soldDays) out.push({ productId: p.id, name: p.name, sufficient: false, soldDays, observedDays: series.length, prep: p.prep, finished }); continue; }
    const { best } = chooseMethod(series);
    const days = dates.map(date => {
      if (!traded.has(D.weekdayOf(date))) return { date, units: null, low: null, high: null };
      const v = predict(best.method, series, D.weekdayOf(date)), r = range(v, best.errors);
      return { date, units: Math.round(v * 10) / 10, low: r.low == null ? null : Math.floor(r.low), high: r.high == null ? null : Math.ceil(r.high) };
    });
    const t = days[0], need = t.units == null ? null : Math.ceil(t.units - 1e-9);
    const make = need == null ? null : Math.max(0, need - finished);
    out.push({
      productId: p.id, name: p.name, sufficient: true, prep: p.prep, observedDays: series.length, soldDays, method: best.method.label, mae: Math.round(best.mae * 10) / 10,
      days, week: Math.round(days.reduce((a, d) => a + (d.units || 0), 0)), tomorrow: need, low: t.low, high: t.high, finished,
      // What to prepare: predicted units, less what is already finished, in whole batches for batch products.
      make, batches: p.prep === 'batch' && make != null ? Math.ceil(make / Math.max(1, p.batchSize)) : null
    });
  }
  return out.sort((a, b) => (b.week || 0) - (a.week || 0));
}
// Ingredients needed tomorrow for the recommended production, from the recipes.
function ingredientNeeds(state, products) {
  const needs = {};
  for (const f of products) {
    if (!f.sufficient || !f.make) continue;
    const p = D.findProduct(state, f.productId), times = p.prep === 'batch' ? f.batches : f.make;
    try { for (const [id, q] of Object.entries(D.recipeNeeds(state, p, times))) needs[id] = (needs[id] || 0) + q; } catch { /* a broken recipe is shown on the Stock page */ }
  }
  return Object.entries(needs).map(([id, need]) => {
    const s = D.findStock(state, id), approx = s.tracking === 'approx';
    return { stockId: id, name: s.name, unit: s.unit, need: D.r2(need), have: approx ? null : D.r2(s.onHand), short: approx ? null : D.r2(Math.max(0, need - D.num(s.onHand))), estimated: s.tracking !== 'exact' };
  }).sort((a, b) => (b.short || 0) - (a.short || 0) || a.name.localeCompare(b.name));
}

// Predicted units per product for one day, for the shopping list. Empty when the day is outside the forecast.
function demandFor(fc, date) {
  const out = {};
  for (const p of fc.products) { const d = p.sufficient && p.days.find(x => x.date === date); if (d && d.units != null) out[p.productId] = d.units; }
  return out;
}
// A short version for the AI model: it may explain these numbers but must not make its own.
function brief(fc) {
  if (!fc.sufficient) return { available: false, reason: `Only ${fc.observedDays} of the ${fc.neededDays} trading days needed are recorded.` };
  return {
    available: true, basedOn: { from: fc.from, to: fc.to, tradingDays: fc.observedDays, daysWithoutRecords: fc.missingDays }, confidence: fc.confidence,
    method: fc.method.label, averageErrorPerDay: fc.method.mae,
    nextSevenDays: fc.days.map(d => ({ date: d.date, weekday: D.WEEKDAYS[d.weekday], predictedSales: d.revenue, low: d.low, high: d.high, expected: d.demand })),
    sevenDayTotal: fc.total,
    tomorrowPerProduct: fc.products.filter(p => p.sufficient).map(p => ({ name: p.name, predictedUnits: p.tomorrow, low: p.low, high: p.high, alreadyFinished: p.finished, suggestedToMake: p.make, suggestedBatches: p.batches })),
    ingredientsForTomorrow: fc.ingredients.map(i => ({ name: i.name, need: i.need, have: i.have, short: i.short, unit: i.unit, estimated: i.estimated }))
  };
}

return { NEEDED_DAYS, HORIZON, METHODS, dailySeries, backtest, chooseMethod, forecast, demandFor, brief };
});
