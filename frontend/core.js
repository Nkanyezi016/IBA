'use strict';
/* Shared pieces for every screen: language, formatting, small helpers and the state of the interface.
 * Money and stock figures always come from the shared rules (IBADomain and friends), never from this folder. */
const D = IBADomain, F = IBAForecast, A = IBAAnalysis, I = IBAI18n;

/* ---------- language. T gives plain text, tr gives text that is safe inside HTML, K marks a text that is translated later ---------- */
const readLocal = k => { try { return localStorage.getItem(k); } catch { return null; } };
const saveLocal = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* storage may be blocked: the choice simply lasts this visit */ } };
let lang = readLocal('iba.lang') === 'st' ? 'st' : 'en';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const K = en => en;
const T = (en, vars) => I.t(lang, en, vars);
const tr = (en, vars) => esc(T(en, vars));
const errorText = e => I.message(lang, e && e.message ? e.message : String(e));

/* ---------- small helpers ---------- */
const $ = s => document.querySelector(s);
const num = D.num, r2 = D.r2, today = () => D.today(), addDays = D.addDays;
const money = n => (n == null ? T('Not known') : (r2(n) < 0 ? '-R' : 'R') + Math.abs(r2(n)).toFixed(2).replace(/\B(?=(\d{3})+\.)/g, ' '));
const shortR = n => 'R' + Math.round(num(n)).toString().replace(/\B(?=(\d{3})+$)/g, ' ');
const newId = () => D.randomId();
const WD = [K('Mon'), K('Tue'), K('Wed'), K('Thu'), K('Fri'), K('Sat'), K('Sun')];
const MONTHS = [K('January'), K('February'), K('March'), K('April'), K('May'), K('June'), K('July'), K('August'), K('September'), K('October'), K('November'), K('December')];
const dayName = d => T(D.WEEKDAYS[D.weekdayOf(d)]);
const longDate = d => `${dayName(d)}, ${Number(d.slice(8))} ${T(MONTHS[Number(d.slice(5, 7)) - 1])}`;
const shortDate = d => `${T(WD[D.weekdayOf(d)])} ${Number(d.slice(8))}/${Number(d.slice(5, 7))}`;
const option = (value, label, chosen) => `<option value="${esc(value)}" ${String(value) === String(chosen) ? 'selected' : ''}>${esc(label)}</option>`;

/* ---------- words for the fixed choices ---------- */
const PAGES = ['home', 'money', 'assistant', 'stock', 'insights'];
const PAGE_NAMES = { home: K('Home'), money: K('Money'), assistant: K('Assistant'), stock: K('Stock'), insights: K('Insights') };
const TYPE_NAMES = { sale: K('Sale'), credit: K('Sale on credit'), repayment: K('Customer paid back'), expense: K('Money spent'), purchase: K('Ingredients bought'), debt: K('Owed from before'), batch: K('Batch') };
const METHOD_NAMES = { Cash: K('Cash'), Card: K('Card'), EFT: K('EFT'), Credit: K('Credit') };
const LEVEL_NAMES = { full: K('Full'), mostly: K('Mostly full'), half: K('Half'), low: K('Low'), almost: K('Almost empty'), empty: K('Empty'), unknown: K('Not checked yet') };
const STATUS_NAMES = { ok: K('Enough'), low: K('Running low'), out: K('Out of stock'), unknown: K('Not counted yet') };
const MOVE_NAMES = { opening: K('Opening stock'), purchase: K('Purchase'), consume_sale: K('Used in a sale'), consume_batch: K('Used in a batch'), sell_finished: K('Finished product sold'), produce: K('Batch produced'), check: K('Stock check'), reverse: K('Correction') };

/* ---------- state of the interface ---------- */
let state = null;      // the business as shown: the last server copy plus changes that still wait on this device
let session = null;    // who is signed in, and to which business
const freshUi = () => ({
  filter: 'all', search: '', quick: null, txf: null, rfrom: '', rto: '', hrange: 'all', scrollTo: null, msg: null, saved: null, busy: false,
  stockTab: 'ingredients', stockForm: null, purchase: null, check: null, prodForm: null, batchOpen: null, sfilter: 'all', ssearch: '', hfilter: 'all', history: null,
  shop: { when: 'tomorrow', day: '', budget: '', targets: {}, buys: {} },
  chat: [], lastTopic: null, pending: null, clarify: null, thinking: false, chatKey: 0, draft: '', alternatives: null, voiceNote: '', voiceFor: 'chat', ai: null, auth: 'login'
});
let ui = freshUi();
ui.chatLang = ['en', 'st'].includes(readLocal('iba.chatLang')) ? readLocal('iba.chatLang') : 'auto';

// Figures that take some work (forecast, shopping list) are kept until the records change.
let memo = new Map();
function once(key, fn) { if (!memo.has(key)) memo.set(key, fn()); return memo.get(key); }
const forecast = () => once('forecast:' + today(), () => F.forecast(state));

/* ---------- messages ---------- */
let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg; el.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.style.display = 'none'; }, Math.max(3500, msg.length * 70));
}
const notice = (text, ok = false) => { ui.msg = { text, ok }; };

/* ---------- building blocks that the pages share ---------- */
const hero = (eyebrow, title, text, extra = '', cls = '') =>
  `<section class="hero ${cls}"><div><div class="eyebrow">${eyebrow}</div><h1>${title}</h1><p>${text}</p>${extra}</div></section>`;
const metric = (name, value, note, accent = false) =>
  `<article class="metric"><small>${name}</small><strong class="${accent ? 'accent' : ''}">${value}</strong><small>${note}</small></article>`;
const row = (name, value) => `<div class="stockrow note"><span>${name}</span><b>${value}</b></div>`;
const table = (head, rows, empty, label) =>
  `<div class="tablewrap" tabindex="0" role="region" aria-label="${label}"><table><thead><tr>${head.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.join('') || `<tr><td colspan="${head.length}" class="empty">${empty}</td></tr>`}</tbody></table></div>`;
// Vertical bars. Each one can be pointed at or reached with the keyboard to read its details.
function bars(items, label) {
  const max = Math.max(1, ...items.map(i => num(i.value)));
  return `<div class="chart" role="group" aria-label="${label}">${items.map(i => `<div tabindex="0" role="img" aria-label="${esc(i.tip)}" data-tip="${esc(i.tip)}" class="${i.cls || ''}"><span>${i.value == null ? '?' : shortR(i.value)}</span><i style="height:${num(i.value) / max * 95}px"></i><span>${esc(i.label)}</span></div>`).join('')}</div>`;
}
// Two bars for each day: money from sales next to money spent.
function pairs(items, names, label) {
  const max = Math.max(1, ...items.flatMap(i => [i.a, i.b]));
  return `<div class="legend"><span><i class="key block"></i>${names[0]}</span><span><i class="key block guess"></i>${names[1]}</span></div>
  <div class="chart pairs" role="group" aria-label="${label}">${items.map(i => `<div tabindex="0" role="img" aria-label="${esc(i.tip)}" data-tip="${esc(i.tip)}"><b><i style="height:${i.a / max * 110}px"></i><i class="spent" style="height:${i.b / max * 110}px"></i></b><span>${esc(i.label)}</span></div>`).join('')}</div>`;
}
const hBar = (name, value, max) => `<div class="paybar"><span>${esc(name)}</span><div class="bar"><span style="width:${Math.max(0, num(value)) / Math.max(1, max) * 100}%"></span></div><b>${money(value)}</b></div>`;
