/* Summaries built from the records: the Insights page, the assistant's answers and the data the AI model may see.
 * Every number comes from domain.js (the single calculation), so figures are explained here, never recomputed. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./domain'), require('./forecast'));
  else root.IBAAnalysis = factory(root.IBADomain, root.IBAForecast);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (L, F) {
'use strict';

const isSale = x => L.SALES.includes(x.type);
const between = (state, from, to) => state.tx.filter(x => (!from || x.date >= from) && (!to || x.date <= to));

function summary(state, from, to) {
  const r = L.records(state, from || '', to || '');
  return {
    from: from || null, to: to || null,
    sales: r.sales, creditSales: r.creditSales, moneyReceived: r.moneyReceived,
    expenses: r.expenses, ingredientPurchases: r.purchases,
    foodCostOfSales: r.costKnown ? r.costOfSales : null,
    grossProfit: r.grossProfit, estimatedProfit: r.estimatedProfit,
    netCashMovement: r.netCashMovement, outstandingCredit: r.outstandingTotal,
    salesWithUnknownFoodCost: r.unknownCostCount
  };
}

function productSummary(state, from, to) {
  const m = new Map();
  for (const x of between(state, from, to)) {
    if (!isSale(x)) continue;
    const k = x.productId || 'name:' + (x.name || 'Other').toLowerCase();
    const p = x.productId && L.findProduct(state, x.productId);
    const e = m.get(k) || { productId: x.productId || null, name: p ? p.name : x.name || 'Other', units: 0, sales: [], cost: [], costKnown: true };
    e.units += Number(x.qty) || 1;
    e.sales.push(x.amount);
    if (x.cost == null) e.costKnown = false; else e.cost.push(x.cost);
    m.set(k, e);
  }
  return [...m.values()].map(p => {
    const sales = L.sumMoney(p.sales), foodCost = p.costKnown ? L.sumMoney(p.cost) : null;
    const profit = foodCost == null ? null : L.r2(sales - foodCost);
    const perItem = foodCost != null && p.units > 0 ? L.r2(foodCost / p.units) : null;
    return {
      productId: p.productId, name: p.name, units: p.units, sales, foodCost, foodCostPerItem: perItem,
      estimatedGrossProfit: profit,
      marginPercent: profit != null && sales > 0 ? Math.round(profit / sales * 100) : null,
      // Pricing guide: the price that would give a 40% gross margin on the recorded food cost per item.
      priceForFortyPercentMargin: perItem != null ? L.r2(perItem / 0.6) : null
    };
  }).sort((a, b) => b.sales - a.sales);
}

function stockAttention(state) {
  const WORDS = { ok: 'sufficient', low: 'running low', out: 'out of stock', unknown: 'quantity unknown' };
  return state.stock.filter(s => !s.archived).map(s => ({
    name: s.name, ...(s.tracking === 'approx' ? { level: s.level } : { onHand: L.r2(s.onHand), unit: s.unit, costKnown: s.avgCost != null }),
    status: WORDS[L.stockStatus(s)], estimated: s.tracking !== 'exact'
  }));
}

// Average sales per weekday, over days that have records. A day without records is unknown, so it is not counted as R0.
function weekdayAverages(state, now, weeks = 8) {
  const days = F.dailySeries(state, now).days.filter(d => d.date >= L.addDays(now, -weeks * 7));
  return L.WEEKDAYS.map((day, i) => {
    const seen = days.filter(d => L.weekdayOf(d.date) === i && (d.status === 'sales' || d.status === 'zero'));
    return { day, averageSales: seen.length ? L.r2(L.sumMoney(seen.map(d => d.revenue)) / seen.length) : 0, days: seen.length };
  });
}
function busiestDay(state, now) {
  const avg = weekdayAverages(state, now).map((w, i) => ({ ...w, index: i })).filter(w => w.averageSales > 0);
  return avg.length ? avg.reduce((a, b) => (b.averageSales > a.averageSales ? b : a)) : null;
}

// Compares like with like: this week so far against the same days of last week, not against a full week.
function comparisons(state, now) {
  const wk = L.weekStart(now), m = L.monthStart(now), lastMonthStart = L.monthStart(L.addDays(m, -1));
  const sameDay = [L.addDays(lastMonthStart, L.daysBetween(m, now)), L.addDays(m, -1)].sort()[0];
  return {
    week: { now: summary(state, wk, now), before: summary(state, L.addDays(wk, -7), L.addDays(now, -7)) },
    month: { now: summary(state, m, now), before: summary(state, lastMonthStart, sameDay) }
  };
}

// Ingredients whose price per unit changed between the last two purchases.
function priceChanges(state) {
  const seen = new Map();
  for (const p of [...state.purchases].sort((a, b) => a.date.localeCompare(b.date)))
    for (const l of p.lines) if (l.unitPrice != null) { if (!seen.has(l.stockId)) seen.set(l.stockId, []); seen.get(l.stockId).push({ date: p.date, price: l.unitPrice, name: l.name, unit: l.unit }); }
  const out = [];
  for (const [stockId, list] of seen) {
    if (list.length < 2) continue;
    const [a, b] = list.slice(-2);
    if (a.price > 0 && Math.abs(b.price - a.price) >= 0.005) out.push({ stockId, name: b.name, unit: b.unit, from: L.r2(a.price), to: L.r2(b.price), changePercent: Math.round((b.price - a.price) / a.price * 100), date: b.date });
  }
  return out.sort((a, b) => b.changePercent - a.changePercent);
}

function outflows(state, from, to) {
  const list = between(state, from, to), m = new Map();
  for (const x of list) if (['expense', 'purchase'].includes(x.type)) {
    const k = x.type + ':' + x.name.toLowerCase(), e = m.get(k) || { name: x.name, type: x.type, amounts: [] };
    e.amounts.push(x.amount); m.set(k, e);
  }
  return [...m.values()].map(e => ({ name: e.name, type: e.type, amount: L.sumMoney(e.amounts) })).sort((a, b) => b.amount - a.amount);
}

const firstDate = state => (state.tx.length ? state.tx.reduce((a, x) => (x.date < a ? x.date : a), state.tx[0].date) : null);

// What the AI model is allowed to see. Read-only, calculated here, and limited to this one business.
function buildContext(state, now = L.today()) {
  const thisWeek = L.weekStart(now), monthStart = L.monthStart(now);
  const weeklyTrend = [];
  for (let i = 7; i >= 0; i--) {
    const ws = L.addDays(thisWeek, -7 * i), we = L.addDays(ws, 6);
    weeklyTrend.push({ weekStart: ws, complete: we < now, ...summary(state, ws, we < now ? we : now) });
  }
  const cmp = comparisons(state, now);
  const sales = state.tx.filter(isSale);
  const stock = stockAttention(state);
  const all = L.records(state);
  const fc = F.forecast(state, now);
  const tomorrow = L.addDays(now, 1);
  const shop = L.shopping(state, tomorrow, '', {}, F.demandFor(fc, tomorrow));
  return {
    asOf: now, currency: 'ZAR',
    allTime: summary(state),
    today: summary(state, now, now), yesterday: summary(state, L.addDays(now, -1), L.addDays(now, -1)),
    thisWeek: cmp.week.now, sameDaysLastWeek: cmp.week.before, lastWeek: summary(state, L.addDays(thisWeek, -7), L.addDays(thisWeek, -1)),
    thisMonth: cmp.month.now, sameDaysLastMonth: cmp.month.before, lastMonth: summary(state, L.monthStart(L.addDays(monthStart, -1)), L.addDays(monthStart, -1)),
    weeklyTrend,
    products: productSummary(state),
    currentCosting: state.products.filter(p => !p.archived).map(p => ({ name: p.name, price: p.price, madeInBatches: p.prep === 'batch', readyToSell: p.prep === 'batch' ? L.num(p.finished) : null, ...L.costing(state, p) })),
    expenseBreakdown: all.expenseBreakdown,
    ingredientPurchaseBreakdown: all.purchaseBreakdown,
    ingredientPriceChanges: priceChanges(state),
    customerBalances: L.balances(state.tx),
    weekdayAverageSales: weekdayAverages(state, now),
    stockNeedingAttention: stock.filter(s => s.status !== 'sufficient'),
    forecast: F.brief(fc),
    shoppingForTomorrow: { day: shop.day, knownCost: shop.subtotal, someCostsUnknown: shop.incomplete, buy: shop.lines.filter(l => l.buy > 0 || l.note).map(l => ({ name: l.name, quantity: l.buyQty ?? null, unit: l.buyUnit, cost: l.cost, checkByHand: !!l.note })) },
    dataNotes: {
      salesRecorded: sales.length,
      salesWithUnknownFoodCost: sales.filter(x => x.cost == null).length,
      ingredientsWithEstimatedQuantity: state.stock.filter(s => s.tracking === 'approx').length,
      ingredientsWithoutKnownCost: state.stock.filter(s => s.avgCost == null).length,
      firstRecordDate: firstDate(state),
      netCashMovementIsNotABankBalance: true
    }
  };
}

return { buildContext, summary, productSummary, weekdayAverages, busiestDay, comparisons, priceChanges, outflows, stockAttention, firstDate };
});
