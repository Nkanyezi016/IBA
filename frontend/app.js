'use strict';
/* IBA: Intelligent Business Assistant. Frontend. Talks only to the IBA server; every change is one API call. */
const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WD_ST = ['Mosupología', 'Labobeli', 'Laboraro', 'Labone', 'Labohlano', 'Mantsiboea', 'Sontaha'];
const PAGES = ['home', 'money', 'assistant', 'stock', 'insights'];
const SALES = ['sale', 'credit'];
const METHODS = ['Cash', 'Card', 'EFT', 'Credit'];
const PAY = ['Cash', 'Card', 'EFT'];
const ENTRY_TYPES = ['sale', 'credit', 'repayment', 'expense'];
const LEVELS = ['full', 'mostly', 'half', 'low', 'almost', 'empty', 'unknown'];
const LEVEL_WORDS = { full: 'Full', mostly: 'Mostly', half: 'Half', low: 'Low', almost: 'Almost empty', empty: 'Empty', unknown: 'Not sure' };
const LEVEL_WORDS_ST = { full: 'E tletse', mostly: 'E tletse hoo e ka bang', half: 'Halofo', low: 'E fokola', almost: 'E hoholo ho felə', empty: 'E felile', unknown: 'Ha ke tsebe' };
const LOW_LEVELS = ['low', 'almost', 'empty'];

/* ---------- Sesotho (draft: needs review by a native speaker before wider use) ---------- */
const STR = {
  en: {
    home: 'Home', money: 'Money', assistant: 'Assistant', stock: 'Stock', insights: 'Insights', records: 'Financial records',
    ingredients: 'Ingredients', products: 'Products & costing', shopping: 'Shopping list', history: 'History',
    save: 'Save', cancel: 'Cancel', edit: 'Edit', remove: 'Delete', confirm: 'Confirm', close: 'Close',
    recordSale: 'Record sale', recordPurchase: 'Record purchase', stockCheck: 'Stock check', addIngredient: '+ Add ingredient',
    addProduct: '+ Add product', makeBatch: 'Record batch', inStock: 'In stock', running: 'Running low', unknownCost: 'Cost not known',
    budget: 'Budget (R)', total: 'Total', profit: 'Estimated profit', sales: 'Sales', expenses: 'Expenses',
    language: 'Language', english: 'English', sesotho: 'Sesotho', notKnown: 'Not known', draft: 'Sesotho translation is a draft for review.'
  },
  st: {
    home: 'Lehae', money: 'Chelete', assistant: 'Mothusi', stock: 'Polokelo', insights: 'Tlhahlobo', records: 'Lirekoto tsa semmuso',
    ingredients: 'Lisebelisoa', products: 'Lihlahisoa le litheko', shopping: 'Lenane la ho reka', history: 'Nalane',
    save: 'Boloka', cancel: 'Hlakola', edit: 'Fetola', remove: 'Tlosa', confirm: 'Netefatsa', close: 'Koala',
    recordSale: 'Ngola thekiso', recordPurchase: 'Ngola ho reka', stockCheck: 'Hlahloba stock', addIngredient: '+ Eketsa seletsa',
    addProduct: '+ Eketsa sehlahisoa', makeBatch: 'Ngola batch', inStock: 'E lekane', running: 'E fokola', unknownCost: 'Theko ha e tsejoe',
    budget: 'Tekanyetso (R)', total: 'Kakaretso', profit: 'Phaello e lekantsoeng', sales: 'Thekiso', expenses: 'Litšenyehelo',
    language: 'Puo', english: 'English', sesotho: 'Sesotho', notKnown: 'Ha e tsejoe', draft: 'Sesotho ke tlhahiso e ntseng e hlahlojoa.'
  }
};
let lang = (() => { try { return localStorage.getItem('iba.lang') === 'st' ? 'st' : 'en'; } catch { return 'en'; } })();
const t = k => (STR[lang] && STR[lang][k]) || STR.en[k] || k;

/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => (v === '' || v == null || !Number.isFinite(Number(v))) ? 0 : Number(v);
const isNum = v => v !== '' && v != null && Number.isFinite(Number(v));
const r2 = n => Math.round(n * 100) / 100;
const fmt = new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR' });
const money = n => (n == null ? t('notKnown') : fmt.format(num(n)));
const shortR = n => 'R' + Math.round(num(n)).toLocaleString('en-ZA');
const iso = d => d.toLocaleDateString('en-CA');
const today = () => iso(new Date());
const dayOf = s => new Date(s + 'T00:00');
const addDays = (s, n) => { const d = dayOf(s); d.setDate(d.getDate() + n); return iso(d); };
const wdIndex = s => (dayOf(s).getDay() + 6) % 7; // Monday = 0
const weekStart = s => addDays(s, -wdIndex(s));
const monthStart = s => s.slice(0, 8) + '01';
const pctChange = (a, b) => b > 0 ? Math.round((a - b) / b * 100) : null;
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2));
const dayName = i => lang === 'st' ? WD_ST[i] : WD[i];

/* ---------- server ---------- */
let state = null;
async function call(method, path, body) {
  const res = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'Something went wrong. Please try again.'); e.status = res.status; e.data = data; throw e; }
  return data;
}
// One user action = one request. The server applies it all or nothing and returns the new state.
async function act(method, path, body = {}) {
  const data = await call(method, path, { ...body, requestId: newId() });
  if (data.state) state = data.state;
  // Anything derived from stock or money must be fetched again after a change.
  ui.history = null; ui.shopData = null; ui.shopFailed = false;
  return data.result;
}
async function read(path) { return call('GET', path); }

/* ---------- UI state ---------- */
const ui = {
  filter: 'all', search: '', txf: null, quick: null, chat: [], pending: null, recording: false, recorder: null, stream: null, audio: null,
  rfrom: '', rto: '', rdata: null, rerr: '', scrollTo: null, msg: {},
  stockTab: 'ingredients', stockForm: null, purchase: null, check: null, prodForm: null, batchErr: '', batchOpen: null,
  sfilter: 'all', ssearch: '', hfilter: 'all',
  shop: { when: 'tomorrow', day: '', budget: '', targets: {} }, shopData: null, shopLoading: false, shopFailed: false,
  history: null, historyLoading: false, busy: false,
  chatLang: 'auto', draft: '', transcript: '', ai: null, transcriptLang: 'auto'
};

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg; el.style.display = 'block';
  clearTimeout(window.tt);
  window.tt = setTimeout(() => { el.style.display = 'none'; }, 3000);
}
function setMsg(key, text, ok = false) { ui.msg[key] = { text, ok }; }

/* ---------- ingredient and product helpers ---------- */
const stockById = id => (state.stock || []).find(s => s.id === id);
const stockName = id => stockById(id)?.name || 'Removed ingredient';
const isApprox = s => s.tracking === 'approx';
const isPackage = s => s.tracking === 'package';
// Amount in the ingredient's own unit: g→kg and ml→l are the only conversions, mirroring the server.
function factor(from, to) {
  if (from === to) return 1;
  const U = { g: ['m', 1], kg: ['m', 1000], ml: ['v', 1], l: ['v', 1000] };
  const a = U[from], b = U[to];
  if (!a || !b || a[0] !== b[0]) return null;
  return a[1] / b[1];
}
function recipeQty(s, row) { const f = factor(row.unit || s.unit, s.unit); return f == null ? null : num(row.qty) * f; }
// Ingredient cost per finished item (per batch divided by items). Null when anything is unknown; never zero.
function ingredientCostPerItem(p) {
  let total = 0;
  for (const r of p.batchIngredients || []) {
    const s = stockById(r.stockId);
    if (!s || isApprox(s) || s.avgCost == null) return null;
    const q = recipeQty(s, r);
    if (q == null) return null;
    total += q * s.avgCost;
  }
  return r2(total / Math.max(1, p.prep === 'batch' ? num(p.batchSize) : 1));
}
const extras = p => num(p.packagingCost) + num(p.extraCost);
function itemCost(p) { const c = ingredientCostPerItem(p); return c == null ? null : r2(c + extras(p)); }
function stockLow(s) {
  if (isApprox(s)) return LOW_LEVELS.includes(s.level);
  return s.minQty != null && num(s.onHand) <= num(s.minQty);
}
function stockText(s) {
  if (isApprox(s)) return LEVEL_WORDS[s.level] || 'Not sure';
  if (isPackage(s)) {
    const packs = Math.floor(num(s.onHand) / s.packSize), rest = r2(num(s.onHand) - packs * s.packSize);
    return `${packs} ${esc(s.packLabel || 'pack')}${packs === 1 ? '' : 's'}${rest ? ` + ${rest} ${esc(s.unit)}` : ''} (${r2(num(s.onHand))} ${esc(s.unit)})`;
  }
  return `${r2(num(s.onHand))} ${esc(s.unit)}`;
}

/* ---------- money rules ---------- */
function totals(list) {
  const sum = types => list.filter(x => types.includes(x.type)).reduce((a, x) => a + num(x.amount), 0);
  const salesRows = list.filter(x => SALES.includes(x.type));
  const sales = sum(SALES);
  const missing = salesRows.some(x => x.cost == null);
  const cost = salesRows.reduce((a, x) => a + num(x.cost), 0);
  const paid = sum(['sale', 'repayment']);
  const debt = sum(['credit']) - sum(['repayment']);
  const expenses = sum(['expense']), purchases = sum(['purchase']);
  return {
    sales, cost: missing ? null : cost, paid, debt, expenses, purchases, missing,
    gross: missing ? null : sales - cost,
    profit: missing ? null : sales - cost - expenses,
    cash: paid - expenses - purchases
  };
}

/* ---------- analysis helpers ---------- */
function weekdayTotals() {
  const v = Array(7).fill(0);
  for (const x of state.tx) if (SALES.includes(x.type) && x.date) v[wdIndex(x.date)] += num(x.amount);
  return v;
}
function busiestDay() {
  const v = weekdayTotals(), max = Math.max(...v);
  return max > 0 ? v.indexOf(max) : null;
}
function productStats() {
  const m = {};
  for (const x of state.tx) if (SALES.includes(x.type)) {
    const k = x.name || 'Other';
    m[k] = m[k] || { name: k, units: 0, revenue: 0, cost: 0, unknown: false };
    m[k].units += num(x.qty) || 1;
    m[k].revenue += num(x.amount);
    if (x.cost == null) m[k].unknown = true; else m[k].cost += num(x.cost);
  }
  return Object.values(m).map(p => ({ ...p, profit: p.unknown ? null : r2(p.revenue - p.cost) })).sort((a, b) => (b.profit ?? -Infinity) - (a.profit ?? -Infinity));
}
function outflows() {
  const m = {};
  for (const x of state.tx) if (['expense', 'purchase'].includes(x.type)) {
    const k = x.name || 'Other';
    m[k] = (m[k] || 0) + num(x.amount);
  }
  return Object.entries(m).sort((a, b) => b[1] - a[1]);
}
function creditBalances() {
  const map = {};
  for (const x of state.tx) if (['credit', 'repayment'].includes(x.type))
    map[x.customer] = (map[x.customer] || 0) + (x.type === 'credit' ? num(x.amount) : -num(x.amount));
  return Object.entries(map).filter(([, v]) => v > 0.001);
}
function productIn(text) {
  const q = text.toLowerCase();
  return state.products.filter(p => !p.archived).sort((a, b) => b.name.length - a.name.length).find(p => q.includes(p.name.toLowerCase())) || null;
}

/* ---------- view helpers ---------- */
const hero = (eyebrow, title, text, extra = '') =>
  `<section class="hero"><div><div class="eyebrow">${esc(eyebrow)}</div><h1>${esc(title)}</h1><p>${esc(text)}</p>${extra}</div></section>`;
const metric = (name, value, note, accent = false) =>
  `<article class="metric"><small>${esc(name)}</small><strong class="${accent ? 'accent' : ''}">${money(value)}</strong><small>${esc(note)}</small></article>`;
function bars(items) {
  const max = Math.max(1, ...items.map(i => num(i.value)));
  return `<div class="chart">${items.map(i => `<div title="${esc(i.title || '')}"><span>${shortR(i.value)}</span><i style="height:${num(i.value) / max * 95}px"></i><span>${esc(i.label)}</span></div>`).join('')}</div>`;
}
function hBar(name, value, max) {
  return `<div class="paybar"><span>${esc(name)}</span><div class="bar"><span style="width:${num(value) / Math.max(1, max) * 100}%"></span></div><b>${money(value)}</b></div>`;
}
function table(rows) {
  return `<div class="tablewrap"><table><thead><tr><th>Entry</th><th>Type</th><th>Payment</th><th>Date</th><th>Amount</th><th>Actions</th></tr></thead><tbody>${rows.map(x => `<tr><td><b>${esc(x.qty ? x.qty + ' × ' : '')}${esc(x.name)}</b>${x.customer ? `<br><small>${esc(x.customer)}</small>` : ''}</td><td><span class="tag ${x.type === 'credit' ? 'pink' : ''}">${esc(label(x.type))}</span></td><td>${esc(x.method)}</td><td>${esc(x.date)}</td><td>${money(x.amount)}</td><td><button class="link" data-edit="${esc(x.id)}">${t('edit')}</button> <button class="link" data-del="${esc(x.id)}">${t('remove')}</button></td></tr>`).join('') || '<tr><td colspan="6" class="empty">No transactions yet.</td></tr>'}</tbody></table></div>`;
}
const LABELS = { sale: 'Sale', credit: 'Credit sale', repayment: 'Repayment', expense: 'Expense', purchase: 'Ingredient purchase' };
const label = x => LABELS[x] || x;
function actionCards(list) {
  return list.map(a => `<article class="panel"><h3>${esc(a.h)}</h3><p>${esc(a.p)}</p>${a.go ? `<button class="link" data-go="${a.go}">Open ${esc(a.go[0].toUpperCase() + a.go.slice(1))} →</button>` : ''}</article>`).join('');
}
function recommendations() {
  const list = [], now = today(), busy = busiestDay(), all = totals(state.tx);
  if (busy != null) {
    if (wdIndex(addDays(now, 1)) === busy) list.push({ h: 'Prepare for tomorrow', p: `${WD[busy]} is usually your busiest day. Check your stock and shopping list.`, go: 'stock' });
    else list.push({ h: 'Know your busy days', p: `${WD[busy]} is usually your busiest day.`, go: 'insights' });
  }
  const low = state.stock.filter(stockLow);
  if (low.length) list.push({ h: 'Restock low items', p: `${low.map(x => x.name).join(', ')} ${low.length > 1 ? 'are' : 'is'} running low.`, go: 'stock' });
  if (all.debt > 0.001) list.push({ h: 'Collect outstanding payments', p: `You have ${money(all.debt)} in outstanding customer payments.`, go: 'money' });
  if (all.missing) list.push({ h: 'Add ingredient prices', p: 'Some sales have no food cost, so profit is not shown for them yet.', go: 'stock' });
  return list.length ? list.slice(0, 3) : [{ h: 'You are on track', p: 'Nothing needs attention right now.' }];
}

/* ---------- page: Home ---------- */
function homeView() {
  const now = today(), todayList = state.tx.filter(x => x.date === now);
  const tt = totals(todayList), all = totals(state.tx);
  const h = new Date().getHours();
  const greet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const dateLabel = new Date().toLocaleDateString('en-ZA', { weekday: 'long', day: 'numeric', month: 'long' });
  const weekDates = Array.from({ length: 7 }, (_, i) => addDays(weekStart(now), i));
  const weekVals = weekDates.map(d => totals(state.tx.filter(x => x.date === d)).sales);
  const pay = METHODS.map(m => ({ m, v: todayList.filter(x => ['sale', 'credit', 'repayment'].includes(x.type) && x.method === m).reduce((a, x) => a + num(x.amount), 0) }));
  const payMax = Math.max(1, ...pay.map(p => p.v));
  return `
  <section class="hero"><div><div class="eyebrow">${esc(dateLabel)}</div><h1>${greet}!</h1><p>Here's how your business is doing today.</p>
    <div class="actions"><button class="secondary" data-go="assistant">Talk to IBA →</button></div></div></section>
  <div class="grid five section">
    ${metric("Today's sales", tt.sales, tt.sales ? 'Including credit sales' : 'No sales recorded yet')}
    ${metric(t('profit'), tt.profit, tt.missing ? 'Some food costs not known' : 'After food costs and expenses')}
    ${metric('Money received', tt.paid, 'Cash, card and EFT today')}
    ${metric("Today's expenses", tt.expenses, 'Recorded today')}
    ${metric('Outstanding debt', all.debt, 'Owed by customers', true)}
  </div>
  <div class="grid two section">
    <div class="panel"><h3>Sales this week</h3>${bars(weekDates.map((d, i) => ({ label: WD[i], value: weekVals[i], title: d })))}</div>
    <div class="panel"><h3>Today's payments</h3>${pay.map(p => `<div class="paybar"><span>${p.m}</span><div class="bar"><span style="width:${p.v / payMax * 100}%"></span></div><b>${money(p.v)}</b></div>`).join('')}<p class="muted">Credit means sales on account, not money received yet.</p></div>
  </div>
  <section class="section"><div class="sectionhead"><h2>Recommended actions</h2></div><div class="grid two">${actionCards(recommendations())}</div></section>
  <section class="section"><div class="sectionhead"><h2>Recent transactions</h2><button class="link" data-go="money">View all →</button></div><div class="panel">${table(state.tx.slice(-5).reverse())}</div></section>`;
}

/* ---------- page: Insights ---------- */
function insightsView() {
  const wd = weekdayTotals(), best = busiestDay(), prods = productStats(), outs = outflows();
  const all = totals(state.tx), low = state.stock.filter(stockLow);
  const chg = (a, b) => { const c = pctChange(a, b); return c == null ? '' : ` (${c > 0 ? '+' : ''}${c}%)`; };
  const maxOut = Math.max(1, ...outs.map(o => o[1]));
  const owed = creditBalances().map(([k, v]) => `${k || 'Unnamed'} ${money(v)}`).join(', ');
  const now = today(), wk = weekStart(now), mStart = monthStart(now), prevEnd = addDays(mStart, -1), prevStart = monthStart(prevEnd);
  const inRange = (a, b) => totals(state.tx.filter(x => x.date >= a && x.date <= b));
  const wk1 = inRange(wk, now), wk0 = inRange(addDays(wk, -7), addDays(wk, -1)), m1 = inRange(mStart, now), m0 = inRange(prevStart, prevEnd);
  let why;
  if (all.cash < 0) why = `Your recorded spending (${money(all.expenses + all.purchases)}) is more than the money you have received (${money(all.paid)}).${outs[0] ? ' The biggest outflow is ' + outs[0][0] + '.' : ''}`;
  else if (all.debt > 0 && all.debt > all.paid / 2) why = `Much of your sales is still unpaid: ${money(all.debt)} is owed to you. Collecting it would help your cash.`;
  else why = 'Money received covers your recorded spending right now.';
  const unknownNote = all.missing ? ' Some sales have no known food cost, so profit figures are incomplete.' : '';
  return hero('Your business insights', 'Answers, not just charts.', 'Simple answers built from your recorded transactions.') +
  `<section class="panel section"><h3>When do I sell the most?</h3>${bars(WD.map((w, i) => ({ label: w, value: wd[i] })))}
    <p>${best == null ? 'Record some sales to see this.' : `${WD[best]} is your busiest day, with ${money(wd[best])} in sales so far.`}</p></section>
  <section class="panel section"><h3>Which food makes me the most money?</h3>
    <div class="tablewrap"><table><thead><tr><th>Product</th><th>Sold</th><th>Sales</th><th>Food cost</th><th>Profit</th></tr></thead><tbody>
    ${prods.map(p => `<tr><td><b>${esc(p.name)}</b></td><td>${p.units}</td><td>${money(p.revenue)}</td><td>${p.unknown ? t('notKnown') : money(p.cost)}</td><td>${money(p.profit)}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">No sales yet.</td></tr>'}
    </tbody></table></div>
    <p>${prods[0] && prods[0].profit != null ? `${esc(prods[0].name)} earns the most profit: about ${money(prods[0].profit)}.` : ''}${unknownNote}</p></section>
  <section class="panel section"><h3>Where is my money going?</h3>
    ${outs.length ? outs.map(([n, v]) => hBar(n, v, maxOut)).join('') : '<p>No expenses or purchases recorded.</p>'}</section>
  <section class="panel section"><h3>Am I improving?</h3>
    <div class="grid two"><article class="metric"><small>This week vs last week</small><strong>${money(wk1.sales)}</strong><small>Sales${chg(wk1.sales, wk0.sales)} · last week ${money(wk0.sales)}</small></article>
    <article class="metric"><small>This week profit</small><strong>${money(wk1.profit)}</strong><small>Profit${chg(wk1.profit, wk0.profit)} · last week ${money(wk0.profit)}</small></article>
    <article class="metric"><small>This month vs last month</small><strong>${money(m1.sales)}</strong><small>Sales${chg(m1.sales, m0.sales)} · last month ${money(m0.sales)}</small></article>
    <article class="metric"><small>This month profit</small><strong>${money(m1.profit)}</strong><small>Profit${chg(m1.profit, m0.profit)} · last month ${money(m0.profit)}</small></article></div></section>
  <section class="panel section"><h3>Why am I running out of money?</h3>
    <p>${esc(why)}</p>
    ${[['Money received', all.paid], ['Expenses', -all.expenses], ['Ingredient purchases', -all.purchases], ['Owed to you', all.debt], ['Cash position', all.cash]].map(([n, v]) => `<div class="stockrow note"><span>${n}</span><b>${money(v)}</b></div>`).join('')}
    ${owed ? `<p class="muted">Customers owe: ${esc(owed)}.</p>` : ''}</section>
  <section class="panel section"><h3>What should I buy?</h3>
    ${low.length ? low.map(x => `<div class="stockrow note"><span><b>${esc(x.name)}</b> · ${stockText(x)}</span><button class="link" data-go="stock" data-stab="shopping">${t('shopping')} →</button></div>`).join('') : '<p>Nothing is marked low right now.</p>'}</section>`;
}

/* ---------- page: Financial records ---------- */
function recordsView() {
  const d = ui.rdata;
  const period = ui.rfrom || ui.rto ? `${ui.rfrom || 'start'} to ${ui.rto || 'today'}` : 'All recorded dates';
  const qs = `from=${encodeURIComponent(ui.rfrom)}&to=${encodeURIComponent(ui.rto)}`;
  const row = (n, v, strong = false) => `<div class="stockrow note"><span>${esc(n)}</span><b>${strong ? '<strong>' : ''}${money(v)}${strong ? '</strong>' : ''}</b></div>`;
  const body = !d ? `<p>${ui.rerr ? esc(ui.rerr) : 'Loading records…'}</p>` : `
    ${d.profitNote ? `<p class="panel note">${esc(d.profitNote)}</p>` : ''}
    <div class="grid three section">
      <article class="metric"><small>Sales</small><strong>${money(d.sales)}</strong><small>${money(d.creditSales)} on credit</small></article>
      <article class="metric"><small>Estimated profit</small><strong>${money(d.estimatedProfit)}</strong><small>After food cost and expenses</small></article>
      <article class="metric"><small>Outstanding credit</small><strong class="accent">${money(d.outstandingTotal)}</strong><small>Owed by customers now</small></article>
    </div>
    <div class="grid two section">
      <section class="panel"><h3>Income</h3>
        ${row('Sales', d.sales)}${row('Money received', d.moneyReceived)}
        ${d.moneyIn.map(m => row('  ' + m.method, m.amount)).join('')}
        ${row('Repayments received', d.repaymentsReceived)}
      </section>
      <section class="panel"><h3>Costs and results</h3>
        ${row('Food cost of sales', d.costKnown ? d.costOfSales : null)}${row('Gross profit', d.grossProfit)}
        ${row('Operating expenses', d.expenses)}${d.expenseBreakdown.map(e => row('  ' + e.name, e.amount)).join('')}
        ${row('Ingredient purchases', d.purchases)}${d.purchaseBreakdown.map(e => row('  ' + e.name, e.amount)).join('')}
        ${row('Estimated profit', d.estimatedProfit, true)}${row('Cash position', d.cashPosition)}
      </section>
    </div>
    <section class="panel section"><h3>Customer balances</h3>
      ${d.outstandingCredit.length ? d.outstandingCredit.map(c => row(c.customer || 'Unnamed', c.balance)).join('') : '<p>No outstanding customer balances.</p>'}</section>
    <section class="panel section"><h3>Ledger</h3><div class="tablewrap"><table><thead><tr><th>Date</th><th>Type</th><th>Entry</th><th>Customer</th><th>Payment</th><th>Amount</th><th>Food cost</th></tr></thead><tbody>
      ${d.ledger.map(l => `<tr><td>${esc(l.date)}</td><td>${esc(label(l.type))}</td><td>${esc(l.qty ? l.qty + ' × ' : '')}${esc(l.entry)}</td><td>${esc(l.customer)}</td><td>${esc(l.method)}</td><td>${money(l.amount)}</td><td>${l.foodCost === 'unknown' ? t('notKnown') : money(l.foodCost)}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">No entries in this period.</td></tr>'}
      </tbody></table></div></section>`;
  return `<section class="hero"><div><div class="eyebrow">${t('records')}</div><h1>Statement</h1><p>${esc(period)}. Use this for formal records, banks or tax.</p></div></section>
  <section class="panel section no-print"><form id="recform" class="formgrid">
    <label>From<input type="date" name="from" value="${esc(ui.rfrom)}"></label>
    <label>To<input type="date" name="to" value="${esc(ui.rto)}"></label>
    <div class="actions wide"><button class="primary">Show records</button>
      <button type="button" class="secondary" data-rperiod="month">This month</button>
      <button type="button" class="secondary" data-rperiod="last">Last month</button>
      <button type="button" class="secondary" data-rperiod="all">All dates</button></div>
  </form>
  <div class="actions"><a class="primary button-link" href="/api/records.csv?${qs}">Download CSV</a><button class="secondary" data-print="1">Print / save as PDF</button><button class="link" data-go="money">← Back to Money</button></div></section>
  <div id="statement">${body}</div>`;
}
async function loadRecords() {
  ui.rerr = ''; ui.rdata = null; render();
  try { ui.rdata = await read(`/api/records?from=${encodeURIComponent(ui.rfrom)}&to=${encodeURIComponent(ui.rto)}`); }
  catch (e) { ui.rerr = e.message; }
  render();
}
function setPeriod(kind) {
  const now = today(), thisMonth = monthStart(now);
  if (kind === 'month') { ui.rfrom = thisMonth; ui.rto = now; }
  else if (kind === 'last') { const end = addDays(thisMonth, -1); ui.rfrom = monthStart(end); ui.rto = end; }
  else { ui.rfrom = ''; ui.rto = ''; }
  loadRecords();
}

/* ---------- page: Money ---------- */
function filtered() {
  return state.tx.filter(x => (ui.filter === 'all' || x.type === ui.filter) &&
    `${x.name} ${x.customer || ''} ${x.method}`.toLowerCase().includes(ui.search.toLowerCase())).slice().reverse();
}
function quickForm() {
  const p = state.products.find(x => x.id === ui.quick && !x.archived);
  if (!p) { ui.quick = null; return ''; }
  const cost = itemCost(p);
  return `<form id="quickform" class="formgrid quick">
    <label>Quantity<input name="qty" type="number" min="1" step="1" value="1" required></label>
    <label>Amount (R, blank = price × quantity)<input name="amount" type="number" min="0.01" step="0.01" placeholder="${p.price}"></label>
    <label>Payment<select name="method">${METHODS.map(m => `<option>${m}</option>`).join('')}</select></label>
    <label>Customer (credit only)<input name="customer" maxlength="60" placeholder="e.g. Thabo"></label>
    <p class="wide muted">${cost == null ? 'Food cost for this product is not known yet, so profit will be incomplete. Add ingredient prices in Stock.' : `Food cost about ${money(cost)} per item.`}</p>
    <div class="actions wide"><button class="primary">Save ${esc(p.name)}</button><button type="button" class="secondary" data-qcancel="1">${t('cancel')}</button></div>
    <p class="wide danger" data-err="quick" role="alert"></p></form>`;
}
function creditRows() {
  const rows = creditBalances();
  return rows.length ? rows.map(([k, v]) => `<div class="stockrow note"><span><b>${esc(k || 'Unnamed')}</b></span><span>${money(v)} <button class="link" data-repay="${esc(k)}">Record repayment</button></span></div>`).join('')
    : '<p>No outstanding customer balances.</p>';
}
function profitPanel(a) {
  const rows = [['Sales', a.sales], ['Food cost of sales', a.cost == null ? null : -a.cost], ['Gross profit', a.gross], ['Operating expenses', -a.expenses], ['Estimated profit', a.profit], ['Cash position', a.cash]];
  return `<div class="panel"><h3>Profit calculation</h3>${rows.map(([n, v]) => `<div class="stockrow note"><span>${n}</span><b>${money(v)}</b></div>`).join('')}
    <p class="muted">${a.missing ? 'Some sales have no known food cost, so profit is not shown until ingredient prices are added. ' : ''}Cash position = money received − expenses − ingredient purchases. It is not your bank balance.</p></div>`;
}
function txForm() {
  const f = ui.txf, x = f.edit || f.data || {}, type = x.type || 'sale';
  const linked = f.edit && (f.edit.productId || f.edit.purchaseId);
  return `<section class="formpanel"><div class="sectionhead"><div><h2>${f.edit ? 'Edit' : 'New'} entry</h2><p>Use this for expenses, repayments, custom sales or corrections.</p></div><button class="link" data-close="1">✕</button></div>
  ${linked ? '<p class="danger">This entry is linked to stock, so it cannot be edited here. Delete it and record it again so the stock stays correct.</p>' : `<form id="txform"><div class="formgrid">
    <label>Entry type<select name="type">${ENTRY_TYPES.map(k => `<option value="${k}" ${type === k ? 'selected' : ''}>${label(k)}</option>`).join('')}</select></label>
    <label>Description<input name="name" required maxlength="100" value="${esc(x.name || '')}" placeholder="e.g. Transport, Gas"></label>
    <label>Amount (R)<input name="amount" type="number" min="0.01" step="0.01" required value="${esc(x.amount ?? '')}"></label>
    <label>Payment method<select name="method">${METHODS.map(m => `<option ${x.method === m ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
    <label>Date<input name="date" type="date" required value="${esc(x.date || today())}"></label>
    <label>Customer name (credit and repayments)<input name="customer" maxlength="60" value="${esc(x.customer || '')}" placeholder="e.g. Thabo"></label>
  </div><div class="actions"><button class="primary">${t('save')}</button><button type="button" class="secondary" data-close="1">${t('cancel')}</button></div>
  <p class="danger" data-err="tx" role="alert"></p></form>`}</section>`;
}
function moneyView() {
  const all = totals(state.tx);
  const filters = ['all', ...ENTRY_TYPES, 'purchase'].map(x => `<button class="pill ${ui.filter === x ? 'active' : ''}" data-filter="${x}">${x === 'all' ? 'All' : label(x)}</button>`).join('');
  return hero('Your money', 'Know where every rand goes.', 'Record a sale in seconds, then track expenses, payments and customer credit.',
    '<div class="actions"><button class="secondary" data-go="records">Financial records →</button></div>') +
  `<div class="grid section">${metric('Sales', all.sales, 'All recorded sales')}${metric('Money received', all.paid, 'Cash, card and EFT')}${metric('Estimated profit', all.profit, all.missing ? 'Some food costs not known' : 'After food costs and expenses')}${metric('Outstanding credit', all.debt, 'Still to collect', true)}</div>
  <section class="panel section" id="quicksale"><div class="sectionhead"><h3>Record</h3><span class="muted">Quick sale or a new record</span></div>
    <div class="actions">${state.products.filter(p => !p.archived).map(p => `<button class="pill ${ui.quick === p.id ? 'active' : ''}" data-quick="${p.id}">${esc(p.name)} · ${money(p.price)}</button>`).join('')}<button class="pill ${ui.txf ? 'active' : ''}" data-add="1">+ New record</button>${state.products.some(p => p.name === 'Everything kota') ? '' : '<button class="pill" data-demo-menu="1">Add Skhambane menu (demo)</button>'}</div>
    ${ui.quick ? quickForm() : ''}${ui.txf ? txForm() : ''}</section>
  <div class="grid two section"><div class="panel"><h3>Credit book</h3>${creditRows()}</div>${profitPanel(all)}</div>
  <section class="panel section"><div class="sectionhead"><h3>Transaction history</h3><input id="search" aria-label="Search transactions" placeholder="Search records" value="${esc(ui.search)}" style="max-width:240px"></div>
    <div class="actions toolbar">${filters}</div><div id="rows">${table(filtered())}</div></section>`;
}

/* ---------- money actions (each one is a single server operation) ---------- */
async function submitSale(form, v) {
  const p = state.products.find(x => x.id === ui.quick);
  if (!p) return;
  await run(form, 'quick', async () => {
    await act('POST', '/api/sales', {
      productId: p.id, qty: Math.floor(num(v.qty)) || 1, method: v.method, customer: (v.customer || '').trim(),
      amount: v.amount === '' || v.amount == null ? undefined : num(v.amount), date: today()
    });
    ui.quick = null; return `${p.name} saved`;
  });
}
async function submitEntry(form, v) {
  const editId = ui.txf?.edit?.id;
  await run(form, 'tx', async () => {
    const body = { type: v.type, name: v.name, amount: v.amount, method: v.method, date: v.date, customer: v.customer };
    if (editId) await act('PUT', `/api/transactions/${editId}`, body);
    else await act('POST', '/api/transactions', body);
    ui.txf = null; return 'Entry saved';
  });
}
// Runs a submit: blocks double submission, shows the server's message next to the form, and re-renders on success.
async function run(form, errKey, fn) {
  if (ui.busy) return;
  ui.busy = true;
  const errEl = form && form.querySelector(`[data-err="${errKey}"]`);
  if (errEl) errEl.textContent = '';
  try {
    const msg = await fn();
    render(); if (msg) toast(msg);
  } catch (e) {
    if (errEl) errEl.textContent = e.message; else toast(e.message);
  } finally { ui.busy = false; }
}
async function removeTx(id) {
  if (!confirm('Delete this entry? This cannot be undone.')) return;
  try { await act('DELETE', `/api/transactions/${id}`); render(); toast('Entry deleted'); }
  catch (e) { toast(e.message); }
}

/* ---------- page: Assistant (same server operations as the forms) ---------- */
function pendingCard() {
  const p = ui.pending;
  if (p.batch) return `<div class="bubble assistant"><b>Review proposed batch</b><p>${p.batches} batch(es) of ${esc(p.productName)}</p><p class="muted">Ingredients for the batches come off your stock when you confirm. Nothing is saved until you confirm.</p><div class="actions"><button class="primary" data-confirm="1">${t('confirm')}</button><button class="secondary" data-reject="1">${t('cancel')}</button></div></div>`;
  if (p.multi) {
    return `<div class="bubble assistant"><b>Review proposed entries</b>${p.items.map((it,i)=>`<p>${i+1}. ${esc(label(it.type))} · ${esc(it.name)} · ${money(it.amount)} · ${esc(it.method)}</p>`).join('')}
      <p class="muted">Nothing is saved until you confirm.</p>
      <div class="actions"><button class="primary" data-confirm="1">${t('confirm')}</button><button class="secondary" data-reject="1">${t('cancel')}</button></div></div>`;
  }
  const totalLine = p.qty ? `<p>Quantity: ${p.qty} · Unit price: R${p.unitPrice} · Total: <b>${money(p.amount)}</b></p>` : '';
  return `<div class="bubble assistant"><b>Review proposed entry</b><p>${esc(label(p.type))} · ${esc(p.name)} · ${money(p.amount)}${p.method ? ' · '+esc(p.method) : ''}${p.customer ? ' · ' + esc(p.customer) : ''}</p>
    ${totalLine}
    ${p.cost == null && p.type === 'sale' ? '<p class="muted">Food cost is not known for this sale yet, so profit may be incomplete until ingredients are priced.</p>' : ''}
    <p class="muted">Nothing is saved until you confirm.</p>
    <div class="actions"><button class="primary" data-confirm="1">${t('confirm')}</button><button class="secondary" data-reject="1">${t('cancel')}</button></div></div>`;
}
function assistantView() {
  const msgs = ui.chat.length ? ui.chat : [{ role: 'assistant', text: 'Dumela! Try “sale R120 cash”, “expense R50 transport”, “credit R40 for Thabo”, “I made 2 batches of Standard kota”, or ask about profit, credit, stock or your busiest day.' }];
  return hero('Your business companion', 'Just tell me what happened.', 'Record sales, expenses, credit and batches, or ask what to do next. Record sales, expenses and stock, or ask for financial guidance. Type or speak in English, Sesotho, or both.') +
  `<section class="panel section"><div class="sectionhead"><div><h3>Talk to IBA<span style="color:var(--pink)">.</span></h3><p>${esc(aiNote())}</p></div><span class="tag pink">Demo</span></div>
    <div class="actions">${[['My profit today', 'How much profit did I make today?'], ['Shopping advice', 'What should I buy?'], ['My credit', 'How much am I owed?'], ['Busiest day', 'When do I sell the most?']].map(([l, p]) => `<button class="pill" data-prompt="${esc(p)}">${l}</button>`).join('')}</div>
    <div class="chat" aria-live="polite">${msgs.map(x => `<div class="bubble ${x.role}">${esc(x.text)}${x.alt ? `<br><small class="muted">${esc(x.alt)}</small>` : ''}</div>`).join('')}${ui.pending ? pendingCard() : ''}</div>
        <p><label>Language / Puo <select id="chatlang" aria-label="Language for typing and voice">${[['auto','Automatic / Iketsahalle'], ['en','English'], ['st','Sesotho']].map(([v, l]) => `<option value="${v}" ${ui.chatLang === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label></p>
    ${ui.transcript ? `<div class="panel note"><p><b>Transcription / Mongolo</b> <small class="muted">(edit before sending)</small></p><textarea id="transcriptBox" rows="2" aria-label="Transcription preview">${esc(ui.transcript)}</textarea><div class="actions"><button class="secondary" type="button" data-use-transcript="1">Use transcription</button><button class="link" type="button" data-clear-transcript="1">Clear</button></div></div>` : ''}
    <form id="chatForm" class="chatbox"><button class="mic ${ui.recording ? 'recording' : ''}" type="button" id="mic" aria-label="${ui.recording ? 'Stop' : 'Start'} voice recording">${ui.recording ? '&#9632;' : MIC_SVG}</button><input name="message" id="chatInput" required value="${esc(ui.draft || '')}" placeholder="Type a message / Ngola molaetsa..." aria-label="Message"><button class="primary">Send</button></form>
    <p>${ui.recording ? 'Recording... press stop when finished.' : 'Tap the microphone to speak. Your words appear for review before sending. Audio is sent to the configured transcription service only when you record.'}</p>
    ${ui.audio ? `<audio controls src="${ui.audio}"></audio>` : ''}</section>`;
}
function batchRequest(text) {
  const q = text.toLowerCase();
  if (!/batch/.test(q) || !/made|make|baked|cooked|prepared|done|did/.test(q)) return null;
  const n = q.match(/(\d+)\s*batch/);
  return { product: productIn(text), count: n ? Number(n[1]) : 1 };
}
function answer(text) {
  if (ui.pending) return 'Please confirm or cancel the pending entry first.';
  const q = text.toLowerCase(), all = totals(state.tx), hasAmount = /r\s*\d/i.test(text);
  if (/busiest|best day|which day|when do i sell/.test(q)) {
    const b = busiestDay(), w = weekdayTotals();
    return b == null ? 'Record some sales first, then I can tell you your busiest day.' : `${WD[b]} is your busiest day, with about ${money(w[b])} in sales so far.`;
  }
  if (/best food|which food|makes? me the most/.test(q) && !hasAmount) {
    const p = productStats()[0];
    return p ? (p.profit == null ? `${p.name} sold ${p.units} but its food cost is not known yet.` : `${p.name} earns the most profit: about ${money(p.profit)} from ${p.units} sold.`) : 'Record some sales first.';
  }
  if (/today/.test(q) && /sale|sold|made|earn/.test(q) && !hasAmount) {
    const tt = totals(state.tx.filter(x => x.date === today()));
    return `Today's sales are ${money(tt.sales)} and estimated profit is ${money(tt.profit)}.`;
  }
  if (/profit|phaello/.test(q) && !hasAmount)
    return `Estimated profit so far is ${money(all.profit)} from ${money(all.sales)} in sales, after food costs and ${money(all.expenses)} in expenses.${all.missing ? ' Some sales have no known food cost, so profit is not shown for them.' : ''}`;
  if (/owed|owe|debt|credit book|sekoloto/.test(q) && !hasAmount) {
    const rows = creditBalances();
    return rows.length ? `Customers owe you ${money(all.debt)}: ${rows.map(([k, v]) => `${k || 'Unnamed'} ${money(v)}`).join(', ')}.` : 'No customers owe you money right now.';
  }
  if (/buy|shopping|stock|ingredient|reka|restock/.test(q) && !hasAmount) {
    const low = state.stock.filter(stockLow);
    return low.length ? `These need restocking: ${low.map(x => x.name).join(', ')}. Open Stock → Shopping List for quantities.` : 'Nothing is marked low. Do a quick stock check to be sure.';
  }
    // Sesotho/mixed quick parsing
  const stSale = (()=>{
    const m = q.match(/(?:rekisitse|sold)\s+(?:di|li|a|le|me)?\s*([a-z\u00C0-\u017F' -]+?)\s+(?:tse|ya|a)?\s*(\d+)\s+(?:ka|for|at)\s*r?\s*(\d+(?:[.,]\d+)?)/i);
    if (m) { const name=m[1].trim().replace(/^(di|li|me|a|le)\s+/,''); const qty=Number(m[2]); const unit=Number(m[3].replace(',','.')); return {name,qty,unit,amount:r2(qty*unit)}; }
    const m2 = q.match(/(?:sold)\s+(\d+)\s+([a-z\u00C0-\u017F' -]+?)\s+(?:for|at)\s*r?\s*(\d+(?:[.,]\d+)?)(?:\s*each)?/i);
    if (m2){ const qty=Number(m2[1]); const unit=Number(m2[3].replace(',','.')); return {name:m2[2].trim(),qty,unit,amount:r2(qty*unit)}; }
    return null;
  })();
  if (stSale && /(rekisitse|sold)/.test(q)) {
    const product = productIn(stSale.name) || productIn(text);
    ui.pending = { type:'sale', name: product ? product.name : (stSale.name||'Sale'), amount: stSale.amount, qty: stSale.qty, unitPrice: stSale.unit, method:'Cash', customer:'', date: today(), productId: product ? product.id : null, product: product||null };
    return `I found a sale: ${stSale.qty} x ${product?product.name:stSale.name} at R${stSale.unit} each = R${money(stSale.amount).replace('R','')}. Please confirm before saving.`;
  }
  const expMatches = [...text.matchAll(/([A-Za-z\u00C0-\u017F' -]{2,40}?)\s+ka\s*R?\s*(\d+(?:[.,]\d+)?)/gi)].map(m=>({name:m[1].replace(/.*\b(ke|rekile|bought|and|le)\b\s*/i,'').trim(), amount:Number(m[2].replace(',','.'))})).filter(x=>x.name && x.amount>0 && !/rekisitse|sold/i.test(x.name));
  if (expMatches.length > 1 && /(rekile|bought|expense|spent)/i.test(q)) {
    ui.pending = { multi:true, items: expMatches.map(x=>({type:'expense', name:x.name.slice(0,100), amount:r2(x.amount), method:'Cash', customer:'', date:today()})) };
    return 'I found these expenses. Please review and confirm before saving.';
  }
  if (/ke entse phaello e kae bekeng|profit.*week|week.*profit|bekeng/.test(q) && /phaello|profit/.test(q)) {
    const wk = totals(state.tx.filter(x=>x.date >= addDays(today(), -6)));
    return `This week (last 7 days): sales ${money(wk.sales)}, recorded costs ${money((wk.cost||0)+wk.expenses)}, estimated profit ${wk.profit==null?'not known yet (some food costs missing)':money(wk.profit)}. ${wk.missing?'Some sales are missing food costs.':''}`;
  }
  if ((/today|kajeno/.test(q)) && /phaello|profit/.test(q) && !/r\s*\d/i.test(text)) {
    const tt = totals(state.tx.filter(x=>x.date===today()));
    return `Today's sales are ${money(tt.sales)} and estimated profit is ${tt.profit==null?'not known yet':money(tt.profit)}.`;
  }
const amt = text.match(/r\s*(\d+(?:[.,]\d{1,2})?)/i);
  if (!amt) return 'I can record a sale, expense, credit or repayment if you include an amount, e.g. “sale R120 cash”. You can also say “I made 2 batches of Standard kota”. Otherwise ask about profit, credit, stock or busy days.';
  const amount = Number(amt[1].replace(',', '.'));
  let type = null;
  if (/repay|paid back|pay back|lefaletse/.test(q)) type = 'repayment';
  else if (/credit|fiado|sekoloto|on account/.test(q)) type = 'credit';
  else if (/expense|spent|rekile|bought/.test(q)) type = 'expense';
  else if (/sale|sold|rekisitse|sell/.test(q)) type = 'sale';
  if (!type) return 'Is this a sale, expense, credit or repayment? Try “sale R120 cash”.';
  const method = /\bcard\b/.test(q) ? 'Card' : /\beft\b/.test(q) ? 'EFT' : 'Cash';
  const cust = text.match(/\b(?:for|from|by)\s+([A-Za-z][A-Za-z' ]{0,40}?)(?:\s+(?:cash|card|eft)\b|$)/i);
  const customer = cust ? cust[1].trim() : '';
  if (['credit', 'repayment'].includes(type) && !customer)
    return `Who is this for? Try “${type === 'credit' ? 'credit R40 for Thabo' : 'repayment R20 from Thabo'}”.`;
  let name;
  const product = productIn(text);
  if (type === 'sale') name = product ? product.name : 'Sale';
  else if (type === 'credit') name = product ? product.name : 'Credit sale';
  else if (type === 'expense') name = text.replace(/r\s*\d+(?:[.,]\d+)?/i, '').replace(/expense|spent|rekile|bought|cash|card|eft/gi, '').trim() || 'Expense';
  else name = 'Repayment';
  ui.pending = { type, name: name.slice(0, 100), amount, method: type === 'credit' ? 'Credit' : method, customer, date: today(), productId: product && (type === 'sale' || type === 'credit') ? product.id : null, product: product && (type === 'sale' || type === 'credit') ? product : null };
  return `I found a possible entry. Check it before saving${/\b(cash|card|eft)\b/.test(q) || type === 'credit' ? '' : ' (I assumed cash)'}.`;
}
async function sendRules(text, shown) {
  text = (text || '').trim();
  if (!text || ui.busy) return;
  ui.chat.push({ role: 'user', text: shown || text });
  const req = batchRequest(text);
  ui.busy = true;
  try {
    if (req && !req.product) ui.chat.push({ role: 'assistant', text: 'Which product was the batch? Try “I made 2 batches of Standard kota”.' });
    else if (req) {
      try {
        await act('POST', '/api/batches', { productId: req.product.id, batches: req.count, date: today() });
        ui.chat.push({ role: 'assistant', text: `Recorded ${req.count} batch${req.count > 1 ? 'es' : ''} of ${req.product.name}. Ingredients have been taken off your stock.` });
      } catch (e) { ui.chat.push({ role: 'assistant', text: e.message }); }
    } else ui.chat.push({ role: 'assistant', text: answer(text) });
  } finally { ui.busy = false; }
  ui.chat = ui.chat.slice(-30);
  render();
}
async function confirmPending() {
  const p = ui.pending;
  if (!p || ui.busy) return;
  ui.busy = true;
  try {
    if (p.batch) {
      await act('POST', '/api/batches', { productId: p.productId, batches: p.batches, date: today() });
      ui.pending = null;
      ui.chat.push({ role: 'assistant', text: `Recorded ${p.batches} batch(es) of ${p.productName}. Ingredients have been taken off your stock.` });
    } else if (p.multi) {
      for (const it of p.items) await act('POST', '/api/transactions', { type: it.type, name: it.name, amount: it.amount, method: it.method, customer: it.customer, date: it.date });
      ui.pending = null;
      ui.chat.push({ role: 'assistant', text: 'Saved all entries. Your records are updated.' });
    } else if (p.productId) {
      await act('POST', '/api/sales', { productId: p.productId, qty: p.qty || 1, amount: p.amount, method: p.method || 'Cash', customer: p.customer||'', date: p.date || today() });
      ui.pending = null;
      ui.chat.push({ role: 'assistant', text: 'Thekiso e bolokiloe. / Sale saved. Your records are updated.' });
    } else {
      await act('POST', '/api/transactions', { type: p.type, name: p.name, amount: p.amount, method: p.method, customer: p.customer, date: p.date || today() });
      ui.pending = null;
      ui.chat.push({ role: 'assistant', text: 'E bolokiloe. / Saved. Your records are updated.' });
    }
  } catch (e) {
    ui.chat.push({ role: 'assistant', text: 'Not saved: ' + e.message });
  } finally { ui.busy = false; }
  render();
}
// Browser speech recognition: used when the server has no speech key. Nothing is recorded or uploaded by IBA.
function browserSpeechAvailable() { return !!(window.SpeechRecognition || window.webkitSpeechRecognition); }
function startBrowserSpeech() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const rec = new SR();
  rec.lang = ui.chatLang === 'st' ? 'st-ZA' : 'en-ZA';
  rec.interimResults = false; rec.continuous = false;
  let text = '';
  rec.onresult = e => { text = Array.from(e.results).map(r => r[0].transcript).join(' ').trim(); };
  rec.onerror = e => { text = ''; toast('Browser voice input stopped (' + e.error + '). Type the message instead.'); };
  rec.onend = () => { ui.recording = false; ui.recognizer = null; if (text) { ui.draft = text; ui.transcript = text; toast('Transcription ready. Review or edit it, then Send.'); } render(); };
  ui.recognizer = rec; ui.recording = true;
  try { rec.start(); render(); } catch { ui.recording = false; ui.recognizer = null; toast('Browser voice input could not start. Type the message instead.'); render(); }
}
async function toggleRecording() {
  if (ui.recording && ui.recognizer) { ui.recognizer.stop(); return; }
  if (ui.recording) { ui.recorder.stop(); ui.recording = false; render(); return; }
  if (!(ui.ai && ui.ai.transcribe) && browserSpeechAvailable()) { startBrowserSpeech(); return; }
  if (!(ui.ai && ui.ai.transcribe)) { toast('Voice input is not available in this browser. Use Chrome or Edge, or type the message.'); return; }
  try {
    ui.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = [], rec = new MediaRecorder(ui.stream);
    ui.recorder = rec;
    rec.ondataavailable = ev => chunks.push(ev.data);
    rec.onstop = () => {
      if (ui.audio) URL.revokeObjectURL(ui.audio);
      const blob = new Blob(chunks, { type: rec.mimeType }); ui.audio = URL.createObjectURL(blob); transcribeAudio(blob, rec.mimeType);
      ui.stream.getTracks().forEach(tr => tr.stop());
      render();
    };
    rec.start(); ui.recording = true; render();
  } catch { toast('Microphone unavailable. Use localhost or HTTPS and allow access.'); }
}

/* ---------- page: Stock (four tabs: Ingredients, Products & Costing, Shopping List, History) ---------- */
const TRACK_WORDS = { exact: 'Measured', package: 'Package yield (estimated)', approx: 'Estimated quantity' };
const MOVE_WORDS = { opening: 'Opening stock', purchase: 'Purchase', consume_sale: 'Used in a sale', consume_batch: 'Used in a batch', sell_finished: 'Finished product sold', produce: 'Batch produced', check: 'Stock check', reverse: 'Correction / reversal' };
const unitOptions = s => {
  const fam = { g: ['g', 'kg'], kg: ['g', 'kg'], ml: ['ml', 'l'], l: ['ml', 'l'] }[s.unit] || [s.unit];
  return fam;
};
const unitSelect = (s, name = 'unit', chosen) => `<select name="${name}">${unitOptions(s).map(u => `<option ${u === (chosen || s.unit) ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select>`;
const ingOptions = (sel) => state.stock.map(s => `<option value="${esc(s.id)}" ${s.id === sel ? 'selected' : ''}>${esc(s.name)} (${esc(s.unit)})</option>`).join('');
const todayVal = () => today();

function stockStatus(s) {
  if (isApprox(s)) return s.level === 'unknown' ? { k: 'unknown', text: 'Quantity unknown' } : s.level === 'empty' ? { k: 'out', text: 'Out of stock' } : LOW_LEVELS.includes(s.level) ? { k: 'low', text: 'Running low' } : { k: 'ok', text: 'Sufficient stock' };
  if (num(s.onHand) <= 0) return { k: 'out', text: 'Out of stock' };
  if (stockLow(s)) return { k: 'low', text: 'Running low' };
  return { k: 'ok', text: 'Sufficient stock' };
}
function stockValue() {
  let value = 0, incomplete = false, approx = false;
  for (const s of state.stock) {
    if (isApprox(s)) { approx = true; continue; }
    if (num(s.onHand) > 0) { if (s.avgCost == null) incomplete = true; else value += num(s.onHand) * s.avgCost; }
  }
  return { value: r2(value), incomplete, approx };
}
function needsAttention() {
  return state.stock.filter(s => stockStatus(s).k !== 'ok').length;
}
function stockHeader() {
  const sv = stockValue(), attention = needsAttention();
  const sh = ui.shopData;
  const buyCost = sh ? sh.subtotal : null;
  return `<section class="hero stock-hero"><div>
      <div class="eyebrow">Your business cupboard</div>
      <h1>Buy what you need. Make what sells.</h1>
      <p>Understand your ingredients, manage your food costs and make smarter purchasing decisions.</p>
      <div class="actions"><button class="primary" data-purchase-open="1">${t('recordPurchase')}</button><button class="secondary" data-check-open="1">${t('stockCheck')}</button></div>
    </div></section>
  <div class="grid three section">
    <article class="metric"><small>Estimated stock value</small><strong>${money(sv.value)}</strong><small>${sv.incomplete ? 'Incomplete: some prices unknown' : sv.approx ? 'Estimated: includes estimated items' : 'At your recorded costs'}</small></article>
    <article class="metric"><small>Ingredients needing attention</small><strong class="${attention ? 'accent' : ''}">${attention}</strong><small>Low, out or needing a check</small></article>
    <article class="metric"><small>Estimated cost of recommended purchases</small><strong>${sh ? money(buyCost) : '—'}</strong><small>${sh ? (sh.incomplete ? 'Known subtotal. Total may be higher.' : 'From the shopping list') : 'Open Shopping List to see it'}</small></article>
  </div>`;
}
function stockTabs() {
  const tabs = [['ingredients', t('ingredients')], ['products', t('products')], ['shopping', t('shopping')], ['history', t('history')]];
  return `<nav class="subtabs" role="tablist" aria-label="Stock sections">${tabs.map(([k, l]) => `<button role="tab" aria-selected="${ui.stockTab === k}" class="subtab ${ui.stockTab === k ? 'on' : ''}" data-stab="${k}">${l}</button>`).join('')}</nav>`;
}
function stockView() {
  const body = { ingredients: ingredientsTab, products: productsTab, shopping: shoppingTab, history: historyTab }[ui.stockTab]();
  return stockHeader() + stockTabs() + `<div class="section">${ui.msg.stock && ui.msg.stock.text ? `<p class="${ui.msg.stock.ok ? 'panel ok' : 'panel danger'}" role="status">${esc(ui.msg.stock.text)}</p>` : ''}${body}</div>`;
}
function feedback() { return ''; }

/* ---------- Ingredients tab ---------- */
function ingredientsTab() {
  const f = ui.sfilter, q = ui.ssearch.toLowerCase();
  const list = state.stock.filter(s => (f === 'all' || (f === 'low' && stockStatus(s).k === 'low') || (f === 'out' && stockStatus(s).k === 'out') || (f === 'check' && ['unknown'].includes(stockStatus(s).k) || (f === 'check' && isApprox(s)))) && s.name.toLowerCase().includes(q));
  const filters = [['all', 'All ingredients'], ['low', 'Running low'], ['out', 'Out of stock'], ['check', 'Needs checking']].map(([k, l]) => `<button class="pill ${f === k ? 'active' : ''}" data-sfilter="${k}">${l}</button>`).join('');
  const cards = list.map(s => {
    const st = stockStatus(s);
    const value = !isApprox(s) && s.avgCost != null ? money(num(s.onHand) * s.avgCost) : 'Not known';
    return `<article class="ingcard">
      <div class="stockrow"><h3>${esc(s.name)}</h3><span class="tag ${st.k === 'ok' ? '' : 'pink'}">${st.text}</span></div>
      <p><b>${stockText(s)}</b></p>
      <p class="muted">${TRACK_WORDS[s.tracking]}${isPackage(s) ? ` · 1 ${esc(s.packLabel || 'pack')} ≈ ${s.packSize} portions` : ''}</p>
      <p class="muted">Last price: ${s.lastPrice != null ? money(s.lastPrice) + ' per ' + esc(s.unit) : 'not known'} · Stock value: ${value}</p>
      <div class="actions"><button class="secondary" data-purchase-open="1" data-stockid="${esc(s.id)}">${t('recordPurchase')}</button>
        <button class="link" data-check-open="1" data-stockid="${esc(s.id)}">Update stock</button>
        <button class="link" data-sedit="${esc(s.id)}">${t('edit')}</button>
        <button class="link" data-sdel="${esc(s.id)}">${t('remove')}</button></div></article>`;
  }).join('');
  return `<div class="actions toolbar"><input id="ssearch" aria-label="Search ingredients" placeholder="Search ingredients" value="${esc(ui.ssearch)}" style="max-width:260px">${filters}</div>
    ${ui.purchase ? purchaseForm() : ''}${ui.check ? checkForm() : ''}
    <div class="sectionhead"><h2>${t('ingredients')}</h2><button class="primary" data-sadd="1">${t('addIngredient')}</button></div>
    ${ui.stockForm ? ingredientForm() : ''}
    <div class="grid two">${cards || `<div class="panel"><h3>No ingredients here yet</h3><p>Add what you buy, such as flour, potatoes or eggs. You can start with just a name and a quantity, and add prices later.</p></div>`}</div>`;
}
function ingredientForm() {
  const x = ui.stockForm.edit ? stockById(ui.stockForm.edit) || {} : {};
  const tr = x.tracking || 'exact';
  return `<section class="formpanel" id="ingform"><div class="sectionhead"><div><h2>${ui.stockForm.edit ? 'Edit' : 'Add'} ingredient</h2><p>Only the name is needed to start. Add more later.</p></div><button class="link" data-sclose="1">✕</button></div>
  <form id="ingredientform"><div class="formgrid">
    <label>Ingredient name<input name="name" required maxlength="60" value="${esc(x.name || '')}" placeholder="e.g. Potatoes"></label>
    <label>How do you track it?<select name="tracking" ${x.tracking && ui.stockForm.edit ? 'disabled' : ''}>
      <option value="exact" ${tr === 'exact' ? 'selected' : ''}>Measured (kg, g, litres, pieces)</option>
      <option value="package" ${tr === 'package' ? 'selected' : ''}>Package yield (e.g. one bag makes 60 portions)</option>
      <option value="approx" ${tr === 'approx' ? 'selected' : ''}>Estimated (full, half, low, empty)</option></select></label>
    <label>Unit<input name="unit" maxlength="20" value="${esc(x.unit || '')}" placeholder="kg, loaves, pieces, bottle" ${x.unit && ui.stockForm.edit ? 'readonly' : ''}></label>
    <label>Category (optional)<input name="category" maxlength="40" value="${esc(x.category || '')}" placeholder="e.g. Baking"></label>
  </div>
  <div class="formgrid" data-show="package" ${tr === 'package' ? '' : 'hidden'}>
    <label>Package description<input name="packLabel" maxlength="40" value="${esc(x.packLabel || '')}" placeholder="e.g. 10 kg bag"></label>
    <label>Portions one package makes<input name="packSize" type="number" min="1" step="1" value="${esc(x.packSize ?? '')}" placeholder="e.g. 60"></label>
  </div>
  <div class="formgrid" data-show="approx" ${tr === 'approx' ? '' : 'hidden'}>
    <label>How much is left now<select name="level">${LEVELS.map(l => `<option value="${l}" ${x.level === l ? 'selected' : ''}>${LEVEL_WORDS[l]}</option>`).join('')}</select></label>
  </div>
  <div class="formgrid" data-show="measured" ${tr === 'approx' ? 'hidden' : ''}>
    <label>Quantity on hand now<input name="onHand" type="number" min="0" step="any" value="${esc(x.onHand != null && !ui.stockForm.edit ? '' : x.onHand ?? '')}" placeholder="0"></label>
    <label>Total you paid for that stock (optional, R)<input name="totalCost" type="number" min="0" step="0.01" placeholder="Leave blank if not known"></label>
  </div>
  <details class="section"><summary>More options</summary><div class="formgrid">
    <label>Minimum you like to keep (optional)<input name="minQty" type="number" min="0" step="any" value="${esc(x.minQty ?? '')}" placeholder="Shows as running low at this amount"></label>
  </div></details>
  <div class="actions"><button class="primary">${t('save')}</button><button type="button" class="secondary" data-sclose="1">${t('cancel')}</button></div>
  <p class="danger" data-err="ing" role="alert"></p></form></section>`;
}
function purchaseForm() {
  const pre = ui.purchase.stockId;
  const lines = ui.purchase.lines || [{ stockId: pre || (state.stock[0] && state.stock[0].id) }];
  const rows = lines.map(l => purchaseRow(l)).join('');
  return `<section class="formpanel" id="purchaseform-wrap"><div class="sectionhead"><div><h2>${t('recordPurchase')}</h2><p>Add everything from this shopping trip. It is recorded once, as one purchase.</p></div><button class="link" data-pclose="1">✕</button></div>
  <form id="purchaseform">
    <div data-rows="purchase">${rows}</div>
    <div class="actions"><button type="button" class="secondary" data-addrow="purchase">+ Add another ingredient</button></div>
    <div class="formgrid">
      <label>How did you pay?<select name="method">${PAY.map(m => `<option>${m}</option>`).join('')}</select></label>
      <label>Date<input name="date" type="date" required value="${today()}"></label>
      <label>Supplier (optional)<input name="supplier" maxlength="60"></label>
      <label>Notes (optional)<input name="notes" maxlength="200"></label>
    </div>
    <p class="panel"><b>Total: <span id="ptotal">${money(0)}</span></b> <span class="muted">Estimated per-package and per-unit costs are shown after you save.</span></p>
    <div class="actions"><button class="primary">Confirm purchase</button><button type="button" class="secondary" data-pclose="1">${t('cancel')}</button></div>
    <p class="danger" data-err="purchase" role="alert"></p></form></section>`;
}
function purchaseRow(l = {}) {
  const s = stockById(l.stockId) || state.stock[0];
  if (!s) return '';
  const qtyLabel = isPackage(s) ? `Packages bought (${esc(s.packLabel || 'pack')})` : 'Quantity bought';
  return `<div class="line formgrid" data-row>
    <label>Ingredient<select name="stockId" data-pick="${esc(s.id)}">${ingOptions(s.id)}</select></label>
    <label>${qtyLabel}<input name="qty" type="number" min="0.01" step="any" value="${esc(l.qty ?? '')}" required></label>
    ${isPackage(s) ? '' : `<label>Unit${unitSelect(s, 'unit', l.unit)}</label>`}
    <label>Total you paid (R)<input name="total" type="number" min="0" step="0.01" value="${esc(l.total ?? '')}" placeholder="Leave blank if not known"></label>
    <button type="button" class="link" data-rmrow>Remove</button></div>`;
}
function checkForm() {
  const rows = state.stock.map(s => isApprox(s)
    ? `<div class="stockrow note"><span><b>${esc(s.name)}</b> <small class="muted">estimate</small></span><select name="lvl:${esc(s.id)}" aria-label="${esc(s.name)} level">${LEVELS.map(l => `<option value="${l}" ${s.level === l ? 'selected' : ''}>${LEVEL_WORDS[l]}</option>`).join('')}</select></div>`
    : `<div class="stockrow note"><span><b>${esc(s.name)}</b> <small class="muted">now: ${r2(num(s.onHand))} ${esc(s.unit)}</small></span><input name="obs:${esc(s.id)}" type="number" min="0" step="any" value="${r2(num(s.onHand))}" aria-label="${esc(s.name)} counted now" style="max-width:130px"></div>`).join('');
  return `<section class="formpanel" id="checkform-wrap"><div class="sectionhead"><div><h2>${t('stockCheck')}</h2><p>Update what you have now. Only what you change is recorded as a correction, not a sale or purchase.</p></div><button class="link" data-cclose="1">✕</button></div>
  <form id="checkform">${rows || '<p>No ingredients to check yet.</p>'}
    <label>Reason for any big change (optional)<input name="note" maxlength="120" placeholder="e.g. spilled, counted again"></label>
    <div class="actions"><button class="primary">Save stock check</button><button type="button" class="secondary" data-cclose="1">${t('cancel')}</button></div>
    <p class="danger" data-err="check" role="alert"></p></form></section>`;
}

/* ---------- Products & Costing tab ---------- */
function costingOf(p) {
  const ing = ingredientCostPerItem(p);
  const missing = (p.batchIngredients || []).filter(r => { const s = stockById(r.stockId); return !s || isApprox(s) || s.avgCost == null; }).map(r => stockName(r.stockId));
  const total = itemCost(p);
  const margin = total != null && p.price > 0 ? Math.round((p.price - total) / p.price * 100) : null;
  return { ing, total, missing, profit: total == null ? null : r2(p.price - total), margin };
}
function productsTab() {
  const cards = state.products.filter(p => !p.archived).map(p => {
    const c = costingOf(p);
    const recipe = (p.batchIngredients || []).map(r => `${r2(num(r.qty))} ${esc(r.unit || '')} ${esc(stockName(r.stockId))}`).join(', ') || 'No ingredients yet';
    return `<article class="panel"><div class="stockrow"><h3>${esc(p.name)}</h3><span class="tag ${c.total == null ? 'pink' : ''}">${c.total == null ? 'Costing incomplete' : 'Costing complete'}</span></div>
      <p>${p.prep === 'batch' ? `Batch of ${p.batchSize} · ${num(p.finished)} ready to sell` : 'Made to order'}</p>
      <div class="stockrow note"><span>Selling price</span><b>${money(p.price)}</b></div>
      <div class="stockrow note"><span>Estimated ingredient cost</span><b>${c.ing == null ? t('notKnown') : money(c.ing)}</b></div>
      <div class="stockrow note"><span>Packaging and extras</span><b>${money(extras(p))}</b></div>
      <div class="stockrow note"><span>Estimated gross profit per item</span><b>${c.profit == null ? t('notKnown') : money(c.profit)}${c.margin != null ? ` (${c.margin}%)` : ''}</b></div>
      ${c.missing.length ? `<p class="danger">Missing costs for: ${esc([...new Set(c.missing)].join(', '))}. Profit is not shown as reliable until these are added.</p>` : ''}
      <p class="muted">Recipe: ${esc(recipe)}</p>
      <div class="actions">${p.prep === 'batch' ? `<button class="secondary" data-batch-open="${esc(p.id)}">${t('makeBatch')}</button>` : ''}<button class="link" data-pedit="${esc(p.id)}">${t('edit')}</button><button class="link" data-pdel="${esc(p.id)}">${t('remove')}</button></div>
      ${ui.batchOpen === p.id ? batchForm(p) : ''}
      ${ui.prodForm && ui.prodForm.edit === p.id ? productForm() : ''}</article>`;
  }).join('');
  return `<div class="sectionhead"><div><h2>${t('products')}</h2><p class="muted">Costs use your recorded ingredient prices. Unknown costs are shown as unknown, not R0.</p></div><button class="primary" data-padd="1">${t('addProduct')}</button></div>
    ${ui.prodForm && !ui.prodForm.edit ? productForm() : ''}
    <div class="grid two">${cards || '<div class="panel"><h3>No products yet</h3><p>Add what you sell, such as Standard kota or Scones. Then list the ingredients for one item or one batch.</p></div>'}</div>`;
}
function batchForm(p) {
  return `<form id="batchform" class="batchform stockrow note" data-pid="${esc(p.id)}" style="margin-top:12px">
    <div><b>Record a batch of ${esc(p.name)}</b><br><small>Ingredients for each batch are taken off your stock automatically.</small></div>
    <div class="actions"><label>Batches<input name="batches" type="number" min="1" step="1" value="1" style="width:90px"></label>
      <label>Items produced (optional)<input name="produced" type="number" min="0" step="1" placeholder="${p.batchSize} per batch" style="width:140px"></label>
      <button class="primary">${t('makeBatch')}</button><button type="button" class="link" data-batch-close="1">${t('cancel')}</button></div>
    <p class="danger" data-err="batch" role="alert"></p></form>`;
}
function productForm() {
  const x = ui.prodForm.edit ? state.products.find(p => p.id === ui.prodForm.edit) || {} : {};
  const rows = (x.batchIngredients && x.batchIngredients.length ? x.batchIngredients : [{}]).map(r => recipeRow(r)).join('');
  return `<section class="formpanel" style="margin-top:12px"><div class="sectionhead"><h2>${x.name ? 'Edit' : 'Add'} product</h2><button class="link" data-pclose2="1">✕</button></div>
  <form id="productform">
    <div class="formgrid">
      <label>Product name<input name="name" required maxlength="60" value="${esc(x.name || '')}" placeholder="e.g. Standard kota"></label>
      <label>Selling price per item (R)<input name="price" type="number" min="0.01" step="0.01" required value="${esc(x.price ?? '')}"></label>
      <label>How is it made?<select name="prep"><option value="made" ${x.prep !== 'batch' ? 'selected' : ''}>Made to order, one item at a time</option><option value="batch" ${x.prep === 'batch' ? 'selected' : ''}>Batch production, made in advance</option></select></label>
      <label>Items per batch (batch only)<input name="batchSize" type="number" min="1" step="1" value="${esc(x.batchSize && x.prep === 'batch' ? x.batchSize : '')}" placeholder="e.g. 12"></label>
      <label>Packaging cost per item (R, optional)<input name="packagingCost" type="number" min="0" step="0.01" value="${esc(x.packagingCost || '')}"></label>
      <label>Other direct cost per item (R, optional)<input name="extraCost" type="number" min="0" step="0.01" value="${esc(x.extraCost || '')}"></label>
    </div>
    <h3>Recipe ${ui.prodForm.edit ? '' : ''}</h3>
    <p class="muted">For made-to-order products this is what one item uses. For batch products it is what one batch uses.</p>
    <div data-rows="recipe">${rows}</div>
    <div class="actions"><button type="button" class="secondary" data-addrow="recipe">+ Add ingredient</button></div>
    <div class="actions"><button class="primary">${t('save')}</button><button type="button" class="secondary" data-pclose2="1">${t('cancel')}</button></div>
    <p class="danger" data-err="product" role="alert"></p></form></section>`;
}
function recipeRow(r = {}) {
  const s = stockById(r.stockId) || state.stock[0];
  if (!s) return '<p class="muted">Add an ingredient first.</p>';
  const unitChoices = isApprox(s) ? `<span class="muted">estimated portion</span><input type="hidden" name="runit" value="${esc(s.unit)}">` : unitSelect(s, 'runit', r.unit);
  return `<div class="line formgrid" data-row>
    <label>Ingredient<select name="rid" data-pick-recipe>${ingOptions(s.id)}</select></label>
    <label>Amount per ${'item or batch'}<input name="rqty" type="number" min="0" step="any" value="${esc(r.qty ?? '')}" required></label>
    <label>Unit${unitChoices}</label>
    <button type="button" class="link" data-rmrow>Remove</button></div>`;
}

/* ---------- Shopping list tab ---------- */
function shoppingTab() {
  const d = ui.shopData;
  const days = [['tomorrow', 'Tomorrow'], ['custom', 'Another day']];
  const targetsRows = state.products.filter(p => !p.archived).map(p => `<label>${esc(p.name)} <small class="muted">expected to sell</small><input type="number" min="0" step="1" data-target="${esc(p.id)}" value="${esc(ui.shop.targets?.[p.id] ?? '')}" placeholder="from sales"></label>`).join('');
  const lines = d ? d.lines.filter(l => l.buy !== 0 || l.note) : [];
  const shopLines = lines.length ? `<div class="tablewrap"><table><thead><tr><th>Ingredient</th><th>Need</th><th>Have</th><th>Buy</th><th>Price</th><th>Est. cost</th></tr></thead><tbody>
    ${lines.map(l => `<tr><td><b>${esc(l.name)}</b>${l.note ? `<br><small class="danger">${esc(l.note)}</small>` : ''}</td><td>${l.need} ${esc(l.unit)}</td><td>${l.have ?? 'estimate'}</td>
    <td>${l.buy == null ? '—' : `<input class="qtyin" type="number" min="0" step="any" value="${l.buy}" data-buy="${esc(l.stockId)}" aria-label="Buy ${esc(l.name)}">`}</td>
    <td>${l.price == null ? t('notKnown') : money(l.price)}</td><td>${l.cost == null ? t('notKnown') : money(l.cost)}</td></tr>`).join('')}</tbody></table></div>` : '<p>Nothing to buy for this plan. Add a target or record sales to see a plan.</p>';
  const basis = d ? d.products.map(p => `<li>${esc(p.name)}: ${p.demand} expected${p.source === 'sales' ? ' (from your last 4 weeks of sales)' : p.source === 'target' ? ' (your target)' : ''}${p.fromStock ? `, ${p.fromStock} already finished` : ''}${p.batches ? `, ${p.batches} batch(es)` : ''}</li>`).join('') : '';
  return `<section class="panel"><h2>${t('shopping')}</h2><p>Based on the day you plan for, your recipes and your current stock. Nothing here changes your stock or money.</p>
    <form id="shopform" class="formgrid">
      <label>Plan for<select name="when">${days.map(([k, l]) => `<option value="${k}" ${ui.shop.when === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>Day (for another day)<input type="date" name="day" value="${esc(ui.shop.day || addDays(today(), 1))}"></label>
      <label>${t('budget')}<input type="number" min="0" step="0.01" name="budget" value="${esc(ui.shop.budget)}" placeholder="e.g. 200"></label>
      <div class="actions wide"><button class="primary">Update plan</button></div>
      <details class="wide"><summary>Expected sales (optional, used when there is not enough sales history)</summary><div class="formgrid">${targetsRows || '<p>No products yet.</p>'}</div></details>
    </form></section>
  ${d ? `<section class="panel section"><h3>Plan for ${esc(d.day)}</h3>
    ${d.budget != null ? `<p class="${d.shortfall > 0 ? 'danger' : ''}">${d.shortfall > 0 ? `Over budget by ${money(d.shortfall)}. Reduce the plan or raise the budget.` : `Within budget. Remaining: ${money(d.remaining)}.`}</p>` : ''}
    ${shopLines}
    <p><b>Known subtotal: ${money(d.subtotal)}</b>${d.incomplete ? ' · Some prices or quantities are not known, so the total may be higher.' : ''}</p>
    ${basis ? `<h3>Why these amounts</h3><ul>${basis}</ul>` : ''}
    ${d.notes.map(n => `<p class="muted">${esc(n)}</p>`).join('')}
    ${lines.length ? `<div class="actions"><button class="primary" data-shop-record="1">Record purchased items</button></div>` : ''}
  </section>` : '<section class="panel section"><p>Choose a plan above to see what to buy.</p></section>'}`;
}
async function loadShopping() {
  const q = new URLSearchParams();
  if (ui.shop.when === 'custom' && ui.shop.day) q.set('day', ui.shop.day);
  if (ui.shop.budget !== '') q.set('budget', ui.shop.budget);
  q.set('targets', JSON.stringify(ui.shop.targets || {}));
  try { ui.shopData = await read('/api/shopping?' + q.toString()); }
  catch (e) { ui.shopData = null; setMsg('stock', e.message); }
  render();
}

/* ---------- History tab ---------- */
function historyTab() {
  const h = ui.history;
  if (!h) { loadHistory(); return '<p>Loading history…</p>'; }
  const f = ui.hfilter;
  const kindsFor = { all: null, purchases: ['purchase'], production: ['produce', 'consume_batch'], consumption: ['consume_sale', 'consume_batch', 'sell_finished'], checks: ['check', 'opening'], corrections: ['reverse'] };
  const rows = h.movements.filter(m => !kindsFor[f] || kindsFor[f].includes(m.kind)).slice(0, 150);
  const name = m => m.ingredientId ? stockName(m.ingredientId) : (state.products.find(p => p.id === m.productId)?.name || 'Item');
  const filters = [['all', 'All'], ['purchases', 'Purchases'], ['production', 'Production'], ['consumption', 'Use'], ['checks', 'Stock checks'], ['corrections', 'Corrections']].map(([k, l]) => `<button class="pill ${f === k ? 'active' : ''}" data-hfilter="${k}">${l}</button>`).join('');
  const purchases = h.purchases.slice(0, 20).map(p => `<div class="stockrow note"><span>${esc(p.date)} · ${p.lines.map(l => `${r2(l.packs ?? l.qty)} ${esc(l.packs != null ? 'pack' : l.unit)} ${esc(l.name)}`).join(', ')} · ${esc(p.method)}${p.supplier ? ' · ' + esc(p.supplier) : ''}</span><b>${money(p.total)}</b></div>`).join('') || '<p>No purchases yet.</p>';
  const checks = h.checks.slice(0, 10).map(c => `<div class="stockrow note"><span>${esc(c.date)} · ${c.lines.map(l => `${esc(l.name)}: ${l.diff == null ? `${LEVEL_WORDS[l.before] || l.before} → ${LEVEL_WORDS[l.after] || l.after}` : `${l.before} → ${l.after} ${esc(l.unit || '')}`}${l.note ? ` (${esc(l.note)})` : ''}`).join('; ')}</span></div>`).join('') || '<p>No stock checks yet.</p>';
  return `<section class="panel"><h2>${t('history')}</h2><p class="muted">Why your stock changed. Estimated quantities are marked as estimates.</p>
    <div class="actions toolbar">${filters}</div>
    <div class="tablewrap"><table><thead><tr><th>Date</th><th>Item</th><th>Change</th><th>Why</th><th>Exact?</th></tr></thead><tbody>
    ${rows.map(m => `<tr><td>${esc(new Date(m.ts).toLocaleDateString('en-ZA'))}</td><td>${esc(name(m))}</td><td>${m.qty > 0 ? '+' : ''}${r2(m.qty)} ${esc(m.unit || '')}</td><td>${esc(MOVE_WORDS[m.kind] || m.kind)}${m.note ? ' · ' + esc(m.note) : ''}</td><td>${m.exact ? 'Measured' : 'Estimated'}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">Nothing here yet.</td></tr>'}
    </tbody></table></div></section>
  <section class="panel section"><h3>Purchases</h3>${purchases}</section>
  <section class="panel section"><h3>Stock checks</h3>${checks}</section>`;
}
async function loadHistory() {
  if (ui.historyLoading) return;
  ui.historyLoading = true;
  try { ui.history = await read('/api/history'); } catch (e) { ui.history = { movements: [], checks: [], purchases: [], productions: [], tx: [] }; setMsg('stock', e.message); }
  ui.historyLoading = false;
  render();
}

/* ---------- Stock actions ---------- */
async function saveIngredient(form, v) {
  const edit = ui.stockForm && ui.stockForm.edit;
  await run(form, 'ing', async () => {
    const body = { name: v.name, category: v.category, unit: v.unit, minQty: v.minQty, tracking: v.tracking };
    if (v.tracking === 'package') { body.packSize = v.packSize; body.packLabel = v.packLabel; }
    if (v.tracking === 'approx') body.level = v.level;
    if (edit) await act('PUT', `/api/ingredients/${edit}`, body);
    else {
      body.onHand = v.onHand; body.totalCost = v.totalCost === '' ? null : v.totalCost; if (v.tracking === 'approx') body.level = v.level;
      await act('POST', '/api/ingredients', body);
    }
    ui.stockForm = null; setMsg('stock', edit ? 'Ingredient updated.' : 'Ingredient added.', true);
    return null;
  });
}
function readLines(form, rowSel = '[data-row]') {
  return [...form.querySelectorAll(rowSel)].map(row => ({
    stockId: row.querySelector('[name=stockId]').value,
    qty: row.querySelector('[name=qty]').value,
    unit: row.querySelector('[name=unit]') ? row.querySelector('[name=unit]').value : undefined,
    total: row.querySelector('[name=total]').value
  }));
}
async function savePurchase(form, v) {
  const lines = readLines(form);
  await run(form, 'purchase', async () => {
    await act('POST', '/api/purchases', { method: v.method, date: v.date, supplier: v.supplier, notes: v.notes, lines });
    ui.purchase = null; setMsg('stock', 'Purchase recorded. Stock and your money records are updated.', true);
    ui.shopData = null; return null;
  });
}
async function saveCheck(form) {
  const lines = [];
  for (const s of state.stock) {
    if (isApprox(s)) { const el = form.querySelector(`[name="lvl:${CSS.escape(s.id)}"]`); if (el && el.value !== s.level) lines.push({ ingredientId: s.id, level: el.value }); }
    else { const el = form.querySelector(`[name="obs:${CSS.escape(s.id)}"]`); if (el && el.value !== '' && num(el.value) !== r2(num(s.onHand))) lines.push({ ingredientId: s.id, observed: el.value }); }
  }
  const note = form.querySelector('[name=note]').value;
  if (!lines.length) { ui.check = null; render(); return toast('No changes to save'); }
  lines.forEach(l => l.note = note);
  await run(form, 'check', async () => {
    await act('POST', '/api/stock-checks', { lines, date: today() });
    ui.check = null; setMsg('stock', `Stock check saved: ${lines.length} item(s) updated. Each change is in History.`, true);
    ui.shopData = null; return null;
  });
}
async function saveProduct(form, v) {
  const rows = [...form.querySelectorAll('[data-row]')].map(row => ({
    stockId: row.querySelector('[name=rid]').value, qty: row.querySelector('[name=rqty]').value, unit: row.querySelector('[name=runit]').value
  }));
  const edit = ui.prodForm && ui.prodForm.edit;
  await run(form, 'product', async () => {
    const body = { name: v.name, price: v.price, prep: v.prep, batchSize: v.batchSize || 1, packagingCost: v.packagingCost || 0, extraCost: v.extraCost || 0, batchIngredients: rows };
    if (edit) await act('PUT', `/api/products/${edit}`, body);
    else await act('POST', '/api/products', body);
    ui.prodForm = null; setMsg('stock', 'Product saved.', true); return null;
  });
}
async function submitBatch(form, v) {
  const pid = form.dataset.pid;
  await run(form, 'batch', async () => {
    const r = await act('POST', '/api/batches', { productId: pid, batches: Math.max(1, Math.floor(num(v.batches))), produced: v.produced === '' ? undefined : v.produced, date: today() });
    ui.batchOpen = null; setMsg('stock', `Recorded ${r.batches} batch(es): ${r.produced} items ready to sell. Ingredients taken off your stock.`, true);
    return null;
  });
}
function recordFromShopping() {
  const d = ui.shopData; if (!d) return;
  ui.purchase = { lines: d.lines.filter(l => l.buy > 0).map(l => ({ stockId: l.stockId, qty: l.buy, unit: l.unit, total: l.cost ?? '' })) };
  ui.stockTab = 'ingredients';
}
async function deleteStock(id) {
  if (!confirm('Delete this ingredient? Ingredients with history or used in a recipe cannot be deleted.')) return;
  try { await act('DELETE', `/api/ingredients/${id}`); setMsg('stock', 'Ingredient deleted.', true); render(); }
  catch (e) { setMsg('stock', e.message); render(); }
}
async function deleteProductAction(id) {
  if (!confirm('Remove this product? Past sales keep their history.')) return;
  try { await act('DELETE', `/api/products/${id}`); setMsg('stock', 'Product removed.', true); render(); }
  catch (e) { setMsg('stock', e.message); render(); }
}

/* ---------- navigation and render ---------- */
const ICONS = {
  home: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/></svg>',
  money: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M16 14.5h2"/></svg>',
  assistant: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  stock: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/></svg>',
  insights: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>'
};
function page() {
  const p = location.hash.slice(1);
  return [...PAGES, 'records'].includes(p) ? p : 'home';
}
function renderNav(p) {
  $('#nav').innerHTML = PAGES.map(k => {
    const on = p === k || (p === 'records' && k === 'money');
    return `<a href="#${k}" class="tab ${on ? 'on' : ''}" ${on ? 'aria-current="page"' : ''}><span class="ico ${k === 'assistant' ? 'mic' : ''}">${ICONS[k]}</span><span>${t(k)}</span></a>`;
  }).join('');
}
function renderLangButton() {
  let b = document.getElementById('lang');
  if (!b) {
    const header = document.querySelector('header') || document.body;
    b = document.createElement('button');
    b.id = 'lang'; b.className = 'link lang-toggle';
    header.appendChild(b);
  }
  b.textContent = lang === 'en' ? 'Sesotho' : 'English';
  b.setAttribute('aria-label', lang === 'en' ? 'Switch to Sesotho' : 'Switch to English');
  b.title = lang === 'en' ? 'Ho sebelisa Sesotho' : 'Switch to English';
  document.documentElement.lang = lang === 'st' ? 'st' : 'en';
}
function renderPage() {
  const p = page();
  renderNav(p);
  renderLangButton();
  const views = { home: homeView, money: moneyView, records: recordsView, assistant: assistantView, stock: stockView, insights: insightsView };
  $('#app').innerHTML = views[p]();
  if (lang === 'st' && p === 'stock') {
    const note = document.createElement('p'); note.className = 'muted'; note.textContent = t('draft');
    $('#app').prepend(note);
  }
}
function render() {
  if (!state) return;
  try { renderPage(); scrollPending(); ensureStockData(); }
  catch (err) {
    console.error(err);
    $('#app').innerHTML = `<section class="panel section"><div class="eyebrow">Something went wrong</div><h3>This page could not be shown.</h3><p>Your saved records are still on the server. Try another page. If this keeps happening, reset the demo data.</p><div class="actions"><button class="primary" data-go="home">Go to home</button><button class="secondary" id="reset">Reset demo data</button></div></section>`;
  }
}
// Loads derived data the Stock page needs; runs at most once per change so a failure cannot loop.
function ensureStockData() {
  if (page() !== 'stock') return;
  if (!ui.shopData && !ui.shopLoading && !ui.shopFailed) loadShoppingSafe();
}
async function loadShoppingSafe() {
  ui.shopLoading = true;
  try { ui.shopData = await read('/api/shopping?' + shopQuery()); }
  catch (e) { ui.shopFailed = true; setMsg('stock', e.message); }
  ui.shopLoading = false;
  render();
}
function shopQuery() {
  const q = new URLSearchParams();
  if (ui.shop.when === 'custom' && ui.shop.day) q.set('day', ui.shop.day);
  if (ui.shop.budget !== '') q.set('budget', ui.shop.budget);
  q.set('targets', JSON.stringify(ui.shop.targets || {}));
  return q.toString();
}
function scrollPending() {
  if (!ui.scrollTo) return;
  const el = document.getElementById(ui.scrollTo);
  ui.scrollTo = null;
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function openPage(p) { if (location.hash === '#' + p) render(); else location.hash = p; }
function onRoute() {
  if (page() === 'records' && !ui.rdata && !ui.rerr) return loadRecords();
  render();
}
function setLang(next) {
  lang = next === 'st' ? 'st' : 'en';
  try { localStorage.setItem('iba.lang', lang); } catch { /* storage may be blocked: the choice simply lasts this visit */ }
  render();
}

/* ---------- events ---------- */
document.addEventListener('click', async e => {
  if (e.target.id === 'lang' || e.target.closest('#lang')) return setLang(lang === 'en' ? 'st' : 'en');
  const b = e.target.closest('button');
  if (!b || !state) return;
  const a = b.dataset;
  if (b.id === 'mic') return toggleRecording();
  if (b.id === 'reset') {
    if (!confirm('Reset to the demo data? A backup of your current data is kept on the server.')) return;
    try {
      const r = await call('POST', '/api/reset', { confirm: 'RESET' });
      state = r.state; Object.assign(ui, { txf: null, quick: null, stockForm: null, purchase: null, check: null, prodForm: null, chat: [], pending: null, shopData: null, history: null, msg: {} });
      render(); toast('Demo data reset. Your old data was backed up.');
    } catch (err) { toast(err.message); }
    return;
  }
  if ('go' in a) { if (a.stab) ui.stockTab = a.stab; return openPage(a.go); }
  if ('demoMenu' in a) { const r = await act('POST', '/api/demo-menu', {}); toast(`Menu added: ${r.products} products, ${r.ingredients} ingredients.`); return render(); }
  if ('add' in a) { ui.txf = { data: {} }; ui.quick = null; ui.scrollTo = 'quicksale'; return openPage('money'); }
  if ('scroll' in a) { ui.scrollTo = a.scroll; return openPage('money'); }
  if ('close' in a) { ui.txf = null; return render(); }
  if ('filter' in a) { ui.filter = a.filter; return render(); }
  if ('edit' in a) { const rec = state.tx.find(x => x.id === a.edit); if (rec) { ui.txf = { edit: rec }; ui.quick = null; ui.scrollTo = 'quicksale'; } return openPage('money'); }
  if ('del' in a) return removeTx(a.del);
  if ('repay' in a) { ui.txf = { data: { type: 'repayment', customer: a.repay, method: 'Cash', name: 'Repayment' } }; ui.quick = null; ui.scrollTo = 'quicksale'; return openPage('money'); }
  if ('quick' in a) { ui.quick = ui.quick === a.quick ? null : a.quick; ui.txf = null; return render(); }
  if ('qcancel' in a) { ui.quick = null; return render(); }
  if ('prompt' in a) return sendChat(a.prompt);
  if ('confirm' in a) return confirmPending();
  if ('reject' in a) { ui.pending = null; ui.chat.push({ role: 'assistant', text: 'Cancelled. No records changed. / E hlakotswe.' }); return render(); }
  if ('useTranscript' in a) { ui.draft = (document.getElementById('transcriptBox')||{}).value || ui.transcript || ui.draft; ui.transcript=''; return render(); }
  if ('clearTranscript' in a) { ui.transcript=''; return render(); }
  if ('rperiod' in a) return setPeriod(a.rperiod);
  if ('print' in a) return window.print();
  // Stock page
  if ('stab' in a) { ui.stockTab = a.stab; if (a.stab === 'shopping' && !ui.shopData) loadShoppingSafe(); return render(); }
  if ('sfilter' in a) { ui.sfilter = a.sfilter; return render(); }
  if ('hfilter' in a) { ui.hfilter = a.hfilter; return render(); }
  if ('sadd' in a) { ui.stockForm = {}; return render(); }
  if ('sedit' in a) { ui.stockForm = { edit: a.sedit }; return render(); }
  if ('sclose' in a) { ui.stockForm = null; return render(); }
  if ('sdel' in a) return deleteStock(a.sdel);
  if ('purchaseOpen' in a) {
    ui.purchase = a.stockid ? { lines: [{ stockId: a.stockid }] } : {};
    ui.stockTab = 'ingredients'; ui.scrollTo = 'purchaseform-wrap'; return render();
  }
  if ('pclose' in a) { ui.purchase = null; return render(); }
  if ('checkOpen' in a) { ui.check = true; ui.stockTab = 'ingredients'; ui.scrollTo = 'checkform-wrap'; return render(); }
  if ('cclose' in a) { ui.check = null; return render(); }
  if ('addrow' in a) {
    const container = b.closest('form').querySelector(`[data-rows="${a.addrow}"]`);
    const html = a.addrow === 'purchase' ? purchaseRow({}) : recipeRow({});
    if (container) container.insertAdjacentHTML('beforeend', html);
    return;
  }
  if ('rmrow' in a) { b.closest('[data-row]').remove(); return updatePurchaseTotal(); }
  if ('padd' in a) { ui.prodForm = {}; return render(); }
  if ('pedit' in a) { ui.prodForm = { edit: a.pedit }; return render(); }
  if ('pclose2' in a) { ui.prodForm = null; return render(); }
  if ('pdel' in a) return deleteProductAction(a.pdel);
  if ('batchOpen' in a) { ui.batchOpen = a.batchOpen; return render(); }
  if ('batchClose' in a) { ui.batchOpen = null; return render(); }
  if ('shopRecord' in a) {
    const buys = {};
    document.querySelectorAll('[data-buy]').forEach(el => { buys[el.dataset.buy] = el.value; });
    if (ui.shopData) {
      ui.purchase = { lines: ui.shopData.lines.filter(l => l.buy !== null && num(buys[l.stockId] ?? l.buy) > 0).map(l => ({ stockId: l.stockId, qty: buys[l.stockId] ?? l.buy, unit: l.unit, total: l.cost ?? '' })) };
    }
    ui.stockTab = 'ingredients'; ui.scrollTo = 'purchaseform-wrap'; return render();
  }
});
function updatePurchaseTotal() {
  const el = document.getElementById('ptotal');
  if (!el) return;
  const totals = [...document.querySelectorAll('#purchaseform [name=total]')].map(i => i.value);
  const known = totals.filter(v => v !== '');
  el.textContent = known.length === totals.length && totals.length ? money(known.reduce((a, v) => a + num(v), 0)) : (known.length ? money(known.reduce((a, v) => a + num(v), 0)) + ' + unknown amounts' : money(0));
}
document.addEventListener('change', e => {
  const el = e.target;
  if (el.matches('[data-pick]')) { const row = el.closest('[data-row]'); row.outerHTML = purchaseRow({ stockId: el.value }); }
  if (el.matches('[data-pick-recipe]')) { const row = el.closest('[data-row]'); row.outerHTML = recipeRow({ stockId: el.value }); }
  if (el.name === 'tracking' && el.closest('#ingredientform')) {
    const tr = el.value, f = el.closest('form');
    f.querySelector('[data-show=package]').hidden = tr !== 'package';
    f.querySelector('[data-show=approx]').hidden = tr !== 'approx';
    f.querySelector('[data-show=measured]').hidden = tr === 'approx';
  }
  if (el.id === 'chatlang') { ui.chatLang = el.value; return render(); }
  if (el.name === 'when' && el.closest('#shopform')) { ui.shop.when = el.value; loadShoppingSafe(); }
});
document.addEventListener('input', e => { if (e.target && e.target.id === 'chatInput') ui.draft = e.target.value; });
document.addEventListener('input', e => {
  const el = e.target;
  if (el.id === 'search') {
    ui.search = el.value;
    const rows = $('#rows');
    if (rows) rows.innerHTML = table(filtered());
  }
  if (el.id === 'ssearch') {
    ui.ssearch = el.value;
    const pos = el.selectionStart;
    render();
    const again = $('#ssearch'); if (again) { again.focus(); again.setSelectionRange(pos, pos); }
  }
  if (el.name === 'total' || el.name === 'qty') updatePurchaseTotal();
});
document.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  const v = Object.fromEntries(new FormData(f));
  if (f.id === 'txform') return submitEntry(f, v);
  if (f.id === 'quickform') return submitSale(f, v);
  if (f.id === 'ingredientform') return saveIngredient(f, v);
  if (f.id === 'purchaseform') return savePurchase(f, v);
  if (f.id === 'checkform') return saveCheck(f);
  if (f.id === 'productform') return saveProduct(f, v);
  if (f.id === 'shopform') {
    if (ui.shop.when === 'custom') ui.shop.day = v.day;
    ui.shop.budget = v.budget || '';
    ui.shop.targets = {};
    f.querySelectorAll('[data-target]').forEach(el => { if (el.value !== '') ui.shop.targets[el.dataset.target] = el.value; });
    ui.shopData = null; return loadShoppingSafe();
  }
  if (f.id === 'recform') { ui.rfrom = v.from || ''; ui.rto = v.to || ''; return loadRecords(); }
  if (f.classList.contains('batchform')) return submitBatch(f, v);
  if (f.id === 'chatForm') return sendChat(v.message);
});
async function init() {
  try { state = await read('/api/state'); }
  catch (e) {
    $('#app').innerHTML = `<section class="panel section"><h3>Could not reach the IBA server</h3><p>${esc(e.message)} Start the server with “node backend/server.js” and reload this page.</p></section>`;
    return;
  }
  call('GET', '/api/ai/status').then(s => { ui.ai = s; render(); }).catch(() => { ui.ai = { advice: false, translate: false, transcribe: false }; render(); });
  window.addEventListener('hashchange', onRoute);
  onRoute();
}
init();

/* ---------- AI: understanding messages, chat in English or Sesotho, voice input, and the status note ---------- */
const MIC_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
function aiNote() {
  if (!ui.ai) return 'Checking which smart features are available...';
  const st = ui.ai.speech && ui.ai.speech.st ? ui.ai.speech.st : 'st-ZA';
  if (ui.ai.advice) return `Smart answers: on (${ui.ai.model}). Translation: ${ui.ai.translate ? 'on' : 'off'}. Voice: ${ui.ai.transcribe ? 'server ('+st+')' : (browserSpeechAvailable() ? 'this browser' : 'off')}. Confirm before saving.`;
  return `Smart answers are off. Simple local answers and transaction capture still work. Voice: ${ui.ai.transcribe ? 'server ('+st+')' : (browserSpeechAvailable() ? 'this browser' : 'off')}.`;
}
// Record-style messages (an amount, or a batch) go through the same operations as the forms.
const isRecordText = en => /\bR\s*\d/i.test(en) || !!batchRequest(en);

// Translates assistant messages added since `from` into Sesotho, keeping the English underneath.
async function addSesothoReplies(from) {
  for (let i = from; i < ui.chat.length; i++) {
    const m = ui.chat[i];
    if (m.role !== 'assistant' || m.alt) continue;
    try {
      const r = await call('POST', '/api/ai/translate', { text: m.text, from: 'en', to: 'st' });
      m.alt = m.text; m.text = r.text;
    } catch (e) {
      m.alt = m.text; m.text = m.text + ' (Sesotho translation not available: ' + e.message + ')';
    }
  }
}

function detectLang(text){
  const q = String(text||'').toLowerCase();
  const stHits = (q.match(/\b(ke|hae|reka|rekisitse|rekile|phaello|bekeng|kahoo|makoenya|oli|phofo|litara|tjhelete|e kae|joang|ka|le|hona|kajeno|bakae)\b/g)||[]).length;
  const enHits = (q.match(/\b(i|sold|bought|profit|today|week|how|much|stock|buy|sell|spent|expense|for|each)\b/g)||[]).length;
  if (stHits > enHits) return 'st';
  if (enHits > stHits) return 'en';
  return ui.chatLang === 'st' ? 'st' : 'en';
}
async function sendChat(text) {
  text = (text || '').trim();
  if (!text || ui.busy) return;
  ui.draft = ''; ui.transcript = '';
  ui.chat.push({ role: 'user', text });
  if (ui.pending) { ui.chat.push({ role: 'assistant', text: 'Please confirm or cancel the entry above first.' }); ui.chat = ui.chat.slice(-30); return render(); }
  ui.busy = true; render();
  try {
    if (ui.ai && ui.ai.understand) {
      // Claude reads the message (English, Sesotho or mixed) and proposes a record. Nothing is saved here.
      const r = await call('POST', '/api/ai/extract', { message: text, date: today() });
      if (r.proposal) {
        ui.pending = r.proposal.batch
          ? { batch: true, productId: r.proposal.productId, productName: r.proposal.productName, batches: r.proposal.batches }
          : r.proposal;
        ui.chat.push({ role: 'assistant', text: 'I found this. Check it, then confirm to save. Nothing is saved yet.' });
      } else if ((r.intent === 'record' || r.intent === 'batch') && r.questions && r.questions.length) {
        ui.chat.push({ role: 'assistant', text: r.questions.join(' ') });
      } else {
        const c = await call('POST', '/api/ai/chat', { message: text, lang: ui.chatLang });
        ui.chat.push({ role: 'assistant', text: c.reply, alt: c.english || null });
        if (c.note) ui.chat.push({ role: 'assistant', text: c.note });
      }
    } else {
      // Simple local rules when the smart service is off
      const req = batchRequest(text);
      if (req && req.product) {
        ui.pending = { batch: true, productId: req.product.id, productName: req.product.name, batches: req.count };
        ui.chat.push({ role: 'assistant', text: 'I found this batch. Check it, then confirm to save.' });
      } else {
        ui.chat.push({ role: 'assistant', text: answer(text) });
      }
    }
  } catch (e) {
    const local = answer(text);
    ui.chat.push({ role: 'assistant', text: 'Smart service unavailable: ' + e.message });
    ui.chat.push({ role: 'assistant', text: local });
  } finally { ui.busy = false; }
  ui.chat = ui.chat.slice(-30);
  render();
}

// Voice: the recording is sent to the server, and the words go into the message box for checking.
function transcribeAudio(blob, mime) {
  const reader = new FileReader();
  reader.onloadend = async () => {
    const audio = String(reader.result || '').split(',')[1] || '';
    try {
      const lang = ui.chatLang;
      const r = await call('POST', '/api/ai/transcribe', { audio, mime, lang });
      ui.transcript = r.text || '';
      ui.draft = r.text || ui.draft;
      toast(r.text ? (r.note || 'Transcription ready. Review or edit it, then Send.') : 'Nothing was heard. Try again or type your message.');
    } catch (e) { toast(e.message + ' You can type the message instead.'); }
    render();
  };
  reader.readAsDataURL(blob);
}
