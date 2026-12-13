'use strict';
/* The Stock page: Ingredients, Products & costing, Shopping list and History. */
const activeStock = () => state.stock.filter(s => !s.archived);
const stockName = id => (D.findStock(state, id) || { name: T('Removed ingredient') }).name;
const isApprox = s => s.tracking === 'approx', isPackage = s => s.tracking === 'package';
function stockText(s) {
  if (isApprox(s)) return tr(LEVEL_NAMES[s.level]);
  const have = r2(num(s.onHand));
  if (!isPackage(s)) return `${have} ${esc(s.unit)}`;
  const packs = Math.floor(have / s.packSize), rest = r2(have - packs * s.packSize);
  return `${packs} × ${esc(s.packLabel || T('package'))}${rest ? ` + ${rest} ${esc(s.unit)}` : ''} (${have} ${esc(s.unit)})`;
}
const unitChoices = s => ({ g: ['g', 'kg'], kg: ['kg', 'g'], ml: ['ml', 'l'], l: ['l', 'ml'] }[s.unit] || [s.unit]);
const unitSelect = (s, name = 'unit', chosen) => `<select name="${name}">${unitChoices(s).map(u => option(u, u, chosen || s.unit)).join('')}</select>`;
const ingOptions = sel => state.stock.filter(s => !s.archived || s.id === sel).map(s => option(s.id, `${s.name} (${s.unit})`, sel)).join('');
const pricePer = s => (isPackage(s) ? { value: s.lastPrice == null ? null : s.lastPrice * s.packSize, unit: s.packLabel || T('package') } : { value: s.lastPrice, unit: s.unit });
const shopDay = () => (ui.shop.when === 'custom' && ui.shop.day ? ui.shop.day : addDays(today(), 1));
const shoppingPlan = () => once('shop:' + JSON.stringify([shopDay(), ui.shop.budget, ui.shop.targets]), () => D.shopping(state, shopDay(), ui.shop.budget, ui.shop.targets, F.demandFor(forecast(), shopDay())));

function stockView() {
  const v = D.stockValue(state), attention = activeStock().filter(s => D.stockStatus(s) !== 'ok').length;
  let plan = null;
  try { plan = shoppingPlan(); } catch { /* the Shopping list tab shows what is wrong with the plan */ }
  const tabs = [['ingredients', tr('Ingredients')], ['products', tr('Products & costing')], ['shopping', tr('Shopping list')], ['history', tr('History')]];
  const body = { ingredients: ingredientsTab, products: productsTab, shopping: shoppingTab, history: historyTab }[ui.stockTab]();
  return hero(tr('Your business cupboard'), tr('Buy what you need. Make what sells.'), tr('Understand your ingredients, manage your food costs and make smarter purchasing decisions.'),
    `<div class="actions"><button class="primary" data-purchase-open="1">${tr('Record purchase')}</button><button class="secondary" data-check-open="1">${tr('Stock check')}</button></div>`, 'stock-hero') +
  `<div class="grid three section">
    ${metric(tr('Estimated stock value'), money(v.value), v.incomplete ? tr('Incomplete: some prices are not known') : v.approx ? tr('Without items tracked by level') : tr('At your recorded costs'))}
    ${metric(tr('Ingredients needing attention'), attention, tr('Low, out or needing a check'), attention > 0)}
    ${metric(tr('Cost of the shopping list'), plan ? money(plan.subtotal) : '–', plan && plan.incomplete ? tr('Known part only. The total may be higher.') : tr('For the day you plan'))}
  </div>
  <nav class="subtabs" aria-label="${tr('Stock sections')}">${tabs.map(([k, l]) => `<button class="subtab ${ui.stockTab === k ? 'on' : ''}" ${ui.stockTab === k ? 'aria-current="true"' : ''} data-stab="${k}">${l}</button>`).join('')}</nav>
  <div class="section">${ui.msg ? `<p class="panel ${ui.msg.ok ? 'ok' : 'danger'}" role="status">${esc(ui.msg.text)}</p>` : ''}${body}</div>`;
}

/* ---------- Ingredients ---------- */
const FILTERS = [['all', K('All ingredients')], ['low', K('Running low')], ['out', K('Out of stock')], ['check', K('Needs checking')], ['archived', K('Archived')]];
function ingredientsTab() {
  const f = ui.sfilter, q = ui.ssearch.toLowerCase(), hidden = state.stock.some(s => s.archived);
  const fits = s => (f === 'archived' ? s.archived : !s.archived && (f === 'all' || D.stockStatus(s) === f || (f === 'check' && isApprox(s)))) && s.name.toLowerCase().includes(q);
  const cards = state.stock.filter(fits).map(s => {
    const st = D.stockStatus(s), price = pricePer(s);
    const value = isApprox(s) ? null : s.avgCost == null ? T('Not known') : money(num(s.onHand) * s.avgCost);
    return `<article class="ingcard"><div class="stockrow"><h3>${esc(s.name)}</h3><span class="tag ${st === 'ok' && !s.archived ? '' : 'pink'}">${s.archived ? tr('Archived') : tr(STATUS_NAMES[st])}</span></div>
      <p><b>${stockText(s)}</b></p>
      <p class="muted">${tr(TRACK_NAMES[s.tracking])}${isPackage(s) ? ` · 1 ${esc(s.packLabel || T('package'))} ≈ ${s.packSize} ${esc(s.unit)}` : ''}${s.minQty != null ? ` · ${tr('Keep at least {n} {unit}', { n: s.minQty, unit: s.unit })}` : ''}</p>
      ${isApprox(s) ? '' : `<p class="muted">${tr('Last price')}: ${price.value == null ? tr('Not known') : tr('{amount} per {unit}', { amount: money(price.value), unit: price.unit })} · ${tr('Stock value')}: ${esc(value)}</p>`}
      <div class="actions">${s.archived ? `<button class="secondary" data-restore="${esc(s.id)}">${tr('Restore')}</button>` : `<button class="secondary" data-purchase-open="1" data-stockid="${esc(s.id)}">${tr('Record purchase')}</button>
        <button class="link" data-check-open="1" data-stockid="${esc(s.id)}">${tr('Update stock')}</button><button class="link" data-sedit="${esc(s.id)}">${tr('Edit')}</button><button class="link" data-archive="${esc(s.id)}">${tr('Archive')}</button><button class="link" data-sdel="${esc(s.id)}">${tr('Delete')}</button>`}</div></article>`;
  }).join('');
  return `<div class="actions toolbar"><input id="ssearch" type="search" aria-label="${tr('Search ingredients')}" placeholder="${tr('Search ingredients')}" value="${esc(ui.ssearch)}" style="max-width:260px">${FILTERS.filter(([k]) => k !== 'archived' || hidden).map(([k, l]) => `<button class="pill ${f === k ? 'active' : ''}" aria-pressed="${f === k}" data-sfilter="${k}">${tr(l)}</button>`).join('')}</div>
    ${ui.purchase ? purchaseForm() : ''}${ui.check ? checkForm() : ''}
    <div class="sectionhead"><h2>${tr('Ingredients')}</h2><button class="primary" data-sadd="1">+ ${tr('Add ingredient')}</button></div>
    ${ui.stockForm ? ingredientForm() : ''}
    <div class="grid two">${cards || `<div class="panel"><h3>${tr('No ingredients here')}</h3><p>${tr('Add what you buy, such as flour, potatoes or eggs. You can start with just a name and a quantity, and add prices later.')}</p></div>`}</div>`;
}
function ingredientForm() {
  const edit = ui.stockForm.edit, x = (edit && D.findStock(state, edit)) || {}, t = x.tracking || 'exact';
  const opt = (v, label) => option(v, label, t);
  return `<section class="formpanel" id="ingform"><div class="sectionhead"><div><h2>${edit ? tr('Edit ingredient') : tr('Add ingredient')}</h2><p>${tr('Only the name is needed to start. Add more later.')}</p></div><button class="link" data-sclose="1" aria-label="${tr('Close')}">✕</button></div>
  <form id="ingredientform" data-keep="${ui.stockForm.key}"><div class="formgrid">
    <label>${tr('Ingredient name')}<input name="name" required maxlength="60" value="${esc(x.name || '')}" placeholder="${tr('e.g. {example}', { example: T('Potatoes') })}"></label>
    ${edit ? `<input type="hidden" name="tracking" value="${t}">` : ''}
    <label>${tr('How do you track it?')}<select ${edit ? 'disabled' : 'name="tracking"'}>${opt('exact', T('Measured (kg, g, litres, pieces)'))}${opt('package', T('By package (e.g. one bag makes 60 portions)'))}${opt('approx', T('By level (full, half, low, empty)'))}</select></label>
    <label>${tr('Unit')}<input name="unit" maxlength="20" list="units" value="${esc(x.unit || '')}" placeholder="kg, g, l, ml, ${tr('pieces')}" ${edit ? 'readonly' : ''}></label>
    <label>${tr('Category (optional)')}<input name="category" maxlength="40" value="${esc(x.category || '')}"></label>
  </div><datalist id="units">${['kg', 'g', 'l', 'ml', 'pieces', 'loaves', 'portion', 'bottle'].map(u => `<option value="${u}">`).join('')}</datalist>
  <div class="formgrid" data-show="package" ${t === 'package' ? '' : 'hidden'}>
    <label>${tr('Package description')}<input name="packLabel" maxlength="40" value="${esc(x.packLabel || '')}" placeholder="${tr('e.g. {example}', { example: T('10 kg bag') })}"></label>
    <label>${tr('Portions one package makes')}<input name="packSize" type="number" inputmode="numeric" min="1" step="1" value="${esc(x.packSize ?? '')}" placeholder="60"></label></div>
  <div class="formgrid" data-show="approx" ${t === 'approx' ? '' : 'hidden'}><label>${tr('How much is left now')}<select name="level">${D.LEVELS.map(l => option(l, T(LEVEL_NAMES[l]), x.level)).join('')}</select></label></div>
  <div class="formgrid" data-show="measured" ${t === 'approx' ? 'hidden' : ''}>
    ${edit ? `<label>${tr('Price now per {unit} (optional, R)', { unit: isPackage(x) ? x.packLabel || T('package') : x.unit })}<input name="currentPrice" type="number" inputmode="decimal" min="0" step="0.0001" placeholder="${tr('Leave empty to keep the recorded cost')}"></label>`
    : `<label>${tr('How much you have now (in units or portions)')}<input name="onHand" type="number" inputmode="decimal" min="0" step="any" placeholder="0"></label>
    <label>${tr('Total you paid for that stock (optional, R)')}<input name="totalCost" type="number" inputmode="decimal" min="0" step="0.01" placeholder="${tr('Leave empty if you do not know')}"></label>`}
    <label>${tr('Warn me when I have this much left (optional)')}<input name="minQty" type="number" inputmode="decimal" min="0" step="any" value="${esc(x.minQty ?? '')}"></label></div>
  ${edit ? `<p class="muted">${tr('A new price is used for future sales only. To change the quantity, use “Update stock”.')}</p>` : ''}
  <div class="actions"><button class="primary">${tr('Save')}</button><button type="button" class="secondary" data-sclose="1">${tr('Cancel')}</button></div>
  <p class="danger" data-err="ing" role="alert"></p></form></section>`;
}
function purchaseForm() {
  const lines = ui.purchase.lines && ui.purchase.lines.length ? ui.purchase.lines : [{}];
  return `<section class="formpanel" id="purchaseform-wrap"><div class="sectionhead"><div><h2>${tr('Record purchase')}</h2><p>${tr('Add everything from this shopping trip. It is recorded once, as one purchase.')}</p></div><button class="link" data-pclose="1" aria-label="${tr('Close')}">✕</button></div>
  ${activeStock().length ? `<form id="purchaseform" data-keep="${ui.purchase.key}">
    <div data-rows="purchase">${lines.map(purchaseRow).join('')}</div>
    <div class="actions"><button type="button" class="secondary" data-addrow="purchase">+ ${tr('Add another ingredient')}</button></div>
    <div class="formgrid"><label>${tr('How did you pay?')}<select name="method">${methodOptions(D.PAY_METHODS)}</select></label>
      <label>${tr('Date')}<input name="date" type="date" required max="${today()}" value="${today()}"></label>
      <label>${tr('Supplier (optional)')}<input name="supplier" maxlength="60"></label><label>${tr('Notes (optional)')}<input name="notes" maxlength="200"></label></div>
    <p class="panel"><b>${tr('Total')}: <span id="ptotal">${money(0)}</span></b></p>
    <div class="actions"><button class="primary">${tr('Save purchase')}</button><button type="button" class="secondary" data-pclose="1">${tr('Cancel')}</button></div>
    <p class="danger" data-err="purchase" role="alert"></p></form>` : `<p>${tr('Add an ingredient first.')}</p>`}</section>`;
}
function purchaseRow(l = {}) {
  const s = D.findStock(state, l.stockId) || activeStock()[0];
  if (!s) return '';
  return `<div class="line formgrid" data-row><label>${tr('Ingredient')}<select name="stockId" data-pick="purchase">${ingOptions(s.id)}</select></label>
    ${isApprox(s) ? `<p class="muted">${tr('Tracked by level: it is set to full.')}</p><input type="hidden" name="qty" value="">` : `<label>${isPackage(s) ? tr('Packages bought ({pack})', { pack: s.packLabel || T('package') }) : tr('Quantity bought')}<input name="qty" type="number" inputmode="decimal" min="0" step="any" value="${esc(l.qty ?? '')}" required></label>`}
    ${isPackage(s) || isApprox(s) ? '' : `<label>${tr('Unit')}${unitSelect(s, 'unit', l.unit)}</label>`}
    <label>${tr('Total you paid (R)')}<input name="total" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(l.total ?? '')}" placeholder="${tr('Leave empty if you do not know')}"></label>
    <button type="button" class="link" data-rmrow>${tr('Remove')}</button></div>`;
}
function checkForm() {
  const only = ui.check.stockId, list = activeStock().filter(s => !only || s.id === only);
  const rows = list.map(s => (isApprox(s)
    ? `<div class="stockrow note"><span><b>${esc(s.name)}</b> <small class="muted">${tr('by level')}</small></span><select name="lvl:${esc(s.id)}" aria-label="${esc(s.name)}" style="max-width:170px">${D.LEVELS.map(l => option(l, T(LEVEL_NAMES[l]), s.level)).join('')}</select></div>`
    : `<div class="stockrow note"><span><b>${esc(s.name)}</b> <small class="muted">${tr('recorded: {n} {unit}', { n: r2(num(s.onHand)), unit: s.unit })}</small></span><input name="obs:${esc(s.id)}" type="number" inputmode="decimal" min="0" step="any" value="${r2(num(s.onHand))}" aria-label="${tr('{name}, counted now', { name: s.name })}" style="max-width:130px"></div>`)).join('');
  return `<section class="formpanel" id="checkform-wrap"><div class="sectionhead"><div><h2>${tr('Stock check')}</h2><p>${tr('Count what you have now. Only what you change is saved, as a correction. It is not a sale or a purchase.')}</p></div><button class="link" data-cclose="1" aria-label="${tr('Close')}">✕</button></div>
  <form id="checkform" data-keep="${ui.check.key}">${rows || `<p>${tr('No ingredients to check yet.')}</p>`}
    <label>${tr('Reason for a big change (optional)')}<input name="note" maxlength="120" placeholder="${tr('e.g. {example}', { example: T('spilled, counted again') })}"></label>
    <div class="actions"><button class="primary" ${rows ? '' : 'disabled'}>${tr('Save stock check')}</button><button type="button" class="secondary" data-cclose="1">${tr('Cancel')}</button></div>
    <p class="danger" data-err="check" role="alert"></p></form></section>`;
}

/* ---------- Products & costing ---------- */
function productsTab() {
  const margin = D.targetMargin(state);
  const cards = state.products.filter(p => !p.archived).map(p => {
    const c = D.costing(state, p), recipe = p.batchIngredients.map(r => `${r2(num(r.qty))} ${r.unit || ''} ${stockName(r.stockId)}`).join(', ');
    return `<article class="panel"><div class="stockrow"><h3>${esc(p.name)}</h3><span class="tag ${c.total == null ? 'pink' : ''}">${c.total == null ? tr('Costing incomplete') : tr('Costing complete')}</span></div>
      <p>${p.prep === 'batch' ? tr('Batch of {size} · {n} ready to sell', { size: p.batchSize, n: num(p.finished) }) : tr('Made to order')}</p>
      ${row(tr('Selling price'), money(p.price))}${c.batchCost == null ? '' : row(tr('Ingredients for one batch'), money(c.batchCost))}${row(tr('Ingredients per item'), money(c.ingredientCost))}${row(tr('Packaging and extras'), money(c.extras))}
      ${row(tr('Estimated gross profit per item'), `${money(c.profit)}${c.marginPercent == null ? '' : ` (${c.marginPercent}%)`}`)}
      ${c.suggestedPrice == null ? '' : row(tr('Price for a {n}% margin', { n: margin }), money(c.suggestedPrice))}
      ${c.missing.length ? `<p class="danger">${tr('Missing costs for: {list}. Profit is not shown until these are known.', { list: c.missing.join(', ') })}</p>` : ''}
      <p class="muted">${tr('Recipe')}: ${esc(recipe)}</p>
      <div class="actions">${p.prep === 'batch' ? `<button class="secondary" data-batch-open="${esc(p.id)}">${tr('Record batch')}</button>` : ''}<button class="link" data-pedit="${esc(p.id)}">${tr('Edit')}</button><button class="link" data-pdel="${esc(p.id)}">${tr('Delete')}</button></div>
      ${ui.batchOpen && ui.batchOpen.id === p.id ? batchForm(p) : ''}${ui.prodForm && ui.prodForm.edit === p.id ? productForm() : ''}</article>`;
  }).join('');
  return `<div class="sectionhead"><div><h2>${tr('Products & costing')}</h2><p class="muted">${tr('Costs use your recorded ingredient prices. Unknown costs are shown as not known, never as R0.')}</p></div><button class="primary" data-padd="1">+ ${tr('Add product')}</button></div>
    <form id="marginform" data-keep="margin${margin}" class="stockrow note"><label>${tr('Target margin (%)')}<input name="targetMargin" type="number" inputmode="numeric" min="0" max="90" step="1" required value="${margin}" style="max-width:110px"></label><button class="secondary">${tr('Save')}</button><p class="danger" data-err="margin" role="alert"></p></form>
    ${ui.prodForm && !ui.prodForm.edit ? productForm() : ''}
    <div class="grid two">${cards || `<div class="panel"><h3>${tr('No products yet')}</h3><p>${tr('Add what you sell, such as a kota or scones. Then list the ingredients for one item or one batch.')}</p></div>`}</div>`;
}
function batchForm(p) {
  return `<form class="batchform stockrow note" data-keep="${ui.batchOpen.key}" data-pid="${esc(p.id)}" style="margin-top:12px"><div><b>${tr('Record a batch of {name}', { name: p.name })}</b><br><small>${tr('The ingredients for each batch are taken off your stock.')}</small></div>
    <div class="actions"><label>${tr('Batches')}<input name="batches" type="number" inputmode="numeric" min="1" step="1" value="1" required style="width:90px"></label>
      <label>${tr('Items that came out (optional)')}<input name="produced" type="number" inputmode="numeric" min="0" step="1" placeholder="${tr('{n} per batch', { n: p.batchSize })}" style="width:150px"></label>
      <label>${tr('Date')}<input name="date" type="date" required max="${today()}" value="${today()}"></label>
      <button class="primary">${tr('Record batch')}</button><button type="button" class="link" data-batch-close="1">${tr('Cancel')}</button></div><p class="danger" data-err="batch" role="alert"></p></form>`;
}
function productForm() {
  const { edit, draft } = ui.prodForm, x = (edit && D.findProduct(state, edit)) || (draft ? { ...draft, batchIngredients: draft.rows } : {}), batch = x.prep === 'batch';
  return `<section class="formpanel" style="margin-top:12px"><div class="sectionhead"><h2>${edit ? tr('Edit product') : tr('Add product')}</h2><button class="link" data-pclose2="1" aria-label="${tr('Close')}">✕</button></div>
  ${edit || ui.prodForm.chat ? '' : `<form id="draftform" data-keep="draft${ui.prodForm.describe}"><label>${tr('Describe it, and IBA fills in the form')}<textarea name="text" rows="2" maxlength="1000" required placeholder="${tr('e.g. {example}', { example: 'Russian kota R35 with cheese and chips' })}"></textarea></label><div class="actions" style="margin-top:10px"><button class="primary">${tr('Fill in for me')}</button></div><p class="danger" data-err="draft" role="alert"></p></form>`}
  ${draft && !ui.prodForm.chat ? `<p class="note" role="status">${esc(draft.text)}</p>` : ''}
  <form id="productform" data-keep="${ui.prodForm.key}"><div class="formgrid">
      <label>${tr('Product name')}<input name="name" required maxlength="60" value="${esc(x.name || '')}" placeholder="${tr('e.g. {example}', { example: 'Standard kota' })}"></label>
      <label>${tr('Selling price per item (R)')}<input name="price" type="number" inputmode="decimal" min="0.01" step="0.01" required value="${esc(x.price ?? '')}"></label>
      <label>${tr('How is it made?')}<select name="prep">${option('made', T('Made to order, one at a time'), x.prep)}${option('batch', T('In batches, made in advance'), x.prep)}</select></label>
      <label data-show="batch" ${batch ? '' : 'hidden'}>${tr('Items per batch')}<input name="batchSize" type="number" inputmode="numeric" min="1" step="1" value="${esc(batch ? x.batchSize : '')}" placeholder="12"></label>
      <label>${tr('Packaging cost per item (R, optional)')}<input name="packagingCost" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(x.packagingCost || '')}"></label>
      <label>${tr('Other direct cost per item (R, optional)')}<input name="extraCost" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(x.extraCost || '')}"></label></div>
    <h3>${tr('Recipe')}</h3><p class="muted">${tr('For made-to-order products this is what one item uses. For batches it is what one batch uses.')}</p>
    <div data-rows="recipe">${(x.batchIngredients && x.batchIngredients.length ? x.batchIngredients : [{}]).map(recipeRow).join('')}</div>
    <div class="actions"><button type="button" class="secondary" data-addrow="recipe">+ ${tr('Add ingredient')}</button></div>
    <div class="actions"><button class="primary">${tr('Save')}</button><button type="button" class="secondary" data-pclose2="1">${tr('Cancel')}</button></div><p class="danger" data-err="product" role="alert"></p></form></section>`;
}
// r.name without r.stockId is a new ingredient: it is added to the list when the product is saved.
function recipeRow(r = {}) {
  const s = r.name == null || r.stockId ? D.findStock(state, r.stockId) || activeStock()[0] : null;
  const hint = r.guess ? `<small class="muted">${r.qty == null ? tr('Fill this in') : tr('Estimate: check it')}</small>` : '';
  const pick = `<select name="rid" data-pick="recipe">${ingOptions(s ? s.id : '')}${option('new', T('+ New ingredient'), s ? '' : 'new')}</select>`;
  if (!s) return `<div class="line formgrid" data-row><label>${tr('Ingredient')}${pick}<input name="rname" required maxlength="60" value="${esc(r.name || '')}" aria-label="${tr('Name of the new ingredient')}" placeholder="${tr('Name of the new ingredient')}"></label>
    <label>${tr('Amount for one item or batch')}<input name="rqty" type="number" inputmode="decimal" min="0" step="any" value="${esc(r.qty ?? '')}" required>${hint}</label>
    <label>${tr('Unit')}<select name="runit">${IBARecipes.NEW_UNITS.map(u => option(u, u, r.unit)).join('')}</select></label><button type="button" class="link" data-rmrow>${tr('Remove')}</button></div>`;
  return `<div class="line formgrid" data-row><label>${tr('Ingredient')}${pick}</label>
    <label>${tr('Amount for one item or batch')}<input name="rqty" type="number" inputmode="decimal" min="0" step="any" value="${esc(r.qty ?? '')}" required>${hint}</label>
    <label>${tr('Unit')}${unitSelect(s, 'runit', r.unit)}</label><button type="button" class="link" data-rmrow>${tr('Remove')}</button></div>`;
}

/* ---------- Shopping list ---------- */
const SOURCES = { target: K('your own number'), forecast: K('from the sales forecast'), sales: K('from recent sales on this weekday') };
function shoppingTab() {
  let d = null, problem = '';
  try { d = shoppingPlan(); } catch (e) { problem = errorText(e); }
  const s = ui.shop, products = state.products.filter(p => !p.archived);
  const form = `<section class="panel"><h2>${tr('Shopping list')}</h2><p>${tr('Based on the day you plan for, your recipes and your current stock. Nothing here changes your stock or money.')}</p>
    <form id="shopform" class="formgrid">
      <label>${tr('Plan for')}<select name="when">${option('tomorrow', T('Tomorrow'), s.when)}${option('custom', T('Another day'), s.when)}</select></label>
      <label data-show="day" ${s.when === 'custom' ? '' : 'hidden'}>${tr('Day')}<input type="date" name="day" min="${today()}" value="${esc(s.day || addDays(today(), 1))}"></label>
      <label>${tr('Budget (R, optional)')}<input type="number" inputmode="decimal" min="0" step="0.01" name="budget" value="${esc(s.budget)}" placeholder="200"></label>
      <details class="wide"><summary>${tr('How many will you sell? (optional)')}</summary><p class="muted">${tr('Leave a product empty to use the estimate from your records.')}</p><div class="formgrid">${products.map(p => `<label>${esc(p.name)}<input type="number" inputmode="numeric" min="0" step="1" data-target="${esc(p.id)}" value="${esc(s.targets[p.id] ?? '')}"></label>`).join('') || `<p>${tr('No products yet.')}</p>`}</div></details>
      <div class="actions wide"><button class="primary">${tr('Update plan')}</button></div></form></section>`;
  if (!d) return `${form}<p class="panel danger section" role="alert">${esc(problem)}</p>`;
  const sum = shoppingSum(d), planned = d.products.filter(p => p.demand > 0), unknown = d.products.filter(p => p.source === 'none');
  const lines = d.lines.filter(l => l.buy !== 0 || l.note);
  return `${form}<section class="panel section"><h3>${esc(longDate(d.day))}</h3>
    ${lines.length ? table([tr('Ingredient'), tr('Need'), tr('Have'), tr('Buy'), tr('Price'), tr('Est. cost')], lines.map(l => `<tr><td><b>${esc(l.name)}</b>${l.note ? `<br><small class="danger">${tr('Check by hand: its quantity is an estimate.')}</small>` : l.inBudget === false ? `<br><small class="danger">${tr('Outside your budget')}</small>` : l.reason === 'low' ? `<br><small class="muted">${tr('Below your minimum')}</small>` : ''}</td>
      <td>${l.need} ${esc(l.unit)}</td><td>${l.have == null ? tr(LEVEL_NAMES[l.level]) : `${l.have} ${esc(l.unit)}`}</td>
      <td>${l.buyQty == null ? '–' : `<input class="qtyin" type="number" inputmode="decimal" min="0" step="any" value="${esc(s.buys[l.stockId] ?? l.buyQty)}" data-buy="${esc(l.stockId)}" aria-label="${tr('Buy {name}', { name: l.name })}"> ${esc(l.buyUnit)}`}</td>
      <td>${l.price == null ? tr('Not known') : money(l.price)}</td><td data-cost="${esc(l.stockId)}">${lineCost(l)}</td></tr>`), '', tr('Shopping list')) : `<p>${planned.length ? tr('Your stock covers this plan. Nothing to buy.') : tr('There is no plan yet. Say how many you expect to sell, or record sales first.')}</p>`}
    <p id="shopsum">${sum}</p>
    ${planned.length ? `<h3>${tr('Why these amounts')}</h3><ul>${planned.map(p => `<li>${tr('{name}: {n} expected, {source}', { name: p.name, n: p.demand, source: { t: SOURCES[p.source] } })}${p.fromStock ? `, ${tr('{n} already finished', { n: p.fromStock })}` : ''}${p.batches ? `, ${tr('{n} batch(es)', { n: p.batches })}` : ''}</li>`).join('')}</ul>` : ''}
    ${unknown.length ? `<p class="muted">${tr('Not included, because there are too few sales to estimate: {list}.', { list: unknown.map(p => p.name).join(', ') })}</p>` : ''}
    ${lines.some(l => l.buyQty > 0 || l.note) ? `<div class="actions"><button class="primary" data-shop-record="1">${tr('I bought these: record the purchase')}</button></div><p class="muted">${tr('You can check every line and what you really paid before it is saved.')}</p>` : ''}</section>`;
}
const buyOf = l => { const v = ui.shop.buys[l.stockId]; return v === undefined ? num(l.buyQty) : num(v); };
const costOf = l => (buyOf(l) <= 0 ? 0 : l.price == null ? null : r2(l.price * buyOf(l)));
const lineCost = l => (l.buyQty == null ? tr('Not known') : costOf(l) == null ? tr('Not known') : money(costOf(l)));
// The total follows the quantities the owner types, and is compared with the budget.
function shoppingSum(d) {
  const lines = d.lines.filter(l => l.buyQty != null), total = D.sumMoney(lines.map(costOf)), open = d.lines.some(l => l.note) || lines.some(l => costOf(l) == null);
  return `<b>${tr('Known total: {amount}', { amount: money(total) })}</b>${open ? ` · ${tr('Some prices or quantities are not known, so it may cost more.')}` : ''}${d.budget == null ? '' : `<br>${total > d.budget ? `<span class="danger">${tr('Over your budget by {amount}. What the plan needs most is listed first.', { amount: money(total - d.budget) })}</span>` : tr('Within your budget. {amount} is left.', { amount: money(d.budget - total) })}`}`;
}

/* ---------- History ---------- */
const HISTORY_FILTERS = { all: [K('All'), null], purchases: [K('Purchases'), ['purchase']], production: [K('Batches'), ['produce', 'consume_batch']], consumption: [K('Used'), ['consume_sale', 'consume_batch', 'sell_finished']], checks: [K('Stock checks'), ['check', 'opening']], corrections: [K('Corrections'), ['reverse']] };
function historyTab() {
  // The device keeps the newest part. When online, the longer list is fetched from the server.
  const newest = l => [...l].reverse(), h = ui.history || { movements: newest(state.movements), purchases: newest(state.purchases), productions: newest(state.productions), checks: newest(state.checks) };
  const kinds = HISTORY_FILTERS[ui.hfilter][1], waits = waitingIds();
  const name = m => (m.ingredientId ? stockName(m.ingredientId) : (D.findProduct(state, m.productId) || { name: T('Removed product') }).name);
  const undo = (attr, id) => (waits.has(id) || waits.has(id.split('.')[0]) ? `<span class="tag">${tr('Waiting to sync')}</span>` : `<button class="link" data-${attr}="${esc(id)}">${tr('Undo')}</button>`);
  return `<section class="panel"><h2>${tr('History')}</h2><p class="muted">${tr('Why your stock changed. Estimated quantities are marked as estimates.')}</p>
    <div class="actions toolbar">${Object.entries(HISTORY_FILTERS).map(([k, [l]]) => `<button class="pill ${ui.hfilter === k ? 'active' : ''}" aria-pressed="${ui.hfilter === k}" data-hfilter="${k}">${tr(l)}</button>`).join('')}</div>
    ${table([tr('Date'), tr('Item'), tr('Change'), tr('Why'), tr('Measured?')], h.movements.filter(m => !kinds || kinds.includes(m.kind)).slice(0, 150).map(m => `<tr><td>${esc(m.date)}</td><td>${esc(name(m))}</td><td>${m.qty > 0 ? '+' : ''}${r2(m.qty)} ${esc(m.unit || '')}</td><td>${tr(MOVE_NAMES[m.kind] || m.kind)}${m.note ? ' · ' + esc(m.note) : ''}</td><td>${m.exact ? tr('Measured') : tr('Estimated')}</td></tr>`), tr('Nothing here yet.'), tr('Stock changes'))}</section>
  <section class="panel section"><h3>${tr('Purchases')}</h3>${h.purchases.slice(0, 20).map(p => row(`${esc(p.date)} · ${esc(p.lines.map(l => (l.packs != null ? `${r2(l.packs)} × ${l.name}` : `${r2(l.qty)} ${l.unit} ${l.name}`)).join(', '))} · ${tr(METHOD_NAMES[p.method])}${p.supplier ? ' · ' + esc(p.supplier) : ''}`, `${p.total == null ? (p.knownTotal ? tr('{amount} and more', { amount: money(p.knownTotal) }) : tr('Not known')) : money(p.total)} ${undo('undo-purchase', p.id)}`)).join('') || `<p>${tr('No purchases yet.')}</p>`}</section>
  <section class="panel section"><h3>${tr('Batches')}</h3>${h.productions.slice(0, 20).map(b => row(`${esc(b.date)} · ${tr('{n} batch(es)', { n: b.batches })} ${esc(b.productName)} · ${tr('{n} items', { n: b.produced })}`, `${money(b.cost)} ${b.legacy ? '' : undo('undo-batch', b.id)}`)).join('') || `<p>${tr('No batches yet.')}</p>`}</section>
  <section class="panel section"><h3>${tr('Stock checks')}</h3>${h.checks.slice(0, 10).map(c => row(`${esc(c.date)} · ${c.lines.map(l => `${esc(l.name)}: ${l.diff == null ? `${tr(LEVEL_NAMES[l.before] || l.before)} → ${tr(LEVEL_NAMES[l.after] || l.after)}` : `${r2(l.before)} → ${r2(l.after)} ${esc(l.unit || '')}`}${l.note ? ` (${esc(l.note)})` : ''}`).join('; ')}`, '')).join('') || `<p>${tr('No stock checks yet.')}</p>`}</section>`;
}
