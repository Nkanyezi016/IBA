'use strict';
/* IBA: Intelligent Business Assistant. Frontend (talks to the IBA server). */
const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const PAGES = ['Home', 'Money', 'Assistant', 'Stock', 'Insights'];
const SALES = ['sale', 'credit'];
const METHODS = ['Cash', 'Card', 'EFT', 'Credit'];
const TYPES = ['sale', 'credit', 'repayment', 'expense', 'purchase'];
const LABELS = { sale: 'Sale', credit: 'Credit sale', repayment: 'Repayment', expense: 'Expense', purchase: 'Ingredient purchase' };
const LOW = 25; // ingredient is "running low" at or below this % of its full quantity

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => (v === '' || v == null || !Number.isFinite(Number(v))) ? 0 : Number(v);
const r2 = n => Math.round(n * 100) / 100;
const money = n => new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR' }).format(num(n));
const shortR = n => 'R' + Math.round(num(n)).toLocaleString('en-ZA');
const label = t => LABELS[t] || t;
const iso = d => d.toLocaleDateString('en-CA');
const today = () => iso(new Date());
const dayOf = s => new Date(s + 'T00:00');
const addDays = (s, n) => { const d = dayOf(s); d.setDate(d.getDate() + n); return iso(d); };
const wdIndex = s => (dayOf(s).getDay() + 6) % 7; // Monday = 0
const weekStart = s => addDays(s, -wdIndex(s));
const monthStart = s => s.slice(0, 8) + '01';
const pctChange = (a, b) => b > 0 ? Math.round((a - b) / b * 100) : null;

/* ---------- server ---------- */
let state = null;
async function api(method, path, body) {
  const res = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}
function save() {
  return api('PUT', '/api/state', state).catch(e => toast('Could not save: ' + e.message));
}

/* ---------- UI state ---------- */
const ui = {
  filter: 'all', search: '', txf: null, sf: null, pf: null, prodOpen: false,
  quick: null, chat: [], pending: null, recording: false, recorder: null, stream: null, audio: null,
  rfrom: '', rto: '', rdata: null, rerr: '', batchErr: ''
};

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.style.display = 'block';
  clearTimeout(window.tt);
  window.tt = setTimeout(() => { t.style.display = 'none'; }, 3000);
}
function fail(id, msg) { const el = $('#' + id); if (el) el.textContent = msg; }

/* ---------- ingredients and products ---------- */
const stockName = id => state.stock.find(x => x.id === id)?.name || 'Removed ingredient';
const levelPct = s => s.fullQty > 0 ? Math.max(0, Math.min(100, Math.round(num(s.onHand) / num(s.fullQty) * 100))) : 0;
const isLow = s => levelPct(s) <= LOW;
const batchCost = p => (p.batchIngredients || []).reduce((a, r) => {
  const s = state.stock.find(x => x.id === r.stockId);
  return a + (s ? num(r.qty) * num(s.cost) : 0);
}, 0);
const itemCost = p => r2(batchCost(p) / Math.max(1, num(p.batchSize)));

/* ---------- money rules ---------- */
function totals(list) {
  const sum = types => list.filter(x => types.includes(x.type)).reduce((a, x) => a + num(x.amount), 0);
  const sales = sum(SALES);
  const cost = list.filter(x => SALES.includes(x.type)).reduce((a, x) => a + num(x.cost), 0);
  const paid = sum(['sale', 'repayment']);
  const debt = sum(['credit']) - sum(['repayment']);
  const expenses = sum(['expense']), purchases = sum(['purchase']);
  return {
    sales, cost, paid, debt, expenses, purchases,
    gross: sales - cost, profit: sales - cost - expenses,
    cash: paid - expenses - purchases,
    missing: list.some(x => SALES.includes(x.type) && (x.cost == null || x.cost === ''))
  };
}
function owesError(list) {
  const bal = {};
  for (const t of list) if (['credit', 'repayment'].includes(t.type))
    bal[t.customer] = (bal[t.customer] || 0) + (t.type === 'credit' ? num(t.amount) : -num(t.amount));
  return Object.values(bal).some(v => v < -0.001) ? 'Repayments cannot be more than the customer owes.' : '';
}
function validate(x, exceptId) {
  if (!(num(x.amount) > 0)) return 'Enter an amount above zero.';
  if (x.method === 'Credit' && x.type === 'sale') x.type = 'credit';
  if (['credit', 'repayment'].includes(x.type) && !x.customer) return 'Enter a customer name.';
  if (x.type === 'credit') x.method = 'Credit';
  else if (x.method === 'Credit') return 'Choose Cash, Card or EFT for a payment received.';
  return owesError(state.tx.filter(t => t.id !== exceptId).concat(x));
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
    m[k] = m[k] || { name: k, units: 0, revenue: 0, cost: 0 };
    m[k].units += num(x.qty) || 1;
    m[k].revenue += num(x.amount);
    m[k].cost += num(x.cost);
  }
  return Object.values(m).map(p => ({ ...p, profit: r2(p.revenue - p.cost) })).sort((a, b) => b.profit - a.profit);
}
function outflows() {
  const m = {};
  for (const x of state.tx) if (['expense', 'purchase'].includes(x.type)) {
    const k = x.name || 'Other';
    m[k] = (m[k] || 0) + num(x.amount);
  }
  return Object.entries(m).sort((a, b) => b[1] - a[1]);
}
function demand() {
  const now = today(), names = state.products.map(p => p.name);
  const back = Array.from({ length: 28 }, (_, i) => addDays(now, -(i + 1)));
  return WD.map((w, wi) => {
    const dates = back.filter(d => wdIndex(d) === wi);
    const cells = names.map(n => {
      const units = state.tx
        .filter(x => SALES.includes(x.type) && x.name === n && dates.includes(x.date))
        .reduce((a, x) => a + (num(x.qty) || 1), 0);
      return Math.ceil(units / Math.max(1, dates.length));
    });
    return { w, cells };
  });
}
function periodCompare() {
  const now = today(), wk = weekStart(now);
  const inRange = (a, b) => state.tx.filter(x => x.date >= a && x.date <= b);
  const mStart = monthStart(now), prevEnd = addDays(mStart, -1), prevStart = monthStart(prevEnd);
  return {
    wk1: totals(inRange(wk, now)), wk0: totals(inRange(addDays(wk, -7), addDays(wk, -1))),
    m1: totals(inRange(mStart, now)), m0: totals(inRange(prevStart, prevEnd))
  };
}
function creditBalances() {
  const map = {};
  for (const x of state.tx) if (['credit', 'repayment'].includes(x.type))
    map[x.customer] = (map[x.customer] || 0) + (x.type === 'credit' ? num(x.amount) : -num(x.amount));
  return Object.entries(map).filter(([, v]) => v > 0.001);
}
function productIn(text) {
  const q = text.toLowerCase();
  return state.products.find(p => q.includes(p.name.toLowerCase())) || null;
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
  return `<div class="tablewrap"><table><thead><tr><th>Entry</th><th>Type</th><th>Payment</th><th>Date</th><th>Amount</th><th>Actions</th></tr></thead><tbody>${rows.map(x => `<tr><td><b>${esc(x.qty ? x.qty + ' × ' : '')}${esc(x.name)}</b>${x.customer ? `<br><small>${esc(x.customer)}</small>` : ''}</td><td><span class="tag ${x.type === 'credit' ? 'pink' : ''}">${esc(label(x.type))}</span></td><td>${esc(x.method)}</td><td>${esc(x.date)}</td><td>${money(x.amount)}</td><td><button class="link" data-edit="${esc(x.id)}">Edit</button> <button class="link" data-del="${esc(x.id)}">Delete</button></td></tr>`).join('') || '<tr><td colspan="6" class="empty">No transactions yet.</td></tr>'}</tbody></table></div>`;
}
function actionCards(list) {
  return list.map(a => `<article class="panel"><h3>${esc(a.h)}</h3><p>${esc(a.p)}</p>${a.go ? `<button class="link" data-go="${a.go}">Open ${a.go[0].toUpperCase() + a.go.slice(1)} →</button>` : ''}</article>`).join('');
}
function recommendations() {
  const list = [], now = today(), busy = busiestDay(), all = totals(state.tx);
  if (busy != null) {
    if (wdIndex(addDays(now, 1)) === busy) list.push({ h: 'Prepare for tomorrow', p: `${WD[busy]} is usually your busiest day. Check your ingredient stock before closing.`, go: 'stock' });
    else list.push({ h: 'Know your busy days', p: `${WD[busy]} is usually your busiest day.`, go: 'insights' });
  }
  const low = state.stock.filter(isLow);
  if (low.length) list.push({ h: 'Restock low items', p: `${low.map(x => x.name).join(', ')} ${low.length > 1 ? 'are' : 'is'} running low.`, go: 'stock' });
  if (all.debt > 0.001) list.push({ h: 'Collect outstanding payments', p: `You have ${money(all.debt)} in outstanding customer payments.`, go: 'money' });
  if (all.missing) list.push({ h: 'Add food costs', p: 'Some sales have no food cost, so profit may be overstated.', go: 'money' });
  return list.length ? list.slice(0, 3) : [{ h: 'You are on track', p: 'Nothing needs attention right now.' }];
}

/* ---------- page: Home ---------- */
function homeView() {
  const now = today(), todayList = state.tx.filter(x => x.date === now);
  const t = totals(todayList), all = totals(state.tx);
  const h = new Date().getHours();
  const greet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const dateLabel = new Date().toLocaleDateString('en-ZA', { weekday: 'long', day: 'numeric', month: 'long' });
  const weekDates = Array.from({ length: 7 }, (_, i) => addDays(weekStart(now), i));
  const weekVals = weekDates.map(d => totals(state.tx.filter(x => x.date === d)).sales);
  const pay = METHODS.map(m => ({ m, v: todayList.filter(x => ['sale', 'credit', 'repayment'].includes(x.type) && x.method === m).reduce((a, x) => a + num(x.amount), 0) }));
  const payMax = Math.max(1, ...pay.map(p => p.v));
  return `
  <section class="hero"><div><div class="eyebrow">${esc(dateLabel)}</div><h1>${greet}!</h1><p>Here's how your business is doing today.</p>
    <div class="actions"><button class="primary" data-go="money">Record a sale</button><button class="secondary" data-go="assistant">Talk to IBA →</button></div></div></section>
  <div class="grid five section">
    ${metric("Today's sales", t.sales, t.sales ? 'Including credit sales' : 'No sales recorded yet')}
    ${metric('Estimated profit', t.profit, t.missing ? 'Some food costs missing' : 'After food costs and expenses')}
    ${metric('Money received', t.paid, 'Cash, card and EFT today')}
    ${metric("Today's expenses", t.expenses, 'Recorded today')}
    ${metric('Outstanding debt', all.debt, 'Owed by customers', true)}
  </div>
  <div class="grid two section">
    <div class="panel"><h3>Sales this week</h3>${bars(weekDates.map((d, i) => ({ label: WD[i], value: weekVals[i], title: d })))}</div>
    <div class="panel"><h3>Today's payments</h3>${pay.map(p => `<div class="paybar"><span>${p.m}</span><div class="bar"><span style="width:${p.v / payMax * 100}%"></span></div><b>${money(p.v)}</b></div>`).join('')}<p class="muted">Credit means sales on account, not money received yet.</p></div>
  </div>
  <section class="section"><div class="sectionhead"><h2>Recommended actions</h2></div><div class="grid two">${actionCards(recommendations())}</div></section>
  <section class="section"><div class="sectionhead"><h2>Recent transactions</h2><button class="link" data-go="money">View all →</button></div><div class="panel">${table(state.tx.slice(-5).reverse())}</div></section>`;
}

/* ---------- page: Money ---------- */
function filtered() {
  return state.tx.filter(x => (ui.filter === 'all' || x.type === ui.filter) &&
    `${x.name} ${x.customer || ''} ${x.method}`.toLowerCase().includes(ui.search.toLowerCase())).slice().reverse();
}
function quickForm() {
  const p = state.products.find(x => x.id === ui.quick);
  if (!p) { ui.quick = null; return ''; }
  return `<form id="quickform" class="formgrid quick">
    <label>Quantity<input name="qty" type="number" min="1" step="1" value="1" required></label>
    <label>Amount (R, blank = price × quantity)<input name="amount" type="number" min="0.01" step="0.01" placeholder="${p.price}"></label>
    <label>Payment<select name="method">${METHODS.map(m => `<option>${m}</option>`).join('')}</select></label>
    <label>Customer (credit only)<input name="customer" maxlength="60" placeholder="e.g. Thabo"></label>
    <div class="actions wide"><button class="primary">Save ${esc(p.name)}</button><button type="button" class="secondary" data-qcancel="1">Cancel</button></div>
    <p class="wide danger" id="quickerror" role="alert"></p></form>`;
}
function creditRows() {
  const rows = creditBalances();
  return rows.length ? rows.map(([k, v]) => `<div class="stockrow note"><span><b>${esc(k || 'Unnamed')}</b></span><span>${money(v)} <button class="link" data-repay="${esc(k)}">Record repayment</button></span></div>`).join('')
    : '<p>No outstanding customer balances.</p>';
}
function profitPanel(a) {
  const rows = [['Sales', a.sales], ['Food cost of sales', -a.cost], ['Gross profit', a.gross], ['Operating expenses', -a.expenses], ['Estimated profit', a.profit], ['Cash position', a.cash]];
  return `<div class="panel"><h3>Profit calculation</h3>${rows.map(([n, v]) => `<div class="stockrow note"><span>${n}</span><b>${money(v)}</b></div>`).join('')}
    <p class="muted">${a.missing ? 'Some sales have no food cost, so profit may be overstated. ' : ''}Cash position = money received − expenses − ingredient purchases. It is not your bank balance.</p></div>`;
}
function txForm() {
  const f = ui.txf, x = f.edit || f.data || {}, type = x.type || 'sale';
  return `<section class="formpanel"><div class="sectionhead"><div><h2>${f.edit ? 'Edit' : 'New'} entry</h2><p>Use this for expenses, repayments, custom sales or corrections.</p></div><button class="link" data-close="1">✕</button></div>
  <form id="txform"><div class="formgrid">
    <label>Entry type<select name="type">${TYPES.map(t => `<option value="${t}" ${type === t ? 'selected' : ''}>${label(t)}</option>`).join('')}</select></label>
    <label>Description<input name="name" required maxlength="100" value="${esc(x.name || '')}" placeholder="e.g. Standard kota, Transport"></label>
    <label>Amount (R)<input name="amount" type="number" min="0.01" step="0.01" required value="${esc(x.amount ?? '')}"></label>
    <label>Payment method<select name="method">${METHODS.map(m => `<option ${x.method === m ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
    <label>Date<input name="date" type="date" required value="${esc(x.date || today())}"></label>
    <label>Customer name (credit and repayments)<input name="customer" maxlength="60" value="${esc(x.customer || '')}" placeholder="e.g. Thabo"></label>
    <label>Food cost (sales only, R)<input name="cost" type="number" min="0" step="0.01" value="${esc(x.cost ?? '')}" placeholder="Leave blank if unknown"></label>
  </div><div class="actions"><button class="primary">Save entry</button><button type="button" class="secondary" data-close="1">Cancel</button></div>
  <p class="danger" id="formerror" role="alert"></p></form></section>`;
}
function moneyView() {
  const all = totals(state.tx);
  const filters = ['all', ...TYPES].map(x => `<button class="pill ${ui.filter === x ? 'active' : ''}" data-filter="${x}">${x === 'all' ? 'All' : label(x)}</button>`).join('');
  return hero('Your money', 'Know where every rand goes.', 'Record a sale in seconds, then track expenses, payments and customer credit.',
    '<div class="actions"><button class="secondary" data-go="records">Financial records →</button></div>') +
  `<div class="grid section">${metric('Sales', all.sales, 'All recorded sales')}${metric('Money received', all.paid, 'Cash, card and EFT')}${metric('Estimated profit', all.profit, all.missing ? 'Some food costs missing' : 'After food costs and expenses')}${metric('Outstanding credit', all.debt, 'Still to collect', true)}</div>
  <section class="panel section"><div class="sectionhead"><h3>Quick sale</h3><span class="muted">Choose a product, then save</span></div>
    <div class="actions">${state.products.map(p => `<button class="pill ${ui.quick === p.id ? 'active' : ''}" data-quick="${p.id}">${esc(p.name)} · ${money(p.price)}</button>`).join('')}<button class="pill" data-add="1">Other entry</button></div>
    ${ui.quick ? quickForm() : ''}</section>
  <div class="grid two section"><div class="panel"><h3>Credit book</h3>${creditRows()}</div>${profitPanel(all)}</div>
  ${ui.txf ? txForm() : ''}
  <section class="panel section"><div class="sectionhead"><h3>Transaction history</h3><input id="search" aria-label="Search transactions" placeholder="Search records" value="${esc(ui.search)}" style="max-width:240px"></div>
    <div class="actions toolbar">${filters}</div><div id="rows">${table(filtered())}</div></section>`;
}

/* ---------- page: Financial records ---------- */
function recordsView() {
  const d = ui.rdata;
  const period = ui.rfrom || ui.rto ? `${ui.rfrom || 'start'} to ${ui.rto || 'today'}` : 'All recorded dates';
  const qs = `from=${encodeURIComponent(ui.rfrom)}&to=${encodeURIComponent(ui.rto)}`;
  const row = (n, v, strong = false) => `<div class="stockrow note"><span>${esc(n)}</span><b>${strong ? '<strong>' : ''}${money(v)}${strong ? '</strong>' : ''}</b></div>`;
  const body = !d ? `<p>${ui.rerr ? esc(ui.rerr) : 'Loading records…'}</p>` : `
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
        ${row('Food cost of sales', d.costOfSales)}${row('Gross profit', d.grossProfit)}
        ${row('Operating expenses', d.expenses)}${d.expenseBreakdown.map(e => row('  ' + e.name, e.amount)).join('')}
        ${row('Ingredient purchases', d.purchases)}${d.purchaseBreakdown.map(e => row('  ' + e.name, e.amount)).join('')}
        ${row('Estimated profit', d.estimatedProfit, true)}${row('Cash position', d.cashPosition)}
      </section>
    </div>
    <section class="panel section"><h3>Customer balances</h3>
      ${d.outstandingCredit.length ? d.outstandingCredit.map(c => row(c.customer || 'Unnamed', c.balance)).join('') : '<p>No outstanding customer balances.</p>'}</section>
    <section class="panel section"><h3>Ledger</h3><div class="tablewrap"><table><thead><tr><th>Date</th><th>Type</th><th>Entry</th><th>Customer</th><th>Payment</th><th>Amount</th></tr></thead><tbody>
      ${d.ledger.map(l => `<tr><td>${esc(l.date)}</td><td>${esc(label(l.type))}</td><td>${esc(l.qty ? l.qty + ' × ' : '')}${esc(l.entry)}</td><td>${esc(l.customer)}</td><td>${esc(l.method)}</td><td>${money(l.amount)}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">No entries in this period.</td></tr>'}
      </tbody></table></div></section>`;
  return `<section class="hero"><div><div class="eyebrow">Financial records</div><h1>Statement</h1><p>${esc(period)}. Use this for formal records, banks or tax.</p></div></section>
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

/* ---------- page: Stock ---------- */
function stockEditor() {
  const x = ui.sf.edit ? state.stock.find(s => s.id === ui.sf.edit) || {} : {};
  return `<section class="formpanel"><h2>${ui.sf.edit ? 'Update' : 'Add'} ingredient</h2><p>Quantities are what you have on hand, in your own units. Estimated prices are for demo only.</p>
  <form id="stockform"><div class="formgrid">
    <label>Ingredient<input name="name" required maxlength="60" value="${esc(x.name || '')}"></label>
    <label>Unit<input name="unit" required maxlength="20" value="${esc(x.unit || '')}" placeholder="bag, loaf, kg, piece"></label>
    <label>Quantity on hand<input name="onHand" type="number" min="0" step="any" required value="${esc(x.onHand ?? '')}"></label>
    <label>Full quantity (after a full restock)<input name="fullQty" type="number" min="0" step="any" required value="${esc(x.fullQty ?? '')}"></label>
    <label>Your cost per unit (R)<input name="cost" type="number" min="0" step="0.01" required value="${esc(x.cost ?? '')}"></label>
    <label>Estimated market price per unit (R, demo)<input name="estPrice" type="number" min="0" step="0.01" value="${esc(x.estPrice ?? '')}"></label>
  </div><div class="actions"><button class="primary">Save ingredient</button><button type="button" class="secondary" data-sclose="1">Cancel</button></div>
  <p class="danger" id="stockError" role="alert"></p></form></section>`;
}
function purchaseForm() {
  const pre = state.stock.find(s => s.id === ui.pf.id) || state.stock[0];
  if (!pre) return '';
  return `<section class="formpanel"><div class="sectionhead"><div><h2>Record ingredient purchase</h2><p>Adds to stock and to your money records.</p></div><button class="link" data-pclose="1">✕</button></div>
  <form id="purchaseform"><div class="formgrid">
    <label>Ingredient<select name="stockId">${state.stock.map(x => `<option value="${esc(x.id)}" ${x.id === pre.id ? 'selected' : ''}>${esc(x.name)} (${esc(x.unit)})</option>`).join('')}</select></label>
    <label>Quantity bought<input name="qty" type="number" min="0.01" step="any" required></label>
    <label>Price per unit paid (R)<input name="cost" type="number" min="0" step="0.01" required value="${pre.cost}"></label>
    <label>Date<input name="date" type="date" required value="${today()}"></label>
  </div><p class="muted">Estimated market price for ${esc(pre.name)}: ${pre.estPrice ? money(pre.estPrice) + ' per ' + esc(pre.unit) + ' (demo)' : 'not set'}</p>
  <div class="actions"><button class="primary">Save purchase</button><button type="button" class="secondary" data-pclose="1">Cancel</button></div>
  <p class="danger" id="purchaseError" role="alert"></p></form></section>`;
}
function productForm() {
  const opts = state.stock.map(s => `<option value="${esc(s.id)}">${esc(s.name)} (${esc(s.unit)})</option>`).join('');
  return `<section class="formpanel"><h2>Add product</h2><p>Enter the ingredients for one batch. Food cost per item is worked out from ingredient prices.</p>
  <form id="prodform"><div class="formgrid">
    <label>Product name<input name="name" required maxlength="60" placeholder="e.g. Standard kota"></label>
    <label>Selling price per item (R)<input name="price" type="number" min="0.01" step="0.01" required></label>
    <label>Items per batch<input name="batchSize" type="number" min="1" step="1" required placeholder="e.g. 10"></label>
    <span></span>
    ${[0, 1, 2].map(i => `<label>Ingredient ${i + 1}<select name="ing${i}"><option value="">None</option>${opts}</select></label><label>Amount used per batch<input name="qty${i}" type="number" min="0" step="any" placeholder="e.g. 5"></label>`).join('')}
  </div><div class="actions"><button class="primary">Save product</button><button type="button" class="secondary" data-pcancel="1">Cancel</button></div>
  <p class="danger" id="prodError" role="alert"></p></form></section>`;
}
function batchPanel() {
  if (!state.products.length) return '<p>Add a product below to record batches.</p>';
  return state.products.map(p => {
    const uses = (p.batchIngredients || []).map(r => `${r2(num(r.qty))} ${esc(state.stock.find(s => s.id === r.stockId)?.unit || '')} ${esc(stockName(r.stockId))}`).join(', ') || 'no ingredients listed';
    return `<form class="batchform stockrow note" data-pid="${esc(p.id)}"><div><b>${esc(p.name)}</b><br><small>One batch = ${p.batchSize} items. Uses: ${uses}.</small></div>
      <div class="actions"><input name="batches" type="number" min="1" step="1" value="1" aria-label="Number of batches" style="width:90px;min-height:40px"><button class="primary">Record batch</button></div></form>`;
  }).join('') + `<p class="danger" id="batchError" role="alert">${esc(ui.batchErr)}</p>`;
}
function stockView() {
  const low = state.stock.filter(isLow);
  const cost = state.stock.reduce((a, x) => a + num(x.onHand) * num(x.cost), 0);
  const market = state.stock.reduce((a, x) => a + num(x.onHand) * num(x.estPrice), 0);
  const cards = state.stock.map(x => {
    const low1 = isLow(x), pct = levelPct(x);
    return `<article class="panel"><div class="stockrow"><h3>${esc(x.name)}</h3><span class="tag ${low1 ? 'pink' : ''}">${low1 ? 'Running low' : 'In stock'}</span></div>
      <p>${r2(num(x.onHand))} ${esc(x.unit)} on hand · your cost ${money(x.cost)} per ${esc(x.unit)}</p>
      <p class="muted">Estimated market price: ${x.estPrice ? money(x.estPrice) + ' per ' + esc(x.unit) + ' (demo)' : 'not set'}</p>
      <div class="bar"><span style="width:${pct}%"></span></div><p>${pct}% of a full stock</p>
      <div class="actions"><button class="secondary" data-adj="${esc(x.id)}" data-d="-25">Used 25%</button><button class="secondary" data-adj="${esc(x.id)}" data-d="25">Added 25%</button>
      <button class="link" data-purchase="${esc(x.id)}">Record purchase</button><button class="link" data-sedit="${esc(x.id)}">Edit</button><button class="link" data-sdel="${esc(x.id)}">Remove</button></div></article>`;
  }).join('');
  const products = state.products.map(p => {
    const c = itemCost(p), uses = (p.batchIngredients || []).map(r => `${r2(num(r.qty))} × ${esc(stockName(r.stockId))}`).join(', ') || 'No ingredients listed';
    return `<article class="panel"><h3>${esc(p.name)}</h3><p>Price ${money(p.price)} · food cost ${money(c)} · profit ${money(p.price - c)} per item</p><p class="muted">Per batch of ${p.batchSize}: ${uses}</p><div class="actions"><button class="link" data-pdel="${esc(p.id)}">Remove</button></div></article>`;
  }).join('');
  const batchLog = state.batches.slice(-5).reverse().map(b => `<div class="stockrow note"><span>${esc(b.date)} · ${b.batches} × ${esc(b.productName)} (${b.items} items)</span><b>${money(b.ingredientCost)} ingredients</b></div>`).join('') || '<p>No batches recorded yet.</p>';
  return hero('Your ingredients', 'Know what you have.', 'Record a batch and the ingredients it used are taken off automatically.') +
  `<div class="grid three section"><article class="metric"><small>Ingredients</small><strong>${state.stock.length}</strong><small>Tracked</small></article>
    <article class="metric"><small>Running low</small><strong class="accent">${low.length}</strong><small>At 25% or less</small></article>
    <article class="metric"><small>Stock value</small><strong>${money(cost)}</strong><small>At your costs · market ${money(market)} (demo)</small></article></div>
  <section class="panel section"><h3>Make a batch</h3><p>Tell IBA you made a batch. Ingredients for each batch are taken off your stock.</p>${batchPanel()}</section>
  <section class="panel section"><h3>Low stock and recommended purchases</h3>
    ${low.length ? low.map(x => `<div class="stockrow note"><span><b>${esc(x.name)}</b> · ${levelPct(x)}% left · suggested: restock 1 ${esc(x.unit)}${x.estPrice ? ' (about ' + money(x.estPrice) + ' market, demo)' : ''}</span><button class="primary" data-purchase="${esc(x.id)}">Record purchase</button></div>`).join('') : '<p>Nothing is running low.</p>'}</section>
  ${ui.pf ? purchaseForm() : ''}
  <div class="sectionhead section"><h2>Ingredient cupboard</h2><button class="primary" data-sadd="1">+ Add ingredient</button></div>
  ${ui.sf ? stockEditor() : ''}
  <div class="grid two">${cards || '<p>No ingredients added yet.</p>'}</div>
  <div class="sectionhead section"><h2>Products and batch recipes</h2><button class="primary" data-padd="1">+ Add product</button></div>
  ${ui.prodOpen ? productForm() : ''}
  <div class="grid two">${products || '<p>No products yet.</p>'}</div>
  <section class="panel section"><h3>Recent batches</h3>${batchLog}</section>`;
}

/* ---------- page: Assistant ---------- */
function pendingCard() {
  const p = ui.pending;
  return `<div class="bubble assistant"><b>Review proposed entry</b><p>${esc(label(p.type))} · ${money(p.amount)} · ${esc(p.name)} · ${esc(p.method)}${p.customer ? ' · ' + esc(p.customer) : ''}</p>
    ${p.cost == null && p.type === 'sale' ? '<p>Food cost is unknown, so profit for this sale is incomplete.</p>' : ''}
    <div class="actions"><button class="primary" data-confirm="1">Confirm</button><button class="secondary" data-reject="1">Cancel</button></div></div>`;
}
function assistantView() {
  const msgs = ui.chat.length ? ui.chat : [{ role: 'assistant', text: 'Dumela! Try “sale R120 cash”, “expense R50 transport”, “credit R40 for Thabo”, “I made 2 batches of Standard kota”, or ask about profit, credit, stock or your busiest day.' }];
  return hero('Your business companion', 'Just tell me what happened.', 'Record sales, expenses, credit and batches, or ask what to do next. English and Sesotho voice input is planned.') +
  `<section class="panel section"><div class="sectionhead"><div><h3>Talk to IBA<span style="color:var(--pink)">.</span></h3><p>Local rule-based preview · not a connected AI model</p></div><span class="tag pink">Demo</span></div>
    <div class="actions">${[['My profit today', 'How much profit did I make today?'], ['Shopping advice', 'What should I buy?'], ['My credit', 'How much am I owed?'], ['Busiest day', 'When do I sell the most?']].map(([l, p]) => `<button class="pill" data-prompt="${esc(p)}">${l}</button>`).join('')}</div>
    <div class="chat" aria-live="polite">${msgs.map(x => `<div class="bubble ${x.role}">${esc(x.text)}</div>`).join('')}${ui.pending ? pendingCard() : ''}</div>
    <form id="chatForm" class="chatbox"><button class="mic ${ui.recording ? 'recording' : ''}" type="button" id="mic" aria-label="${ui.recording ? 'Stop' : 'Start'} voice recording">${ui.recording ? '■' : '🎙'}</button><input name="message" required placeholder="Type a message in English or Sesotho…" aria-label="Message"><button class="primary">Send</button></form>
    <p>${ui.recording ? 'Recording… press stop when finished.' : 'Voice is recorded on this device. Transcription is not connected yet, so type the message after playback.'}</p>${ui.audio ? `<audio controls src="${ui.audio}"></audio>` : ''}</section>`;
}

/* ---------- page: Insights ---------- */
function insightsView() {
  const wd = weekdayTotals(), best = busiestDay(), prods = productStats(), outs = outflows();
  const pc = periodCompare(), all = totals(state.tx), dem = demand(), names = state.products.map(p => p.name);
  const low = state.stock.filter(isLow);
  const chg = (a, b) => { const c = pctChange(a, b); return c == null ? '' : ` (${c > 0 ? '+' : ''}${c}%)`; };
  const maxOut = Math.max(1, ...outs.map(o => o[1]));
  const owed = creditBalances().map(([k, v]) => `${k || 'Unnamed'} ${money(v)}`).join(', ');
  let why;
  if (all.cash < 0) why = `Your recorded spending (${money(all.expenses + all.purchases)}) is more than the money you have received (${money(all.paid)}).${outs[0] ? ' The biggest outflow is ' + outs[0][0] + '.' : ''}`;
  else if (all.debt > 0 && all.debt > all.paid / 2) why = `Much of your sales is still unpaid: ${money(all.debt)} is owed to you. Collecting it would help your cash.`;
  else why = 'Money received covers your recorded spending right now.';
  return hero('Your business insights', 'Answers, not just charts.', 'Simple answers built from your recorded transactions.') +
  `<section class="panel section"><h3>When do I sell the most?</h3>${bars(WD.map((w, i) => ({ label: w, value: wd[i] })))}
    <p>${best == null ? 'Record some sales to see this.' : `${WD[best]} is your busiest day, with ${money(wd[best])} in sales so far.`}</p></section>
  <section class="panel section"><h3>Which food makes me the most money?</h3>
    <div class="tablewrap"><table><thead><tr><th>Product</th><th>Sold</th><th>Sales</th><th>Food cost</th><th>Profit</th></tr></thead><tbody>
    ${prods.map(p => `<tr><td><b>${esc(p.name)}</b></td><td>${p.units}</td><td>${money(p.revenue)}</td><td>${money(p.cost)}</td><td>${money(p.profit)}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">No sales yet.</td></tr>'}
    </tbody></table></div>
    <p>${prods[0] ? `${esc(prods[0].name)} earns the most profit: about ${money(prods[0].profit)}.` : ''}</p></section>
  <section class="panel section"><h3>Where is my money going?</h3>
    ${outs.length ? outs.map(([n, v]) => hBar(n, v, maxOut)).join('') : '<p>No expenses or purchases recorded.</p>'}</section>
  <section class="panel section"><h3>How much should I prepare?</h3>
    <p>Average units per weekday over the last 4 weeks (today excluded).</p>
    <div class="tablewrap"><table><thead><tr><th>Day</th>${names.map(n => `<th>${esc(n)}</th>`).join('')}</tr></thead><tbody>
    ${dem.map(r => `<tr><td>${r.w}</td>${r.cells.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div></section>
  <section class="panel section"><h3>Am I improving?</h3>
    <div class="grid two"><article class="metric"><small>This week vs last week</small><strong>${money(pc.wk1.sales)}</strong><small>Sales${chg(pc.wk1.sales, pc.wk0.sales)} · last week ${money(pc.wk0.sales)}</small></article>
    <article class="metric"><small>This week profit</small><strong>${money(pc.wk1.profit)}</strong><small>Profit${chg(pc.wk1.profit, pc.wk0.profit)} · last week ${money(pc.wk0.profit)}</small></article>
    <article class="metric"><small>This month vs last month</small><strong>${money(pc.m1.sales)}</strong><small>Sales${chg(pc.m1.sales, pc.m0.sales)} · last month ${money(pc.m0.sales)}</small></article>
    <article class="metric"><small>This month profit</small><strong>${money(pc.m1.profit)}</strong><small>Profit${chg(pc.m1.profit, pc.m0.profit)} · last month ${money(pc.m0.profit)}</small></article></div></section>
  <section class="panel section"><h3>Why am I running out of money?</h3>
    <p>${esc(why)}</p>
    ${[['Money received', all.paid], ['Expenses', -all.expenses], ['Ingredient purchases', -all.purchases], ['Owed to you', all.debt], ['Cash position', all.cash]].map(([n, v]) => `<div class="stockrow note"><span>${n}</span><b>${money(v)}</b></div>`).join('')}
    ${owed ? `<p class="muted">Customers owe: ${esc(owed)}.</p>` : ''}</section>
  <section class="panel section"><h3>What should I buy?</h3>
    ${low.length ? low.map(x => `<div class="stockrow note"><span><b>${esc(x.name)}</b> · suggested: restock 1 ${esc(x.unit)}</span><button class="link" data-purchase="${esc(x.id)}">Record purchase</button></div>`).join('') : '<p>Nothing is marked low right now.</p>'}
    <button class="link" data-go="stock">Open Stock →</button></section>`;
}

/* ---------- render ---------- */
function page() {
  const p = location.hash.slice(1);
  return [...PAGES.map(x => x.toLowerCase()), 'records'].includes(p) ? p : 'home';
}
const ICONS = {
  home: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/></svg>',
  money: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M16 14.5h2"/></svg>',
  assistant: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  stock: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/></svg>',
  insights: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>'
};
function renderPage() {
  const p = page();
  $('#nav').innerHTML = PAGES.map(x => {
    const k = x.toLowerCase(), on = p === k || (p === 'records' && k === 'money');
    return `<a href="#${k}" class="tab ${on ? 'on' : ''}" ${on ? 'aria-current="page"' : ''}><span class="ico ${k === 'assistant' ? 'mic' : ''}">${ICONS[k]}</span><span>${x}</span></a>`;
  }).join('');
  const views = { home: homeView, money: moneyView, records: recordsView, assistant: assistantView, stock: stockView, insights: insightsView };
  $('#app').innerHTML = views[p]();
}
function render() {
  if (!state) return;
  try { renderPage(); }
  catch (err) {
    console.error(err);
    $('#app').innerHTML = `<section class="panel section"><div class="eyebrow">Something went wrong</div><h3>This page could not be shown.</h3><p>Your saved records are still on the server. Try another page, or reset the demo data if this keeps happening.</p><div class="actions"><button class="primary" data-go="home">Go to home</button><button class="secondary" id="reset">Reset demo data</button></div></section>`;
  }
}
function openPage(p) { if (location.hash === '#' + p) render(); else location.hash = p; }

/* ---------- actions: money ---------- */
function saveTx(v) {
  const editId = ui.txf?.edit?.id;
  const x = {
    id: editId || undefined, type: v.type, name: v.name.trim(), amount: num(v.amount),
    method: v.method, date: v.date, customer: (v.customer || '').trim(),
    cost: SALES.includes(v.type) && v.cost !== '' ? num(v.cost) : null
  };
  if (ui.txf?.edit?.qty) x.qty = ui.txf.edit.qty;
  if (!x.id) x.id = crypto.randomUUID();
  const err = validate(x, editId);
  if (err) return fail('formerror', err);
  state.tx = state.tx.filter(t => t.id !== x.id).concat(x);
  ui.txf = null; save(); render(); toast('Entry saved');
}
function saveQuick(v) {
  const p = state.products.find(x => x.id === ui.quick);
  if (!p) return;
  const qty = Math.max(1, Math.round(num(v.qty)) || 1);
  const method = v.method;
  const x = {
    id: crypto.randomUUID(), type: method === 'Credit' ? 'credit' : 'sale', name: p.name, qty,
    amount: v.amount === '' ? r2(p.price * qty) : num(v.amount),
    cost: r2(itemCost(p) * qty), method, date: today(),
    customer: method === 'Credit' ? (v.customer || '').trim() : ''
  };
  const err = validate(x);
  if (err) return fail('quickerror', err);
  state.tx.push(x); ui.quick = null; save(); render(); toast(`${p.name} saved`);
}
function removeTx(id) {
  const rest = state.tx.filter(t => t.id !== id);
  if (owesError(rest)) return toast('Remove linked repayments first.');
  state.tx = rest; save(); render(); toast('Entry deleted');
}

/* ---------- actions: stock, batches and products (server does the maths) ---------- */
function saveStock(v) {
  const old = ui.sf.edit ? state.stock.find(x => x.id === ui.sf.edit) : null;
  const x = {
    id: old?.id || crypto.randomUUID(), name: v.name.trim(), unit: v.unit.trim(),
    onHand: num(v.onHand), fullQty: num(v.fullQty), cost: num(v.cost), estPrice: num(v.estPrice)
  };
  if (x.fullQty < x.onHand) x.fullQty = x.onHand;
  state.stock = old ? state.stock.map(t => t.id === x.id ? x : t) : state.stock.concat(x);
  ui.sf = null; save(); render(); toast('Ingredient saved');
}
async function savePurchase(v) {
  try {
    state = await api('POST', '/api/purchases', { stockId: v.stockId, qty: num(v.qty), cost: num(v.cost), date: v.date });
    ui.pf = null; render(); toast('Purchase recorded');
  } catch (e) { fail('purchaseError', e.message); }
}
function saveProduct(v) {
  const price = num(v.price), batchSize = Math.floor(num(v.batchSize));
  if (!(price > 0)) return fail('prodError', 'Enter a selling price above zero.');
  if (!(batchSize >= 1)) return fail('prodError', 'Enter how many items one batch makes.');
  const batchIngredients = [0, 1, 2].map(i => ({ stockId: v['ing' + i], qty: num(v['qty' + i]) })).filter(r => r.stockId && r.qty > 0);
  state.products = state.products.concat({ id: crypto.randomUUID(), name: v.name.trim(), price, batchSize, batchIngredients });
  ui.prodOpen = false; save(); render(); toast('Product saved');
}
async function makeBatch(productId, count) {
  try {
    state = await api('POST', '/api/batches', { productId, batches: count });
    const p = state.products.find(x => x.id === productId);
    return { ok: true, msg: `Recorded ${count} batch${count > 1 ? 'es' : ''} of ${p ? p.name : 'your product'}. Ingredients have been taken off your stock.` };
  } catch (e) { return { ok: false, msg: e.message }; }
}
function adjust(id, d) {
  const s = state.stock.find(x => x.id === id);
  if (!s) return;
  s.onHand = Math.max(0, r2(num(s.onHand) + num(s.fullQty) * d / 100));
  save(); render();
}

/* ---------- financial records ---------- */
async function loadRecords() {
  ui.rerr = ''; ui.rdata = null; render();
  const qs = `from=${encodeURIComponent(ui.rfrom)}&to=${encodeURIComponent(ui.rto)}`;
  try { ui.rdata = await api('GET', '/api/records?' + qs); }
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

/* ---------- assistant ---------- */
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
    return p ? `${p.name} earns the most profit: about ${money(p.profit)} from ${p.units} sold.` : 'Record some sales first.';
  }
  if (/today/.test(q) && /sale|sold|made|earn/.test(q) && !hasAmount) {
    const t = totals(state.tx.filter(x => x.date === today()));
    return `Today's sales are ${money(t.sales)} and estimated profit is ${money(t.profit)}.`;
  }
  if (/profit|phaello/.test(q) && !hasAmount)
    return `Estimated profit so far is ${money(all.profit)} from ${money(all.sales)} in sales, after food costs and ${money(all.expenses)} in expenses.${all.missing ? ' Some sales have no food cost, so this may be overstated.' : ''}`;
  if (/owed|owe|debt|credit book|sekoloto/.test(q) && !hasAmount) {
    const rows = creditBalances();
    return rows.length ? `Customers owe you ${money(all.debt)}: ${rows.map(([k, v]) => `${k || 'Unnamed'} ${money(v)}`).join(', ')}.` : 'No customers owe you money right now.';
  }
  if (/buy|shopping|stock|ingredient|reka|restock/.test(q) && !hasAmount) {
    const low = state.stock.filter(isLow);
    return low.length ? `Check these first: ${low.map(x => x.name).join(', ')}. Confirm quantities and prices before shopping.` : 'Nothing is marked low. Check your actual stock before shopping.';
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

  const cost = (type === 'sale' || type === 'credit') && product && product.price > 0 ? r2(batchCost(product) / Math.max(1, product.batchSize) * amount / product.price) : null;
  const pending = { type, name: name.slice(0, 100), amount, method: type === 'credit' ? 'Credit' : method, customer, date: today(), cost };
  const err = validate({ ...pending });
  if (err) return err;
  ui.pending = pending;
  return `I found a possible entry. Check it before saving${/\b(cash|card|eft)\b/.test(q) || type === 'credit' ? '' : ' (I assumed cash)'}.`;
}
async function send(text) {
  text = (text || '').trim();
  if (!text) return;
  ui.chat.push({ role: 'user', text });
  const req = batchRequest(text);
  if (req && !req.product) ui.chat.push({ role: 'assistant', text: 'Which product was the batch? Try “I made 2 batches of Standard kota”.' });
  else if (req) ui.chat.push({ role: 'assistant', text: (await makeBatch(req.product.id, req.count)).msg });
  else ui.chat.push({ role: 'assistant', text: answer(text) });
  ui.chat = ui.chat.slice(-30);
  render();
}
function confirmPending() {
  const p = ui.pending;
  if (!p) return;
  const x = { ...p, id: crypto.randomUUID() };
  const err = validate(x);
  if (err) return toast(err);
  state.tx.push(x); ui.pending = null; save();
  ui.chat.push({ role: 'assistant', text: 'Saved. Your records are updated.' });
  render();
}
async function toggleRecording() {
  if (ui.recording) { ui.recorder.stop(); ui.recording = false; render(); return; }
  try {
    ui.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = [], rec = new MediaRecorder(ui.stream);
    ui.recorder = rec;
    rec.ondataavailable = ev => chunks.push(ev.data);
    rec.onstop = () => {
      if (ui.audio) URL.revokeObjectURL(ui.audio);
      ui.audio = URL.createObjectURL(new Blob(chunks, { type: rec.mimeType }));
      ui.stream.getTracks().forEach(t => t.stop());
      render();
    };
    rec.start(); ui.recording = true; render();
  } catch { toast('Microphone unavailable. Use localhost or HTTPS and allow access.'); }
}

/* ---------- events ---------- */
document.addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b || !state) return;
  const a = b.dataset;
  if ('go' in a) return openPage(a.go);
  if ('add' in a) { ui.txf = { data: {} }; return openPage('money'); }
  if ('close' in a) { ui.txf = null; return render(); }
  if ('filter' in a) { ui.filter = a.filter; return render(); }
  if ('edit' in a) { const rec = state.tx.find(x => x.id === a.edit); if (rec) ui.txf = { edit: rec }; return openPage('money'); }
  if ('del' in a) return removeTx(a.del);
  if ('repay' in a) { ui.txf = { data: { type: 'repayment', customer: a.repay, method: 'Cash', name: 'Repayment' } }; return openPage('money'); }
  if ('quick' in a) { ui.quick = ui.quick === a.quick ? null : a.quick; return render(); }
  if ('qcancel' in a) { ui.quick = null; return render(); }
  if ('sadd' in a) { ui.sf = {}; return render(); }
  if ('sedit' in a) { ui.sf = { edit: a.sedit }; return render(); }
  if ('sclose' in a) { ui.sf = null; return render(); }
  if ('sdel' in a) { if (confirm('Remove this ingredient?')) { state.stock = state.stock.filter(x => x.id !== a.sdel); save(); render(); } return; }
  if ('adj' in a) return adjust(a.adj, num(a.d));
  if ('purchase' in a) { ui.pf = { id: a.purchase }; return render(); }
  if ('pclose' in a) { ui.pf = null; return render(); }
  if ('padd' in a) { ui.prodOpen = true; return render(); }
  if ('pcancel' in a) { ui.prodOpen = false; return render(); }
  if ('pdel' in a) { if (confirm('Remove this product?')) { state.products = state.products.filter(x => x.id !== a.pdel); save(); render(); } return; }
  if ('rperiod' in a) return setPeriod(a.rperiod);
  if ('print' in a) return window.print();
  if ('prompt' in a) return send(a.prompt);
  if ('confirm' in a) return confirmPending();
  if ('reject' in a) { ui.pending = null; ui.chat.push({ role: 'assistant', text: 'Cancelled. No records changed.' }); return render(); }
  if (b.id === 'mic') return toggleRecording();
  if (b.id === 'reset' && confirm('Reset all demo data on the server?')) {
    try { state = await api('POST', '/api/reset'); }
    catch (err) { return toast(err.message); }
    Object.assign(ui, { txf: null, sf: null, pf: null, prodOpen: false, quick: null, chat: [], pending: null });
    render(); toast('Demo data reset');
  }
});
document.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, v = Object.fromEntries(new FormData(f));
  if (f.id === 'txform') saveTx(v);
  else if (f.id === 'quickform') saveQuick(v);
  else if (f.id === 'stockform') saveStock(v);
  else if (f.id === 'purchaseform') savePurchase(v);
  else if (f.id === 'prodform') saveProduct(v);
  else if (f.id === 'recform') { ui.rfrom = v.from || ''; ui.rto = v.to || ''; loadRecords(); }
  else if (f.classList.contains('batchform')) {
    const r = await makeBatch(f.dataset.pid, Math.max(1, Math.floor(num(v.batches))));
    ui.batchErr = r.ok ? '' : r.msg;
    if (r.ok) toast(r.msg);
    render();
  }
  else if (f.id === 'chatForm') send(v.message);
});
document.addEventListener('input', e => {
  if (e.target.id === 'search') {
    ui.search = e.target.value;
    const rows = $('#rows');
    if (rows) rows.innerHTML = table(filtered());
  }
});
function onRoute() {
  if (page() === 'records' && !ui.rdata && !ui.rerr) return loadRecords();
  render();
}
async function init() {
  try { state = await api('GET', '/api/state'); }
  catch (e) {
    $('#app').innerHTML = `<section class="panel section"><h3>Could not reach the IBA server</h3><p>${esc(e.message)} Start the server with “node backend/server.js” and reload this page.</p></section>`;
    return;
  }
  window.addEventListener('hashchange', onRoute);
  onRoute();
}
init();
