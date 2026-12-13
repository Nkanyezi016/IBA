'use strict';
/* Screens: sign-in, Home, Money, Financial records, Assistant and Insights. Each function returns HTML from the current state. */

/* ---------- lists used on several pages ---------- */
// Newest day first; on the same day, the entry that was added last comes first.
const newestFirst = list => list.map((x, i) => [x, i]).sort((a, b) => b[0].date.localeCompare(a[0].date) || b[1] - a[1]).map(e => e[0]);
const waitingIds = () => new Set(Store.waiting.map(o => o.opId));
// Entries as a simple list. With dayHeading they are divided by date, under a heading for each day.
function txList(rows, dayHeading) {
  if (!rows.length) return `<p>${tr('Nothing recorded yet. Your sales and spending will show here.')}</p>`;
  const waits = waitingIds();
  let day = null;
  return `<div class="txlist">${rows.map(x => {
    const heading = dayHeading && x.date !== day ? `<div class="day">${dayHeading(x.date)}</div>` : '', name = esc(entryName(x));
    day = x.date;
    const here = waits.has(x.id) || waits.has(String(x.id).split('.')[0]); // not on the server yet, so it cannot be changed yet
    const about = [T(TYPE_NAMES[x.type]), ['credit', 'debt'].includes(x.type) ? '' : T(METHOD_NAMES[x.method]), x.customer, dayHeading ? '' : shortDate(x.date)].filter(Boolean).join(' · ');
    return `${heading}<div class="tx"><div><b>${esc(x.qty ? x.qty + ' × ' : '')}${name}</b><small>${esc(about)}</small>${x.incomplete ? `<small class="danger">${tr('Some amounts are missing')}</small>` : ''}</div><div class="txend"><b>${['expense', 'purchase'].includes(x.type) ? '−' : ''}${money(x.amount)}</b><span>${here ? `<span class="tag">${tr('Waiting to sync')}</span>` : `<button class="link" data-edit="${esc(x.id)}" aria-label="${tr('Edit')} ${name}">${tr('Edit')}</button> <button class="link" data-del="${esc(x.id)}" aria-label="${tr('Delete')} ${name}">${tr('Delete')}</button>`}</span></div></div>`;
  }).join('')}</div>`;
}
// Names that IBA filled in itself can be translated; names the owner typed are shown as they are.
const AUTO_NAMES = new Set([K('Sale'), K('Credit sale'), K('Repayment'), K('Expense'), K('Money owed from before'), K('Ingredients')]);
const entryName = x => (AUTO_NAMES.has(x.name) ? T(x.name) : /^\d+ ingredients$/.test(x.name) ? T('{n} ingredients', { n: x.name.split(' ')[0] }) : x.name);
const lowStock = () => state.stock.filter(s => !s.archived && ['low', 'out'].includes(D.stockStatus(s)));

function recommendations() {
  const list = [], now = today(), busy = A.busiestDay(state, now), owed = D.balances(state.tx), low = lowStock(), unpriced = D.totals(state.tx).unknownCostCount;
  if (low.length) list.push({ h: T('Buy more of these'), p: T('Running low: {list}.', { list: low.slice(0, 5).map(x => x.name).join(', ') + (low.length > 5 ? '…' : '') }), go: 'stock', tab: 'shopping' });
  if (owed.length) list.push({ h: T('Ask for your money'), p: T('Customers owe you {total}. {name} owes the most.', { total: money(D.sumMoney(owed.map(x => x.balance))), name: owed[0].customer }), go: 'money' });
  if (busy) list.push(D.weekdayOf(addDays(now, 1)) === busy.index ? { h: T('Prepare for tomorrow'), p: T('{day} is usually your busiest day. Check your stock and shopping list.', { day: { t: busy.day } }), go: 'stock', tab: 'shopping' } : { h: T('Know your busy days'), p: T('{day} is usually your busiest day.', { day: { t: busy.day } }), go: 'insights' });
  if (unpriced) list.push({ h: T('See your real profit'), p: T('Fill in how much you use and what you pay, and IBA can show your profit.'), go: 'stock', tab: 'products' });
  return list.length ? list.slice(0, 2) : [{ h: T('You are on track'), p: T('Keep recording your sales, and IBA can show you more useful advice.') }];
}
const actionCards = list => list.map(a => `<article class="panel"><h3>${esc(a.h)}</h3><p>${esc(a.p)}</p>${a.go ? `<button class="link" data-go="${a.go}" ${a.tab ? `data-stab="${a.tab}"` : ''}>${tr('Open {page}', { page: { t: PAGE_NAMES[a.go] } })} →</button>` : ''}</article>`).join('');

/* ---------- sign-in ---------- */
function signInView() {
  const create = ui.auth === 'register', about = session || {}, f = `auth-${ui.auth}`;
  return hero(tr('Welcome to IBA'), tr('Know where every rand goes.'), tr('A simple money assistant for food businesses. In English and Sesotho.'),
    about.demoAvailable ? `<div class="actions"><button class="secondary" data-demo="1">${tr('Try the demo')} →</button></div><p class="muted">${tr('The demo uses made-up records. Nothing you do there touches a real business.')}</p>` : '') +
  `${Store.net.signedOut ? `<p class="panel note section" role="status">${tr('Please sign in again. Entries that were not synced yet are safe on this device.')}</p>` : ''}
  <section class="panel section narrow"><div class="subtabs" role="group" aria-label="${tr('Sign in or create an account')}">
      <button class="subtab ${create ? '' : 'on'}" data-auth="login" aria-pressed="${!create}">${tr('Sign in')}</button>
      ${about.signupAvailable === false ? '' : `<button class="subtab ${create ? 'on' : ''}" data-auth="register" aria-pressed="${create}">${tr('Create account')}</button>`}</div>
    <form id="authform" data-keep="${f}" class="section">
      ${create ? `<label>${tr('Name of your business')}<input name="business" required maxlength="60" autocomplete="organization" placeholder="${tr('e.g. {example}', { example: 'Lerato’s Kota Corner' })}"></label>` : ''}
      <label>${tr('User name or email')}<input name="username" required minlength="3" maxlength="60" autocomplete="username" autocapitalize="none" spellcheck="false"></label>
      <label>${tr('Password')}<input name="password" type="password" required minlength="8" maxlength="200" autocomplete="${create ? 'new-password' : 'current-password'}"></label>
      ${create ? `<p class="muted">${tr('Use at least 8 characters. Write the password down somewhere safe: only the person who runs the server can reset it.')}</p>` : ''}
      <div class="actions"><button class="primary">${create ? tr('Create account') : tr('Sign in')}</button></div>
      <p class="danger" data-err="auth" role="alert"></p>
    </form></section>`;
}

/* ---------- Home ---------- */
// The food cost of a sale is not always known. Then the profit is shown as "under" what is left without it, never as an exact amount.
const underProfit = t => T('Under {amount}', { amount: money(r2(t.knownGrossProfit + t.unknownCostSales - t.expenses)) });
function profitMetric(t, label) {
  if (t.costKnown) return metric(label, money(t.estimatedProfit), tr('After food and other costs'));
  return metric(label, esc(underProfit(t)), tr('Not complete: some food costs are not known yet'));
}
function savedBox() {
  const s = ui.saved;
  return s ? `<div class="panel ok saved" role="status"><b>✓ ${esc(s.text)}</b>${s.undo ? ` <button class="link" data-undosave="${esc(s.undo)}">${tr('Undo')}</button>` : ''}</div>` : '';
}
function homeView() {
  const now = today(), list = state.tx.filter(x => x.date === now), t = D.totals(list), owed = D.sumMoney(D.balances(state.tx).map(b => b.balance)), sold = list.filter(x => D.SALES.includes(x.type)).length;
  const h = D.hourNow(), greet = h < 12 ? T('Good morning') : h < 17 ? T('Good afternoon') : T('Good evening');
  const week = Array.from({ length: 7 }, (_, i) => addDays(now, i - 6)).map(d => { const x = D.totals(state.tx.filter(e => e.date === d)); return { label: d === now ? T('Today') : T(WD[D.weekdayOf(d)]), a: x.sales, b: x.moneyPaidOut, tip: `${longDate(d)}: ${T('sales {sales}, spent {spent}', { sales: money(x.sales), spent: money(x.moneyPaidOut) })}` }; });
  const empty = !state.tx.length && !state.products.length;
  return hero(esc(longDate(now)), `${esc(greet)}!`, tr('This is how your business is doing today.'), '', 'home-hero') +
  `<div class="quickrow"><button class="primary" data-sell="1">${BIG.sale}${tr('Record a sale')}</button><button class="secondary" data-spend="1">${BIG.spend}${tr('Record money spent')}</button><button class="secondary" data-go="assistant">${MIC_SVG}${tr('Ask IBA')}</button></div>
  <div class="grid five section today">
    ${metric(tr("Today's sales"), money(t.sales), sold ? tr('{n} sale(s) today', { n: sold }) : tr('No sales recorded yet'))}
    ${metric(tr('Money received today'), money(t.moneyReceived), tr('Cash, card and EFT'))}
    ${metric(tr('Money spent today'), money(t.moneyPaidOut), tr('Ingredients and other costs'))}
    ${profitMetric(t, tr('Profit today (estimate)'))}
    ${metric(tr('Money customers owe you'), money(owed), owed ? `<button class="link" data-go="money" data-scrollto="credit">${tr('See who')} →</button>` : tr('Nobody owes you'), true)}
  </div>` +
  (empty ? `<section class="panel section"><h3>${tr('Start in three steps')}</h3>
    ${row(`1. ${tr('Tell IBA what you sell.')}`, `<button class="link" data-padd="1">${tr('Add a product')} →</button>`)}
    ${row(`2. ${tr('Record a sale when a customer buys.')}`, `<button class="link" data-sell="1">${tr('Record a sale')} →</button>`)}
    ${row(`3. ${tr('Write down what you spend.')}`, `<button class="link" data-spend="1">${tr('Record money spent')} →</button>`)}
    <p class="muted">${tr('You can do these in any order, and add details later.')}</p></section>` : `
  <section class="panel section"><h3>${tr('The last 7 days')}</h3>${pairs(week, [tr('Money from sales'), tr('Money spent')], tr('Money from sales and money spent, per day'))}</section>
  <section class="section"><div class="sectionhead"><h2>${tr('What you can do next')}</h2></div><div class="grid two">${actionCards(recommendations())}</div></section>
  <section class="section"><div class="sectionhead"><h2>${tr('Latest records')}</h2><button class="link" data-go="money" data-scrollto="history">${tr('View all')} →</button></div><div class="panel">${txList(newestFirst(state.tx).slice(0, 5))}</div></section>`);
}

/* ---------- Money ---------- */
const filtered = () => newestFirst(state.tx.filter(x => (ui.filter === 'all' || x.type === ui.filter) && `${entryName(x)} ${x.customer || ''} ${x.method}`.toLowerCase().includes(ui.search.toLowerCase())));
const customerNames = () => `<datalist id="customers">${[...new Set(state.tx.map(t => t.customer).filter(Boolean))].map(c => `<option value="${esc(c)}">`).join('')}</datalist>`;
const methodOptions = (list, chosen) => list.map(m => option(m, T(METHOD_NAMES[m]), chosen)).join('');
// Big buttons for how it was paid. The last choice on this phone is remembered, except credit.
const lastMethod = () => { const m = readLocal('iba.method'); return D.PAY_METHODS.includes(m) ? m : 'Cash'; };
const payPicker = (list, chosen) => { const on = list.includes(chosen) ? chosen : lastMethod(); return `<fieldset class="pay" data-show-method><legend>${tr('How was it paid?')}</legend>${list.map(m => `<label><input type="radio" name="method" value="${m}" ${m === on ? 'checked' : ''} ${list.includes('Credit') ? 'data-needs-customer' : ''}><span>${m === 'Credit' ? tr('Credit (pays later)') : tr(METHOD_NAMES[m])}</span></label>`).join('')}</fieldset>`; };
const MORE_ROWS = 10;
// What happened on one day, or in any other list of entries: "Sales R60.00 · Spent R20.00".
function sumsLine(list) {
  const sales = D.totals(list).sales, sum = types => D.sumMoney(list.filter(x => types.includes(x.type)).map(x => x.amount)), spent = sum(['expense', 'purchase']), repaid = sum(['repayment']);
  return [sales > 0 && T('Sales {amount}', { amount: money(sales) }), spent > 0 && T('Spent {amount}', { amount: money(spent) }), repaid > 0 && T('Repaid {amount}', { amount: money(repaid) })].filter(Boolean).join(' · ');
}
// The history, divided by date. The last day that fits is always shown in full.
function historyRows(rows) {
  const show = ui.allRows || rows.length <= MORE_ROWS ? rows : rows.filter(x => x.date >= rows[MORE_ROWS - 1].date), now = today();
  const heading = d => {
    const name = d === now ? `${T('Today')} · ` : d === addDays(now, -1) ? `${T('Yesterday')} · ` : '', year = d.slice(0, 4) === now.slice(0, 4) ? '' : ' ' + d.slice(0, 4);
    return `<b>${esc(name + longDate(d) + year)}</b><small>${esc(sumsLine(rows.filter(x => x.date === d)))}</small>`;
  };
  return txList(show, heading) + (show.length < rows.length ? `<div class="actions"><button class="secondary" data-allrows="1">${tr('Show all {n} entries', { n: rows.length })}</button></div>` : '');
}

/* ---------- recording a sale: choose, how many, how paid, check, save ---------- */
// What sells most comes first, so it is under the thumb.
const bySales = () => once('picks', () => { const n = {}; for (const t of state.tx) if (t.productId && D.SALES.includes(t.type)) n[t.productId] = (n[t.productId] || 0) + num(t.qty); return state.products.filter(p => !p.archived).map((p, i) => [p, n[p.id] || 0, i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map(e => e[0]); });
const SHOW_PICKS = 6;
function picks() {
  const q = (ui.quick.find || '').toLowerCase(), all = bySales().filter(p => p.name.toLowerCase().includes(q)), list = ui.quick.all || q ? all : all.slice(0, SHOW_PICKS);
  return list.map(p => `<button type="button" class="pick" data-quick="${esc(p.id)}"><span>${esc(p.name)}</span><b>${money(p.price)}</b></button>`).join('') + (list.length < all.length ? `<button type="button" class="pick all" data-allpicks="1">${tr('Show all {n} products', { n: all.length })}</button>` : '') || `<p>${tr('Nothing with that name.')}</p>`;
}
function quickForm() {
  const q = ui.quick, p = q.id && state.products.find(x => x.id === q.id && !x.archived), many = bySales().length;
  if (!p) return `<section class="formpanel"><div class="sectionhead"><div><h2>${tr('What did you sell?')}</h2>${many ? `<p>${tr('Tap what the customer bought.')}</p>` : ''}</div>${closeButton('qcancel')}</div>
    ${many ? `${many > SHOW_PICKS ? `<input id="salefind" type="search" value="${esc(q.find || '')}" aria-label="${tr('Search products')}" placeholder="${tr('Search products')}">` : ''}<div class="picks" id="picks">${picks()}</div>` : `<p>${tr('You have not added any products yet. You can still record the sale.')}</p><div class="actions"><button class="secondary" data-padd="1">+ ${tr('Add product')}</button></div>`}
    <div class="actions" style="margin-top:14px"><button class="link" data-othersale="1">${tr('Something that is not on my list')}</button></div></section>`;
  return `<section class="formpanel"><div class="sectionhead"><div><h2>${esc(p.name)}</h2><p>${tr('{amount} each', { amount: money(p.price) })} <button class="link" data-sell="1">${tr('Choose something else')}</button></p></div>${closeButton('qcancel')}</div>
  <form id="quickform" data-keep="${q.key}" data-price="${p.price}">
    <div class="step1"><div class="sellrow"><label>${tr('How many?')}<span class="stepper"><button type="button" class="secondary" data-step="-1" aria-label="${tr('One less')}">−</button><input name="qty" type="number" inputmode="numeric" min="1" step="1" value="1" required><button type="button" class="secondary" data-step="1" aria-label="${tr('One more')}">+</button></span></label>
      <p class="total">${tr('Total')}<b data-total>${money(p.price)}</b></p></div>
    ${payPicker(D.METHODS)}
    <label data-show-customer hidden>${tr('Who will pay later?')}<input name="customer" maxlength="60" list="customers" placeholder="${tr('e.g. {example}', { example: 'Thabo' })}"></label>
    ${more(`<div class="formgrid"><label>${tr('Different total (R)')}<input name="amount" type="number" inputmode="decimal" min="0.01" step="0.01" placeholder="${tr('Leave empty for the normal price')}"></label><label>${tr('Date')}<input name="date" type="date" required max="${today()}" value="${today()}"></label></div>`)}
    <div class="actions bigrow"><button class="primary">${tr('Next')} →</button></div></div>
    <div class="step2" hidden><p>${tr('Is this right?')}</p><p class="check" data-check></p><p class="note" data-shortnote hidden></p>
      <div class="actions bigrow"><button class="primary" type="submit">${tr('Yes, save the sale')}</button><button type="button" class="secondary" data-stepback="1">${tr('Change it')}</button></div></div>
    <p class="danger" data-err="quick" role="alert"></p>${customerNames()}</form></section>`;
}
function saleTotal(form) {
  const own = form.elements.amount.value, qty = Math.max(0, Math.floor(num(form.elements.qty.value)));
  const total = own === '' ? r2(num(form.dataset.price) * qty) : num(own);
  form.querySelector('[data-total]').textContent = money(total);
  return total;
}
function creditRows() {
  const rows = D.balances(state.tx);
  return rows.length ? `<p><b class="accent bigmoney">${money(D.sumMoney(rows.map(b => b.balance)))}</b></p>${rows.map(b => row(esc(b.customer), `${money(b.balance)} <button class="secondary small" data-repay="${esc(b.customer)}">${tr('Paid me')}</button>`)).join('')}` : `<p>${tr('Nobody owes you money right now.')}</p>`;
}
function profitPanel(t) {
  return `<h3>${tr('How the profit is worked out')}</h3>
    ${row(tr('Money from sales'), money(t.sales))}${row(tr('What the food cost you'), t.costKnown ? money(-t.costOfSales) : tr('Not known'))}${row(tr('Other money spent'), money(-t.expenses))}${row(tr('Estimated profit'), `<span class="accent">${money(t.estimatedProfit)}</span>`)}
    ${t.costKnown ? '' : `<p class="muted">${tr('For {n} sale(s) worth {amount}, IBA does not know yet what the food cost you. Fill in the recipes and prices in Stock to see your profit.', { n: t.unknownCostCount, amount: money(t.unknownCostSales) })}</p>`}
    <h3>${tr('Money in and out')}</h3>
    ${t.moneyIn.map(m => row(`${tr('Received')} · ${tr(METHOD_NAMES[m.method])}`, money(m.amount))).join('')}${row(tr('Spent on ingredients'), money(-t.purchases))}${row(tr('Other money spent'), money(-t.expenses))}${row(tr('What is left of it'), money(t.netCashMovement))}
    <p class="muted">${tr('This is recorded money in minus money out. It is not your bank balance.')}${t.purchasesIncomplete ? ' ' + tr('Some purchases have amounts missing.') : ''}</p>`;
}
// The short forms for money spent, a customer who pays back, and a sale of something that is not on the list. Everything else uses the full form.
const USUAL = [K('Transport'), K('Gas'), K('Electricity'), K('Packaging'), K('Airtime')];
const SIMPLE = { expense: [K('What did you spend money on?'), K('Record money going out.')], repayment: [K('Who paid you back?'), K('This is money for something sold earlier on credit.')], sale: [K('What did you sell?'), K('For something that is not on your list.')] };
function simpleForm(f) {
  const x = f.data || {}, type = f.fixed, owed = D.balances(state.tx), chip = (name, value, label) => `<button type="button" class="pill" data-fill="${name}" data-value="${esc(value)}">${esc(label)}</button>`;
  const often = {}; for (const t of state.tx) if (t.type === 'expense') often[t.name] = (often[t.name] || 0) + 1;
  const names = [...new Set([...Object.keys(often).filter(n => !AUTO_NAMES.has(n)).sort((a, b) => often[b] - often[a]).slice(0, 4), ...USUAL.map(n => T(n))])].slice(0, 6);
  const who = `<label data-show-customer ${type === 'repayment' ? '' : 'hidden'}>${type === 'sale' ? tr('Who will pay later?') : tr('Customer name')}<input name="customer" maxlength="60" list="customers" value="${esc(x.customer || '')}" ${type === 'repayment' ? 'required' : ''}></label>`;
  return `<section class="formpanel"><div class="sectionhead"><div><h2>${tr(SIMPLE[type][0])}</h2><p>${tr(SIMPLE[type][1])}</p></div>${closeButton('close')}</div>
  ${type === 'expense' ? `<p class="note">${tr('Did you buy food or ingredients?')} <button class="link" data-purchase-open="1">${tr('Record that here')} →</button></p>` : ''}
  <form id="txform" data-keep="${f.key}"><input type="hidden" name="type" value="${type}">
    ${type === 'expense' ? `<div class="actions">${names.map(n => chip('name', n, n)).join('')}</div>` : type === 'repayment' && owed.length ? `<div class="actions">${owed.slice(0, 8).map(b => chip('customer', b.customer, `${b.customer} · ${money(b.balance)}`)).join('')}</div>` : ''}
    <div class="formgrid">${type === 'repayment' ? who : `<label>${tr('Description')}<input name="name" required maxlength="100" value="${esc(x.name || '')}"></label>`}
      <label>${tr('Amount (R)')}<input name="amount" type="number" inputmode="decimal" min="0.01" step="0.01" required value="${esc(x.amount ?? '')}"></label>
      ${type === 'expense' ? `<label>${tr('Date')}<input name="date" type="date" required max="${today()}" value="${today()}"></label>` : ''}</div>
    ${type === 'expense' ? more(payPicker(D.PAY_METHODS, x.method)) : `${payPicker(type === 'sale' ? D.METHODS : D.PAY_METHODS, x.method)}${type === 'sale' ? who : ''}${more(`<label>${tr('Date')}<input name="date" type="date" required max="${today()}" value="${today()}"></label>`)}`}
    <div class="actions bigrow"><button class="primary">${tr('Save')}</button><button type="button" class="secondary" data-close="1">${tr('Cancel')}</button></div>
    <p class="danger" data-err="tx" role="alert"></p>${customerNames()}</form></section>`;
}
function txForm() {
  const f = ui.txf;
  if (f.fixed) return simpleForm(f);
  const edit = f.edit && state.tx.find(x => x.id === f.edit), x = edit || f.data || {}, type = x.type || 'sale';
  if (f.edit && !edit) { ui.txf = null; return ''; }
  const linked = edit && edit.productId, bought = edit && edit.purchaseId;
  const types = D.ENTRY_TYPES.filter(k => (k !== 'purchase' || type === 'purchase'));
  const fields = bought ? '' : `${linked ? `<label>${tr('How many?')}<input name="qty" type="number" inputmode="numeric" min="1" step="1" required value="${esc(x.qty)}"></label>`
    : `<label>${tr('What happened?')}<select name="type" data-needs-customer>${types.map(k => option(k, T(TYPE_NAMES[k]), type)).join('')}</select></label>
    <label>${tr('Description')}<input name="name" maxlength="100" value="${esc(AUTO_NAMES.has(x.name) ? '' : x.name || '')}" placeholder="${tr('e.g. {example}', { example: 'Transport, Gas' })}"></label>`}
    <label>${linked ? tr('Total amount (R)') : tr('Amount (R)')}<input name="amount" type="number" inputmode="decimal" min="0.01" step="0.01" required value="${esc(x.amount ?? '')}"></label>`;
  return `<section class="formpanel"><div class="sectionhead"><div><h2>${edit ? tr('Change this record') : tr('Something else')}</h2><p>${bought ? tr('This entry belongs to an ingredient purchase. You can change its date and payment here. To change amounts, delete the purchase in Stock → Stock history and record it again.') : linked ? tr('When you change the quantity, your stock is corrected with it.') : tr('For money a customer owed you from before, or a record that does not fit the other buttons.')}</p></div>${closeButton('close')}</div>
  <form id="txform" data-keep="${f.key}"><div class="formgrid">${fields}
    <label data-show-method ${!linked && ['credit', 'debt'].includes(type) ? 'hidden' : ''}>${tr('How was it paid?')}<select name="method" ${linked ? 'data-needs-customer' : ''}>${methodOptions(linked ? D.METHODS : D.PAY_METHODS, x.method)}</select></label>
    <label>${tr('Date')}<input name="date" type="date" required max="${today()}" value="${esc(x.date || today())}"></label>
    <label data-show-customer ${['credit', 'debt', 'repayment'].includes(type) ? '' : 'hidden'}>${tr('Customer name')}<input name="customer" maxlength="60" list="customers" value="${esc(x.customer || '')}" placeholder="${tr('e.g. {example}', { example: 'Thabo' })}"></label>
  </div><p class="muted" data-type-note>${typeNote(type)}</p><div class="actions"><button class="primary">${tr('Save')}</button><button type="button" class="secondary" data-close="1">${tr('Cancel')}</button></div>
  <p class="danger" data-err="tx" role="alert"></p>${customerNames()}</form></section>`;
}
const typeNote = type => ({ debt: tr('Money a customer already owed you before you used IBA. It is not counted as a sale.'), repayment: tr('A repayment is money received for an earlier credit sale. It is not a new sale.'), credit: tr('The sale counts now. The money counts when the customer pays.'), expense: tr('If you bought ingredients, use “I bought something” in Stock, so your food costs stay right.') }[type] || '');
const BIG_ICON = d => `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const BIG = { sale: BIG_ICON('<path d="M12 5v14M5 12h14"/>'), spend: BIG_ICON('<path d="M5 12h14"/>'), back: BIG_ICON('<path d="M9 14l-5-5 5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'), other: BIG_ICON('<path d="M4 20h4L19 9l-4-4L4 16z"/>') };
/* ---------- keeping a copy of the history ---------- */
const RANGES = { all: K('All dates'), month: K('This month'), last: K('Last month') };
function rangeDates(k) {
  const now = today(), m = D.monthStart(now);
  return k === 'month' ? [m, now] : k === 'last' ? [D.monthStart(addDays(m, -1)), addDays(m, -1)] : ['', ''];
}
const saveHistory = () => `<div class="savebox"><label>${tr('Save a copy of your history')}<select id="hrange">${Object.entries(RANGES).map(([k, l]) => option(k, T(l), ui.hrange)).join('')}</select></label>
    <div class="actions"><button class="primary" data-pdf="history">${tr('Save as PDF')}</button><button class="secondary" data-csv="history">${tr('Save for Excel (CSV)')}</button></div></div>`;
// The text of the PDF: the same figures and words as on the Money page, for the chosen dates.
function historyDoc(from, to) {
  const list = newestFirst(state.tx.filter(x => (!from || x.date >= from) && (!to || x.date <= to))), t = D.totals(list), owed = D.sumMoney(D.balances(state.tx.filter(x => !to || x.date <= to)).map(b => b.balance));
  const full = d => `${longDate(d)} ${d.slice(0, 4)}`, days = [...new Set(list.map(x => x.date))];
  return {
    title: T('Transaction history'), note: session.business.demo ? T('Made-up demo data: do not use it for banks or tax.') : '',
    about: [session.business.name, from || to ? T('{from} to {to}', { from: from ? full(from) : { t: 'the start' }, to: to ? full(to) : { t: 'today' } }) : days.length ? T('{from} to {to}', { from: full(days[days.length - 1]), to: full(days[0]) }) : T('All recorded dates'), T('Saved on {date}', { date: full(today()) })],
    summary: [[T('Money from sales'), money(t.sales), T('Cash, card, EFT and credit')], [T('Money you received'), money(t.moneyReceived), T('Cash, card and EFT')], [T('Money spent'), money(t.moneyPaidOut), T('Ingredients and other costs')],
      t.costKnown ? [T('Profit (estimate)'), money(t.estimatedProfit), T('After food and other costs')] : [T('Profit (estimate)'), underProfit(t), T('Not complete: some food costs are not known yet')],
      [T('Money customers owe you'), money(owed), to ? T('At the end of this period') : '']],
    days: days.map(d => { const rows = list.filter(x => x.date === d); return { name: full(d), sums: sumsLine(rows), rows: rows.map(x => ({ name: `${x.qty ? x.qty + ' × ' : ''}${entryName(x)}`, about: [T(TYPE_NAMES[x.type]), ['credit', 'debt'].includes(x.type) ? '' : T(METHOD_NAMES[x.method]), x.customer, x.incomplete ? T('Some amounts are missing') : ''].filter(Boolean).join(' · '), amount: (['expense', 'purchase'].includes(x.type) ? '-' : '') + money(x.amount) })) }; }),
    empty: T('No entries in this period.'), page: (n, of) => T('Page {n} of {of}', { n, of })
  };
}
function moneyView() {
  const t = D.totals(state.tx.filter(x => x.date >= D.monthStart(today()))), owed = D.sumMoney(D.balances(state.tx).map(b => b.balance)), rows = filtered(), kind = ui.txf && ui.txf.fixed;
  const big = (attr, icon, label, on) => `<button class="bigbtn ${on ? 'on' : ''}" data-${attr}="1">${icon}<span>${label}</span></button>`;
  return hero(tr('Money'), tr('Your money'), tr('Record money coming in and going out.'), '', 'small-hero') +
  `<section class="section" id="quicksale"><div class="bigbtns">${big('sell', BIG.sale, tr('I made a sale'), ui.quick)}${big('spend', BIG.spend, tr('I spent money'), kind === 'expense')}${big('paidback', BIG.back, tr('A customer paid me back'), kind === 'repayment')}${big('add', BIG.other, tr('Something else'), ui.txf && !kind && !ui.txf.edit)}</div>
    ${savedBox()}${ui.quick ? quickForm() : ''}${ui.txf ? txForm() : ''}</section>
  <section class="section"><div class="sectionhead"><h2>${tr('This month')}</h2><button class="link" data-go="records">${tr('Full records')} →</button></div>
    <div class="grid">${metric(tr('Money from sales'), money(t.sales), tr('Cash, card, EFT and credit'))}${metric(tr('Money you received'), money(t.moneyReceived), tr('Cash, card and EFT'))}${metric(tr('Money spent'), money(t.moneyPaidOut), tr('Ingredients and other costs'))}${profitMetric(t, tr('Profit (estimate)'))}</div>
    <details class="panel section"><summary>${tr('Show how this is worked out')}</summary>${profitPanel(t)}</details></section>
  <section class="panel section" id="credit"><h2>${tr('Money customers owe you')}</h2>${creditRows()}</section>
  <section class="panel section" id="history"><div class="sectionhead"><h2>${tr('Everything you recorded')}</h2></div>
    ${state.tx.length ? saveHistory() : ''}
    ${state.tx.length ? `<div class="actions toolbar"><input id="search" type="search" aria-label="${tr('Search records')}" placeholder="${tr('Search records')}" value="${esc(ui.search)}" style="max-width:260px"><select id="txfilter" aria-label="${tr('Show')}" style="max-width:220px">${['all', ...D.TX_TYPES].map(k => option(k, k === 'all' ? T('Everything') : T(TYPE_NAMES[k]), ui.filter)).join('')}</select></div>` : ''}
    <div id="rows">${historyRows(rows)}</div></section>`;
}

/* ---------- Financial records ---------- */
function recordsView() {
  let d = null, problem = '';
  try { const { from, to } = D.checkRange(ui.rfrom, ui.rto); d = D.records(state, from, to); } catch (e) { problem = errorText(e); }
  const period = ui.rfrom || ui.rto ? T('{from} to {to}', { from: ui.rfrom || { t: 'the start' }, to: ui.rto || { t: 'today' } }) : T('All recorded dates');
  const sub = list => list.map(m => row('&nbsp;&nbsp;' + esc(METHOD_NAMES[m.method] ? T(METHOD_NAMES[m.method]) : entryName(m)), money(m.amount))).join('');
  const body = !d ? `<p class="panel danger" role="alert">${esc(problem)}</p>` : `
    ${d.costKnown ? '' : `<p class="panel note">${tr('{n} sale(s) have no known food cost, so profit is not shown. Add ingredient prices to see it.', { n: d.unknownCostCount })}</p>`}
    <div class="grid three section">${metric(tr('Sales'), money(d.sales), tr('{amount} on credit', { amount: money(d.creditSales) }))}${metric(tr('Estimated profit'), money(d.estimatedProfit), tr('After food costs and expenses'))}${metric(tr('Outstanding credit'), money(d.outstandingTotal), tr('Owed by customers at the end of this period'), true)}</div>
    <div class="grid two section">
      <section class="panel"><h3>${tr('Money in')}</h3>${row(tr('Sales'), money(d.sales))}${row(tr('Money received'), money(d.moneyReceived))}${sub(d.moneyIn)}${row(tr('Repayments received'), money(d.repaymentsReceived))}</section>
      <section class="panel"><h3>${tr('Costs and results')}</h3>${row(tr('Food cost of sales'), money(d.costKnown ? d.costOfSales : null))}${row(tr('Gross profit'), money(d.grossProfit))}
        ${row(tr('Operating expenses'), money(d.expenses))}${sub(d.expenseBreakdown)}${row(tr('Ingredient purchases'), money(d.purchases))}${sub(d.purchaseBreakdown)}
        ${row(tr('Estimated profit'), `<strong>${money(d.estimatedProfit)}</strong>`)}${row(tr('Net money movement'), money(d.netCashMovement))}<p class="muted">${tr('This is recorded money in minus money out. It is not your bank balance.')}</p></section></div>
    <section class="panel section"><h3>${tr('Customer balances')}</h3>${d.outstandingCredit.map(c => row(esc(c.customer), money(c.balance))).join('') || `<p>${tr('No outstanding customer balances.')}</p>`}</section>
    <section class="panel section"><h3>${tr('All entries')}</h3>${table([tr('Date'), tr('Type'), tr('Entry'), tr('Customer'), tr('Payment'), tr('Amount'), tr('Food cost')], d.ledger.map(l => `<tr><td>${esc(l.date)}</td><td>${tr(TYPE_NAMES[l.type])}</td><td>${esc(l.qty ? l.qty + ' × ' : '')}${esc(entryName({ name: l.entry }))}</td><td>${esc(l.customer)}</td><td>${tr(METHOD_NAMES[l.method])}</td><td>${money(l.amount)}</td><td>${l.foodCost === 'unknown' ? tr('Not known') : l.foodCost === '' ? '' : money(l.foodCost)}</td></tr>`), tr('No entries in this period.'), tr('All entries'))}</section>`;
  return hero(tr('Financial records'), tr('Statement'), `${esc(session.business.name)}. ${esc(period)}. ${session.business.demo ? tr('Made-up demo data: do not use it for banks or tax.') : tr('Use this for your own records, or take it to a bank or accountant.')}`) +
  `<section class="panel section no-print"><form id="recform" class="formgrid">
    <label>${tr('From')}<input type="date" name="from" value="${esc(ui.rfrom)}"></label>
    <label>${tr('To')}<input type="date" name="to" value="${esc(ui.rto)}"></label>
    <div class="actions wide"><button class="primary">${tr('Show records')}</button>
      <button type="button" class="secondary" data-rperiod="month">${tr('This month')}</button><button type="button" class="secondary" data-rperiod="last">${tr('Last month')}</button><button type="button" class="secondary" data-rperiod="all">${tr('All dates')}</button></div>
  </form><div class="actions"><button class="primary" data-pdf="records" ${d ? '' : 'disabled'}>${tr('Save as PDF')}</button><button class="secondary" data-csv="records" ${d ? '' : 'disabled'}>${tr('Save for Excel (CSV)')}</button><button class="link" data-print="1">${tr('Print')}</button><button class="link" data-go="money">← ${tr('Back to Money')}</button></div></section>
  <div id="statement">${body}</div>`;
}

/* ---------- Insights ---------- */
const DEMAND = { busy: K('Busy'), quiet: K('Quiet'), normal: K('Normal'), unknown: K('Not known') };
const TRUST = { good: K('Good amount of data'), fair: K('Fair amount of data'), low: K('Little data'), none: K('Not enough data yet') };
const DAY_NAMES = { closed: K('Closed'), zero: K('Open, no sales'), partial: K('Part of the day') };
// Two lines over the same days: what was sold and what would have been predicted from the days before.
function compareChart(list) {
  const W = 640, H = 210, L = 62, B = 36, TOP = 12, top = Math.max(1, ...list.flatMap(p => [p.actual, p.predicted])), step = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000].find(s => top / s <= 4) || top, max = Math.ceil(top / step) * step;
  const x = i => L + (list.length < 2 ? 0.5 : i / (list.length - 1)) * (W - L - 14), y = v => TOP + (1 - v / max) * (H - TOP - B);
  const line = k => list.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p[k]).toFixed(1)}`).join('');
  const last = list[list.length - 1], band = (W - L) / list.length;
  return `<div class="legend"><span><i class="key actual"></i>${tr('What you sold')}</span><span><i class="key guess"></i>${tr('What was predicted')}</span></div>
  <svg class="lines" viewBox="0 0 ${W} ${H}" role="group" aria-label="${tr('Predicted and real sales per day')}">
    ${Array.from({ length: Math.round(max / step) + 1 }, (_, i) => `<line class="gridline" x1="${L}" x2="${W - 6}" y1="${y(i * step)}" y2="${y(i * step)}"/><text x="${L - 6}" y="${y(i * step) + 4}" text-anchor="end">${esc(shortR(i * step))}</text>`).join('')}
    ${list.map((p, i) => (i % Math.ceil(list.length / 5) === 0 ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${esc(shortDate(p.date))}</text>` : '')).join('')}
    <path class="guess" d="${line('predicted')}"/><path class="actual" d="${line('actual')}"/>
    <circle class="guess" r="4.5" cx="${x(list.length - 1)}" cy="${y(last.predicted)}"/><circle class="actual" r="4.5" cx="${x(list.length - 1)}" cy="${y(last.actual)}"/>
    ${list.map((p, i) => { const tip = `${longDate(p.date)}. ${T('Sold {actual}, predicted {predicted}.', { actual: money(p.actual), predicted: money(p.predicted) })}`; return `<g class="hit" tabindex="0" role="img" aria-label="${esc(tip)}" data-tip="${esc(tip)}"><rect x="${x(i) - band / 2}" y="0" width="${band}" height="${H}" fill="transparent"/><line x1="${x(i)}" x2="${x(i)}" y1="${TOP}" y2="${H - B}"/></g>`; }).join('')}
  </svg>
  <details><summary>${tr('Show as a table')}</summary>${table([tr('Date'), tr('What you sold'), tr('What was predicted')], list.map(p => `<tr><td>${esc(shortDate(p.date))}</td><td>${money(p.actual)}</td><td>${money(p.predicted)}</td></tr>`), '', tr('Predicted and real sales per day'))}</details>`;
}
function forecastPanel() {
  const fc = forecast(), whole = v => shortR(v), missing = fc.recentMissing;
  const trust = `<span class="tag ${fc.confidence === 'good' ? '' : 'pink'}">${tr(TRUST[fc.confidence])}</span>`;
  const days = `<details><summary>${missing.length ? tr('{n} recent day(s) have no records. Were you closed?', { n: missing.length }) : tr('Tell IBA about a day you were closed')}</summary>
      <p class="muted">${tr('A day without records is not counted as R0. Tell IBA what happened, so the estimate gets better.')}</p>
      ${missing.slice(0, 7).map(d => row(esc(longDate(d)), `<button class="link" data-day="${d}" data-status="closed">${tr('Closed')}</button> <button class="link" data-day="${d}" data-status="zero">${tr('Open, no sales')}</button>`)).join('')}
      <form id="dayform" data-keep="day" class="formgrid"><label>${tr('Another day')}<input type="date" name="date" required max="${today()}"></label><label>${tr('What happened?')}<select name="status">${Object.entries(DAY_NAMES).map(([k, v]) => option(k, T(v))).join('')}${option('', T('Normal day (remove the mark)'))}</select></label><div class="actions wide"><button class="secondary">${tr('Save day')}</button></div><p class="wide danger" data-err="day" role="alert"></p></form></details>`;
  if (!fc.sufficient) return `<section class="panel section" id="forecast"><div class="sectionhead"><h3>${tr('What will next week look like?')}</h3>${trust}</div>
    <p>${tr('IBA needs {needed} days with recorded sales before it can estimate. You have {have}. With less, it would only be a guess.', { needed: fc.neededDays, have: fc.observedDays })}</p>
    <div class="bar" role="img" aria-label="${fc.observedDays} / ${fc.neededDays}"><span style="width:${Math.min(100, fc.observedDays / fc.neededDays * 100)}%"></span></div>${days}</section>`;
  const range = d => (d.low == null ? '' : T('Likely between {low} and {high}.', { low: whole(d.low), high: whole(d.high) }));
  const busy = fc.days.filter(d => d.demand === 'busy').map(d => D.WEEKDAYS[d.weekday]), tomorrow = addDays(today(), 1), list = fc.products.filter(p => p.sufficient && p.tomorrow != null), own = ui.shop.targets;
  const short = fc.ingredients.filter(i => i.short > 0);
  return `<section class="panel section" id="forecast"><div class="sectionhead"><h3>${tr('What will next week look like?')}</h3>${trust}</div>
    <p>${tr('About {total} in sales over the next 7 days.', { total: whole(fc.total.revenue) })} ${esc(range(fc.total))} ${busy.length ? tr('Expect to be busiest on {days}.', { days: { list: busy } }) : ''}</p>
    ${bars(fc.days.map(d => ({ label: T(WD[d.weekday]), value: d.revenue, cls: d.demand, tip: d.revenue == null ? `${longDate(d.date)}: ${T('no history for this weekday')}` : `${longDate(d.date)}: ${T('about {amount}', { amount: whole(d.revenue) })}. ${range(d)} ${T(DEMAND[d.demand])}.` })), tr('Estimated sales for the next 7 days'))}
    <p class="muted">${tr('An estimate from {n} recorded trading days, {from} to {to}. It is not a promise: holidays, weather and paydays can change it.', { n: fc.observedDays, from: fc.from, to: fc.to })}</p>
    <h3>${tr('What to prepare for tomorrow')}</h3>
    ${table([tr('Product'), tr('Expect to sell'), tr('Ready now'), tr('Prepare'), tr('Your own number')], list.map(p => { const mine = own[p.productId], want = mine != null && mine !== '' ? num(mine) : p.tomorrow, make = Math.max(0, want - p.finished), size = p.prep === 'batch' ? Math.max(1, D.findProduct(state, p.productId).batchSize) : 1;
      return `<tr><td><b>${esc(p.name)}</b></td><td>${p.tomorrow}${p.low == null ? '' : ` <small class="muted">(${p.low}–${p.high})</small>`}</td><td>${p.prep === 'batch' ? p.finished : '–'}</td><td><b>${p.prep === 'batch' ? tr('{n} batch(es)', { n: Math.ceil(make / size) }) : make}</b></td><td><input class="qtyin" type="number" inputmode="numeric" min="0" step="1" data-own="${esc(p.productId)}" value="${esc(mine ?? '')}" aria-label="${tr('Your own number')}: ${esc(p.name)}"></td></tr>`; }), tr('Not enough sales per product yet.'), tr('What to prepare for tomorrow'))}
    <p class="muted">${tr('You know your customers best. Your own number replaces the estimate here and in the shopping list for tomorrow. Nothing is recorded.')}</p>
    <p>${short.length ? tr('You are short of: {list}.', { list: short.slice(0, 6).map(i => `${i.name} (${r2(i.short)} ${i.unit})`).join(', ') }) : tr('You have enough measured ingredients for this estimate.')} <button class="link" data-go="stock" data-stab="shopping" data-shopday="${tomorrow}">${tr('Shopping list')} →</button></p>
    ${fc.backtest.length > 2 ? `<h3>${tr('How good are the estimates?')}</h3>${compareChart(fc.backtest)}<p class="muted">${tr('Tested on your own past, the estimate was off by {error} a day on average. A plain average would be off by {plain}.', { error: whole(fc.method.mae), plain: whole(fc.method.baselineMae) })}</p>` : ''}
    ${days}</section>`;
}
function insightsView() {
  const now = today(), week = A.weekdayAverages(state, now), best = A.busiestDay(state, now), prods = A.productSummary(state), outs = A.outflows(state), all = D.totals(state.tx);
  const low = lowStock(), owed = D.balances(state.tx), owedTotal = D.sumMoney(owed.map(b => b.balance)), cmp = A.comparisons(state, now), up = A.priceChanges(state).filter(c => c.changePercent > 0);
  const top = prods.filter(p => p.estimatedGrossProfit != null).sort((a, b) => b.estimatedGrossProfit - a.estimatedGrossProfit)[0];
  const change = (a, b) => (b > 0 ? ` (${a >= b ? '+' : ''}${Math.round((a - b) / b * 100)}%)` : '');
  const why = all.netCashMovement < 0 ? T('You recorded more money going out ({out}) than coming in ({in}).', { out: money(all.moneyPaidOut), in: money(all.moneyReceived) }) + (outs[0] ? ' ' + T('The biggest amount went to {name}.', { name: entryName(outs[0]) }) : '')
    : owedTotal > all.moneyReceived / 2 ? T('Much of your sales is still unpaid: {amount} is owed to you. Collecting it would help your cash.', { amount: money(owedTotal) }) : T('The money you received covers your recorded spending.');
  const compare = (title, a, b, key, note) => `<article class="metric"><small>${title}</small><strong>${money(a[key])}</strong><small>${note}: ${money(b[key])}${a[key] != null && b[key] != null ? change(a[key], b[key]) : ''}</small></article>`;
  return hero(tr('Your business insights'), tr('Answers, not just charts.'), tr('Simple answers built from your recorded transactions.')) + forecastPanel() +
  `<section class="panel section"><h3>${tr('When do I sell the most?')}</h3>${bars(week.map((w, i) => ({ label: T(WD[i]), value: w.averageSales, tip: `${T(w.day)}: ${w.days ? T('{amount} on average over {n} day(s)', { amount: money(w.averageSales), n: w.days }) : T('no records')}` })), tr('Average sales per weekday'))}
    <p>${best ? tr('{day} is your busiest day, with {amount} in sales on average over the last 8 weeks.', { day: { t: best.day }, amount: money(best.averageSales) }) : tr('Record some sales to see this.')}</p></section>
  <section class="panel section"><h3>${tr('Which food makes me the most money?')}</h3>
    ${table([tr('Product'), tr('Sold'), tr('Sales'), tr('Food cost'), tr('Gross profit')], prods.map(p => `<tr><td><b>${esc(entryName(p))}</b></td><td>${p.units}</td><td>${money(p.sales)}</td><td>${money(p.foodCost)}</td><td>${money(p.estimatedGrossProfit)}${p.marginPercent == null ? '' : ` <small class="muted">${p.marginPercent}%</small>`}</td></tr>`), tr('No sales yet.'), tr('Which food makes me the most money?'))}
    <p>${top ? tr('{name} earns the most: about {amount} after food cost.', { name: entryName(top), amount: money(top.estimatedGrossProfit) }) : ''} ${all.unknownCostCount ? tr('Some sales have no known food cost, so these figures are not complete.') : ''}</p></section>
  <section class="panel section"><h3>${tr('Where is my money going?')}</h3>${outs.length ? outs.slice(0, 10).map(o => hBar(entryName(o), o.amount, outs[0].amount)).join('') : `<p>${tr('No expenses or purchases recorded.')}</p>`}
    ${up.slice(0, 3).map(c => `<p class="note">${tr('{name} went up from {from} to {to} per {unit} ({percent}%).', { name: c.name, from: money(c.from), to: money(c.to), unit: c.unit, percent: c.changePercent })}</p>`).join('')}</section>
  <section class="panel section"><h3>${tr('Am I improving?')}</h3><p class="muted">${tr('Compared with the same number of days before, so an unfinished week is judged fairly.')}</p>
    <div class="grid two">${compare(tr('Sales this week so far'), cmp.week.now, cmp.week.before, 'sales', tr('Same days last week'))}${compare(tr('Profit this week so far'), cmp.week.now, cmp.week.before, 'estimatedProfit', tr('Same days last week'))}
    ${compare(tr('Sales this month so far'), cmp.month.now, cmp.month.before, 'sales', tr('Same days last month'))}${compare(tr('Profit this month so far'), cmp.month.now, cmp.month.before, 'estimatedProfit', tr('Same days last month'))}</div></section>
  <section class="panel section"><h3>${tr('Why am I running out of money?')}</h3><p>${esc(why)}</p>
    ${row(tr('Money received'), money(all.moneyReceived))}${row(tr('Expenses paid'), money(-all.expenses))}${row(tr('Ingredients bought'), money(-all.purchases))}${row(tr('Net money movement'), money(all.netCashMovement))}${row(tr('Owed to you'), money(owedTotal))}
    ${owed.length ? `<p class="muted">${tr('Customers owe: {list}.', { list: owed.slice(0, 10).map(b => `${b.customer} ${money(b.balance)}`).join(', ') })}</p>` : ''}</section>
  <section class="panel section"><h3>${tr('What should I buy?')}</h3>${low.length ? low.map(x => row(`<b>${esc(x.name)}</b> · ${stockText(x)}`, `<button class="link" data-go="stock" data-stab="shopping">${tr('Shopping list')} →</button>`)).join('') : `<p>${tr('Nothing is marked low right now.')}</p>`}</section>`;
}

/* ---------- Assistant ---------- */
const MIC_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
const AI_PROBLEMS = { key: K('the key was not accepted'), model: K('the model name is not available'), 'no-credit': K('the account has no credit left'), busy: K('it is too busy'), network: K('it could not be reached'), timeout: K('it took too long'), down: K('it returned an error'), rejected: K('it refused the request'), unreadable: K('its answer could not be read') };
// Says what works right now, based on the last real answer from each service and not only on whether a key exists.
function assistantStatus() {
  if (!Store.net.online) return { ok: false, label: T('Offline'), text: T('You are offline. Simple answers and recording still work on this device.') };
  if (!ui.ai) return { ok: false, label: T('Checking'), text: T('Checking which smart features are available…') };
  const c = ui.ai.health.claude, s = ui.chatLang === 'st' ? ui.ai.health.speechSesotho : ui.ai.health.speechEnglish;
  const voice = ui.ai.transcribe ? (s.state === 'error' ? T('Voice has a problem right now.') : s.state === 'working' ? T('Voice is on.') : T('Voice is set up, but has not been used yet.')) : Voice.browserSpeech() ? T('Voice uses your browser.') : T('Voice is off.');
  if (c.state === 'working') return { ok: true, label: T('Smart answers on'), text: `${T('Smart answers are on.')} ${voice}` };
  if (c.state === 'error') return { ok: false, label: T('Simple answers'), text: `${T('Smart answers are not working now: {reason}. Simple answers from your records still work.', { reason: { t: AI_PROBLEMS[c.reason] || 'it returned an error' } })} ${voice}` };
  if (c.state === 'configured') return { ok: false, label: T('Not tested yet'), text: `${T('Smart answers are set up, but not tested yet.')} ${voice}` };
  return { ok: false, label: T('Simple answers'), text: `${T('Smart answers are off. Simple answers from your records and recording entries still work.')} ${voice}` };
}
const PROMPTS = [[K('My money today'), K('How much did I make today?')], [K('Best seller'), K('Which product sells the most?')], [K('Most profit'), K('Which product makes the most profit?')], [K('My spending'), K('What am I spending too much money on?')], [K('What to buy'), K('What should I buy?')], [K('Who owes me'), K('How much do customers owe me?')]];
function bubble(m) {
  return `<div class="bubble ${m.role}" ${m.lang ? `lang="${m.lang}"` : ''}>${esc(m.text)}${m.english ? `<details><summary><small>English</small></summary><small class="muted" lang="en">${esc(m.english)}</small></details>` : ''}${m.unverified && m.unverified.length ? `<br><small class="danger">${tr('Check these amounts: they are not in your records. {list}', { list: m.unverified.join(', ') })}</small>` : ''}${m.note ? `<br><small class="muted">${esc(m.note)}</small>` : ''}${m.by ? `<br><small class="muted">${esc(m.by)}</small>` : ''}</div>`;
}
function voicePanel(saved = true) {
  const phase = Voice.phase;
  if (phase === 'recording') return `<p class="voice" role="status"><span class="dot"></span> <b>${tr('Listening…')}</b> <span id="voicetime">${Voice.clock()}</span> <button class="primary" type="button" data-voice="stop">${tr('Stop and write it out')}</button> <button class="secondary" type="button" data-voice="cancel">${tr('Cancel')}</button></p>`;
  if (phase === 'starting') return `<p role="status">${tr('Opening the microphone…')}</p>`;
  if (phase === 'working') return `<p role="status">${tr('Writing out your words…')} <button class="link" type="button" data-voice="cancel">${tr('Cancel')}</button></p>`;
  if (!saved && ui.voiceFor !== 'draft') return '';
  return `${ui.voiceNote ? `<p class="note" role="status">${esc(ui.voiceNote)}</p>` : ''}
    ${ui.alternatives ? `<div class="panel note"><p><b>${tr('Which one did you say?')}</b></p><div class="actions">${ui.alternatives.map((a, i) => `<button class="secondary" type="button" data-alt="${i}" lang="${a.lang}">${esc(a.text)}</button>`).join('')}</div></div>` : ''}
    ${!saved ? '' : Voice.saved.map(a => `<div class="stockrow note"><span>${tr('Recording kept on this device')} · ${esc(D.today(a.at))} ${esc(D.timeOf(a.at))}</span><span><button class="link" type="button" data-savedsend="${esc(a.id)}" ${Store.net.online ? '' : 'disabled'}>${tr('Write it out')}</button> <button class="link" type="button" data-saveddrop="${esc(a.id)}">${tr('Delete')}</button></span></div>`).join('')}`;
}
function assistantView() {
  const s = assistantStatus(), msgs = ui.chat.length ? ui.chat : [{ role: 'assistant', text: T('Hello! Tell me what happened, for example “sold 2 kota for R60 cash”, “spent R50 on transport” or “Thabo took a kota on credit”. Or ask me about profit, credit, stock or tomorrow.') }];
  const busy = ui.thinking || Voice.phase !== 'idle';
  return hero(tr('Your business companion'), tr('Just tell me what happened.'), tr('Record sales, expenses, credit and batches, or ask what to do next. Type or speak in English, Sesotho, or both.')) +
  `<section class="panel section"><div class="sectionhead"><div><h3>${tr('Talk to IBA')}<span style="color:var(--pink)">.</span></h3><p>${esc(s.text)}</p></div><span class="tag ${s.ok ? '' : 'pink'}">${esc(s.label)}</span></div>
    <div class="actions">${PROMPTS.map(([label, q]) => `<button class="pill" data-prompt="${esc(T(q))}" ${busy ? 'disabled' : ''}>${tr(label)}</button>`).join('')}</div>
    <div class="chat" role="log" aria-live="polite">${msgs.map(bubble).join('')}${ui.thinking ? `<div class="bubble assistant" role="status">${tr('Thinking…')}</div>` : ''}${ui.clarify && ui.clarify.options.length ? `<div class="actions">${ui.clarify.options.map((o, i) => `<button class="secondary" data-choice="${i}">${esc(o.label)}</button>`).join('')}</div>` : ''}${ui.pending ? previewCard() : ''}${ui.prodForm && ui.prodForm.chat ? productForm() : ''}</div>
    <p><label>${tr('Language for typing and voice')} <select id="chatlang">${option('auto', T('Automatic'), ui.chatLang)}${option('en', 'English', ui.chatLang)}${option('st', 'Sesotho', ui.chatLang)}</select></label></p>
    ${voicePanel()}
    <form id="chatForm" data-keep="chat${ui.chatKey}" class="chatbox"><button class="mic ${Voice.phase === 'recording' ? 'recording' : ''}" type="button" id="mic" aria-label="${Voice.phase === 'recording' ? tr('Stop recording') : tr('Speak')}" ${['starting', 'working'].includes(Voice.phase) ? 'disabled' : ''}>${Voice.phase === 'recording' ? '&#9632;' : MIC_SVG}</button><textarea name="message" id="chatInput" rows="1" required maxlength="1000" placeholder="${tr('Type a message…')}" aria-label="${tr('Message')}">${esc(ui.draft)}</textarea><button class="primary" ${ui.thinking ? 'disabled' : ''}>${tr('Send')}</button></form>
    <p class="muted">${tr('Tap the microphone to speak. Your words appear here first, so you can correct them before sending. Nothing is saved until you confirm.')}</p></section>`;
}

/* ---------- the entries the assistant understood: every field can be changed before saving ---------- */
const PREVIEW_KINDS = ['sale', 'credit', 'repayment', 'debt', 'expense', 'purchase'];
const payload = it => ({ kind: it.kind, productId: ['sale', 'credit', 'batch'].includes(it.kind) ? it.productId || null : null, stockId: it.kind === 'purchase' ? it.stockId || null : null, qty: it.qty === '' ? null : it.qty, unit: it.unit || null, amount: it.kind === 'batch' ? null : it.amount, name: it.name, method: it.method, customer: it.customer, date: it.date, ...(it.short ? { allowShort: true } : {}) });
// Problems that stop the owner from confirming, found with the same rules the server uses. null means the entry is fine.
function previewCheck() {
  const items = ui.pending.items;
  for (const it of items) delete it.short;
  let result = D.previewItems(state, items.map(payload));
  // The sale really happened, so a stock count that is too low is mentioned but does not stop it.
  if (result.some((r, i) => r.short && D.SALES.includes(items[i].kind))) { items.forEach((it, i) => { if (result[i].short && D.SALES.includes(it.kind)) it.short = true; }); result = D.previewItems(state, items.map(payload)); }
  return items.map((it, i) => {
    if ((it.choices && !it.productId && !it.noProduct) || (it.kind === 'batch' && !it.productId)) return { error: T('Choose the product.') };
    if (it.kind === 'purchase' && it.stockChoices && !it.stockId && !it.noStock) return { error: T('Choose the ingredient.') };
    if (it.kind === 'purchase' && it.stockId && !(num(it.qty) > 0) && D.findStock(state, it.stockId).tracking !== 'approx') return { error: T('Fill in how much you bought, so your stock is right.') };
    if (it.kind !== 'batch' && !(num(it.amount) > 0)) return { error: T('Fill in the amount.') };
    if (['credit', 'debt', 'repayment'].includes(it.kind) && !String(it.customer || '').trim()) return { error: T('Fill in the customer name.') };
    return result[i].ok ? { short: !!it.short, cost: result[i].cost, produced: result[i].produced } : { error: I.message(lang, result[i].error) };
  });
}
const SHORT_NOTE = K('Your stock count says there is not enough for this. You can still save the sale. Count your stock when you have time.');
function previewNote(it, c) {
  if (c.error) return `<p class="danger" role="status">${esc(c.error)}</p>`;
  if (it.kind === 'batch') return `<p class="muted">${tr('Makes {n} items. The ingredients come off your stock when you confirm.', { n: c.produced })}</p>`;
  if (D.SALES.includes(it.kind)) return `${c.short ? `<p class="note">${tr(SHORT_NOTE)}</p>` : ''}<p class="muted">${c.cost == null ? tr('The food cost is not known yet. The sale is saved normally.') : tr('Food cost about {cost}.', { cost: money(c.cost) })}</p>`;
  return '';
}
function previewFields(it, i) {
  const f = (name, label, input) => `<label>${label}${input.replace(/^<(input|select)/, `<$1 data-item="${i}" name="${name}"`)}</label>`, out = [];
  const product = it.productId && D.findProduct(state, it.productId), ing = it.stockId && D.findStock(state, it.stockId);
  if (it.kind !== 'batch') out.push(f('kind', tr('Type'), `<select data-again>${PREVIEW_KINDS.map(k => option(k, T(TYPE_NAMES[k]), it.kind)).join('')}</select>`));
  if (['sale', 'credit', 'batch'].includes(it.kind)) {
    const list = it.choices ? it.choices.map(c => D.findProduct(state, c.id)).filter(Boolean) : state.products.filter(p => !p.archived && (it.kind !== 'batch' || p.prep === 'batch'));
    if (product && !list.includes(product)) list.unshift(product);
    const none = it.choices && !it.noProduct ? option('', T('Choose…'), it.productId || '') : '';
    out.push(f('productId', tr('Product'), `<select data-again>${none}${list.map(p => option(p.id, `${p.name} · ${money(p.price)}`, it.productId)).join('')}${it.kind === 'batch' ? '' : option('none', T('Something else'), product || none ? '' : 'none')}</select>`));
  }
  if (it.kind === 'purchase') {
    const none = it.stockChoices && !it.noStock ? option('', T('Choose…'), it.stockId || '') : '';
    out.push(f('stockId', tr('Ingredient'), `<select data-again>${none}${state.stock.filter(s => !s.archived).map(s => option(s.id, s.name, it.stockId)).join('')}${option('none', T('Not on my list'), ing || none ? '' : 'none')}</select>`));
  }
  if (it.kind === 'expense' || (it.kind === 'purchase' && !ing) || (D.SALES.includes(it.kind) && !product)) out.push(f('name', tr('Description'), `<input maxlength="100" value="${esc(AUTO_NAMES.has(it.name) ? '' : it.name)}">`));
  if (product || it.kind === 'batch' || (ing && ing.tracking !== 'approx')) out.push(f('qty', it.kind === 'batch' ? tr('Number of batches') : ing && ing.tracking === 'package' ? tr('Packages bought ({pack})', { pack: ing.packLabel || T('package') }) : tr('Quantity'), `<input type="number" inputmode="decimal" min="0" step="${ing ? 'any' : '1'}" value="${esc(it.qty ?? '')}">`));
  if (ing && ing.tracking === 'exact') out.push(f('unit', tr('Unit'), unitSelect(ing, 'unit', it.unit).replace(/ name="unit"/, '')));
  if (it.kind !== 'batch') out.push(f('amount', it.qty > 1 && product ? tr('Total amount (R)') : tr('Amount (R)'), `<input type="number" inputmode="decimal" min="0.01" step="0.01" value="${esc(it.amount ?? '')}">`));
  if (['sale', 'repayment', 'expense', 'purchase'].includes(it.kind)) out.push(f('method', tr('Payment'), `<select>${methodOptions(D.PAY_METHODS, it.method)}</select>`));
  if (['credit', 'debt', 'repayment'].includes(it.kind)) out.push(f('customer', tr('Customer name'), `<input maxlength="60" list="customers" value="${esc(it.customer || '')}">`));
  out.push(f('date', tr('Date'), `<input type="date" max="${today()}" value="${esc(it.date)}">`));
  return out.join('');
}
function previewCard() {
  const items = ui.pending.items, checks = previewCheck(), many = items.length > 1;
  return `<form id="previewform" class="bubble assistant preview"><b>${many ? tr('Check these {n} entries', { n: items.length }) : tr('Check this entry')}</b>
    ${items.map((it, i) => `<fieldset><legend>${many ? `${i + 1}. ` : ''}${tr(TYPE_NAMES[it.kind])}</legend><div class="formgrid">${previewFields(it, i)}</div><div data-note="${i}">${previewNote(it, checks[i])}</div>${many ? `<button type="button" class="link" data-dropitem="${i}">${tr('Remove this entry')}</button>` : ''}</fieldset>`).join('')}
    <p class="muted">${many ? tr('Nothing is saved until you confirm. The entries are saved together, or not at all.') : tr('Nothing is saved until you confirm.')}</p>
    <div class="actions"><button class="primary" id="confirmbtn" ${checks.some(c => c.error) || ui.busy ? 'disabled' : ''}>${tr('Confirm and save')}</button><button type="button" class="secondary" data-reject="1">${tr('Cancel')}</button></div><p class="danger" data-err="preview" role="alert"></p>${customerNames()}</form>`;
}
