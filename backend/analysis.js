'use strict';
/* Builds the business summary the AI is allowed to see. Every number comes from lib.js (the single calculation),
 * so the AI explains real figures instead of computing its own. */
const L = require('./lib');

const dow = d => (new Date(d + 'T00:00').getDay() + 6) % 7; // Monday = 0
const DAY = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const weekStart = d => L.addDays(d, -dow(d));

function summary(state, from, to) {
  const r = L.records(state, from || '', to || '');
  return {
    from: from || null, to: to || null,
    sales: r.sales, creditSales: r.creditSales, moneyReceived: r.moneyReceived,
    expenses: r.expenses, ingredientPurchases: r.purchases,
    foodCostOfSales: r.costKnown ? r.costOfSales : null,
    grossProfit: r.grossProfit, estimatedProfit: r.estimatedProfit,
    cashPosition: r.cashPosition, outstandingCredit: r.outstandingTotal,
    salesWithUnknownFoodCost: r.unknownCostCount
  };
}

function productSummary(state) {
  const m = {};
  for (const x of state.tx) {
    if (!['sale', 'credit'].includes(x.type)) continue;
    const k = x.name || 'Other';
    m[k] = m[k] || { name: k, units: 0, sales: 0, foodCost: 0, costKnown: true };
    m[k].units += Number(x.qty) || 1;
    m[k].sales += Number(x.amount) || 0;
    if (x.cost == null) m[k].costKnown = false; else m[k].foodCost += Number(x.cost) || 0;
  }
  return Object.values(m).map(p => {
    const profit = p.costKnown ? L.r2(p.sales - p.foodCost) : null;
    const perItem = p.costKnown && p.units > 0 ? L.r2(p.foodCost / p.units) : null;
    return {
      name: p.name, units: p.units, sales: L.r2(p.sales),
      foodCost: p.costKnown ? L.r2(p.foodCost) : null,
      foodCostPerItem: perItem,
      estimatedGrossProfit: profit,
      marginPercent: profit != null && p.sales > 0 ? Math.round(profit / p.sales * 100) : null,
      // Pricing guide: the price that would give a 40% gross margin on the recorded food cost per item.
      priceForFortyPercentMargin: perItem != null ? L.r2(perItem / 0.6) : null
    };
  }).sort((a, b) => (b.sales - a.sales));
}

function stockStatus(state) {
  return state.stock.map(s => {
    if (s.tracking === 'approx') return { name: s.name, status: s.level === 'unknown' ? 'quantity unknown' : (['low', 'almost', 'empty'].includes(s.level) ? 'running low' : 'sufficient'), estimated: true };
    const low = (s.minQty != null && Number(s.onHand) <= Number(s.minQty)) || Number(s.onHand) <= 0;
    return { name: s.name, onHand: L.r2(Number(s.onHand) || 0), unit: s.unit, status: Number(s.onHand) <= 0 ? 'out of stock' : low ? 'running low' : 'sufficient', costKnown: s.avgCost != null, estimated: s.tracking === 'package' };
  });
}

function weekdayAverages(state, now, weeks = 8) {
  const totals = Array(7).fill(0), counts = Array(7).fill(0);
  const from = L.addDays(now, -(weeks * 7));
  for (let i = 0; i < weeks * 7; i++) counts[dow(L.addDays(from, i))]++;
  for (const x of state.tx) if (['sale', 'credit'].includes(x.type) && x.date >= from && x.date < now) totals[dow(x.date)] += Number(x.amount) || 0;
  return DAY.map((d, i) => ({ day: d, averageSales: counts[i] ? L.r2(totals[i] / counts[i]) : 0 }));
}

function buildContext(state, now = L.today()) {
  const thisWeek = weekStart(now), lastWeek = L.addDays(thisWeek, -7);
  const monthStart = now.slice(0, 8) + '01';
  const prevMonthEnd = L.addDays(monthStart, -1), prevMonthStart = prevMonthEnd.slice(0, 8) + '01';
  const weeklyTrend = [];
  for (let i = 7; i >= 0; i--) {
    const ws = L.addDays(thisWeek, -7 * i);
    weeklyTrend.push({ weekStart: ws, ...summary(state, ws, L.addDays(ws, 6)) });
  }
  const sales = state.tx.filter(x => ['sale', 'credit'].includes(x.type));
  const stock = stockStatus(state);
  return {
    asOf: now,
    currency: 'ZAR',
    allTime: summary(state),
    thisWeek: summary(state, thisWeek, now),
    lastWeek: summary(state, lastWeek, L.addDays(thisWeek, -1)),
    thisMonth: summary(state, monthStart, now),
    lastMonth: summary(state, prevMonthStart, prevMonthEnd),
    weeklyTrend,
    products: productSummary(state),
    expenseBreakdown: L.records(state).expenseBreakdown,
    ingredientPurchaseBreakdown: L.records(state).purchaseBreakdown,
    customerBalances: L.balances(state.tx),
    weekdayAverageSales: weekdayAverages(state, now),
    stockNeedingAttention: stock.filter(s => s.status !== 'sufficient'),
    dataNotes: {
      salesRecorded: sales.length,
      salesWithUnknownFoodCost: sales.filter(x => x.cost == null).length,
      ingredientsWithEstimatedQuantity: state.stock.filter(s => s.tracking === 'approx').length,
      ingredientsWithoutKnownCost: state.stock.filter(s => s.avgCost == null).length,
      firstRecordDate: sales.length || state.tx.length ? state.tx.map(x => x.date).sort()[0] : null
    }
  };
}

module.exports = { buildContext, summary, productSummary, weekdayAverages };
