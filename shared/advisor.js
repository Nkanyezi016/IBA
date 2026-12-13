/* Answers money questions from the business's own records, with fixed rules and no online service.
 * Each answer says what was seen, the figures behind it, why it matters, what to do, and what is missing.
 * Used when the AI model is off, unavailable or the phone is offline. Figures come from domain, analysis and forecast only. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./domain'), require('./analysis'), require('./forecast'), require('./i18n'));
  else root.IBAAdvisor = factory(root.IBADomain, root.IBAAnalysis, root.IBAForecast, root.IBAI18n);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D, A, F, I) {
'use strict';

const R = D.fmtR;
const PERIOD = { today: 'today', yesterday: 'yesterday', week: 'this week', lastWeek: 'last week', month: 'this month', lastMonth: 'last month', day: 'that day', all: 'all your records' };
const MISSING_COST = n => ['For {n} sale(s), IBA does not know yet what the food cost you, so your full profit is not known. Fill in the missing amounts and prices in Stock.', { n }];
const NOT_BANK = ['This is money movement from your records, not your bank or cash balance.', {}];

// sections: see (what the records show), why, act (what to do), missing
// list: shown one per line, numbered when the order matters.
const answer = (topic, s) => ({ topic, see: s.see || [], list: s.list || [], numbered: !!s.numbered, why: s.why || [], act: s.act || [], missing: s.missing || [] });
const nothingYet = topic => answer(topic, { see: [['There are no sales in your records yet, so I cannot answer that.', {}]], act: [['Record your sales for a few days, then ask me again.', {}]] });

const hasSales = state => state.tx.some(t => D.SALES.includes(t.type));
const period = (q, fallback, now) => {
  if (q.period && q.period.key) return q.period;
  if (fallback === 'week') return { key: 'week', from: D.weekStart(now), to: now };
  if (fallback === 'today') return { key: 'today', from: now, to: now };
  return { key: 'all', from: '', to: '' };
};
const when = p => ({ when: { t: PERIOD[p.key] || PERIOD.all } }); // {t: ...} marks a value that is itself translated
const trend = (now, before) => (before > 0 ? Math.round((now - before) / before * 100) : null);

const TOPICS = {
  sales(state, q, now) {
    const p = period(q, 'today', now), r = D.records(state, p.from, p.to);
    if (!(r.sales > 0)) return answer('sales', { see: [['No sales are recorded for {when}.', when(p)]], act: [['If you did sell, record it now so your figures are right.', {}]] });
    return answer('sales', {
      see: [['Your recorded sales for {when} are {sales}.', { ...when(p), sales: R(r.sales) }],
        r.creditSales > 0 ? ['{credit} of that is on credit, so you have not received it yet. Money received is {received}.', { credit: R(r.creditSales), received: R(r.moneyReceived) }] : ['Money received is {received}.', { received: R(r.moneyReceived) }]],
      why: r.estimatedProfit != null ? [['Sales are not profit. After food cost and expenses, the estimated profit is {profit}.', { profit: R(r.estimatedProfit) }]] : [],
      missing: r.costKnown ? [] : [MISSING_COST(r.unknownCostCount)]
    });
  },
  profit(state, q, now) {
    if (!hasSales(state)) return nothingYet('profit');
    const p = period(q, 'all', now), r = D.records(state, p.from, p.to);
    const see = [['For {when}: sales {sales}, food cost {cost}, expenses {expenses}.', { ...when(p), sales: R(r.sales), cost: r.costKnown ? R(r.costOfSales) : { t: 'not fully known' }, expenses: R(r.expenses) }]];
    if (!r.costKnown) return answer('profit', { see: [...see, ['On the sales with a known food cost, gross profit is {gross}.', { gross: R(r.knownGrossProfit) }]], missing: [MISSING_COST(r.unknownCostCount)] });
    see.push(r.estimatedProfit >= 0 ? ['Estimated profit is {profit}.', { profit: R(r.estimatedProfit) }] : ['That is an estimated loss of {loss}.', { loss: R(-r.estimatedProfit) }]);
    return answer('profit', {
      see, why: r.sales > 0 && r.estimatedProfit >= 0 ? [['You keep about {cents} cents of every rand you sell.', { cents: Math.round(r.estimatedProfit / r.sales * 100) }]] : [],
      act: r.estimatedProfit < 0 ? [['Look at your biggest expense first, and check that each selling price covers its food cost.', {}]] : r.outstandingTotal > 0 ? [['Collect the {owed} that customers still owe you, so this profit becomes cash.', { owed: R(r.outstandingTotal) }]] : []
    });
  },
  owed(state) {
    const list = D.balances(state.tx);
    if (!list.length) return answer('owed', { see: [['Nobody owes you money in your records right now.', {}]] });
    const total = D.sumMoney(list.map(x => x.balance));
    const last = name => state.tx.filter(t => D.OWING.includes(t.type) && D.customerKey(t.customer) === D.customerKey(name)).map(t => t.date).sort().pop();
    return answer('owed', {
      see: [['Customers owe you {total}: {list}.', { total: R(total), list: list.slice(0, 8).map(x => `${x.customer} ${R(x.balance)}`).join(', ') }]],
      why: [['Until it is paid, you cannot use this money to buy stock.', {}]],
      act: [['Start with {name}, who owes the most. Their last credit was on {date}.', { name: list[0].customer, date: last(list[0].customer) }]]
    });
  },
  // What customers buy most. That is not always what earns the most, so the two questions have their own answer.
  bestSeller(state) {
    const all = A.productSummary(state).filter(p => p.productId && p.units > 0).sort((a, b) => b.units - a.units || b.sales - a.sales);
    if (!all.length) return nothingYet('bestSeller');
    return answer('bestSeller', {
      see: [['{name} sells the most: {units} sold for {sales}.', { name: all[0].name, units: all[0].units, sales: R(all[0].sales) }]],
      list: all.slice(1, 4).map(p => ['{name}: {units} sold for {sales}.', { name: p.name, units: p.units, sales: R(p.sales) }]),
      why: [['This counts all the sales you recorded.', {}]],
      act: [['Make sure you never run out of what {name} needs on your busy days.', { name: all[0].name }]]
    });
  },
  bestProduct(state) {
    const all = A.productSummary(state).filter(p => p.productId);
    if (!all.length) return nothingYet('bestProduct');
    const known = all.filter(p => p.estimatedGrossProfit != null).sort((a, b) => b.estimatedGrossProfit - a.estimatedGrossProfit);
    const unknown = all.filter(p => p.estimatedGrossProfit == null);
    const missing = unknown.length ? [['For {n} product(s) the food cost is not known yet, for example {name}. Fill in how much you use and what you pay to compare them fairly.', { n: unknown.length, name: unknown[0].name }]] : [];
    if (!known.length) return answer('bestProduct', { see: [['I cannot say yet which product makes the most profit, because the food cost of your products is not known.', {}], ['{name} sells the most: {units} sold for {sales}.', { name: all[0].name, units: all[0].units, sales: R(all[0].sales) }]], missing });
    const top = known[0], perItem = [...known].sort((a, b) => b.marginPercent - a.marginPercent)[0];
    return answer('bestProduct', {
      see: [[unknown.length ? 'Of the products with a known food cost, {name} earned the most: about {profit} after food cost, from {units} sold.' : '{name} earned the most: {profit} gross profit from {units} sold.', { name: top.name, profit: R(top.estimatedGrossProfit), units: top.units }],
        ...(perItem !== top ? [['{name} keeps the biggest share of its price: {margin}%.', { name: perItem.name, margin: perItem.marginPercent }]] : [])],
      why: [['Gross profit is what is left after food cost, before expenses such as transport and gas.', {}]],
      act: [unknown.length ? ['Start with {name}: it brings in the most money, so its real profit matters most.', { name: [...unknown].sort((a, b) => b.sales - a.sales)[0].name }] : ['Make sure you never run out of {name} on your busy days.', { name: top.name }]], missing
    });
  },
  ingredientCost(state) {
    const use = new Map();
    for (const p of A.productSummary(state)) {
      const prod = p.productId && D.findProduct(state, p.productId);
      if (!prod) continue;
      const items = prod.prep === 'batch' ? Math.max(1, prod.batchSize) : 1;
      for (const r of prod.batchIngredients) {
        const s = D.findStock(state, r.stockId);
        const amount = s && D.amountIn(r, s);
        if (amount != null && s.avgCost != null && s.tracking !== 'approx') use.set(s.name, (use.get(s.name) || 0) + amount / items * p.units * s.avgCost);
      }
    }
    const top = [...use].sort((a, b) => b[1] - a[1]).slice(0, 3), up = A.priceChanges(state).filter(c => c.changePercent > 0);
    const noPrice = state.stock.filter(s => !s.archived && s.tracking !== 'approx' && s.avgCost == null);
    if (!top.length) return answer('ingredientCost', { see: [['I cannot work this out yet: it needs ingredient prices, recipes and sales.', {}]], missing: noPrice.length ? [['No price is recorded for: {list}.', { list: noPrice.slice(0, 6).map(s => s.name).join(', ') }]] : [] });
    return answer('ingredientCost', {
      see: [['For what you sold, your biggest ingredient costs are {list} (estimated from your recipes and current prices).', { list: top.map(([n, v]) => `${n} ${R(v)}`).join(', ') }],
        ...up.slice(0, 2).map(c => ['{name} went up from {from} to {to} per {unit} ({percent}%).', { name: c.name, from: R(c.from), to: R(c.to), unit: { t: D.unitWord(c.unit, 1) }, percent: c.changePercent }])],
      why: [['A small saving on an ingredient you use every day adds up the fastest.', {}]],
      act: [['Compare supplier prices for {name} before your next purchase.', { name: up.length ? up[0].name : top[0][0] }]],
      missing: noPrice.length ? [['No price is recorded for: {list}.', { list: noPrice.slice(0, 6).map(s => s.name).join(', ') }]] : []
    });
  },
  expenses(state, q, now) {
    // "What did I spend today?" names a period, so it gets the list for that period. Otherwise the last week is compared with the week before.
    if (q.period && q.period.key) {
      const p = q.period, list = A.outflows(state, p.from, p.to);
      if (!list.length) return answer('expenses', { see: [['No spending is recorded for {when}.', when(p)]], act: [['Record what you spend, even small amounts, so I can find where the money goes.', {}]] });
      return answer('expenses', { see: [['You spent {total} {when}.', { ...when(p), total: R(D.sumMoney(list.map(x => x.amount))) }]], list: list.slice(0, 8).map(x => ['{name}: {amount}', { name: x.name, amount: R(x.amount) }]) });
    }
    const a = A.outflows(state, D.addDays(now, -6), now), b = A.outflows(state, D.addDays(now, -13), D.addDays(now, -7));
    const ta = D.sumMoney(a.map(x => x.amount)), tb = D.sumMoney(b.map(x => x.amount));
    if (!a.length && !b.length) return answer('expenses', { see: [['No expenses or ingredient purchases are recorded in the last two weeks.', {}]], act: [['Record what you spend, even small amounts, so I can find where the money goes.', {}]] });
    // All ingredient shopping counts as one item, so a trip for "3 ingredients" is compared with the trip before it.
    const merge = list => { const m = new Map(); for (const x of list) { const k = x.type === 'purchase' ? '' : x.name.toLowerCase(); m.set(k, { key: k, name: k ? x.name : { t: 'ingredient purchases' }, amount: D.r2(((m.get(k) || {}).amount || 0) + x.amount) }); } return m; };
    const old = merge(b), rises = [...merge(a).values()].map(x => ({ ...x, rise: D.r2(x.amount - ((old.get(x.key) || {}).amount || 0)) })).filter(x => x.rise > 0).sort((x, y) => y.rise - x.rise);
    const up = A.priceChanges(state).filter(c => c.changePercent > 0), most = [...merge(a).values()].sort((x, y) => y.amount - x.amount)[0];
    const food = new Map(); for (const p of state.purchases) if (p.date >= D.addDays(now, -27)) for (const l of p.lines) if (l.total > 0) food.set(l.name, D.r2((food.get(l.name) || 0) + l.total));
    const dear = [...food].sort((x, y) => y[1] - x[1]).slice(0, 3);
    return answer('expenses', {
      see: [['In the last 7 days you spent {now}. In the 7 days before that you spent {before}.', { now: R(ta), before: R(tb) }], ...(most ? [['Most of it went to {name}: {amount}.', { name: most.name, amount: R(most.amount) }]] : []),
        ta > tb && rises.length ? ['The biggest increase is {name}: {rise} more.', { name: rises[0].name, rise: R(rises[0].rise) }] : ['Your spending did not go up.', {}], ...(dear.length ? [['The ingredients that cost you the most in the last 4 weeks: {list}.', { list: dear.map(([n, v]) => `${n} ${R(v)}`).join(', ') }]] : []),
        ...up.slice(0, 1).map(c => ['{name} went up from {from} to {to} per {unit} ({percent}%).', { name: c.name, from: R(c.from), to: R(c.to), unit: { t: D.unitWord(c.unit, 1) }, percent: c.changePercent }])],
      why: [['Stocking up is not a loss: those ingredients become food you can still sell. Transport, gas and similar expenses are gone once paid.', {}]],
      act: ta > tb && rises.length ? [rises[0].key ? ['Check whether {name} can be shared, planned or done less often.', { name: rises[0].name }] : ['Check whether you bought more ingredients than you need this week, or paid a higher price.', {}]] : []
    });
  },
  afford(state, q, now) {
    const fc = F.forecast(state, now), day = D.addDays(now, 1), shop = D.shopping(state, day, '', {}, F.demandFor(fc, day));
    const r = D.records(state, D.addDays(now, -6), now), want = q.amount || shop.subtotal;
    if (!(want > 0)) return answer('afford', { see: [['Your stock covers the sales I expect tomorrow, so there is nothing you must buy.', {}]], missing: shop.incomplete ? [['Some prices or quantities are not known, so check the shopping list in Stock.', {}]] : [] });
    const left = D.r2(r.netCashMovement - want);
    return answer('afford', {
      see: [[q.amount ? 'You asked about spending {want}.' : 'The shopping list for tomorrow costs about {want}.', { want: R(want) }],
        ['In the last 7 days {in} came in and {out} went out, so {net} was left.', { in: R(r.moneyReceived), out: R(r.moneyPaidOut), net: R(r.netCashMovement) }]],
      why: [left >= 0 ? ['That is enough to cover it, with about {left} over.', { left: R(left) }] : ['That is {short} less than you need.', { short: R(-left) }]],
      act: [left >= 0 ? ['Count your cash first, and keep some for transport and gas.', {}] : r.outstandingTotal > 0 ? ['Collect some of the {owed} owed to you, or buy only what tomorrow needs.', { owed: R(r.outstandingTotal) }] : ['Buy only what tomorrow needs, starting with your best seller.', {}]],
      missing: [NOT_BANK, ...(shop.incomplete && !q.amount ? [['Some prices are not known, so the real cost may be higher.', {}]] : [])]
    });
  },
  make(state, q, now) {
    const fc = F.forecast(state, now);
    if (!fc.sufficient) return notEnough('make', fc);
    const list = fc.products.filter(p => p.sufficient && (!q.product || p.productId === q.product.id));
    if (!list.length) return answer('make', { see: [['There are not enough sales of {name} to predict a number yet.', { name: q.product ? q.product.name : '' }]], act: [['Use your own judgement for now, and record every sale so I can learn the pattern.', {}]] });
    const day = fc.days[0];
    if (day.revenue == null) return answer('make', { see: [['You have no recorded sales on a {day}, so I cannot predict tomorrow.', { day: { t: D.WEEKDAYS[day.weekday] } }]], act: [['If you open, start small and record what you sell.', {}]] });
    const line = p => p.prep === 'batch'
      ? p.batches > 0 ? ['{name}: expect about {n}. You have {finished} ready, so make {batches} batch(es).', { name: p.name, n: p.tomorrow, finished: p.finished, batches: p.batches }] : ['{name}: expect about {n}. You already have {finished} ready, so no new batch is needed.', { name: p.name, n: p.tomorrow, finished: p.finished }]
      : p.low != null ? ['{name}: prepare for about {n} (usually between {low} and {high}).', { name: p.name, n: p.tomorrow, low: p.low, high: p.high }] : ['{name}: prepare for about {n}.', { name: p.name, n: p.tomorrow }];
    const short = fc.ingredients.filter(i => i.short > 0);
    return answer('make', {
      see: [['Estimate for tomorrow, {day}:', { day: { t: D.WEEKDAYS[day.weekday] } }], ...list.slice(0, 6).map(line)],
      why: [['This comes from {days} recorded trading days, {from} to {to}.', { days: fc.observedDays, from: fc.from, to: fc.to }]],
      act: short.length ? [['You are short of {list} for this. Check the shopping list in Stock.', { list: short.slice(0, 4).map(i => i.name).join(', ') }]] : [['You have enough measured ingredients for this.', {}]],
      missing: fc.missingDays ? [['{n} day(s) have no records. Mark them as closed or no sales in Insights to improve this.', { n: fc.missingDays }]] : []
    });
  },
  forecast(state, q, now) {
    const fc = F.forecast(state, now);
    if (!fc.sufficient) return notEnough('forecast', fc);
    const busy = fc.days.filter(d => d.demand === 'busy').map(d => D.WEEKDAYS[d.weekday]);
    return answer('forecast', {
      see: [fc.total.low != null ? ['Over the next 7 days I estimate about {total} in sales (likely between {low} and {high}).', { total: R(Math.round(fc.total.revenue)), low: R(Math.round(fc.total.low)), high: R(Math.round(fc.total.high)) }] : ['Over the next 7 days I estimate about {total} in sales.', { total: R(Math.round(fc.total.revenue)) }],
        fc.days[0].revenue != null ? ['Tomorrow: about {tomorrow}.', { tomorrow: R(Math.round(fc.days[0].revenue)) }] : ['You have no recorded sales on that weekday, so tomorrow is left out.', {}]],
      why: [['It is based on {days} recorded trading days. When tested on your own past, it was off by about {error} a day.', { days: fc.observedDays, error: R(Math.round(fc.method.mae)) }]],
      act: busy.length ? [['Prepare more for {days}.', { days: { list: busy } }]] : [],
      missing: [['This is an estimate from past sales, not a promise. Holidays, weather and paydays can change it.', {}]]
    });
  },
  busyDay(state, q, now) {
    const b = A.busiestDay(state, now);
    if (!b) return nothingYet('busyDay');
    const all = A.weekdayAverages(state, now).filter(w => w.days > 0), quiet = all.reduce((a, w) => (w.averageSales < a.averageSales ? w : a));
    return answer('busyDay', {
      see: [['{day} is your busiest day, with {avg} in sales on average.', { day: { t: b.day }, avg: R(b.averageSales) }], ...(quiet.day !== b.day ? [['{day} is the quietest, with {avg} on average.', { day: { t: quiet.day }, avg: R(quiet.averageSales) }]] : [])],
      act: [['Prepare more food the evening before {day}, and buy ingredients a day earlier.', { day: { t: b.day } }]],
      missing: b.days < 3 ? [['This uses only {n} recorded {day}(s), so it may still change.', { n: b.days, day: { t: b.day } }]] : []
    });
  },
  buy(state, q, now) {
    const fc = F.forecast(state, now), day = D.addDays(now, 1), shop = D.shopping(state, day, '', {}, F.demandFor(fc, day));
    const buy = shop.lines.filter(l => l.buy > 0), check = [...shop.lines.filter(l => l.note).map(l => l.name), ...shop.lookAt];
    const planned = shop.products.some(p => p.demand > 0);
    const item = l => `${l.name} ${l.buyQty} ${D.unitWord(l.buyUnit, l.buyQty)}${l.cost != null ? ` (${R(l.cost)})` : ''}`;
    return answer('buy', {
      see: [buy.length ? ['For tomorrow you need: {list}.', { list: buy.slice(0, 8).map(item).join(', ') }] : planned ? ['Your measured stock covers the sales I expect tomorrow.', {}] : ['Nothing is below the minimum you set.', {}], ...(buy.length ? [[shop.incomplete ? 'The known cost is {total}. Some prices are missing, so it may be more.' : 'The total cost is about {total}.', { total: R(shop.subtotal) }]] : [])],
      why: [planned ? ['This uses your recipes, your stock and the sales expected from your records.', {}] : ['There are not enough sales yet to plan for tomorrow, so this only looks at your minimum levels.', {}]],
      act: check.length ? [['Look at your shelf for these, because I do not know exactly how much you have or use: {list}.', { list: check.join(', ') }]] : buy.length ? [['Open the shopping list in Stock to change quantities or set a budget.', {}]] : []
    });
  },
  stockBudget(state, q, now) {
    const weeks = [1, 2, 3, 4].map(i => D.records(state, D.addDays(now, -7 * i + 1), D.addDays(now, -7 * (i - 1)))).filter(r => r.sales > 0);
    if (!weeks.length) return nothingYet('stockBudget');
    const known = weeks.filter(r => r.costKnown), fc = F.forecast(state, now);
    if (!known.length) return answer('stockBudget', { see: [['I cannot set a stock budget yet, because food costs are missing.', {}]], missing: [MISSING_COST(weeks.reduce((a, r) => a + r.unknownCostCount, 0))] });
    const sales = D.sumMoney(known.map(r => r.sales)), cost = D.sumMoney(known.map(r => r.costOfSales)), share = cost / sales;
    const next = fc.sufficient ? fc.total.revenue : D.r2(sales / known.length);
    return answer('stockBudget', {
      see: [['Food cost has been about {share}% of your sales in recent weeks.', { share: Math.round(share * 100) }],
        [fc.sufficient ? 'I estimate about {next} in sales over the next 7 days, so plan around {budget} for ingredients.' : 'With sales like recent weeks ({next} a week), plan around {budget} for ingredients.', { next: R(Math.round(next)), budget: R(Math.round(next * share)) }]],
      why: [['Spending much more than this ties up cash in food that may go to waste.', {}]],
      act: [['Take off what you already have in stock, and set the rest as the budget in the shopping list.', {}]], missing: [['This is an estimate, not a guaranteed figure.', {}]]
    });
  },
  price(state, q) {
    const list = state.products.filter(p => !p.archived), p = q.product || (list.length === 1 ? list[0] : null);
    if (!p) {
      const low = list.map(x => ({ x, c: D.costing(state, x) })).filter(e => e.c.marginPercent != null && e.c.marginPercent < e.c.targetMargin).sort((a, b) => a.c.marginPercent - b.c.marginPercent);
      return answer('price', low.length ? {
        see: low.slice(0, 4).map(e => ['{name}: price {price}, food cost {cost}, margin {margin}%. Your target of {target}% needs about {suggested}.', { name: e.x.name, price: R(e.x.price), cost: R(e.c.total), margin: e.c.marginPercent, target: e.c.targetMargin, suggested: R(e.c.suggestedPrice) }]),
        act: [['Try a small increase on one product first, and watch whether you still sell as many.', {}]]
      } : { see: [['Which product do you mean? Ask for example “Should I change the price of my scones?”', {}]] });
    }
    const c = D.costing(state, p);
    if (c.total == null) return answer('price', { see: [['I cannot judge the price of {name} yet, because some ingredient costs are not known.', { name: p.name }]], missing: [['Missing costs for: {list}.', { list: c.missing.join(', ') }]] });
    const ok = c.marginPercent >= c.targetMargin;
    return answer('price', {
      see: [['{name} sells for {price} and costs about {cost} to make, so you keep {profit} ({margin}%).', { name: p.name, price: R(p.price), cost: R(c.total), profit: R(c.profit), margin: c.marginPercent }]],
      why: [ok ? ['That is at or above your target margin of {target}%.', { target: c.targetMargin }] : ['That is below your target margin of {target}%. A price of about {suggested} would reach it.', { target: c.targetMargin, suggested: R(c.suggestedPrice) }]],
      act: [ok ? ['You do not need to change it for cost reasons. Check again when ingredient prices go up.', {}] : ['Check what others nearby charge before you change it, and change it in small steps.', {}]]
    });
  },
  margin(state, q, now) {
    if (!hasSales(state)) return nothingYet('margin');
    const r = D.records(state, D.addDays(now, -27), now), price = TOPICS.price(state, {}), up = A.priceChanges(state).filter(c => c.changePercent > 0), top = r.expenseBreakdown[0];
    const low = price.see.length && price.act.length;
    return answer('margin', {
      see: [r.costKnown && r.sales > 0 ? ['In the last 4 weeks your gross margin was {margin}%: {gross} from {sales} in sales.', { margin: Math.round(r.grossProfit / r.sales * 100), gross: R(r.grossProfit), sales: R(r.sales) }] : ['Your sales in the last 4 weeks are {sales}, but some food costs are not known.', { sales: R(r.sales) }], ...(low ? price.see.slice(0, 2) : []),
        ...up.slice(0, 1).map(c => ['{name} went up from {from} to {to} per {unit} ({percent}%).', { name: c.name, from: R(c.from), to: R(c.to), unit: { t: D.unitWord(c.unit, 1) }, percent: c.changePercent }])],
      why: [['Margin grows in three ways: a better price, a cheaper recipe, or less waste.', {}]],
      act: [low ? price.act[0] : ['Your products reach your target margin, so look at costs: compare suppliers and avoid leftovers.', {}], ...(top ? [['Your biggest expense is {name} ({amount} in 4 weeks). See if it can be lower.', { name: top.name, amount: R(top.amount) }]] : [])],
      missing: r.costKnown ? [] : [MISSING_COST(r.unknownCostCount)]
    });
  },
  reserve(state, q, now) {
    const first = A.firstDate(state), days = first ? Math.min(28, D.daysBetween(first, now) + 1) : 0;
    if (days < 7) return answer('reserve', { see: [['There is less than a week of records, so I cannot suggest an amount yet.', {}]], act: [['Record every expense for a week, then ask again.', {}]] });
    const r = D.records(state, D.addDays(now, -(days - 1)), now), week = v => Math.round(v / days * 7);
    return answer('reserve', {
      see: [['Over the last {days} days you spent about {expenses} a week on expenses and {purchases} a week on ingredients.', { days, expenses: R(week(r.expenses)), purchases: R(week(r.purchases)) }]],
      why: [['If you set this aside first, a slow week does not stop you from opening.', {}]],
      act: [['Keep about {total} aside each week before taking money for yourself. That is about {daily} a day.', { total: R(week(r.moneyPaidOut)), daily: R(Math.ceil(r.moneyPaidOut / days)) }]],
      missing: [['Costs you pay once a month or have not recorded are not included.', {}]]
    });
  },
  compare(state, q, now) {
    if (!hasSales(state)) return nothingYet('compare');
    const monthly = q.period && /month/i.test(q.period.key || ''), c = A.comparisons(state, now)[monthly ? 'month' : 'week'], a = c.now, b = c.before;
    if (!(b.sales > 0)) return answer('compare', { see: [['Sales so far are {now}. There is nothing recorded for the same days before, so I cannot compare.', { now: R(a.sales) }]] });
    const t = trend(a.sales, b.sales);
    return answer('compare', {
      see: [[monthly ? 'This month so far: {now} in sales. The same days last month: {before} ({change}%).' : 'This week so far: {now} in sales. The same days last week: {before} ({change}%).', { now: R(a.sales), before: R(b.sales), change: (t > 0 ? '+' : '') + t }],
        ...(a.estimatedProfit != null && b.estimatedProfit != null ? [['Estimated profit: {now} now, {before} before.', { now: R(a.estimatedProfit), before: R(b.estimatedProfit) }]] : [])],
      why: [['I compare the same number of days, so a week that is not finished does not look worse than it is.', {}]],
      act: [t < 0 ? ['Think about what changed: days you were closed, items that ran out, or the weather.', {}] : ['Keep doing what works, and make sure you have stock for your busy days.', {}]]
    });
  },
  soldItems(state, q, now) {
    const p = period(q, 'today', now), only = new Set((q.products || []).map(x => x.id)), names = (q.products || []).slice(0, 3).map(x => x.name).join(', ');
    const all = A.productSummary(state, p.from, p.to), list = only.size ? all.filter(x => only.has(x.productId)) : all;
    if (!list.length) {
      const last = state.tx.filter(t => D.SALES.includes(t.type) && (!only.size || only.has(t.productId))).map(t => t.date).sort().pop();
      return answer('soldItems', { see: [only.size ? ['No sales of {name} are recorded for {when}.', { ...when(p), name: names }] : ['No sales are recorded for {when}.', when(p)], ...(last ? [['The last recorded sale was on {date}.', { date: last }]] : [])], act: last ? [] : [['If you did sell, record it now so your figures are right.', {}]] });
    }
    const top = [...list].sort((a, b) => b.units - a.units)[0];
    return answer('soldItems', {
      see: [['You sold {units} item(s) for {sales} {when}.', { ...when(p), units: D.r2(list.reduce((n, x) => n + x.units, 0)), sales: R(D.sumMoney(list.map(x => x.sales))) }]],
      list: list.slice(0, 12).map(x => ['{units} × {name}: {sales}', { units: x.units, name: x.name, sales: R(x.sales) }]),
      why: list.length > 1 ? [['{name} sold the most.', { name: top.name }]] : []
    });
  },
  creditSales(state, q, now) {
    const p = period(q, 'week', now), list = state.tx.filter(t => t.type === 'credit' && (!p.from || t.date >= p.from) && (!p.to || t.date <= p.to));
    if (!list.length) return answer('creditSales', { see: [['Nobody bought on credit {when}, according to your records.', when(p)]] });
    return answer('creditSales', { see: [['Credit sales {when}: {total}.', { ...when(p), total: R(D.sumMoney(list.map(t => t.amount))) }]], list: list.slice(-10).reverse().map(t => ['{name}: {item}, {amount} on {date}', { name: t.customer, item: (t.qty ? t.qty + ' × ' : '') + t.name, amount: R(t.amount), date: t.date }]) });
  },
  grow(state, q, now) { return growth(state, now, 0, 'grow'); },
  growMore(state, q, now) { return growth(state, now, q.last === 'growMore' ? 6 : 3, 'growMore'); },
  customers(state, q, now) {
    if (!hasSales(state)) return nothingYet('customers');
    const best = sold28(state, now).find(x => x.productId), busy = A.busiestDay(state, now), quiet = quietest(state, now);
    return answer('customers', {
      see: [['Your records show what you sell, but not who walks past or why people stay away. This is what they can tell you.', {}]], numbered: true,
      list: [...(best ? [['Put {name} first on your board and in WhatsApp messages. It is what people buy most: {units} in the last 4 weeks.', { name: best.name, units: best.units }]] : []),
        ...(busy ? [['Never run out on {day}, your busiest day. A customer who finds nothing may not come back.', { day: { t: busy.day } }]] : []),
        ...(quiet ? [['Try a small special on {day}, your quietest day, and tell your regular customers the day before.', { day: { t: quiet.day } }]] : []),
        ['Ask five customers this week what they would like to buy from you.', {}]],
      act: [['Change one thing at a time for two weeks, then ask me to compare.', {}]]
    });
  },
  quietDay(state, q, now) {
    const quiet = quietest(state, now), busy = A.busiestDay(state, now);
    if (!quiet) return answer('quietDay', { see: [['I cannot see a clear quiet day yet. I need sales on more different days.', {}]], act: [['Record your sales for a few days, then ask me again.', {}]] });
    const offer = offerFor(state);
    return answer('quietDay', {
      see: [['{day} is your quietest day: {avg} on average, against {best} on {busy}.', { day: { t: quiet.day }, avg: R(quiet.averageSales), best: R(busy.averageSales), busy: { t: busy.day } }]], numbered: true,
      list: [['Prepare less on {day}, so that food is not left over.', { day: { t: quiet.day } }],
        ...(offer ? [['Try a special with {name}. It sells for {price} and costs about {cost} to make, so there is room for a small discount.', { name: offer.p.name, price: R(offer.p.price), cost: R(offer.c.total) }]] : []),
        ['Use the quiet hours for shopping, or to ask customers to pay what they owe.', {}]],
      why: [['Never sell below the food cost: then every sale costs you money.', {}]]
    });
  },
  worstProduct(state, q, now) {
    if (!hasSales(state)) return nothingYet('worstProduct');
    const list = sold28(state, now).filter(x => x.productId), none = unsold(state, list), low = [...list].sort((a, b) => a.sales - b.sales)[0];
    return answer('worstProduct', {
      see: [...(list.length > 1 ? [['In the last 4 weeks {name} sold the least of what you sold: {units} for {sales}.', { name: low.name, units: low.units, sales: R(low.sales) }]] : []),
        none.length ? ['{n} product(s) did not sell at all in that time: {list}.', { n: none.length, list: none.slice(0, 6).map(p => p.name).join('; ') + (none.length > 6 ? '…' : '') }] : ['Every product on your list sold at least once.', {}]],
      why: [['A long menu ties up money in ingredients that wait to be used.', {}]],
      act: [['Before you drop something, check that it was really available, and that customers do not buy it together with other food.', {}]]
    });
  },
  newProduct(state, q, now) {
    const best = sold28(state, now).find(x => x.productId);
    return answer('newProduct', {
      see: [['Your records cannot show if something new will sell, so test it small.', {}]], numbered: true,
      list: [['Work out the food cost of one item first. Add it in Stock → Products, and IBA shows the profit for your price.', {}],
        ...(best ? [['Offer it together with {name}, which people already buy most.', { name: best.name }]] : []),
        ['Buy ingredients for two or three days only.', {}], ['After two weeks, ask me “What is my worst seller?” and decide.', {}]]
    });
  },
  waste(state, q, now) {
    const ready = state.products.filter(p => !p.archived && p.prep === 'batch' && D.num(p.finished) > 0), quiet = quietest(state, now), fc = F.forecast(state, now);
    return answer('waste', {
      see: [['IBA does not record food that is thrown away, so I cannot say how much you lose.', {}], ...(ready.length ? [['You have this ready to sell now: {list}.', { list: ready.slice(0, 6).map(p => `${D.num(p.finished)} × ${p.name}`).join(', ') }]] : [])], numbered: true,
      list: [fc.sufficient ? ['Ask me each evening what to make tomorrow, and prepare that number.', {}] : ['Write down each day what was left over, and make that much less next time.', {}],
        ...(quiet ? [['Make less on {day}: it is your quietest day.', { day: { t: quiet.day } }]] : []),
        ...(ready.length ? [['Sell what is ready before you start a new batch.', {}]] : []),
        ['Do a stock check in Stock once a week. If much less is left than expected, find out why.', {}]]
    });
  },
  cash(state, q, now) {
    const a = D.records(state), w = D.records(state, D.addDays(now, -6), now);
    return answer('cash', {
      see: [['I cannot see your cash box or your bank account.', {}], ['In all your records, {in} came in and {out} went out: a difference of {net}.', { in: R(a.moneyReceived), out: R(a.moneyPaidOut), net: R(a.netCashMovement) }], ['In the last 7 days the difference was {net}.', { net: R(w.netCashMovement) }]],
      why: [['Money you took for yourself, or had before you started with IBA, is not in this figure.', {}]],
      act: [['Count your cash and compare. If there is less, look for expenses that were not recorded.', {}]]
    });
  },
  stockLevel(state, q) {
    const p = (q.products || []).find(x => x.prep === 'batch');
    if (!q.ingredient && p) return answer('stockLevel', { see: [['You have {n} of {name} ready to sell.', { n: D.num(p.finished), name: p.name }]] });
    const all = A.stockAttention(state), pick = q.ingredient ? all.filter(s => s.name === q.ingredient.name) : all;
    if (!pick.length) return answer('stockLevel', { see: [['There are no ingredients in your stock list yet.', {}]], act: [['Add them in Stock, with what you paid.', {}]] });
    const item = s => ['{name}: {amount} ({status})', { name: s.name, amount: s.onHand != null ? `${s.onHand} ${D.unitWord(s.unit, s.onHand)}` : { t: LEVEL[s.level] || 'Not sure' }, status: { t: s.status } }];
    const low = pick.filter(s => ['running low', 'out of stock'].includes(s.status)), list = [...low, ...pick.filter(s => !low.includes(s))];
    return answer('stockLevel', { see: [q.ingredient ? ['This is what your records show:', {}] : ['You have {n} ingredient(s) in your stock list.', { n: all.length }]], list: list.slice(0, 10).map(item), act: list.length > 10 ? [['Open Stock to see the rest.', {}]] : [] });
  },
  whySales(state, q, now) {
    if (!hasSales(state)) return nothingYet('whySales');
    const span = (first, last) => {
      const from = D.addDays(now, -first), to = D.addDays(now, -last);
      return { sales: D.records(state, from, to).sales, items: A.productSummary(state, from, to), days: new Set(state.tx.filter(t => D.SALES.includes(t.type) && t.date >= from && t.date <= to).map(t => t.date)).size };
    };
    const a = span(7, 1), b = span(14, 8), change = trend(a.sales, b.sales), sold = new Map(a.items.map(x => [x.name, x.sales]));
    if (change == null) return answer('whySales', { see: [['In the 7 days before today you sold {now}. There is nothing recorded for the week before, so I cannot compare.', { now: R(a.sales) }]] });
    const drops = b.items.map(x => ({ name: x.name, less: D.r2(x.sales - (sold.get(x.name) || 0)) })).filter(x => x.less > 0).sort((x, y) => y.less - x.less);
    return answer('whySales', {
      see: [['In the 7 days before today you sold {now}. The week before that it was {before} ({change}%).', { now: R(a.sales), before: R(b.sales), change: (change > 0 ? '+' : '') + change }], ...(change >= 0 ? [['So your sales did not go down.', {}]] : [])],
      list: change >= 0 ? [] : [...(a.days < b.days ? [['You have sales on {now} day(s), against {before} the week before.', { now: a.days, before: b.days }]] : []), ...drops.slice(0, 3).map(x => ['{name} sold {less} less.', { name: x.name, less: R(x.less) }])],
      why: [['Your records show what changed, but not why. Weather, paydays, prices and other sellers are not in them.', {}]],
      act: change < 0 ? [['Check if these items ran out, and if you were closed on a day when you normally sell.', {}]] : [['Ask me “What can I do to grow my business?” for ideas.', {}]]
    });
  },
  overview(state, q, now) {
    if (!hasSales(state)) return nothingYet('overview');
    const { r, t } = fourWeeks(state, now);
    return answer('overview', {
      see: [r.estimatedProfit == null ? ['In the last 4 weeks you sold {sales}. Your profit is not fully known.', { sales: R(r.sales) }] : r.estimatedProfit > 0 ? ['In the last 4 weeks your business made an estimated profit of {profit} from {sales} in sales.', { profit: R(r.estimatedProfit), sales: R(r.sales) }] : ['In the last 4 weeks your business made no profit: {profit} from {sales} in sales.', { profit: R(r.estimatedProfit), sales: R(r.sales) }]],
      list: [...(t == null ? [] : t >= 0 ? [['Sales are {change}% higher than in the 4 weeks before.', { change: t }]] : [['Sales are {change}% lower than in the 4 weeks before.', { change: -t }]]),
        r.netCashMovement >= 0 ? ['More money came in than went out: {net}.', { net: R(r.netCashMovement) }] : ['More money went out than came in: {net}.', { net: R(-r.netCashMovement) }],
        r.outstandingTotal > 0 ? ['Customers still owe you {owed}.', { owed: R(r.outstandingTotal) }] : ['Nobody owes you money.', {}]],
      act: [['Ask me “What can I do to grow my business?” for ideas.', {}]], missing: r.costKnown ? [] : [MISSING_COST(r.unknownCostCount)]
    });
  },
  greeting() { return answer('greeting', { see: [['Hello! What would you like to record or know?', {}]] }); },
  thanks() { return answer('thanks', { see: [['You are welcome. Good luck with your sales!', {}]] }); },
  help() {
    return answer('help', { see: [['I can do two things.', {}]], numbered: true,
      list: [['Record what happened. Say for example “sold 2 kota for R60 cash” or “spent R50 on transport”.', {}], ['Answer questions from your records. Try “What did I sell today?”, “How is my business doing?”, “Who owes me money?” or “What can I do to grow my business?”', {}]] });
  },
  regulated() {
    return answer('regulated', {
      see: [['That is a decision I cannot make for you. I am a business helper, not a registered financial adviser, accountant or lawyer.', {}]],
      why: [['Loans, tax, investments and contracts have rules and risks that your records do not show.', {}]],
      act: [['Download your statement from Money → Financial records and take it to a qualified person, for example a registered accountant, SARS or your bank.', {}]]
    });
  },
  unknown() {
    return answer('unknown', { see: [['I do not understand that question. I can tell you about sales, profit, money owed to you, expenses, prices, stock, what to make tomorrow and how to grow.', {}]], act: [['Or tell me what happened, for example “sold 2 kota for R60 cash”.', {}]] });
  }
};
const LEVEL = { full: 'Full', mostly: 'Mostly full', half: 'Half', low: 'Low', almost: 'Almost empty', empty: 'Empty', unknown: 'Not sure' };
const sold28 = (state, now) => A.productSummary(state, D.addDays(now, -27), now).sort((a, b) => b.units - a.units);
const unsold = (state, sold) => { const ids = new Set(sold.map(x => x.productId)); return state.products.filter(p => !p.archived && !ids.has(p.id)); };
// The last 4 weeks, and the change against the 4 weeks before. No comparison when the records do not cover both.
function fourWeeks(state, now) {
  const r = D.records(state, D.addDays(now, -27), now), b = D.records(state, D.addDays(now, -55), D.addDays(now, -28)), first = A.firstDate(state);
  return { r, b, t: first && first <= D.addDays(now, -55) ? trend(r.sales, b.sales) : null };
}
// The quietest weekday, when there are at least two to compare and the difference is clear.
function quietest(state, now) {
  const all = A.weekdayAverages(state, now).filter(w => w.days >= 2);
  if (all.length < 2) return null;
  const low = all.reduce((a, w) => (w.averageSales < a.averageSales ? w : a)), best = Math.max(...all.map(w => w.averageSales));
  return low.averageSales < best * 0.8 ? low : null;
}
// A product that people buy and that keeps at least half of its price after food cost, so it can carry a small discount.
function offerFor(state) {
  const sold = new Set(state.tx.map(t => t.productId));
  return state.products.filter(p => !p.archived && sold.has(p.id)).map(p => ({ p, c: D.costing(state, p) })).filter(e => e.c.marginPercent >= 50).sort((a, b) => b.c.marginPercent - a.c.marginPercent)[0] || null;
}
// Ideas for growth. Each one comes from a figure in the records. The most useful for this business comes first.
function growthIdeas(state, now) {
  const { r } = fourWeeks(state, now), sold = sold28(state, now).filter(x => x.productId), ids = new Set(sold.map(x => x.productId)), out = [];
  const add = (score, say) => out.push({ score, say });
  const earn = sold.filter(x => x.estimatedGrossProfit > 0).sort((a, b) => b.estimatedGrossProfit - a.estimatedGrossProfit), total = D.sumMoney(earn.map(x => x.estimatedGrossProfit));
  if (r.estimatedProfit != null && r.estimatedProfit < 0) add(100, ['Stop the loss first: your expenses and food cost are {loss} more than your sales.', { loss: R(-r.estimatedProfit) }]);
  if (r.outstandingTotal > 0) add(r.outstandingTotal > r.sales * 0.1 ? 95 : 45, ['Collect the {owed} that customers owe you. You already earned it.', { owed: R(r.outstandingTotal) }]);
  if (earn[0]) add(90, ['Push {name}. It brings in {share}% of your gross profit, so make sure it never runs out, and offer it first.', { name: earn[0].name, share: Math.round(earn[0].estimatedGrossProfit / total * 100) }]);
  const cheap = state.products.filter(p => !p.archived && ids.has(p.id)).map(p => ({ p, c: D.costing(state, p) })).filter(e => e.c.marginPercent != null && e.c.marginPercent < e.c.targetMargin).sort((a, b) => a.c.marginPercent - b.c.marginPercent)[0];
  if (cheap) add(88, ['Look at the price of {name}. You keep only {margin}% of it. A price of about {price} would reach your target.', { name: cheap.p.name, margin: cheap.c.marginPercent, price: R(cheap.c.suggestedPrice) }]);
  const quiet = quietest(state, now), busy = A.busiestDay(state, now), offer = offerFor(state);
  if (quiet) {
    const day = { day: { t: quiet.day }, avg: R(quiet.averageSales), best: R(busy.averageSales), busy: { t: busy.day } };
    add(85, offer ? ['Lift your quietest day. On {day} you sell {avg} on average, against {best} on {busy}. Try a special with {name}, which keeps {margin}% of its price.', { ...day, name: offer.p.name, margin: offer.c.marginPercent }]
      : ['Lift your quietest day. On {day} you sell {avg} on average, against {best} on {busy}.', day]);
  }
  const top = r.expenseBreakdown[0];
  if (top) add(top.amount > r.sales * 0.1 ? 80 : 40, ['Bring down {name}. It cost {amount} in the last 4 weeks.', { name: top.name, amount: R(top.amount) }]);
  if (earn.length > 1) add(70, ['Sell {b} together with {a}. A customer who buys both brings you more than a customer who buys one.', { a: earn[0].name, b: earn[1].name }]);
  const up = A.priceChanges(state).find(c => c.changePercent >= 5);
  if (up) add(65, ['Compare suppliers for {name}. Its price went up {percent}%.', { name: up.name, percent: up.changePercent }]);
  const none = unsold(state, sold);
  if (none.length && sold.length) add(60, ['Shorten your menu. {n} product(s) did not sell in the last 4 weeks, for example {list}.', { n: none.length, list: none.slice(0, 3).map(p => p.name).join('; ') }]);
  if (r.unknownCostCount) add(50, ['Add the missing ingredient prices. For {n} sale(s) you cannot see if you made a profit.', { n: r.unknownCostCount }]);
  return out.sort((a, b) => b.score - a.score).map(x => x.say);
}
function growth(state, now, skip, topic) {
  if (!hasSales(state)) return nothingYet(topic);
  const { r, b, t } = fourWeeks(state, now), all = growthIdeas(state, now), list = all.slice(skip, skip + 3);
  if (!list.length) return answer(topic, { see: [['I have no other ideas from your records right now.', {}]], act: [['Try one of the earlier ideas for two weeks, then ask me again.', {}]] });
  return answer(topic, {
    see: [skip ? ['Here are more ideas from your records.', {}] : t == null ? ['In the last 4 weeks you sold {sales}. This is where I see room to grow.', { sales: R(r.sales) }] : ['In the last 4 weeks you sold {sales}, against {before} in the 4 weeks before. This is where I see room to grow.', { sales: R(r.sales), before: R(b.sales) }]],
    numbered: true, list,
    act: [['Change one thing at a time for two weeks, then ask me to compare.', {}], ...(all.length > skip + 3 ? [['Ask “What else?” for more ideas.', {}]] : [])]
  });
}
function notEnough(topic, fc) {
  return answer(topic, {
    see: [['I need {needed} recorded trading days to predict sales. You have {have} so far.', { needed: fc.neededDays, have: fc.observedDays }]],
    why: [['With less history, a prediction would just be a guess.', {}]],
    act: [['Record your sales every day. If you were closed or sold nothing, mark that day in Insights.', {}]]
  });
}

function reply(question, state, now = D.today()) {
  const fn = TOPICS[question.topic] || TOPICS.unknown;
  return fn(state, { ...question }, now);
}
// Turns an answer into text in one language.
function render(a, lang) {
  const line = s => s.map(([en, v]) => I.t(lang, en, v)).join(' ');
  const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
  const out = [a.topic === 'make' ? a.see.map(([en, v]) => I.t(lang, en, v)).join('\n') : line(a.see)];
  if (a.list.length) out.push(a.list.map(([en, v], i) => `${a.numbered ? `${i + 1}.` : '•'} ${cap(I.t(lang, en, v))}`).join('\n'));
  if (a.why.length) out.push(line(a.why));
  if (a.act.length) out.push(`${I.t(lang, 'What you can do:')} ${line(a.act)}`);
  if (a.missing.length) out.push(`${I.t(lang, 'Keep in mind:')} ${line(a.missing)}`);
  return out.map(cap).join('\n\n');
}

return { reply, render, TOPICS: Object.keys(TOPICS) };
});
