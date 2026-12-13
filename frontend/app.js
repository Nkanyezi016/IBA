'use strict';
/* Starts the app, draws the current page and handles every tap, change and form. Saving goes through Store (store.js). */

/* ---------- drawing ---------- */
const ICONS = {
  home: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/></svg>',
  money: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M16 14.5h2"/></svg>',
  assistant: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  stock: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/></svg>',
  insights: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>'
};
const VIEWS = { home: homeView, money: moneyView, records: recordsView, assistant: assistantView, stock: stockView, insights: insightsView };
const page = () => (VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'home');
const inside = () => !!(session && session.business && !Store.net.signedOut && state);

function drawFrame(p) {
  document.documentElement.lang = lang;
  document.title = inside() ? `${T(PAGE_NAMES[p] || 'Financial records')} · IBA` : 'IBA — Intelligent Business Assistant';
  $('#nav').hidden = !inside();
  $('#nav').setAttribute('aria-label', T('Main pages'));
  $('#nav').innerHTML = PAGES.map(k => {
    const on = p === k || (p === 'records' && k === 'money');
    return `<a href="#${k}" class="tab ${on ? 'on' : ''}" ${on ? 'aria-current="page"' : ''}><span class="ico ${k === 'assistant' ? 'mic' : ''}">${ICONS[k]}</span><span>${tr(PAGE_NAMES[k])}</span></a>`;
  }).join('');
  $('#skip').textContent = T('Skip to the page');
  const sale = $('#recordsale'), other = $('#lang');
  sale.hidden = !inside(); sale.textContent = `+ ${T('Record sale')}`;
  other.textContent = lang === 'en' ? 'Sesotho' : 'English';
  other.setAttribute('aria-label', lang === 'en' ? 'Fetolela ho Sesotho' : 'Switch to English');
  other.lang = lang === 'en' ? 'st' : 'en';
  $('#demo').hidden = !(inside() && session.business.demo);
  $('#demo').innerHTML = `<b>${tr('Demo')}</b> ${tr('These are made-up records, not a real business.')}`;
  const synced = Store.net.lastSync ? `${T('Last synced {time}', { time: `${D.today(Store.net.lastSync) === today() ? '' : D.today(Store.net.lastSync) + ' '}${D.timeOf(Store.net.lastSync)}` })}` : '';
  $('#foot').innerHTML = `<span>IBA. — ${tr('Small steps, smarter business.')}</span>${inside() ? `<span>${esc(session.business.name)}${synced ? ' · ' + esc(synced) : ''}</span><span class="actions">${installPrompt ? `<button class="link" data-install="1">${tr('Install the app')}</button>` : ''}${session.business.demo ? `<button class="link" data-reset="1">${tr('Reset demo')}</button>` : ''}<button class="link" data-signout="1">${session.business.demo && !session.username ? tr('Leave demo') : tr('Sign out')}</button></span>` : ''}${lang === 'st' ? `<span>${tr('The Sesotho is a first version and still needs checking by a fluent speaker.')}</span>` : ''}`;
}

// What a waiting entry is, in words the owner recognises.
function describe(op) {
  const b = op.body, p = b.productId && D.findProduct(state, b.productId);
  const one = e => `${T(TYPE_NAMES[e.kind || e.type] || 'Entry')}${e.name ? ' · ' + e.name : ''}${e.amount ? ' · ' + money(e.amount) : ''}`;
  switch (op.path) {
    case '/api/sales': return `${T(b.method === 'Credit' ? 'Credit sale' : 'Sale')} · ${b.qty} × ${p ? p.name : ''}`;
    case '/api/transactions': return one(b);
    case '/api/bulk': return b.items.map(one).join('; ');
    case '/api/purchases': return `${T('Purchase')} · ${b.lines.map(l => l.name || stockName(l.stockId)).join(', ')}`;
    case '/api/batches': return `${T('Batch')} · ${b.batches} × ${p ? p.name : ''}`;
    case '/api/stock-checks': return T('Stock check');
    case '/api/days': return `${T('Day marked')} · ${b.date}`;
    default: return b.name || T('Entry');
  }
}
function drawSync() {
  const box = $('#sync'), list = Store.waiting, stuck = list.filter(o => o.status === 'attention'), queue = list.filter(o => o.status !== 'attention'), online = Store.net.online;
  const open = !!box.querySelector('details[open]');
  box.hidden = !inside() || (online && !list.length);
  if (box.hidden) { box.innerHTML = ''; return; }
  const word = o => (o.status === 'attention' ? T('Needs attention') : o.status === 'syncing' ? T('Syncing') : online ? T('Waiting to sync') : T('Saved on this device'));
  const head = [online ? '' : T('You are offline. You can keep working: new entries are saved on this device.'),
    queue.length ? (online && Store.syncing ? T('Syncing {n} change(s)…', { n: queue.length }) : T('{n} change(s) waiting to sync.', { n: queue.length })) : '', stuck.length ? T('{n} change(s) need your attention.', { n: stuck.length }) : ''].filter(Boolean).join(' ');
  box.className = stuck.length ? 'attention' : '';
  box.innerHTML = `<p role="status">${stuck.length ? '⚠ ' : online ? '⟳ ' : '⏻ '}${esc(head)} ${Store.syncing ? '' : `<button class="link" data-syncnow="1">${online ? tr('Sync now') : tr('Try again')}</button>`}</p>
    ${list.length ? `<details ${open || stuck.length ? 'open' : ''}><summary>${tr('Show these changes')}</summary>${list.map(o => `<div class="stockrow note"><span><b>${esc(word(o))}</b> · ${esc(describe(o))} · ${esc(D.today(o.at))} ${esc(D.timeOf(o.at))}${o.error ? `<br><span class="danger">${esc(I.message(lang, o.error))}</span>` : ''}</span>${o.status === 'attention' ? `<span><button class="link" data-syncretry="${esc(o.opId)}">${tr('Try again')}</button> <button class="link" data-syncdrop="${esc(o.opId)}">${tr('Delete')}</button></span>` : ''}</div>`).join('')}</details>` : ''}`;
}

// Redraws the page. A form the owner is filling in is moved into the new page as it is, so nothing typed is lost.
let drawnLang = lang, drawnPage = '';
function render() {
  const p = page(), app = $('#app'), active = document.activeElement, focus = active && active !== document.body && { el: active, id: active.id, from: active.selectionStart, to: active.selectionEnd };
  const kept = new Map([...app.querySelectorAll('form[data-keep]')].map(f => [f.dataset.keep, f]));
  drawFrame(p); drawSync();
  try { app.innerHTML = inside() ? VIEWS[p]() : signInView(); }
  catch (err) {
    console.error(err);
    app.innerHTML = `<section class="panel section" role="alert"><div class="eyebrow">${tr('Something went wrong')}</div><h3>${tr('This page could not be shown.')}</h3><p>${tr('Your records are safe. Try again, or open another page.')}</p><div class="actions"><button class="primary" data-redraw="1">${tr('Try again')}</button><button class="secondary" data-go="home">${tr('Go to Home')}</button></div></section>`;
  }
  for (const f of app.querySelectorAll('form[data-keep]')) {
    const old = kept.get(f.dataset.keep);
    if (!old) continue;
    if (drawnLang === lang) {
      // The buttons of the chat box follow the new page (recording, thinking); only the text is kept.
      if (f.id === 'chatForm') for (const b of ['#mic', '.primary']) old.querySelector(b).replaceWith(f.querySelector(b));
      f.replaceWith(old);
    }
    else if (old.elements.length === f.elements.length) [...old.elements].forEach((e, i) => { if (!['submit', 'button', 'hidden'].includes(e.type)) { f.elements[i].value = e.value; f.elements[i].checked = e.checked; } });
  }
  if (drawnLang === lang && drawnPage === p && focus) {
    const el = focus.el.isConnected ? focus.el : focus.id && document.getElementById(focus.id);
    if (el && el !== document.activeElement) { el.focus({ preventScroll: true }); if (focus.from != null) try { el.setSelectionRange(focus.from, focus.to); } catch { /* number fields have no selection */ } }
  }
  drawnLang = lang; drawnPage = p;
  if (p === 'assistant') { const log = $('.chat'); if (log && log.lastElementChild && ui.follow) log.lastElementChild.scrollIntoView({ block: 'nearest' }); ui.follow = false; }
  if (ui.scrollTo) { const el = document.getElementById(ui.scrollTo); ui.scrollTo = null; if (el) el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); }
}
function openPage(p) { if (location.hash === '#' + p) render(); else location.hash = p; }
function onRoute() {
  ui.msg = null; ui.saved = null; hideTip(); render();
  if (!ui.scrollTo) window.scrollTo(0, 0);
  $('#app').focus({ preventScroll: true }); // screen readers start at the new page
  if (page() === 'stock' && ui.stockTab === 'history') loadHistory();
  if (page() === 'assistant' && inside()) { Voice.loadSaved(); loadAiStatus(); } else if (page() === 'stock' && inside() && !ui.ai) loadAiStatus();
}
function setLang(next) { lang = next; saveLocal('iba.lang', lang); render(); }

/* ---------- saving ---------- */
// One key per action that has no form (delete, undo…). It is kept until the server gives a clear answer, so a retry is safe.
const actionKeys = new Map();
async function save(method, path, body = {}, key = null) {
  const name = `${method} ${path} ${JSON.stringify(body)}`;
  if (!key) { if (!actionKeys.has(name)) actionKeys.set(name, newId()); key = actionKeys.get(name); }
  const r = await Store.act(method, path, body, key);
  actionKeys.delete(name); ui.history = null; ui.shop.buys = {};
  return r;
}
const savedText = (r, text) => (r.where === 'device' ? `${T('Saved on this device. It will sync when you are online.')} ${text}` : text);
// After a sale or an expense: says what was saved, with a way back.
const saved = (r, text, undo = true) => { ui.saved = { text: savedText(r, text), undo: undo && r.where !== 'device' ? r.result.id : null }; ui.scrollTo = 'quicksale'; return ''; };
// Runs one save from a form: blocks double taps, shows a problem next to the form and keeps what was typed.
async function run(form, errKey, fn) {
  if (ui.busy) return;
  ui.busy = true;
  const err = form && form.querySelector(`[data-err="${errKey}"]`), buttons = form ? [...form.querySelectorAll('button')].filter(b => b.type === 'submit') : [];
  if (err) err.textContent = '';
  buttons.forEach(b => { b.disabled = true; b.setAttribute('aria-busy', 'true'); });
  let done = null;
  try { done = await fn(); }
  catch (e) { if (!e.status && !e.net && !(e instanceof D.HttpError) && e.name === 'TypeError') console.error(e); const text = errorText(e); if (err && err.isConnected) { err.textContent = text; err.scrollIntoView({ block: 'nearest' }); } else toast(text); }
  finally { ui.busy = false; buttons.forEach(b => { b.disabled = false; b.removeAttribute('aria-busy'); }); }
  if (done !== null) { render(); if (done) toast(done); }
}
// Delete, undo, archive…: asks first when the change cannot be undone by the same button.
function act(question, method, path, body, text, inStock = false) {
  if (question && !confirm(question)) return;
  run(null, '', async () => { const r = await save(method, path, body); if (inStock) { notice(savedText(r, text), true); return ''; } return savedText(r, text); });
}

// What an open form remembers, with the key that makes a retry safe.
function form0(extra) { return { key: newId(), ...extra }; }
const FORMS = {
  authform: (form, v) => run(form, 'auth', async () => {
    await Store.signIn(ui.auth === 'register' ? '/api/auth/register' : '/api/auth/login', v);
    startSession();
    return T('Welcome, {name}.', { name: session.username });
  }),
  quickform: (form, v) => {
    const p = D.findProduct(state, ui.quick.id), step = n => { form.querySelector('.step1').hidden = n !== 1; form.querySelector('.step2').hidden = n !== 2; }, err = form.querySelector('[data-err=quick]');
    const body = { productId: p.id, qty: v.qty, method: v.method, customer: v.method === 'Credit' ? v.customer : '', ...(v.amount === '' ? {} : { amount: v.amount }), date: v.date };
    // First the owner sees what will be saved. The second tap saves it.
    if (form.querySelector('.step2').hidden) {
      err.textContent = '';
      const [r] = D.previewItems(state, [{ ...body, kind: v.method === 'Credit' ? 'credit' : 'sale' }]), note = form.querySelector('[data-shortnote]');
      if (!r.ok && !r.short) { err.textContent = I.message(lang, r.error); return; }
      note.hidden = !r.short; note.textContent = r.short ? T(SHORT_NOTE) : '';
      form.querySelector('[data-check]').innerHTML = `<b>${esc(v.qty)} × ${esc(p.name)}</b><br><b class="bigmoney">${money(saleTotal(form))}</b><br>${v.method === 'Credit' ? tr('{name} will pay later', { name: v.customer.trim() }) : tr(METHOD_NAMES[v.method])}${v.date === today() ? '' : ` · ${esc(longDate(v.date))}`}`;
      step(2); form.querySelector('.step2 .primary').focus();
      return;
    }
    run(form, 'quick', async () => {
      const short = !form.querySelector('[data-shortnote]').hidden || !Store.net.online;
      const r = await save('POST', '/api/sales', { ...body, ...(short ? { allowShort: true } : {}) }, ui.quick.key);
      if (v.method !== 'Credit') saveLocal('iba.method', v.method);
      ui.quick = null;
      return saved(r, T('Saved: {what}, {amount}.', { what: `${r.result.qty} × ${r.result.name}`, amount: money(r.result.amount) }));
    });
  },
  txform: (form, v) => run(form, 'tx', async () => {
    const { edit, fixed } = ui.txf;
    if (fixed === 'sale' && v.method === 'Credit') v.type = 'credit';
    const type = v.type || null, owes = ['credit', 'debt'].includes(type);
    const body = { ...v, ...(owes ? { method: null } : {}) };
    if (type && !owes && type !== 'repayment') body.customer = '';
    const r = await save(edit ? 'PUT' : 'POST', edit ? `/api/transactions/${edit}` : '/api/transactions', body, ui.txf.key);
    if (fixed && v.method !== 'Credit') saveLocal('iba.method', v.method);
    ui.txf = null;
    return saved(r, T('Saved: {what}, {amount}.', { what: entryName(r.result), amount: money(r.result.amount) }), !edit);
  }),
  ingredientform: (form, v) => run(form, 'ing', async () => {
    const edit = ui.stockForm.edit, body = { name: v.name, category: v.category, unit: v.unit, tracking: v.tracking };
    if (v.tracking === 'package') Object.assign(body, { packSize: v.packSize, packLabel: v.packLabel });
    if (v.tracking === 'approx') body.level = v.level;
    else Object.assign(body, { minQty: v.minQty, ...(edit ? { currentPrice: v.currentPrice } : { onHand: v.onHand, totalCost: v.totalCost }) });
    const r = await save(edit ? 'PUT' : 'POST', edit ? `/api/ingredients/${edit}` : '/api/ingredients', body, ui.stockForm.key);
    ui.stockForm = null; notice(savedText(r, T('{name} is saved.', { name: r.result.name })), true);
    return '';
  }),
  purchaseform: (form, v) => run(form, 'purchase', async () => {
    const lines = [...form.querySelectorAll('[data-row]')].map(x => { const g = n => (x.querySelector(`[name=${n}]`) || {}).value; const id = g('stockId'); return { ...(id === 'new' ? { name: g('pname') } : { stockId: id }), qty: g('qty'), unit: g('unit'), total: g('total') }; });
    const r = await save('POST', '/api/purchases', { method: v.method, date: v.date, supplier: v.supplier, notes: v.notes, lines }, ui.purchase.key);
    saveLocal('iba.method', v.method);
    ui.purchase = null;
    notice(savedText(r, r.result.total == null ? T('The purchase is saved. You can fill in the missing prices later by recording them with your next purchase.') : T('The purchase of {amount} is saved. Your stock and money records are updated.', { amount: money(r.result.total) })), true);
    return '';
  }),
  checkform: (form, v) => run(form, 'check', async () => {
    const lines = [];
    for (const s of activeStock()) {
      const level = v['lvl:' + s.id], seen = v['obs:' + s.id];
      if (level !== undefined && level !== s.level) lines.push({ ingredientId: s.id, level, note: v.note });
      if (seen !== undefined && seen !== '' && (uncounted(s) || num(seen) !== r2(num(s.onHand)))) lines.push({ ingredientId: s.id, observed: seen, note: v.note });
    }
    if (!lines.length) { ui.check = null; return T('Nothing changed, so nothing was saved.'); }
    const r = await save('POST', '/api/stock-checks', { lines, date: today() }, ui.check.key);
    ui.check = null; notice(savedText(r, T('The stock check is saved: {n} item(s) corrected.', { n: r.result.lines.length })), true);
    return '';
  }),
  productform: (form, v) => run(form, 'product', async () => {
    const edit = ui.prodForm.edit, batchIngredients = [...form.querySelectorAll('[data-row]')].map(readRecipeRow).filter(Boolean);
    const had = new Set(state.stock.map(s => s.id)), chat = ui.prodForm.chat;
    const r = await save(edit ? 'PUT' : 'POST', edit ? `/api/products/${edit}` : '/api/products', { name: v.name, price: v.price, prep: v.prep, batchSize: v.prep === 'batch' ? v.batchSize : 1, packagingCost: v.packagingCost, extraCost: v.extraCost, note: v.note, batchIngredients }, ui.prodForm.key);
    ui.prodForm = null;
    const fresh = state.stock.filter(x => !had.has(x.id)), text = savedText(r, T('{name} is saved. You can sell it now.', { name: r.result.name })) + (fresh.length ? ' ' + T('New ingredients: {list}. When you buy them, tap “I bought something” in Stock, so IBA can work out what you keep.', { list: fresh.map(x => x.name).join(', ') }) : '');
    if (chat) { addChat({ role: 'assistant', text }); return ''; }
    notice(text, true); window.scrollTo(0, 0);
    return '';
  }),
  draftform: (form, v) => run(form, 'draft', async () => {
    let r;
    try { r = await Store.call('POST', '/api/products/draft', { text: v.text, lang }, { timeout: 100000 }); }
    catch (e) { if (!e.net) throw e; r = IBAAssistant.presentProduct({ text: v.text }, state, lang); }
    ui.voiceNote = ''; ui.scrollTo = 'productpanel';
    ui.prodForm = form0({ describe: ui.prodForm.describe, draft: { ...r.draft, text: r.text + (r.fallback ? ' ' + I.message(lang, r.fallback.message) : '') } });
    return '';
  }),
  batchform: (form, v) => run(form, 'batch', async () => {
    const r = await save('POST', '/api/batches', { productId: form.dataset.pid, batches: v.batches, date: v.date, ...(v.produced === '' ? {} : { produced: v.produced }) }, ui.batchOpen.key);
    ui.batchOpen = null; notice(savedText(r, T('{n} items of {name} are ready to sell. The ingredients came off your stock.', { n: r.result.produced, name: r.result.productName })), true);
    return '';
  }),
  marginform: (form, v) => run(form, 'margin', async () => { const r = await save('PUT', '/api/settings', { targetMargin: v.targetMargin }); notice(T('The target margin is now {n}%.', { n: r.result.targetMargin }), true); return ''; }),
  dayform: (form, v) => run(form, 'day', async () => { const r = await save('POST', '/api/days', { date: v.date, status: v.status || null }); form.reset(); return savedText(r, T('The day is saved. The estimate is updated.')); }),
  shopform: (form, v) => {
    Object.assign(ui.shop, { when: v.when, day: v.when === 'custom' ? v.day : '', budget: v.budget, buys: {}, targets: {} });
    form.querySelectorAll('[data-target]').forEach(el => { if (el.value !== '') ui.shop.targets[el.dataset.target] = el.value; });
    render();
  },
  recform: (form, v) => { ui.rfrom = v.from; ui.rto = v.to; render(); },
  previewform: confirmPreview,
  chatForm: (form, v) => sendChat(v.message)
};

/* ---------- assistant ---------- */
const addChat = m => { ui.chat = [...ui.chat, m].slice(-40); ui.follow = true; };
function clearChatBox() { ui.draft = ''; ui.alternatives = null; ui.voiceNote = ''; ui.chatKey++; }
async function loadAiStatus() { try { ui.ai = await Store.call('GET', '/api/ai/status'); if (page() === 'assistant') render(); } catch { /* offline: the page says so */ } }
async function sendChat(text, shown) {
  text = String(text || '').trim();
  if (!text || ui.thinking) return;
  if (ui.pending) return toast(T('Please confirm or cancel the entry above first.'));
  const partial = ui.clarify ? ui.clarify.partial : null, history = ui.chat.slice(-6).map(m => ({ role: m.role, text: m.english || m.text }));
  const ask = { message: text, lang: ui.chatLang, fallback: lang, partial, last: ui.lastTopic };
  addChat({ role: 'user', text: shown || text });
  clearChatBox(); ui.clarify = null; ui.thinking = true; render();
  const local = () => IBAAssistant.localReply(ask, state);
  let r;
  if (!Store.net.online) r = { ...local(), by: T('Answered on this device, without internet.') };
  else {
    try { r = await Store.call('POST', '/api/assistant', { ...ask, history }, { timeout: 100000 }); }
    catch (err) {
      if (err.net) r = { ...local(), by: T('Answered on this device, without internet.') };
      else { ui.thinking = false; addChat({ role: 'assistant', text: errorText(err) }); ui.draft = text; ui.chatKey++; return render(); }
    }
  }
  if (r.engine === 'claude' && ui.ai) ui.ai.health.claude = { state: 'working', reason: null };
  if (r.fallback) { r.by = `${T('Simple answer from your records.')} ${I.message(lang, r.fallback.message)}`; loadAiStatus(); }
  if (r.kind === 'unknown' && !r.by && ui.ai && ui.ai.health.claude.state === 'off') r.by = T('Smart answers are off, so IBA only understands common questions.');
  ui.lastTopic = r.topic || null;
  ui.thinking = false;
  addChat({ role: 'assistant', text: r.text, lang: r.lang, english: r.english, unverified: r.unverified, note: r.note ? I.message(lang, r.note) : '', by: r.by });
  if (r.kind === 'proposal') ui.pending = { key: newId(), items: r.items };
  if (r.kind === 'product') ui.prodForm = form0({ draft: r.draft, chat: true });
  if (r.kind === 'clarify') ui.clarify = { partial: r.partial, options: r.options };
  return render();
}
// Saves exactly what the card shows, as one step, and reports what the server really saved.
function confirmPreview(form) {
  if (!ui.pending || previewCheck().some(c => c.error)) return;
  run(form, 'preview', async () => {
    const r = await save('POST', '/api/bulk', { items: ui.pending.items.map(payload) }, ui.pending.key);
    const list = r.result.saved.map(x => (x.produced != null ? T('{n} items of {name} made', { n: x.produced, name: x.productName }) : x.lines ? `${x.lines[0].name} ${money(x.total)}` : `${x.qty ? x.qty + ' × ' : ''}${entryName(x)}${x.customer ? ` (${x.customer})` : ''} ${money(x.amount)}`));
    ui.pending = null;
    addChat({ role: 'assistant', text: savedText(r, T('Saved: {list}.', { list: list.join('; ') })) });
    return '';
  });
}
function editItem(el) {
  const it = ui.pending.items[el.dataset.item], k = el.name, v = el.value, number = ['qty', 'amount'].includes(k);
  it[k] = number ? (v === '' ? null : Number(v)) : v;
  const priceIt = () => { const p = it.productId && D.findProduct(state, it.productId); if (p && it.kind !== 'batch' && !it.ownAmount) it.amount = r2((it.unitPrice || p.price) * (num(it.qty) || 1)); };
  if (k === 'amount') it.ownAmount = true;
  if (k === 'kind') it.method = ['credit', 'debt'].includes(v) ? 'Credit' : it.method === 'Credit' ? 'Cash' : it.method;
  if (k === 'productId') {
    it.noProduct = v === 'none'; it.productId = ['', 'none'].includes(v) ? null : v;
    const p = it.productId && D.findProduct(state, it.productId);
    if (p) { it.name = p.name; it.qty = it.qty || 1; if (it.amount == null || it.unitPrice == null) priceIt(); }
  }
  if (k === 'stockId') {
    it.noStock = v === 'none'; it.stockId = ['', 'none'].includes(v) ? null : v;
    const s = it.stockId && D.findStock(state, it.stockId);
    if (s) { it.name = s.name; it.unit = s.unit; }
  }
  if (k === 'qty' && it.unitPrice != null) { priceIt(); const a = $(`[data-item="${el.dataset.item}"][name=amount]`); if (a) a.value = it.amount ?? ''; }
  if (el.matches('[data-again]')) return render();
  const checks = previewCheck();
  checks.forEach((c, i) => { const note = $(`[data-note="${i}"]`); if (note) note.innerHTML = previewNote(ui.pending.items[i], c); });
  $('#confirmbtn').disabled = checks.some(c => c.error);
  return undefined;
}

/* ---------- taps. The name after data- says what happens ---------- */
const form = form0;
const entry = (fixed, data) => { ui.txf = form({ fixed, data }); ui.quick = null; ui.saved = null; ui.scrollTo = 'quicksale'; openPage('money'); };
// The spoken words go into the box where the owner describes a product, so they can be corrected first.
function spoken(text) { if (!ui.prodForm) return; ui.prodForm.words = text; ui.prodForm.describe = newId(); ui.alternatives = null; render(); }
// Saving a file on the device. The dates come from the Money page or from the full records.
const saveDates = from => { if (from === 'history') return rangeDates(ui.hrange); const r = D.checkRange(ui.rfrom, ui.rto); return [r.from, r.to]; };
function download(data, type, name, from, to, ending) {
  const a = document.createElement('a'), url = URL.createObjectURL(new Blob([data], { type }));
  a.href = url; a.download = `IBA-${session.business.demo ? 'DEMO-' : ''}${name}${from ? '-' + from : ''}${to ? '-to-' + to : ''}.${ending}`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  toast(T('The file is saved. Look in your downloads.'));
}
const CLICKS = {
  go: (v, a) => { if (a.scrollto) ui.scrollTo = a.scrollto; if (a.stab) ui.stockTab = a.stab; if (a.shopday) ui.shop.when = 'tomorrow'; openPage(v); },
  auth: v => { ui.auth = v; render(); },
  demo: () => run(null, '', async () => { await Store.signIn('/api/demo', {}); startSession(); return T('Welcome to the demo. Try anything you like.'); }),
  signout: () => {
    const n = Store.waiting.length;
    if (!confirm(session.username ? (n ? T('{n} change(s) are not synced yet. They stay on this device and sync when you sign in again here. Sign out?', { n }) : T('Sign out? Your figures are removed from this device and stay on the server.')) : T('Leave the demo? The demo records cannot be opened again.'))) return;
    run(null, '', async () => { try { await Store.signOut(); } catch (e) { throw e.net ? new Error('You can sign out when you are online again.') : e; } const l = ui.chatLang; ui = freshUi(); ui.chatLang = l; location.hash = 'home'; return ''; });
  },
  reset: () => { if (confirm(T('Put the demo records back to how they started? A copy of the current ones is kept on the server.'))) run(null, '', async () => { await Store.reset(); const l = ui.chatLang, ai = ui.ai; ui = freshUi(); ui.chatLang = l; ui.ai = ai; return T('The demo was reset.'); }); },
  install: async () => { installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; render(); },
  redraw: () => render(),
  syncnow: () => Store.sync(), syncretry: v => Store.retry(v),
  syncdrop: v => { if (confirm(T('Delete this entry from this device? It was never saved on the server, so it will be gone.'))) Store.discard(v); },
  
  sell: () => { ui.quick = form({}); ui.txf = null; ui.saved = null; ui.scrollTo = 'quicksale'; openPage('money'); },
  spend: () => entry('expense'), paidback: () => entry('repayment'), othersale: () => entry('sale'),
  allpicks: () => { ui.quick.all = true; render(); },
  step: (v, a, b) => { const f = b.closest('form'), q = f.elements.qty; q.value = Math.max(1, Math.floor(num(q.value)) + Number(v)); saleTotal(f); },
  stepback: (v, a, b) => { const f = b.closest('form'); f.querySelector('.step2').hidden = true; f.querySelector('.step1').hidden = false; f.querySelector('[data-err=quick]').textContent = ''; },
  fill: (v, a, b) => { const f = b.closest('form'); f.elements[v].value = a.value; f.elements.amount.focus(); },
  undosave: v => run(null, '', async () => { await save('DELETE', `/api/transactions/${v}`); ui.saved = null; return T('Undone. That record is gone.'); }),
  // Money
  add: () => { ui.txf = form(); ui.quick = null; ui.saved = null; render(); }, close: () => { ui.txf = null; render(); },
  quick: v => { ui.quick = form({ id: v }); ui.txf = null; ui.scrollTo = 'quicksale'; render(); }, qcancel: () => { ui.quick = null; render(); },
  allrows: () => { ui.allRows = true; render(); },
  edit: v => { ui.txf = form({ edit: v }); ui.quick = null; ui.scrollTo = 'quicksale'; openPage('money'); },
  repay: v => entry('repayment', { customer: v }),
  del: v => { const x = state.tx.find(e => e.id === v); if (x) act(x.purchaseId ? T('Delete this purchase? The ingredients are taken off your stock again.') : x.productId ? T('Delete this sale? The stock it used is put back.') : T('Delete this entry? This cannot be undone.'), 'DELETE', `/api/transactions/${v}`, {}, T('The entry was deleted.')); },
  rperiod: v => { [ui.rfrom, ui.rto] = rangeDates(v); render(); },
  print: () => window.print(),
  pdf: v => { const [from, to] = saveDates(v); download(IBAPdf.historyPdf(historyDoc(from, to)), 'application/pdf', 'history', from, to, 'pdf'); },
  csv: v => { const [from, to] = saveDates(v); download('\ufeff' + D.toCSV(D.records(state, from, to)), 'text/csv;charset=utf-8', 'records', from, to, 'csv'); },
  // Insights
  day: (v, a) => act(null, 'POST', '/api/days', { date: v, status: a.status }, T('The day is saved. The estimate is updated.')),
  // Assistant
  prompt: v => sendChat(v),
  choice: v => { const o = ui.clarify.options[v]; sendChat(o.value, o.label); },
  reject: () => { ui.pending = null; addChat({ role: 'assistant', text: T('Cancelled. No records were changed.') }); render(); },
  dropitem: v => { ui.pending.items.splice(v, 1); render(); },
  voice: v => Voice[v](),
  alt: v => { const a = ui.alternatives[v]; if (ui.voiceFor === 'draft') return spoken(a.text); clearChatBox(); ui.draft = a.text; render(); $('#chatInput').focus(); },
  savedsend: v => Voice.sendSaved(v), saveddrop: v => { if (confirm(T('Delete this recording?'))) Voice.dropSaved(v); },
  // Stock
  stab: v => { ui.stockTab = v; ui.msg = null; render(); if (v === 'history') loadHistory(); },
  hfilter: v => { ui.hfilter = v; render(); },
  sadd: () => { ui.stockForm = form(); ui.scrollTo = 'ingform'; render(); }, sedit: v => { ui.stockForm = form({ edit: v }); ui.scrollTo = 'ingform'; render(); }, sclose: () => { ui.stockForm = null; render(); },
  archive: v => act(T('Archive this ingredient? It is hidden, and its history is kept. You can restore it later.'), 'PUT', `/api/ingredients/${v}/archive`, { archived: true }, T('The ingredient is archived.'), true),
  restore: v => act(null, 'PUT', `/api/ingredients/${v}/archive`, { archived: false }, T('The ingredient is back in your list.'), true),
  sdel: v => act(T('Delete this ingredient? Only ingredients that were never used can be deleted.'), 'DELETE', `/api/ingredients/${v}`, {}, T('The ingredient was deleted.'), true),
  purchaseOpen: (v, a) => { ui.txf = null; ui.stockForm = null; ui.purchase = form({ lines: a.stockid ? [{ stockId: a.stockid }] : [] }); ui.check = null; ui.stockTab = 'ingredients'; ui.scrollTo = 'purchaseform-wrap'; openPage('stock'); }, pclose: () => { ui.purchase = null; render(); },
  checkOpen: (v, a) => { ui.check = form({ stockId: a.stockid || null }); ui.purchase = null; ui.stockTab = 'ingredients'; ui.scrollTo = 'checkform-wrap'; render(); }, cclose: () => { ui.check = null; render(); },
  addrow: (v, a, b) => { b.closest('form').querySelector(`[data-rows="${v}"]`).insertAdjacentHTML('beforeend', v === 'purchase' ? purchaseRow(activeStock().length ? {} : { name: '' }) : recipeRow()); },
  rmrow: (v, a, b) => { const rows = b.closest('[data-rows]'); if (rows.children.length > 1) b.closest('[data-row]').remove(); purchaseTotal(); },
  padd: () => { ui.prodForm = form({ describe: newId() }); ui.voiceNote = ''; ui.quick = null; ui.stockTab = 'products'; ui.scrollTo = 'describe'; openPage('stock'); },
  manual: () => { ui.prodForm = form({ manual: true }); ui.scrollTo = 'productpanel'; render(); },
  speak: v => { ui.voiceFor = v; Voice.start(); }, pedit: v => { ui.prodForm = form({ edit: v }); ui.scrollTo = 'productpanel'; render(); }, pclose2: () => { ui.prodForm = null; render(); },
  pdel: v => act(T('Delete this product? Past sales keep their history.'), 'DELETE', `/api/products/${v}`, {}, T('The product was removed.'), true),
  batchOpen: v => { ui.batchOpen = form({ id: v }); render(); }, batchClose: () => { ui.batchOpen = null; render(); },
  undoPurchase: v => act(T('Undo this purchase? The ingredients come off your stock and the amount leaves your records.'), 'DELETE', `/api/purchases/${v}`, {}, T('The purchase was undone.'), true),
  undoBatch: v => act(T('Undo this batch? The ingredients go back into your stock.'), 'DELETE', `/api/batches/${v}`, {}, T('The batch was undone.'), true),
  shopRecord: () => {
    const lines = shoppingPlan().lines.filter(l => (l.buyQty == null ? l.note : buyOf(l) > 0)).map(l => ({ stockId: l.stockId, qty: l.buyQty == null ? '' : buyOf(l), unit: l.unit, total: l.buyQty == null ? '' : costOf(l) ?? '' }));
    if (!lines.length) return toast(T('There is nothing on the list to record.'));
    ui.purchase = form({ lines }); ui.stockTab = 'ingredients'; ui.scrollTo = 'purchaseform-wrap'; render(); return purchaseTotal();
  }
};
document.addEventListener('click', e => {
  if (e.target.id === 'skip') { e.preventDefault(); return $('#app').focus(); } // a normal jump would change the page
  const b = e.target.closest('button');
  if (!b || b.disabled) return undefined;
  if (b.id === 'lang') return setLang(lang === 'en' ? 'st' : 'en');
  if (b.id === 'mic') ui.voiceFor = 'chat';
  if (b.id === 'mic') return Voice.phase === 'recording' ? Voice.stop() : Voice.start();
  const key = Object.keys(b.dataset).find(k => CLICKS[k] && !(k === 'stab' && 'go' in b.dataset)), needsBusiness = !['auth', 'demo', 'redraw'].includes(key);
  return key && (inside() || !needsBusiness) ? CLICKS[key](b.dataset[key], b.dataset, b) : undefined;
});
document.addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target, handler = FORMS[f.classList.contains('batchform') ? 'batchform' : f.id];
  if (handler) handler(f, Object.fromEntries(new FormData(f)));
});
function purchaseTotal() {
  const el = $('#ptotal');
  if (!el) return;
  const all = [...document.querySelectorAll('#purchaseform [name=total]')].map(i => i.value), known = all.filter(v => v !== '');
  el.textContent = money(D.sumMoney(known)) + (known.length < all.length ? ` + ${T('amounts not filled in')}` : '');
}
document.addEventListener('change', e => {
  const el = e.target, f = el.form;
  if (['ramount', 'rnum', 'runit', 'rest'].includes(el.name)) return recipeRowChanged(el);
  if (el.id === 'hrange') { ui.hrange = el.value; return undefined; }
  if (el.id === 'txfilter') { ui.filter = el.value; ui.allRows = false; $('#rows').innerHTML = historyRows(filtered()); return undefined; }
  if (el.id === 'sfilter') { ui.sfilter = el.value; return render(); }
  if (el.dataset.pick) { el.closest('[data-row]').outerHTML = (el.dataset.pick === 'purchase' ? purchaseRow : recipeRow)(el.value === 'new' ? { name: '' } : el.value ? { stockId: el.value } : {}); return purchaseTotal(); }
  if (el.matches('[data-needs-customer]')) {
    const owes = ['Credit', 'credit', 'debt'].includes(el.value), who = f.querySelector('[data-show-customer]'), how = f.querySelector('[data-show-method]'), note = f.querySelector('[data-type-note]');
    who.hidden = !(owes || el.value === 'repayment');
    if (el.name === 'type' && how) { how.hidden = owes; note.textContent = ''; note.innerHTML = typeNote(el.value); }
    return undefined;
  }
  if (el.name === 'tracking') for (const [k, on] of [['package', el.value === 'package'], ['approx', el.value === 'approx'], ['measured', el.value !== 'approx']]) f.querySelectorAll(`[data-show=${k}]`).forEach(x => { x.hidden = !on; });
  if (el.name === 'prep') f.querySelectorAll('[data-show=batch]').forEach(x => { x.hidden = el.value !== 'batch'; });
  if (el.name === 'when' && f.id === 'shopform') f.querySelector('[data-show=day]').hidden = el.value !== 'custom';
  if (el.id === 'chatlang') { ui.chatLang = el.value; saveLocal('iba.chatLang', el.value); return render(); }
  if (el.dataset.own) { if (el.value === '') delete ui.shop.targets[el.dataset.own]; else ui.shop.targets[el.dataset.own] = String(Math.max(0, Math.floor(num(el.value)))); ui.shop.buys = {}; return render(); }
  if (el.dataset.item && el.tagName === 'SELECT') editItem(el);
  return undefined;
});
document.addEventListener('input', e => {
  const el = e.target;
  if (el.form && el.form.id === 'quickform' && ['qty', 'amount'].includes(el.name)) saleTotal(el.form);
  else if (el.id === 'salefind') { ui.quick.find = el.value; $('#picks').innerHTML = picks(); }
  else if (el.id === 'search') { ui.search = el.value; $('#rows').innerHTML = historyRows(filtered()); }
  else if (el.id === 'ssearch') { ui.ssearch = el.value; render(); }
  else if (el.id === 'chatInput') ui.draft = el.value;
  else if (el.dataset.item && el.tagName === 'INPUT') editItem(el);
  else if (el.dataset.buy) { ui.shop.buys[el.dataset.buy] = el.value; const d = shoppingPlan(), l = d.lines.find(x => x.stockId === el.dataset.buy); $(`[data-cost="${CSS.escape(l.stockId)}"]`).innerHTML = lineCost(l); $('#shopsum').innerHTML = shoppingSum(d); }
  else if (el.name === 'total') purchaseTotal();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.id === 'chatInput') { e.preventDefault(); e.target.form.requestSubmit(); }
  if (e.key === 'Escape') hideTip();
});
async function loadHistory() {
  if (!Store.net.online || ui.history) return;
  try { ui.history = await Store.call('GET', '/api/history'); if (Store.waiting.length) ui.history = null; else if (page() === 'stock') render(); } catch { /* the newest part is already on this device */ }
}

/* ---------- details of a chart mark, by pointing, tapping or keyboard ---------- */
const hideTip = () => { $('#tip').hidden = true; };
function showTip(e) {
  const m = e.target.closest && e.target.closest('[data-tip]'), tip = $('#tip');
  if (!m) return hideTip();
  tip.textContent = m.dataset.tip; tip.hidden = false;
  const r = m.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
  tip.style.top = `${r.top - h - 8 < 8 ? r.bottom + 8 : r.top - h - 8}px`;
  return undefined;
}
document.addEventListener('pointerover', showTip);
document.addEventListener('focusin', showTip);
window.addEventListener('scroll', hideTip, { passive: true });

/* ---------- start ---------- */
let installPrompt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; if (inside()) drawFrame(page()); });
function startSession() { const l = ui.chatLang; ui = freshUi(); ui.chatLang = l; location.hash = 'home'; loadAiStatus(); }
let hadWaiting = 0;
function storeChanged() {
  const n = Store.waiting.length;
  if (hadWaiting && !n && Store.net.online && inside()) toast(T('Everything is synchronised.'));
  hadWaiting = n;
  // While a save is running the page is redrawn when it is done, so a half-finished form is not touched.
  if (ui.busy) { drawFrame(page()); drawSync(); } else render();
}
async function init() {
  const speaking = () => page() === 'assistant' || (page() === 'stock' && ui.voiceFor === 'draft');
  Voice.connect(() => { if (speaking()) render(); }, r => {
    if (ui.voiceFor === 'draft') {
      ui.voiceNote = `${T('Check the words, then tap “Fill in for me”.')}${r.note ? ' ' + I.message(lang, r.note) : ''}`;
      spoken(r.text); ui.alternatives = r.alternatives || null;
      return page() === 'stock' ? render() : undefined;
    }
    clearChatBox();
    ui.draft = r.text; ui.alternatives = r.alternatives || null;
    ui.voiceNote = `${T('Check the words, correct them if needed, then send.')}${r.note ? ' ' + I.message(lang, r.note) : ''}`;
    if (page() === 'assistant') render(); // the browser's own recognition has already finished, so nothing else shows the words
    return setTimeout(() => { const box = $('#chatInput'); if (box) box.focus(); }, 0);
  });
  window.addEventListener('hashchange', onRoute);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  try { await Store.start(storeChanged); }
  catch (e) {
    drawFrame(page());
    $('#app').innerHTML = `<section class="panel section" role="alert"><h3>${tr('IBA cannot reach its server')}</h3><p>${tr('Check your internet connection, or check that the IBA server is running. Nothing was lost.')}</p><div class="actions"><button class="primary" id="again">${tr('Try again')}</button></div></section>`;
    $('#again').addEventListener('click', () => location.reload());
    return;
  }
  onRoute();
}
init();
