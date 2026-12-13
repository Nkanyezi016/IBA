'use strict';
/* The Stock page: Ingredients, Products, Shopping list and Stock history. Each form starts with what is needed; the rest is under "More options". */
const activeStock = () => state.stock.filter(s => !s.archived);
const stockName = id => (D.findStock(state, id) || { name: T('Removed ingredient') }).name;
const isApprox = s => s.tracking === 'approx', isPackage = s => s.tracking === 'package', uncounted = s => s.counted === false;
const UNIT_NAMES = { pieces: K('pieces'), kg: K('kg'), g: K('g'), l: K('litres'), ml: K('ml'), loaves: K('loaves'), packet: K('packets'), bottle: K('bottles'), portion: K('portions'), cup: K('cups'), spoon: K('spoons') };
const unitName = u => (UNIT_NAMES[u] ? T(UNIT_NAMES[u]) : u || '');
// For one of them: R18 per loaf.
const ONE_UNIT = { pieces: K('piece'), loaves: K('loaf'), l: K('litre'), packet: K('packet'), bottle: K('bottle'), portion: K('portion'), cup: K('cup'), spoon: K('spoon') };
const oneUnit = u => (ONE_UNIT[u] ? T(ONE_UNIT[u]) : unitName(u));
const amountOf = (n, u) => `${n} ${num(n) > 0 && num(n) <= 1 ? oneUnit(u) : unitName(u)}`;
const unitOption = (u, chosen) => option(u, unitName(u), chosen);
function stockText(s) {
  if (isApprox(s)) return tr(LEVEL_NAMES[s.level]);
  if (uncounted(s)) return tr('Not counted yet');
  const have = r2(num(s.onHand));
  if (!isPackage(s)) return esc(amountOf(have, s.unit));
  const packs = Math.floor(have / s.packSize), rest = r2(have - packs * s.packSize);
  return `${packs} × ${esc(s.packLabel || T('package'))}${rest ? ` + ${rest} ${esc(unitName(s.unit))}` : ''} (${have} ${esc(unitName(s.unit))})`;
}
const unitChoices = s => ({ g: ['g', 'kg'], kg: ['kg', 'g'], ml: ['ml', 'l'], l: ['l', 'ml'] }[s.unit] || [s.unit]);
const unitSelect = (s, name = 'unit', chosen) => `<select name="${name}">${unitChoices(s).map(u => unitOption(u, chosen || s.unit)).join('')}</select>`;
const ingOptions = sel => state.stock.filter(s => !s.archived || s.id === sel).map(s => option(s.id, s.name, sel)).join('');
const pricePer = s => (isPackage(s) ? { value: s.lastPrice == null ? null : s.lastPrice * s.packSize, unit: s.packLabel || T('package') } : { value: s.lastPrice, unit: oneUnit(s.unit) });
const shopDay = () => (ui.shop.when === 'custom' && ui.shop.day ? ui.shop.day : addDays(today(), 1));
const shoppingPlan = () => once('shop:' + JSON.stringify([shopDay(), ui.shop.budget, ui.shop.targets]), () => D.shopping(state, shopDay(), ui.shop.budget, ui.shop.targets, F.demandFor(forecast(), shopDay())));
const more = (inner, open = false) => `<details class="more" ${open ? 'open' : ''}><summary>${tr('More options')}</summary>${inner}</details>`;
const closeButton = attr => `<button class="link close" data-${attr}="1" aria-label="${tr('Close')}">✕</button>`;

function stockView() {
  const tabs = [['ingredients', tr('Ingredients')], ['products', tr('Products')], ['shopping', tr('Shopping list')], ['history', tr('Stock history')]];
  const body = { ingredients: ingredientsTab, products: productsTab, shopping: shoppingTab, history: historyTab }[ui.stockTab]();
  return hero(tr('Stock'), tr('Your ingredients and stock'), tr('See what you have, what you sell and what you need to buy.'), '', 'stock-hero') +
  `<nav class="subtabs" aria-label="${tr('Stock sections')}">${tabs.map(([k, l]) => `<button class="subtab ${ui.stockTab === k ? 'on' : ''}" ${ui.stockTab === k ? 'aria-current="true"' : ''} data-stab="${k}">${l}</button>`).join('')}</nav>
  <div class="section">${ui.msg ? `<p class="panel ${ui.msg.ok ? 'ok' : 'danger'}" role="status">${esc(ui.msg.text)}</p>` : ''}${body}</div>`;
}

/* ---------- Ingredients ---------- */
const FILTERS = [['all', K('All ingredients')], ['low', K('Running low')], ['out', K('Out of stock')], ['check', K('Needs checking')], ['archived', K('Archived')]];
function ingredientsTab() {
  const f = ui.sfilter, q = ui.ssearch.toLowerCase(), hidden = state.stock.some(s => s.archived), v = D.stockValue(state), attention = activeStock().filter(s => D.stockStatus(s) !== 'ok').length;
  const fits = s => (f === 'archived' ? s.archived : !s.archived && (f === 'all' || D.stockStatus(s) === f || (f === 'check' && (isApprox(s) || uncounted(s))))) && s.name.toLowerCase().includes(q);
  const cards = state.stock.filter(fits).map(s => {
    const st = D.stockStatus(s), price = pricePer(s), id = esc(s.id);
    return `<article class="ingcard"><div class="stockrow"><h3>${esc(s.name)}</h3><span class="tag ${st === 'ok' && !s.archived ? '' : 'pink'}">${s.archived ? tr('Archived') : tr(STATUS_NAMES[st])}</span></div>
      <p class="have">${stockText(s)}</p>
      ${isApprox(s) ? '' : `<p class="muted">${price.value == null ? tr('Price not known yet') : tr('You last paid {amount} per {unit}', { amount: money(price.value), unit: price.unit })}</p>`}
      <div class="actions">${s.archived ? `<button class="secondary" data-restore="${id}">${tr('Restore')}</button>` : `<button class="secondary" data-purchase-open="1" data-stockid="${id}">${tr('I bought more')}</button><button class="link" data-check-open="1" data-stockid="${id}">${tr('Count it')}</button><button class="link" data-sedit="${id}">${tr('Edit')}</button>`}</div>
      ${s.archived ? '' : `<details class="more"><summary>${tr('More')}</summary><p class="muted">${isPackage(s) ? `1 ${esc(s.packLabel || T('package'))} ≈ ${s.packSize} ${esc(unitName(s.unit))} · ` : ''}${isApprox(s) ? tr('Followed by level, not counted.') : `${tr('Worth')}: ${uncounted(s) || s.avgCost == null ? tr('Not known') : money(num(s.onHand) * s.avgCost)}`}${s.minQty != null ? ` · ${tr('Keep at least {n} {unit}', { n: s.minQty, unit: unitName(s.unit) })}` : ''}</p><div class="actions"><button class="link" data-archive="${id}">${tr('Archive')}</button><button class="link" data-sdel="${id}">${tr('Delete')}</button></div></details>`}</article>`;
  }).join('');
  const none = activeStock().length ? `<div class="panel"><h3>${tr('No ingredients here')}</h3></div>`
    : `<div class="panel"><h3>${tr('Your ingredient list is empty.')}</h3><p>${tr('Start by adding something you regularly buy, like bread, potatoes or cooking oil.')}</p></div>`;
  return `<div class="sectionhead"><div><h2>${tr('Ingredients')}</h2><p>${tr('Keep track of what you buy and use.')}</p></div></div>
    <div class="actions bigrow"><button class="primary" data-purchase-open="1">${tr('I bought something')}</button><button class="secondary" data-sadd="1">+ ${tr('Add ingredient')}</button>${activeStock().length ? `<button class="secondary" data-check-open="1">${tr('Count my stock')}</button>` : ''}</div>
    ${ui.purchase ? purchaseForm() : ''}${ui.check ? checkForm() : ''}${ui.stockForm ? ingredientForm() : ''}
    ${activeStock().length ? `<div class="grid two section">${metric(tr('Ingredients needing attention'), attention, tr('Low, finished or not counted'), attention > 0)}${metric(tr('What your stock is worth'), money(v.value), v.incomplete || v.approx ? tr('Only what is counted and has a price') : tr('At the prices you paid'))}</div>
    <div class="actions toolbar"><input id="ssearch" type="search" aria-label="${tr('Search ingredients')}" placeholder="${tr('Search ingredients')}" value="${esc(ui.ssearch)}" style="max-width:260px"><select id="sfilter" aria-label="${tr('Show')}" style="max-width:220px">${FILTERS.filter(([k]) => k !== 'archived' || hidden).map(([k, l]) => option(k, T(l), f)).join('')}</select></div>` : ''}
    <div class="grid two">${cards || none}</div>`;
}
const BUY_UNITS = ['pieces', 'loaves', 'kg', 'g', 'l', 'ml', 'packet', 'bottle', 'portion'];
function ingredientForm() {
  const edit = ui.stockForm.edit, x = (edit && D.findStock(state, edit)) || {}, t = x.tracking || 'exact';
  const opt = (v, label) => option(v, label, t), units = x.unit && !BUY_UNITS.includes(x.unit) ? [x.unit, ...BUY_UNITS] : BUY_UNITS, fixed = edit && !isApprox(x);
  return `<section class="formpanel" id="ingform"><div class="sectionhead"><div><h2>${edit ? tr('Edit ingredient') : tr('Add ingredient')}</h2><p>${tr('Only the name is needed. You can add the rest later.')}</p></div>${closeButton('sclose')}</div>
  <form id="ingredientform" data-keep="${ui.stockForm.key}"><div class="formgrid">
    <label class="wide">${tr('What is it called?')}<input name="name" required maxlength="60" value="${esc(x.name || '')}" placeholder="${tr('e.g. {example}', { example: T('Potatoes') })}"></label>
    ${edit ? '' : `<label data-show="measured">${tr('How much do you have now? (skip if you do not know)')}<input name="onHand" type="number" inputmode="decimal" min="0" step="any"></label>`}
    <label>${tr('Counted in')}${fixed ? `<input name="unit" readonly value="${esc(x.unit || '')}">` : `<select name="unit">${units.map(u => unitOption(u, isApprox(x) ? 'pieces' : x.unit || 'pieces')).join('')}</select>`}</label>
    <label data-show="measured" ${t === 'approx' ? 'hidden' : ''}>${edit ? `${tr('Price now per {unit} (optional, R)', { unit: isPackage(x) ? x.packLabel || T('package') : oneUnit(x.unit) })}<input name="currentPrice" type="number" inputmode="decimal" min="0" step="0.0001" placeholder="${tr('Leave empty to keep the recorded cost')}">` : `${tr('What did you pay for it? (optional, R)')}<input name="totalCost" type="number" inputmode="decimal" min="0" step="0.01">`}</label></div>
  ${more(`<div class="formgrid">
      <label>${tr('How do you follow it?')}<select name="tracking">${opt('exact', T('I count or weigh it'))}${opt('approx', T('I just look: full, half, low'))}${opt('package', T('One package makes many portions'))}</select></label>
      <label data-show="approx" ${t === 'approx' ? '' : 'hidden'}>${tr('How much is left now')}<select name="level">${D.LEVELS.map(l => option(l, T(LEVEL_NAMES[l]), x.level || 'unknown')).join('')}</select></label>
      <label data-show="package" ${t === 'package' ? '' : 'hidden'}>${tr('Package description')}<input name="packLabel" maxlength="40" value="${esc(x.packLabel || '')}" placeholder="${tr('e.g. {example}', { example: T('10 kg bag') })}"></label>
      <label data-show="package" ${t === 'package' ? '' : 'hidden'}>${tr('Portions one package makes')}<input name="packSize" type="number" inputmode="numeric" min="1" step="1" value="${esc(x.packSize ?? '')}" placeholder="60"></label>
      <label data-show="measured" ${t === 'approx' ? 'hidden' : ''}>${tr('Warn me when I have this much left (optional)')}<input name="minQty" type="number" inputmode="decimal" min="0" step="any" value="${esc(x.minQty ?? '')}"></label>
      <label>${tr('Category (optional)')}<input name="category" maxlength="40" value="${esc(x.category || '')}"></label></div>
    ${edit ? `<p class="muted">${tr('A new price is used for future sales only. To change how much you have, use “Count it”.')}</p>` : ''}`, t === 'package')}
  <div class="actions"><button class="primary">${tr('Save')}</button><button type="button" class="secondary" data-sclose="1">${tr('Cancel')}</button></div>
  <p class="danger" data-err="ing" role="alert"></p></form></section>`;
}
function purchaseForm() {
  const lines = ui.purchase.lines && ui.purchase.lines.length ? ui.purchase.lines : [activeStock().length ? {} : { name: '' }];
  return `<section class="formpanel" id="purchaseform-wrap"><div class="sectionhead"><div><h2>${tr('What did you buy?')}</h2><p>${tr('Add everything from this shopping trip. Your stock and your money are updated together.')}</p></div>${closeButton('pclose')}</div>
  <form id="purchaseform" data-keep="${ui.purchase.key}">
    <div data-rows="purchase">${lines.map(purchaseRow).join('')}</div>
    <div class="actions"><button type="button" class="secondary" data-addrow="purchase">+ ${tr('Add another item')}</button></div>
    ${payPicker(D.PAY_METHODS)}
    ${more(`<div class="formgrid"><label>${tr('Date')}<input name="date" type="date" required max="${today()}" value="${today()}"></label>
      <label>${tr('Where did you buy it?')}<input name="supplier" maxlength="60"></label><label>${tr('Notes (optional)')}<input name="notes" maxlength="200"></label></div>`)}
    <p class="panel"><b>${tr('Total')}: <span id="ptotal">${money(0)}</span></b></p>
    <div class="actions"><button class="primary">${tr('Save purchase')}</button><button type="button" class="secondary" data-pclose="1">${tr('Cancel')}</button></div>
    <p class="danger" data-err="purchase" role="alert"></p></form></section>`;
}
// l.name without l.stockId is something that is not on the list yet. It is added when the purchase is saved.
function purchaseRow(l = {}) {
  const s = l.stockId ? D.findStock(state, l.stockId) : null, fresh = !s && l.name != null;
  const pick = `<select name="stockId" data-pick="purchase" required>${s || fresh ? '' : option('', T('Choose…'), '')}${ingOptions(s ? s.id : '')}${option('new', T('+ Something new'), fresh ? 'new' : '')}</select>`;
  const total = `<label>${tr('What you paid (R)')}<input name="total" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(l.total ?? '')}" placeholder="${tr('Leave empty if you do not know')}"></label>`;
  const amount = label => `<label>${label}<input name="qty" type="number" inputmode="decimal" min="0" step="any" value="${esc(l.qty ?? '')}" required></label>`;
  return `<div class="line formgrid" data-row><label>${tr('Item')}${pick}${fresh ? `<input name="pname" required maxlength="60" value="${esc(l.name)}" aria-label="${tr('Name of the new ingredient')}" placeholder="${tr('Name of the new ingredient')}">` : ''}</label>
    ${s && isApprox(s) ? `<p class="muted">${tr('This one is not counted. It is set to full.')}</p><input type="hidden" name="qty" value="">` : amount(s && isPackage(s) ? tr('How many {pack}?', { pack: s.packLabel || T('package') }) : tr('How much?'))}
    ${fresh ? `<label>${tr('Unit')}<select name="unit">${BUY_UNITS.map(u => unitOption(u, l.unit)).join('')}</select></label>` : s && !isPackage(s) && !isApprox(s) ? `<label>${tr('Unit')}${unitSelect(s, 'unit', l.unit)}</label>` : ''}
    ${total}<button type="button" class="link" data-rmrow>${tr('Remove')}</button></div>`;
}
function checkForm() {
  const only = ui.check.stockId, list = activeStock().filter(s => !only || s.id === only);
  const rows = list.map(s => (isApprox(s)
    ? `<div class="stockrow note"><span><b>${esc(s.name)}</b></span><select name="lvl:${esc(s.id)}" aria-label="${esc(s.name)}" style="max-width:170px">${D.LEVELS.map(l => option(l, T(LEVEL_NAMES[l]), s.level)).join('')}</select></div>`
    : `<div class="stockrow note"><span><b>${esc(s.name)}</b> <small class="muted">${uncounted(s) ? tr('Not counted yet') : tr('IBA thinks: {n} {unit}', { n: r2(num(s.onHand)), unit: unitName(s.unit) })}</small></span><span class="countbox"><input name="obs:${esc(s.id)}" type="number" inputmode="decimal" min="0" step="any" value="${uncounted(s) ? '' : r2(num(s.onHand))}" aria-label="${tr('{name}, counted now', { name: s.name })}"><small>${esc(unitName(s.unit))}</small></span></div>`)).join('');
  return `<section class="formpanel" id="checkform-wrap"><div class="sectionhead"><div><h2>${tr('Count my stock')}</h2><p>${tr('Write down what you really have now. Only what you change is saved.')}</p></div>${closeButton('cclose')}</div>
  <form id="checkform" data-keep="${ui.check.key}">${rows || `<p>${tr('No ingredients to check yet.')}</p>`}
    <label>${tr('Reason for a big change (optional)')}<input name="note" maxlength="120" placeholder="${tr('e.g. {example}', { example: T('spilled, counted again') })}"></label>
    <div class="actions" style="margin-top:16px"><button class="primary" ${rows ? '' : 'disabled'}>${tr('Save')}</button><button type="button" class="secondary" data-cclose="1">${tr('Cancel')}</button></div>
    <p class="danger" data-err="check" role="alert"></p></form></section>`;
}

/* ---------- Products ---------- */
// An amount the way people say it: ¼ loaf, 1, 2 spoons, a little.
const FRACTIONS = { 0.25: '¼', 0.5: '½', 0.75: '¾' };
function amountText(r) {
  if (!(num(r.qty) > 0)) return T('amount not known yet');
  if (r.unit === 'little') return T('a little');
  if (r.unit === 'handful') return T('a handful');
  const n = FRACTIONS[r.qty] || r2(r.qty), u = ['pieces', 'whole'].includes(r.unit) ? '' : r.qty <= 1 ? oneUnit(r.unit) : unitName(r.unit), text = `${n} ${u}`.trim();
  return r.est ? T('about {amount}', { amount: text }) : text;
}
// What the owner keeps from one sale, or kindly what is still needed to work it out.
function keepLine(c) {
  if (c.profit != null) return `<p class="keep">${c.profit < 0 ? tr('You lose about {amount} on each one.', { amount: money(-c.profit) }) : tr('You keep about {amount} from each one ({percent}%).', { amount: money(c.profit), percent: c.marginPercent })}</p>${c.estimated ? `<p class="muted">${tr('This is an estimate, because some amounts are guesses.')}</p>` : ''}`;
  const list = l => [...new Set(l)].join(', '), level = c.missing.filter(m => m.endsWith(' (estimated)')).map(m => m.replace(' (estimated)', '')).filter(n => !c.noAmount.includes(n));
  return `<div class="todo"><p><b>${tr('Add a few details to see what you keep from each sale.')}</b></p>${c.noRecipe ? `<p>${tr('Still needed: what goes in it.')}</p>` : ''}${c.noAmount.length ? `<p>${tr('How much you use of: {list}', { list: list(c.noAmount) })}</p>` : ''}${c.noPrice.length ? `<p>${tr('What you pay for: {list}', { list: list(c.noPrice) })}</p>` : level.length ? `<p>${tr('Not counted, so the cost is not known: {list}', { list: list(level) })}</p>` : ''}</div>`;
}
function productsTab() {
  const margin = D.targetMargin(state), f = ui.prodForm;
  const cards = state.products.filter(p => !p.archived).map(p => {
    const c = D.costing(state, p), id = esc(p.id);
    if (f && f.edit === p.id) return `<article class="panel product">${productForm()}</article>`;
    return `<article class="panel product"><div class="stockrow"><h3>${esc(p.name)}</h3><b class="price">${money(p.price)}</b></div>
      ${p.note ? `<p class="note">${esc(p.note)}</p>` : ''}${p.prep === 'batch' ? `<p><b>${tr('{n} ready to sell', { n: num(p.finished) })}</b></p>` : ''}${keepLine(c)}
      <details><summary>${tr('What goes in, and what it costs')}</summary><ul class="recipe">${p.batchIngredients.map(r => `<li>${esc(stockName(r.stockId))}: <small class="${num(r.qty) > 0 ? 'muted' : 'danger'}">${esc(amountText(r))}</small></li>`).join('') || `<li>${tr('Nothing filled in yet')}</li>`}</ul>
        ${p.prep === 'batch' ? `<p class="muted">${tr('For one batch of {size}', { size: p.batchSize })}</p>` : ''}${row(tr('Ingredients for one'), money(c.ingredientCost))}${c.extras ? row(tr('Packaging and extras'), money(c.extras)) : ''}${c.suggestedPrice == null ? '' : row(tr('Price to keep {n}%', { n: margin }), money(c.suggestedPrice))}</details>
      <div class="actions">${p.prep === 'batch' ? `<button class="secondary" data-batch-open="${id}">${tr('I made a batch')}</button>` : ''}<button class="secondary" data-pedit="${id}">${tr('Edit')}</button><button class="link" data-pdel="${id}">${tr('Delete')}</button></div>
      ${ui.batchOpen && ui.batchOpen.id === p.id ? batchForm(p) : ''}</article>`;
  }).join('');
  return `<div class="sectionhead"><div><h2>${tr('Products')}</h2><p>${tr('Add the food you sell.')}</p></div>${f && !f.edit ? '' : `<button class="primary" data-padd="1">+ ${tr('Add product')}</button>`}</div>
    ${f && !f.edit ? productForm() : ''}
    <div class="grid two">${cards || `<div class="panel"><h3>${tr('No products yet')}</h3><p>${tr('Tell IBA what you sell in your own words. You only need a name and a price to start.')}</p></div>`}</div>
    ${cards ? `<details class="more section"><summary>${tr('More options')}</summary><form id="marginform" data-keep="margin${margin}" class="stockrow note"><label>${tr('How much of each sale do you want to keep? (%)')}<input name="targetMargin" type="number" inputmode="numeric" min="0" max="90" step="1" required value="${margin}" style="max-width:110px"></label><button class="secondary">${tr('Save')}</button><p class="danger" data-err="margin" role="alert"></p></form></details>` : ''}`;
}
function batchForm(p) {
  return `<form class="batchform note" data-keep="${ui.batchOpen.key}" data-pid="${esc(p.id)}" style="margin-top:12px"><b>${tr('I made a batch of {name}', { name: p.name })}</b><br><small>${tr('The ingredients for each batch are taken off your stock.')}</small>
    <div class="formgrid"><label>${tr('How many batches?')}<input name="batches" type="number" inputmode="numeric" min="1" step="1" value="1" required></label>
      <label>${tr('Items that came out (optional)')}<input name="produced" type="number" inputmode="numeric" min="0" step="1" placeholder="${tr('{n} per batch', { n: p.batchSize })}"></label>
      <label>${tr('Date')}<input name="date" type="date" required max="${today()}" value="${today()}"></label></div>
    <div class="actions"><button class="primary">${tr('Save')}</button><button type="button" class="link" data-batch-close="1">${tr('Cancel')}</button></div><p class="danger" data-err="batch" role="alert"></p></form>`;
}
// Step 1 of adding a product: say it in your own words, or choose to type everything.
function describeBox() {
  const f = ui.prodForm, busy = Voice.phase !== 'idle';
  return `<section class="formpanel" id="describe" style="margin-top:12px"><div class="sectionhead"><div><h2>${tr('What do you sell?')}</h2><p>${tr('Say it like you would tell a friend. You can check everything before it is saved.')}</p></div>${closeButton('pclose2')}</div>
    <form id="draftform" data-keep="draft${f.describe}"><textarea name="text" rows="4" maxlength="1000" required aria-label="${tr('What do you sell?')}" placeholder="${tr('e.g. {example}', { example: T('I sell kotas for R25. I use a quarter loaf of bread, chips, polony, cheese and atchar.') })}">${esc(f.words || '')}</textarea>
      <div class="actions bigrow"><button class="primary">${tr('Fill in for me')}</button></div><p class="danger" data-err="draft" role="alert"></p></form>
    ${busy ? '' : `<div class="actions" style="margin-top:10px"><button type="button" class="secondary" data-speak="draft">${MIC_SVG} ${tr('Say it out loud')}</button><button type="button" class="link" data-manual="1">${tr('I will type it in myself')}</button></div>`}${voicePanel(false)}</section>`;
}
function productForm() {
  const { edit, draft, chat, manual } = ui.prodForm;
  if (!edit && !draft && !manual) return describeBox();
  const x = (edit && D.findProduct(state, edit)) || (draft ? { ...draft, batchIngredients: draft.rows } : {}), batch = x.prep === 'batch';
  return `<section class="formpanel" id="productpanel" style="margin-top:12px"><div class="sectionhead"><h2>${edit ? tr('Edit product') : tr('Check your product')}</h2>${closeButton('pclose2')}</div>
  ${draft && !chat ? `<p class="note" role="status">${esc(draft.text)}</p>` : ''}
  <form id="productform" data-keep="${ui.prodForm.key}"><div class="formgrid">
      <label>${tr('Product name')}<input name="name" required maxlength="100" value="${esc(x.name || '')}" placeholder="${tr('e.g. {example}', { example: 'Standard kota' })}"></label>
      <label>${tr('Selling price (R)')}<input name="price" type="number" inputmode="decimal" min="0.01" step="0.01" required value="${esc(x.price ?? '')}"></label></div>
    <h3>${tr('What goes in?')}</h3><p class="muted">${tr('Not sure how much? Choose “I do not know yet”. You can still sell it, and fill it in later.')}</p>
    <div data-rows="recipe">${(x.batchIngredients && x.batchIngredients.length ? x.batchIngredients : [{}]).map(recipeRow).join('')}</div>
    <div class="actions"><button type="button" class="secondary" data-addrow="recipe">+ ${tr('Add ingredient')}</button></div>
    ${more(`<div class="formgrid"><label>${tr('How do you make it?')}<select name="prep">${option('made', T('One at a time, when a customer orders'), x.prep)}${option('batch', T('Many at once, before I sell'), x.prep)}</select></label>
      <label data-show="batch" ${batch ? '' : 'hidden'}>${tr('How many does one batch make?')}<input name="batchSize" type="number" inputmode="numeric" min="1" step="1" value="${esc(batch ? x.batchSize ?? '' : '')}" placeholder="12"></label>
      <label>${tr('Packaging cost per item (R, optional)')}<input name="packagingCost" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(x.packagingCost || '')}"></label>
      <label>${tr('Other direct cost per item (R, optional)')}<input name="extraCost" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(x.extraCost || '')}"></label>
      <label class="wide">${tr('Note to yourself (optional)')}<input name="note" maxlength="160" value="${esc(x.note || '')}"></label></div>
      <p class="muted" data-show="batch" ${batch ? '' : 'hidden'}>${tr('The amounts above are for one whole batch.')}</p>`, batch)}
    <div class="actions"><button class="primary">${tr('Save')}</button><button type="button" class="secondary" data-pclose2="1">${tr('Cancel')}</button></div><p class="danger" data-err="product" role="alert"></p></form></section>`;
}
// The choices for "how much". Only pieces, spoons and so on also ask for a number; only an exact amount asks for a unit.
const AMOUNTS = { unknown: K('I do not know yet'), quarter: K('A quarter'), half: K('A half'), one: K('One whole'), pieces: K('Pieces'), spoon: K('Spoons'), cup: K('Cups'), packet: K('Packets'), bottle: K('Bottles'), little: K('A little'), handful: K('A handful'), exact: K('Exact amount') };
const NUMBERED = ['pieces', 'spoon', 'cup', 'packet', 'bottle', 'exact'], WHOLE = { quarter: 0.25, half: 0.5, one: 1 };
function amountChoice(r) {
  if (D.LOOSE.includes(r.unit)) return r.unit;
  if (!(num(r.qty) > 0)) return 'unknown';
  const part = ['pieces', 'whole', 'loaves'].includes(r.unit) && Object.keys(WHOLE).find(k => WHOLE[k] === num(r.qty));
  return part || (NUMBERED.includes(r.unit) ? r.unit : 'exact');
}
const amountHint = (choice, est) => (choice === 'unknown' ? tr('You can fill this in later.') : est ? tr('Estimate: check it') : '');
// r.name without r.stockId is a new ingredient: it is added to the list when the product is saved.
function recipeRow(r = {}) {
  const s = r.stockId ? D.findStock(state, r.stockId) : null, fresh = !s && (r.name != null || !activeStock().length), choice = amountChoice(r), est = !!(r.est || r.guess) && choice !== 'unknown';
  const pick = `<select name="rid" data-pick="recipe">${s || fresh ? '' : option('', T('Choose an ingredient'), '')}${ingOptions(s ? s.id : '')}${option('new', T('+ New ingredient'), fresh ? 'new' : '')}</select>`;
  const units = s ? unitChoices(s) : IBARecipes.NEW_UNITS, unit = r.unit && units.includes(r.unit) ? r.unit : units[0], asks = NUMBERED.includes(choice), filled = s || r.name;
  return `<div class="line formgrid ${filled && (choice === 'unknown' || est) ? 'open' : ''}" data-row data-base="${esc(r.unit || (s ? s.unit : ''))}"><label>${tr('Ingredient')}${pick}${fresh ? `<input name="rname" maxlength="60" value="${esc(r.name || '')}" aria-label="${tr('Name of the new ingredient')}" placeholder="${tr('Name of the new ingredient')}">` : ''}</label>
    <div class="amount"><label>${tr('How much?')}<select name="ramount">${Object.entries(AMOUNTS).map(([k, l]) => option(k, T(l), choice)).join('')}</select></label>
      <input name="rnum" type="number" inputmode="decimal" min="0" step="any" aria-label="${tr('Number')}" placeholder="${tr('Number')}" value="${esc(asks ? r.qty ?? '' : '')}" ${asks ? '' : 'hidden'}>
      <select name="runit" aria-label="${tr('Unit')}" ${choice === 'exact' ? '' : 'hidden'}>${units.map(u => unitOption(u, unit)).join('')}</select></div>
    <div class="rowfoot wide"><small class="hint" data-hint>${amountHint(choice, est)}</small><label class="tick" data-guess ${['unknown', 'little', 'handful'].includes(choice) ? 'hidden' : ''}><input type="checkbox" name="rest" ${est ? 'checked' : ''}> ${tr('This is a guess')}</label><button type="button" class="link" data-rmrow>${tr('Remove')}</button></div></div>`;
}
// What one line of the form means, as the rules expect it. Null for an empty line.
function readRecipeRow(x) {
  const g = n => x.querySelector(`[name=${n}]`), id = g('rid').value, name = g('rname') ? g('rname').value.trim() : '', choice = g('ramount').value;
  if (!id || (id === 'new' && !name)) return null;
  const who = id === 'new' ? { name } : { stockId: id };
  if (choice === 'unknown') return { ...who, qty: '', unit: id === 'new' ? x.dataset.base : '' };
  if (D.LOOSE.includes(choice)) return { ...who, qty: 1, unit: choice };
  const amount = WHOLE[choice] ? { qty: WHOLE[choice], unit: 'whole' } : { qty: g('rnum').value, unit: choice === 'exact' ? g('runit').value : choice };
  if (!(num(amount.qty) > 0)) throw new Error(T('Fill in how much {name} you use, or choose “I do not know yet”.', { name: name || stockName(id) }));
  return { ...who, ...amount, ...(g('rest').checked ? { est: true } : {}) };
}
function recipeRowChanged(el) {
  const x = el.closest('[data-row]'), g = n => x.querySelector(`[name=${n}]`), choice = g('ramount').value;
  if (el.name !== 'rest') g('rest').checked = false; // the owner just said how much, so it is no longer IBA's guess
  g('rnum').hidden = !NUMBERED.includes(choice); g('runit').hidden = choice !== 'exact';
  x.querySelector('[data-guess]').hidden = ['unknown', 'little', 'handful'].includes(choice);
  x.querySelector('[data-hint]').innerHTML = amountHint(choice, g('rest').checked);
  x.classList.toggle('open', choice === 'unknown' || g('rest').checked);
  if (el.name === 'ramount' && !g('rnum').hidden && !g('rnum').value) g('rnum').focus();
}

/* ---------- Shopping list ---------- */
const SOURCES = { target: K('your own number'), forecast: K('from the sales forecast'), sales: K('from recent sales on this weekday') };
function shoppingTab() {
  let d = null, problem = '';
  try { d = shoppingPlan(); } catch (e) { problem = errorText(e); }
  const s = ui.shop, products = state.products.filter(p => !p.archived);
  const form = `<details class="more" ${problem ? 'open' : ''}><summary>${tr('Change the day, budget or how many you will sell')}</summary><form id="shopform" class="formgrid">
      <label>${tr('Plan for')}<select name="when">${option('tomorrow', T('Tomorrow'), s.when)}${option('custom', T('Another day'), s.when)}</select></label>
      <label data-show="day" ${s.when === 'custom' ? '' : 'hidden'}>${tr('Day')}<input type="date" name="day" min="${today()}" value="${esc(s.day || addDays(today(), 1))}"></label>
      <label>${tr('Budget (R, optional)')}<input type="number" inputmode="decimal" min="0" step="0.01" name="budget" value="${esc(s.budget)}" placeholder="200"></label>
      <p class="wide muted">${tr('How many will you sell? Leave a product empty to use the estimate from your records.')}</p>${products.map(p => `<label>${esc(p.name)}<input type="number" inputmode="numeric" min="0" step="1" data-target="${esc(p.id)}" value="${esc(s.targets[p.id] ?? '')}"></label>`).join('') || `<p>${tr('No products yet.')}</p>`}
      <div class="actions wide"><button class="primary">${tr('Update the list')}</button></div></form></details>`;
  const head = `<div class="sectionhead"><div><h2>${tr('Shopping list')}</h2><p>${tr('See what you need to buy.')}</p></div></div>${form}`;
  if (!d) return `${head}<p class="panel danger section" role="alert">${esc(problem)}</p>`;
  const planned = d.products.filter(p => p.demand > 0), unknown = d.products.filter(p => p.source === 'none');
  const lines = d.lines.filter(l => l.buy !== 0 || l.note), buy = lines.filter(l => l.buyQty != null), look = lines.filter(l => l.buyQty == null);
  const why = l => (l.inBudget === false ? tr('Outside your budget') : l.reason === 'low' ? (D.stockStatus(D.findStock(state, l.stockId)) === 'ok' ? tr('So you do not run out') : tr('Running low')) : tr('You need about {need} and have {have}.', { need: amountOf(l.need, l.unit), have: amountOf(l.have, l.unit) }));
  return `${head}<section class="panel section"><h3>${esc(longDate(d.day))}</h3>
    ${buy.map(l => `<div class="buyline"><div><b>${esc(l.name)}</b><br><small class="${l.inBudget === false ? 'danger' : 'muted'}">${why(l)}</small></div><span class="countbox"><input class="qtyin" type="number" inputmode="decimal" min="0" step="any" value="${esc(s.buys[l.stockId] ?? l.buyQty)}" data-buy="${esc(l.stockId)}" aria-label="${tr('Buy {name}', { name: l.name })}"><small>${esc(unitName(l.buyUnit))}</small></span><b data-cost="${esc(l.stockId)}">${lineCost(l)}</b></div>`).join('')}
    ${look.length || d.lookAt.length ? `<h3 class="look">${tr('Check these on your shelf')}</h3><p class="muted">${tr('IBA does not know exactly how much you have or use of these.')}</p>${look.map(l => `<div class="buyline"><div><b>${esc(l.name)}</b></div><span class="tag pink">${tr(LEVEL_NAMES[l.level])}</span></div>`).join('')}${d.lookAt.length ? `<p>${esc(d.lookAt.join(', '))}</p>` : ''}` : ''}
    ${lines.length || d.lookAt.length ? '' : `<p>${planned.length ? tr('You have enough for this plan. Nothing to buy.') : tr('Keep recording your sales, and IBA will show you what to buy. Or say above how many you expect to sell.')}</p>`}
    <p id="shopsum">${buy.length ? shoppingSum(d) : ''}</p>
    ${lines.length ? `<div class="actions bigrow"><button class="primary" data-shop-record="1">${tr('I bought these')}</button></div><p class="muted">${tr('You can check what you really bought and paid before it is saved. Nothing is bought for you.')}</p>` : ''}
    ${planned.length ? `<details><summary>${tr('Why these amounts')}</summary><ul>${planned.map(p => `<li>${tr('{name}: {n} expected, {source}', { name: p.name, n: p.demand, source: { t: SOURCES[p.source] } })}${p.fromStock ? `, ${tr('{n} already finished', { n: p.fromStock })}` : ''}${p.batches ? `, ${tr('{n} batch(es)', { n: p.batches })}` : ''}</li>`).join('')}</ul>${unknown.length ? `<p class="muted">${tr('Not included, because there are too few sales to estimate: {list}.', { list: unknown.map(p => p.name).join(', ') })}</p>` : ''}</details>` : ''}</section>`;
}
const buyOf = l => { const v = ui.shop.buys[l.stockId]; return v === undefined ? num(l.buyQty) : num(v); };
const costOf = l => (buyOf(l) <= 0 ? 0 : l.price == null ? null : r2(l.price * buyOf(l)));
const lineCost = l => (l.buyQty == null ? tr('Not known') : costOf(l) == null ? tr('Not known') : money(costOf(l)));
// The total follows the quantities the owner types, and is compared with the budget.
function shoppingSum(d) {
  const lines = d.lines.filter(l => l.buyQty != null), total = D.sumMoney(lines.map(costOf)), open = d.lines.some(l => l.note) || lines.some(l => costOf(l) == null);
  return `<b>${tr('Known total: {amount}', { amount: money(total) })}</b>${open ? ` · ${tr('Some prices or quantities are not known, so it may cost more.')}` : ''}${d.budget == null ? '' : `<br>${total > d.budget ? `<span class="danger">${tr('Over your budget by {amount}. What the plan needs most is listed first.', { amount: money(total - d.budget) })}</span>` : tr('Within your budget. {amount} is left.', { amount: money(d.budget - total) })}`}`;
}

/* ---------- Stock history ---------- */
const HISTORY_FILTERS = { all: [K('All'), null], purchases: [K('Purchases'), ['purchase']], production: [K('Batches'), ['produce', 'consume_batch']], consumption: [K('Used'), ['consume_sale', 'consume_batch', 'sell_finished']], checks: [K('Stock checks'), ['check', 'opening']], corrections: [K('Corrections'), ['reverse']] };
function historyTab() {
  // The device keeps the newest part. When online, the longer list is fetched from the server.
  const newest = l => [...l].reverse(), h = ui.history || { movements: newest(state.movements), purchases: newest(state.purchases), productions: newest(state.productions), checks: newest(state.checks) };
  const kinds = HISTORY_FILTERS[ui.hfilter][1], waits = waitingIds();
  const name = m => (m.ingredientId ? stockName(m.ingredientId) : (D.findProduct(state, m.productId) || { name: T('Removed product') }).name);
  const undo = (attr, id) => (waits.has(id) || waits.has(id.split('.')[0]) ? `<span class="tag">${tr('Waiting to sync')}</span>` : `<button class="link" data-${attr}="${esc(id)}">${tr('Undo')}</button>`);
  return `<section class="panel"><h2>${tr('Stock history')}</h2><p>${tr('See why your stock went up or down.')}</p>
    <div class="actions toolbar">${Object.entries(HISTORY_FILTERS).map(([k, [l]]) => `<button class="pill ${ui.hfilter === k ? 'active' : ''}" aria-pressed="${ui.hfilter === k}" data-hfilter="${k}">${tr(l)}</button>`).join('')}</div>
    ${table([tr('Date'), tr('Item'), tr('Change'), tr('Why'), tr('Measured?')], h.movements.filter(m => !kinds || kinds.includes(m.kind)).slice(0, 150).map(m => `<tr><td>${esc(m.date)}</td><td>${esc(name(m))}</td><td>${m.qty > 0 ? '+' : ''}${r2(m.qty)} ${esc(m.unit || '')}</td><td>${tr(MOVE_NAMES[m.kind] || m.kind)}${m.note ? ' · ' + esc(m.note) : ''}</td><td>${m.exact ? tr('Measured') : tr('Estimated')}</td></tr>`), tr('Nothing here yet.'), tr('Stock changes'))}</section>
  <section class="panel section"><h3>${tr('Purchases')}</h3>${h.purchases.slice(0, 20).map(p => row(`${esc(p.date)} · ${esc(p.lines.map(l => (l.packs != null ? `${r2(l.packs)} × ${l.name}` : `${r2(l.qty)} ${l.unit} ${l.name}`)).join(', '))} · ${tr(METHOD_NAMES[p.method])}${p.supplier ? ' · ' + esc(p.supplier) : ''}`, `${p.total == null ? (p.knownTotal ? tr('{amount} and more', { amount: money(p.knownTotal) }) : tr('Not known')) : money(p.total)} ${undo('undo-purchase', p.id)}`)).join('') || `<p>${tr('No purchases yet.')}</p>`}</section>
  <section class="panel section"><h3>${tr('Batches')}</h3>${h.productions.slice(0, 20).map(b => row(`${esc(b.date)} · ${tr('{n} batch(es)', { n: b.batches })} ${esc(b.productName)} · ${tr('{n} items', { n: b.produced })}`, `${money(b.cost)} ${b.legacy ? '' : undo('undo-batch', b.id)}`)).join('') || `<p>${tr('No batches yet.')}</p>`}</section>
  <section class="panel section"><h3>${tr('Stock checks')}</h3>${h.checks.slice(0, 10).map(c => row(`${esc(c.date)} · ${c.lines.map(l => `${esc(l.name)}: ${l.diff == null ? `${tr(LEVEL_NAMES[l.before] || l.before)} → ${tr(LEVEL_NAMES[l.after] || l.after)}` : `${r2(l.before)} → ${r2(l.after)} ${esc(l.unit || '')}`}${l.note ? ` (${esc(l.note)})` : ''}`).join('; ')}`, '')).join('') || `<p>${tr('No stock checks yet.')}</p>`}</section>`;
}
