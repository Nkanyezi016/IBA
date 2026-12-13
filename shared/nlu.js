/* Understands short business messages in English, Sesotho or a mix, without any online service. It only proposes: nothing
 * here saves anything. Used by the server when the AI model is off or unavailable, and by the browser when offline.
 * When something is missing or unclear it asks one short question instead of guessing.
 * The Sesotho word lists are a draft and need review by a fluent speaker (see docs/SESOTHO_REVIEW.md). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./domain'));
  else root.IBANlu = factory(root.IBADomain);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D) {
'use strict';

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’‘`]/g, "'").replace(/\s+/g, ' ').trim();

/* ---------- language ---------- */
const ST_WORDS = new Set(('ke ka ho hae oa wa ya tsa tse tsona le la lona ba bona mme empa hore kapa na kae eng mang neng jwang joang bokae kajeno maobane hosane hosasane bekeng beke kgwedi khoeli ' +
  'rekisitse rekisa rekisang rekile reka lefile lefa lefaletse ntefile nkolota kolota mokitlane sekoloto phaello tjhelete chelete theko thekiso lahlehelwa tahlehelo phofo oli mahe borotho bohobe ditapole litapole dikota likota ' +
  'hlano pedi peli tharo raro nne tshelela tsheletseng supa robedi robong leshome mashome lekgolo nngwe ngoe entse etsa etse nka lokela batla hlokeha kopa ntho lijo dijo moreki bareki diranta ranta tlhoko ditshenyehelo e o').split(' '));
const EN_WORDS = new Set(('i the a an my is are was am do did does how much many what who which when why should can could sold sell sale bought buy spent paid pay owes owe owed today yesterday tomorrow week month profit expenses expense sales stock ' +
  'for each of and to from on in at cash card credit money price ingredients made make cost').split(' '));
// 'en', 'st' or 'mixed'; null when the message gives no clue (for example just "R50").
function detectLanguage(text) {
  const words = norm(text).split(/[^a-z']+/).filter(Boolean);
  const st = words.filter(w => ST_WORDS.has(w)).length, en = words.filter(w => EN_WORDS.has(w)).length;
  if (!st && !en) return null;
  if (st && en) return en > st * 2 ? 'en' : st > en * 2 ? 'st' : 'mixed';
  return st ? 'st' : 'en';
}

/* ---------- spoken numbers ---------- */
const EN_UNITS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const EN_TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const ST_NUM = {};
const addSt = (n, words) => words.split(' ').forEach(w => { ST_NUM[w] = n; });
addSt(1, 'nngwe mong ngoe motso'); addSt(2, 'pedi peli mabedi mabeli mmedi mmeli babedi babeli bobedi'); addSt(3, 'tharo raro mararo meraro bararo boraro');
addSt(4, 'nne mane mene bane bone'); addSt(5, 'hlano mahlano mehlano bahlano bohlano'); addSt(6, 'tshelela tsheletseng tseletseng tselela'); addSt(7, 'supa supileng'); addSt(8, 'robedi robeli'); addSt(9, 'robong');
const FILL = new Set(['a', 'e', 'tse', 'ya', 'ba', 'bo', 'tsa']);

function englishNumber(words, i) {
  let j = i, total = 0, cur = 0, used = false;
  for (; j < words.length; j++) {
    const w = words[j];
    if (EN_UNITS[w] != null) {
      if (used && (cur % 10 !== 0 || (cur % 100 !== 0 && EN_UNITS[w] > 9))) break;
      cur += EN_UNITS[w]; used = true;
    } else if (EN_TENS[w] != null) { if (used && cur % 100 !== 0) break; cur += EN_TENS[w]; used = true; }
    else if (w === 'hundred' && used) cur = (cur || 1) * 100;
    else if (w === 'thousand' && used) { total += (cur || 1) * 1000; cur = 0; }
    else if (!(w === 'and' && cur >= 100 && cur % 100 === 0 && (EN_UNITS[words[j + 1]] != null || EN_TENS[words[j + 1]] != null))) break;
  }
  return used ? [total + cur, j] : null;
}
// "leshome le metso e mmedi" = 12, "mashome a mabedi" = 20, "lekgolo le mashome a mahlano" = 150
function sesothoNumber(words, i) {
  const unit = j => { while (FILL.has(words[j])) j++; return ST_NUM[words[j]] != null ? [ST_NUM[words[j]], j + 1] : null; };
  const extra = j => {
    if (words[j] !== 'le') return null;
    if (words[j + 1] === 'metso' || words[j + 1] === 'motso') return unit(j + 2) || [1, j + 2];
    return /^(mahlano|mehlano|mmedi|mabedi|mararo|meraro|mene)$/.test(words[j + 1] || '') ? [ST_NUM[words[j + 1]], j + 2] : null;
  };
  const tens = j => {
    let base;
    if (words[j] === 'leshome' || words[j] === 'shome') base = [10, j + 1];
    else if (words[j] === 'mashome') { const u = unit(j + 1); if (!u) return null; base = [u[0] * 10, u[1]]; }
    else return null;
    const more = extra(base[1]);
    return more ? [base[0] + more[0], more[1]] : base;
  };
  const hundreds = j => {
    if (words[j] === 'lekgolo' || words[j] === 'lekholo') return [100, j + 1];
    if (words[j] === 'makgolo' || words[j] === 'makholo') { const u = unit(j + 1); return u ? [u[0] * 100, u[1]] : null; }
    return null;
  };
  const h = hundreds(i);
  if (h) {
    const more = (words[h[1]] === 'le' && tens(h[1] + 1)) || extra(h[1]);
    return more ? [h[0] + more[0], more[1]] : h;
  }
  return tens(i) || (ST_NUM[words[i]] != null ? [ST_NUM[words[i]], i + 1] : null);
}
// "one" and "nngwe" on their own usually mean "a" or "each", so they only count next to money or after "tse"/"e".
const looseOne = (words, i) => ['nngwe', 'mong', 'motso', 'ngoe'].includes(words[i]) && !/^(rands?|ranta)$/.test(words[i + 1] || '') && !/^(tse|e|ranta|diranta)$/.test(words[i - 1] || '');

// Rewrites a message so that amounts look like "R25", prices per item carry "EACH", and number words are digits.
function prepare(text) {
  let s = ' ' + norm(text).replace(/(\d)\s*(kg|g|ml|l|litres?|liters?|grams?)\b/g, '$1 $2').replace(/[?!;:"()]/g, ' ').replace(/\.(?!\d)/g, ' ').replace(/,(?!\d)/g, ' , ') + ' ';
  s = s.replace(/\b(e le nngwe|e le 'ngoe|e le ngoe|ka nngwe|ka 'ngoe|ka bonngwe|e nngwe le e nngwe|each one|each|apiece|per item|per one)\b/g, ' EACH ');
  // R1,200 and R1 200 are one number; R12,50 is twelve rand fifty.
  s = s.replace(/\br\s*(\d{1,3}(?:[ ,]\d{3})+)(?!\d)/g, (m, d) => 'r' + d.replace(/[ ,]/g, '')).replace(/(\d),(\d{3})(?!\d)/g, '$1$2').replace(/(\d),(\d{1,2})(?!\d)/g, '$1.$2');
  const words = s.trim().split(/\s+/), out = [];
  for (let i = 0; i < words.length;) {
    const n = looseOne(words, i) ? null : englishNumber(words, i) || sesothoNumber(words, i);
    if (n) { out.push(String(n[0])); i = n[1]; } else out.push(words[i++]);
  }
  s = ' ' + out.join(' ') + ' ';
  s = s.replace(/\b(?:di|li)?ranta\s+(?:tse|e|tsa|a)?\s*(\d+(?:\.\d+)?)/g, 'R$1').replace(/\b(\d+(?:\.\d+)?)\s*(?:rands?|ranta|diranta|bucks|zar)\b/g, 'R$1').replace(/\br\s*(\d+(?:\.\d+)?)\b/g, 'R$1');
  return s.replace(/\s+/g, ' ').trim();
}

/* ---------- names of things ---------- */
// Sesotho (and kasi) word -> the English word most owners use in their lists
const FOOD = { phofo: 'flour', bupi: 'flour', oli: 'oil', mafura: 'oil', mahe: 'egg', lehe: 'egg', borotho: 'bread', bohobe: 'bread', mahobe: 'bread', tapole: 'potato', ditapole: 'potato', litapole: 'potato', tswekere: 'sugar', tsoekere: 'sugar', lebese: 'milk', letswai: 'salt', letsoai: 'salt', nama: 'meat', tjhisi: 'cheese', chisi: 'cheese', eiee: 'onion', tamati: 'tomato', ditamati: 'tomato', ditjhipisi: 'chips', litjhipisi: 'chips', tjhipisi: 'chips', dichips: 'chips', makwenya: 'vetkoek', magwinya: 'vetkoek', amagwinya: 'vetkoek', dikuku: 'cake', kuku: 'cake', diskono: 'scone', sekono: 'scone', dikono: 'scone' };
const EXPENSES = { transport: 'Transport', transporoto: 'Transport', dipalangwang: 'Transport', lipalangoang: 'Transport', taxi: 'Transport', tekisi: 'Transport', petrol: 'Petrol', peterolo: 'Petrol', gas: 'Gas', gase: 'Gas', khase: 'Gas', electricity: 'Electricity', motlakase: 'Electricity', airtime: 'Airtime', data: 'Data', rent: 'Rent', rente: 'Rent', water: 'Water', metsi: 'Water', wages: 'Wages', moputso: 'Wages', packaging: 'Packaging', serviettes: 'Serviettes' };
function stem(word) {
  let w = word.replace(/[^a-z0-9]/g, '');
  if (FOOD[w]) return FOOD[w];
  if (/^(di|li)(kota|chips|scone|burger|vienna|russian|cake|pie|pizza)/.test(w)) w = w.slice(2);
  if (w.length > 4 && /oes$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && /[^s]s$/.test(w) && w !== 'chips') w = w.slice(0, -1);
  return FOOD[w] || w;
}
const NOISE = new Set(('a an the of some my our more and le ya tsa tse e o ke di li me ka for at to from on with in by this new it them kajeno today yesterday maobane cash card eft credit sold sell sale bought buy paid spent r each').split(' '));
const stems = s => norm(s).replace(/\([^)]*\)/g, ' ').split(/[^a-z0-9]+/).filter(Boolean).map(stem).filter(w => w && !NOISE.has(w));
// Matches words against the owner's own list. One clear match is used; several are returned as choices, never picked at random.
function matchByName(list, text) {
  const words = new Set(stems(text));
  if (!words.size) return { match: null, options: [] };
  const named = list.map(x => ({ x, s: stems(x.name) })).filter(e => e.s.length);
  const full = named.filter(e => e.s.every(w => words.has(w))).sort((a, b) => b.s.length - a.s.length);
  if (full.length) {
    const top = full.filter(e => e.s.length === full[0].s.length).map(e => e.x);
    return top.length === 1 ? { match: top[0], options: [] } : { match: null, options: top };
  }
  const part = named.map(e => ({ x: e.x, hits: e.s.filter(w => words.has(w)).length })).filter(e => e.hits);
  const best = Math.max(0, ...part.map(e => e.hits)), top = part.filter(e => e.hits === best).map(e => e.x);
  return top.length === 1 ? { match: top[0], options: [] } : { match: null, options: top };
}
const activeProducts = state => state.products.filter(p => !p.archived);
const activeStock = state => state.stock.filter(s => !s.archived);

/* ---------- dates ---------- */
const DAY_WORDS = [['monday', 'mantaha', 'mmantaha'], ['tuesday', 'labobedi', 'labobeli'], ['wednesday', 'laboraro'], ['thursday', 'labone'], ['friday', 'labohlano'], ['saturday', 'moqebelo'], ['sunday', 'sontaha']];
const VAGUE = /\b(last week|last month|bekeng e fetileng|beke e fetileng|kgweding e fetileng|khoeling e fetileng)\b/;
// Returns {date} for a clear day, {vague: true} for "last week", {invalid} for an impossible date, or {} when no day is mentioned.
function parseDate(text, today) {
  const q = norm(text);
  const iso = q.match(/\b\d{4}-\d{2}-\d{2}\b/);
  if (iso) return D.isDate(iso[0]) ? { date: iso[0] } : { invalid: iso[0] };
  if (/\bday before yesterday\b/.test(q)) return { date: D.addDays(today, -2) };
  if (/\b(yesterday|maobane)\b/.test(q)) return { date: D.addDays(today, -1) };
  const ago = prepare(q).match(/\b(\d{1,3}) days? ago\b/);
  if (ago) return { date: D.addDays(today, -Number(ago[1])) };
  if (VAGUE.test(q)) return { vague: true };
  if (/\b(today|kajeno|just now|tonight|this morning)\b/.test(q)) return { date: today };
  for (let i = 0; i < 7; i++) if (DAY_WORDS[i].some(w => new RegExp(`\\b${w}\\b`).test(q))) return { date: D.addDays(today, -((D.weekdayOf(today) - i + 7) % 7)) };
  return {};
}
// The period a question is about.
function parsePeriod(text, today) {
  const q = norm(text), wk = D.weekStart(today), m = D.monthStart(today);
  if (/\b(last week|bekeng? e fetileng|beke e fetileng)\b/.test(q)) return { key: 'lastWeek', from: D.addDays(wk, -7), to: D.addDays(wk, -1) };
  if (/\b(last month|kgweding e fetileng|khoeling e fetileng)\b/.test(q)) return { key: 'lastMonth', from: D.monthStart(D.addDays(m, -1)), to: D.addDays(m, -1) };
  if (/\b(month|kgwedi|kgweding|khoeli|khoeling)\b/.test(q)) return { key: 'month', from: m, to: today };
  if (/\b(week|beke|bekeng)\b/.test(q)) return { key: 'week', from: wk, to: today };
  const d = parseDate(q, today).date;
  if (d) return { key: d === today ? 'today' : d === D.addDays(today, -1) ? 'yesterday' : 'day', from: d, to: d };
  return { key: null, from: '', to: '' };
}

/* ---------- what kind of message is it? ---------- */
const RE = {
  question: /\?|^(how|what|which|who|why|when|where|should|can|could|am i|do i|did i|does|is my|are my|will|compare|show|tell me|na|hobaneng|nka|nkaba)\b|\b(kae|bokae|jwang|joang|mang|eng|neng|efe|hobaneng|how much|how many)\b/,
  sale: /\b(sold|sell|selling|sale|rekisitse|rekisa|rekiseditse|rekisitsoe|thekiso)\b/,
  buy: /\b(bought|buy|purchased|purchase|rekile|reka)\b/,
  spend: /\b(expense|spent|spend|paid|lefile|lefetse|sebedisitse|sebedisa|ditshenyehelo|litsenyehelo)\b/,
  repay: /\b(repay|repaid|repayment|paid me|paid back|pays back|pay back|settled|gave me|ntefile|ntefa|mpatetse|lefaletse|o lefile)\b/,
  owes: /\b(owes|owe me|nkolota|nkoloto|kolota)\b/,
  credit: /\b(credit|on account|on tab|sekoloto|sekolotong|mokitlane)\b/,
  batch: /\b(?:di-?|li-?)?batch(?:es)?\b/,
  made: /\b(made|make|baked|cooked|prepared|bakile|entse|phehile|apehile)\b/
};
const methodIn = q => (/\b(card|karete|swiped?)\b/.test(q) ? 'Card' : /\b(eft|transfer|e-?wallet|bank deposit)\b/.test(q) ? 'EFT' : /\b(cash|khetshe|kheshe)\b/.test(q) ? 'Cash' : null);

const NOT_NAMES = new Set('cash card eft credit today yesterday kajeno maobane each for the a an my on to of and sale sold kota kotas chips scones repayment expense me i he she they we you it customer someone somebody anyone person man woman boy girl lady guy neighbour neighbor friend people motho mong batho monna mosadi moreki took owes paid bought gave who mang transport gas ke ka le r'.split(' '));
const titled = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
function findCustomer(text, state) {
  const q = ' ' + norm(text).replace(/[.,!?]/g, ' ') + ' ';
  const known = [...new Set(state.tx.map(t => t.customer).filter(Boolean))].sort((a, b) => b.length - a.length).find(c => q.includes(' ' + norm(c) + ' '));
  if (known) return known;
  const name = "([A-Za-zÀ-ž][A-Za-zÀ-ž'’-]*(?:\\s+[A-ZÀ-Ž][A-Za-zÀ-ž'’-]+)?)"; // a second word only when it is capitalised
  const tries = [
    new RegExp(`^\\s*(?:[Nn]tate\\s+|[Mm]me\\s+|[Aa]usi\\s+|[Aa]buti\\s+)?${name}\\s+(?:o\\s+|e\\s+)?(?:ntefile|nkolota|lefile|lefaletse|mpatetse|nkile|rekile|kolota|owes|paid|repaid|settled|gave|took|bought)\\b`),
    new RegExp(`\\b(?:for|from|by|to|ho|customer)\\s+(?![Rr]\\s*\\d)${name}`)
  ];
  for (const re of tries) {
    const m = String(text).match(re);
    if (!m) continue;
    const found = m[1].split(/\s+/).filter(w => !NOT_NAMES.has(w.toLowerCase())).map(titled).join(' ');
    if (found) return found;
  }
  return '';
}
const amountsIn = s => [...s.matchAll(/R(\d+(?:\.\d+)?)/g)].map(m => Number(m[1]));
const MEASURE = 'kg|g|ml|l|litres?|liters?|grams?|bags?|packs?|loaves|loaf|dozen|trays?|bottles?|pieces?';
// The count in a clause: a plain number that is not money or a date. "5 kg" also gives the unit.
function countIn(s) {
  const m = s.replace(/R\d+(?:\.\d+)?/g, ' ').replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ').replace(/\b\d+ days? ago\b/g, ' ').match(new RegExp(`(?:^|\\s)(\\d+(?:\\.\\d+)?)(?:\\s+(${MEASURE})\\b)?`));
  if (m) return m[2] === 'dozen' ? { qty: Number(m[1]) * 12, unit: 'pieces' } : { qty: Number(m[1]), unit: m[2] || null };
  const one = s.match(/\ba (bag|pack|loaf|tray|bottle|dozen)\b/);
  return one ? (one[1] === 'dozen' ? { qty: 12, unit: 'pieces' } : { qty: 1, unit: one[1] }) : { qty: null, unit: null };
}
const DROP = new RegExp(`\\b(i|we|have|has|just|sold|sell|selling|sales?|of|rekisitse|rekisa|bought|buy|purchased?|rekile|reka|expenses?|spent|spend|paid|lefile|lefetse|sebedisitse|sebedisa|bakeng sa|for|on|at|ka|ke|ba|hae|le|and|the|a|an|some|tse|tsa|ya|cash|card|eft|credit|today|yesterday|kajeno|maobane|total|worth|customer|to|from|days? ago|last|week|month|${MEASURE}|${DAY_WORDS.flat().join('|')})\\b`, 'g');
const nounIn = s => s.replace(/EACH|R\d+(?:\.\d+)?|\b\d{4}-\d{2}-\d{2}\b|\b\d+(?:\.\d+)?\b|,/g, ' ').replace(DROP, ' ').replace(/\s+/g, ' ').trim();

/* ---------- questions back to the owner ---------- */
// `say` is translated later: [English text with {slots}, values]. Options carry a fixed value, so a tap is never misread.
const ask = (field, say, partial, options = []) => ({ kind: 'clarify', field, say, options, partial: { ...partial, field } });
const proposal = (items, notes = []) => ({ kind: 'proposal', items, notes });
const askEach = item => ask('each', ['Is {amount} for each one, or for all {qty} together?', { amount: D.fmtR(item.given), qty: item.qty }], { item }, [
  { say: ['{amount} each (total {total})', { amount: D.fmtR(item.given), total: D.fmtR(item.given * item.qty) }], value: 'each' },
  { say: ['{amount} in total', { amount: D.fmtR(item.given) }], value: 'total' }
]);
const askSaleAmount = item => ask('amount', ['How much was the {name}? For example R30.', { name: item.name }], { item });

// A shop that names its kotas after the fillings ("Achaar + Lengola + Polony") has no product called "kota". Its customers
// still say "a R50 kota" or "two russian kotas", so the fillings and the price are used to find them. A kota is what takes a quarter loaf.
const KOTA = /\b(di)?(kota|sphahlo|skhambane)s?\b/;
function findProduct(state, clause, amount, qty) {
  const all = activeProducts(state), found = matchByName(all, nounIn(clause));
  if (found.match || !KOTA.test(norm(clause)) || all.some(p => KOTA.test(norm(p.name)))) return found;
  const kotas = all.filter(p => p.batchIngredients.some(r => r.qty === D.LOAF_PER_KOTA && r.unit === 'loaves')), words = stems(nounIn(clause)).filter(w => w !== 'kota');
  const hits = p => { const s = stems(p.name); return words.filter(w => s.includes(w)).length; }, best = Math.max(0, ...kotas.map(hits));
  let list = kotas.filter(p => hits(p) === best && (best > 0 || !words.length));
  const priced = amount == null ? [] : list.filter(p => p.price === amount || D.r2(p.price * (qty || 1)) === amount);
  if (priced.length) list = priced;
  return list.length === 1 ? { match: list[0], options: [] } : { match: null, options: list.sort((a, b) => a.price - b.price) };
}
// Turns "sold 5 kotas at R25" into a sale, or a question when a detail is missing or could mean two things.
function saleItem(clause, state, ctx) {
  const credit = ctx.type === 'credit', amount = amountsIn(clause)[0] ?? null, n = countIn(clause).qty;
  const { match: product, options } = findProduct(state, clause, amount, n);
  const item = { kind: credit ? 'credit' : 'sale', productId: product ? product.id : null, name: product ? product.name : titled(nounIn(clause)) || 'Sale', qty: n, unitPrice: null, amount: null, method: credit ? 'Credit' : ctx.method || 'Cash', customer: credit ? ctx.customer : '', date: ctx.date, assumed: credit || ctx.method ? [] : ['method'] };
  if (!product && options.length) item.choices = options.slice(0, 14).map(p => ({ id: p.id, name: p.name, price: p.price }));
  if (n != null && !(Number.isInteger(n) && n > 0)) return ask('qty', ['How many {name}? Use a whole number.', { name: item.name }], { item: { ...item, qty: null, unitPrice: amount } });
  const each = /EACH/.test(clause) || /(?:\bat|@)\s*R\d/.test(clause);
  if (amount == null) {
    if (n == null) { item.qty = 1; item.assumed.push('qty'); }
    if (product) { item.unitPrice = product.price; item.amount = D.r2(product.price * item.qty); item.assumed.push('amount'); return item; }
    return item.choices ? item : askSaleAmount(item); // with choices, picking the product also fills in its price
  }
  if (n == null && (product || item.choices)) {
    // "sold kota R60" when a kota is R30: two were sold, but say that it was worked out.
    const times = product && !each ? D.r2(amount / product.price) : 1;
    item.qty = Number.isInteger(times) && times > 1 ? times : 1;
    item.assumed.push('qty');
    item.amount = amount; item.unitPrice = D.r2(amount / item.qty);
    return item;
  }
  const q = item.qty || 1, price = product ? product.price : null;
  if (each || q === 1) { item.unitPrice = amount; item.amount = D.r2(amount * q); return item; }
  // "5 kotas for R25": R25 each or R25 in total? Decide only when the words or the owner's own price settle it.
  if ((price != null && D.r2(price * q) === amount) || (!product && options.length && options.every(p => D.r2(p.price * q) === amount)) || /\b(total|altogether|kaofela|all)\b/.test(clause)) { item.amount = amount; item.unitPrice = D.r2(amount / q); return item; }
  return askEach({ ...item, given: amount });
}
// Money spent: an ingredient on the owner's list becomes a purchase (a stock cost), anything else an operating expense.
function spendItem(clause, state, ctx) {
  const amount = amountsIn(clause)[0] ?? null, noun = nounIn(clause), { qty, unit } = countIn(clause);
  const costWord = noun.split(/\s+/).map(w => EXPENSES[w]).find(Boolean);
  const { match: ing, options } = costWord ? { match: null, options: [] } : matchByName(activeStock(state), noun);
  const item = { kind: ing || options.length ? 'purchase' : 'expense', stockId: ing ? ing.id : null, name: ing ? ing.name : costWord || titled(noun) || 'Expense', qty: null, unit: null, amount, method: ctx.method || 'Cash', customer: '', date: ctx.date, assumed: ctx.method ? [] : ['method'] };
  if (!ing && options.length) item.stockChoices = options.slice(0, 8).map(s => ({ id: s.id, name: s.name }));
  if (ing && ing.tracking !== 'approx') {
    const isPack = /^(bag|pack)/.test(unit || '');
    if (qty != null && ing.tracking === 'package' && (isPack || !unit)) item.qty = qty;
    if (qty != null && ing.tracking === 'exact' && !isPack) {
      const u = D.normUnit(unit || ing.unit);
      try { D.convert(1, u, ing.unit); item.qty = qty; item.unit = u; } catch { /* a unit that does not fit this ingredient is asked for in the preview */ }
    }
    if (item.qty == null) item.needsQty = true;
  }
  if (amount == null) return ask('amount', ['How much did you pay for {name}? For example R50.', { name: item.name }], { item });
  return item;
}

/* ---------- the main entry point ---------- */
// "Add a product: Russian kota R35" or "Add magwinya R2 with flour and yeast". Not "Add expense R50 transport" or "Add 10 kg flour".
const PLEASE = '^(?:(?:please|iba|can you|could you|help me(?: to)?|i want to|i would like to|ke batla ho|nthuse ho) )*';
const NEW_PRODUCT = new RegExp(PLEASE + '(?:(?:add|create|put|set up|kenya|eketsa|theha)\\b.*\\b(?:products?|menu|recipe|sehlahiswa|menyu)\\b|new (?:product|recipe|menu item)\\b|how (?:do|can) i add (?:an? |my )?(?:new )?(?:product|recipe)\\b)');
const ADD_FOOD = new RegExp(PLEASE + '(?:add|create|kenya|eketsa|theha) (?!\\d).*(?:\\br ?\\d|\\bwith\\b|\\busing\\b)|' + PLEASE + '(?:add|create|kenya|eketsa) (?!it\\b|this\\b|that\\b|them\\b|more\\b|up\\b|one\\b|another\\b)[^\\d?]{3,40}$');
// "I sell standard kota for R25. I use a quarter loaf…": what the owner sells in general, not a sale that just happened
const I_SELL = /^(?:(?:(?:i|we) (?:also )?(?:sell|make|cook|bake)|[kr]e (?:rekisa|etsa|pheha)) (?!.*\b(?:today|yesterday|kajeno|maobane|on credit)\b)[^?]*)$/, RECIPE_SAID = /\br ?\d[^?]*\b(?:with|using|use|ingredients?|sebedisa|e nang le)\b|\b(?:use|using|sebedisa|with)\b[^?]*\br ?\d/;
const isNewProduct = q => NEW_PRODUCT.test(q) || (I_SELL.test(q) && (RECIPE_SAID.test(q) || /^(?:i|we) (?:also )?sell [^?]*\br ?\d/.test(q))) || (ADD_FOOD.test(q) && !/\b(sales?|sold|expenses?|spent|paid|credit|sekoloto|purchases?|bought|stock|ingredients?|customer|owes?|repayment)\b/.test(q) && !q.split(/ (?:with|using) /)[0].split(/[^a-z]+/).some(w => EXPENSES[w]));
// Returns {kind: 'proposal', items} | {kind: 'clarify', ...} | {kind: 'question', topic, ...} | {kind: 'cancelled'} | {kind: 'unknown'}
function understand(text, state, opts = {}) {
  const today = opts.today || D.today();
  if (opts.partial && opts.partial.field) { const r = continueWith(opts.partial, text, state, today); if (r) return r; }
  const q = norm(text), amounts = amountsIn(prepare(text));
  if (isNewProduct(q)) return { kind: 'product', text };
  const isBatch = RE.batch.test(q) && RE.made.test(q);
  const isRecord = amounts.length || isBatch || ['sale', 'buy', 'repay', 'owes', 'spend', 'credit'].some(k => RE[k].test(q));
  const isQuestion = RE.question.test(q);
  if (isQuestion || !isRecord) {
    const period = parsePeriod(q, today), found = matchByName(activeProducts(state), q);
    // "And yesterday?" asks the last question again, for another period.
    const topic = classify(q) || (opts.last && period.key && q.split(' ').length <= 6 ? opts.last : null);
    if (!isQuestion && !topic) return { kind: 'unknown' };
    return { kind: 'question', topic: topic || 'unknown', last: opts.last || null, period, product: found.match, products: found.match ? [found.match] : found.options, ingredient: matchByName(activeStock(state), q).match, amount: amounts[0] ?? null };
  }
  const when = parseDate(text, today);
  if (when.invalid) return ask('date', ['{date} is not a real date. Which day was it?', { date: when.invalid }], { text: text.replace(when.invalid, '') });
  if (when.vague) return ask('date', ['Which day was it? For example yesterday, Monday or 2026-01-31.', {}], { text: norm(text).replace(VAGUE, '') });
  if (when.date && when.date > today) return ask('date', ['That date is in the future. Which day was it?', {}], { text: text.replace(when.date, '') });
  const events = splitEvents(text);
  return events.length > 1 ? severalEvents(events, state, when.date || today, today) : fromText(text, state, when.date || today);
}
// "sold 2 kotas and spent R50 on gas" tells about two things. Each part with its own verb and its own figures is read by
// itself, so an amount never ends up on the wrong entry. Everything else stays one message.
const HAS_VERB = q => ['sale', 'buy', 'spend', 'repay', 'owes', 'credit'].some(k => RE[k].test(q));
function splitEvents(text) {
  const bits = String(text).split(/(\s*[,;.]\s+|\s+(?:and then|and|then|plus|le|mme|ebe)\s+)/i), out = [bits[0]];
  for (let i = 1; i < bits.length; i += 2) {
    const next = bits[i + 1], s = prepare(next), before = norm(out[out.length - 1]);
    const figures = amountsIn(s).length > 0 || countIn(s).qty != null, paysDebt = RE.credit.test(before) && /^(he |she |they |o )?(paid|gave|lefile)\b/.test(norm(next));
    if (HAS_VERB(before) && HAS_VERB(norm(next)) && figures && (nounIn(s) || paysDebt)) out.push(next); else out[out.length - 1] += bits[i] + next;
  }
  return out;
}
function severalEvents(events, state, date, today) {
  const list = [], notes = [];
  let debtor = '';
  for (const text of events) {
    const own = parseDate(text, today).date, day = own && own <= today ? own : date, q = norm(text);
    let r;
    if (debtor && /^(he |she |they |o )?(paid|gave|lefile)\b/.test(q)) {
      // The customer who just bought on credit also paid something: a repayment, not an expense.
      const method = methodIn(q), amount = amountsIn(prepare(text))[0] ?? null;
      r = proposal([{ kind: 'repayment', name: 'Repayment', amount, method: method || 'Cash', customer: debtor, date: day, assumed: method ? [] : ['method'] }]);
    } else r = fromText(text, state, day);
    debtor = (RE.credit.test(q) && findCustomer(text, state)) || '';
    if (r.kind === 'proposal') { list.push(...r.items); notes.push(...r.notes); }
    else { const { before = [], after = [], ...partial } = r.partial; list.push(...before, { ...r, partial }, ...after); }
  }
  return collect(list, notes);
}
function fromText(text, state, date) {
  const q = norm(text), s = prepare(text), amounts = amountsIn(s), method = methodIn(q), count = countIn(s);
  if (RE.batch.test(q) && (RE.made.test(q) || !amounts.length)) {
    const { match, options } = matchByName(activeProducts(state), s.replace(RE.batch, ' ').replace(RE.made, ' '));
    const item = { kind: 'batch', productId: match ? match.id : null, name: match ? match.name : '', qty: count.qty ?? 1, date, assumed: count.qty == null ? ['qty'] : [] };
    const choices = (options.length ? options : activeProducts(state)).filter(p => p.prep === 'batch').slice(0, 8);
    // A batch of something that is not in the list yet: the product is prepared first.
    const unknown = !match && !options.length && nounIn(s.replace(RE.batch, ' ').replace(RE.made, ' '));
    if (unknown) return { kind: 'product', text: `${unknown} batch`, batchFirst: true };
    return match ? proposal([item]) : ask('product', ['Which product was the batch?', {}], { item }, choices.map(p => ({ label: p.name, value: p.id })));
  }
  const paysBack = RE.repay.test(q) && !RE.owes.test(q) && !RE.sale.test(q);
  if (paysBack) {
    const customer = findCustomer(text, state);
    return checkRepayment({ kind: 'repayment', name: 'Repayment', amount: amounts[0] ?? null, method: method || 'Cash', customer, date, assumed: method ? [] : ['method'] }, state);
  }
  if (RE.owes.test(q) || RE.credit.test(q)) {
    const customer = findCustomer(text, state);
    if (RE.owes.test(q) && amounts.length && count.qty == null) return checkDebt({ kind: 'credit', name: 'Credit sale', amount: amounts[0], method: 'Credit', customer, date, assumed: [] }, state);
    const clause = (customer ? s.replace(new RegExp(`\\b${norm(customer).replace(/[^a-z ]/g, '.')}\\b`), ' ') : s).replace(/\b(took|owes|nkile|nkolota|o|sekoloto|sekolotong|mokitlane|account|tab)\b/g, ' ');
    const r = saleItem(clause, state, { type: 'credit', customer, date });
    const item = r.kind === 'clarify' ? r.partial.item : r;
    if (!item.productId && !item.choices && item.name === 'Sale') item.name = 'Credit sale';
    if (!customer) return ask('customer', ['Who is the customer buying on credit?', {}], { item, then: r.kind === 'clarify' ? r.field : null });
    return r.kind === 'clarify' ? r : proposal([r]);
  }
  const selling = RE.sale.test(q);
  if (selling || RE.buy.test(q) || RE.spend.test(q)) {
    const make = selling ? saleItem : spendItem;
    return collect(splitClauses(s, state, selling).map(c => make(c, state, { method, date, type: 'sale' })));
  }
  return ask('type', ['What is the {amount} for?', { amount: D.fmtR(amounts[0]) }], { text }, [['A sale', 'sale'], ['An expense', 'expense'], ['A sale on credit', 'credit'], ['A customer paid me back', 'repayment']].map(([en, value]) => ({ say: [en, {}], value })));
}
// Asks the first open question; the entries around it wait in `partial` until it is answered.
function collect(list, notes = []) {
  const i = list.findIndex(x => x.kind === 'clarify');
  if (i < 0) return proposal(list, notes);
  return { ...list[i], partial: { ...list[i].partial, before: list.slice(0, i), after: list.slice(i + 1) } };
}
// "oil for R50 and flour for R80" is two entries; "R50 for bread and milk" is one.
function splitClauses(s, state, selling) {
  const parts = s.split(/\s(?:and|le|plus|,)\s/).map(p => p.trim()).filter(Boolean);
  const whole = p => (amountsIn(p).length > 0 && nounIn(p)) || (selling && countIn(p).qty != null && (m => m.match || m.options.length)(matchByName(activeProducts(state), nounIn(p))));
  return parts.length > 1 && parts.every(whole) ? parts : [s];
}
function checkRepayment(item, state) {
  if (!item.customer) return ask('customer', ['Who paid you back?', {}], { item });
  if (!(item.amount > 0)) return ask('amount', ['How much did {name} pay you?', { name: item.customer }], { item });
  const owes = D.balanceOf(state, item.customer);
  if (owes <= 0) return ask('noDebt', ['{name} does not owe you anything in your records. What was the {amount} for?', { name: item.customer, amount: D.fmtR(item.amount) }], { item }, [
    { say: ['They bought something', {}], value: 'sale' }, { say: ['An old debt that is not recorded yet', {}], value: 'oldDebt' }, { say: ['Do not record it', {}], value: 'cancel' }]);
  if (item.amount > owes) return ask('amount', ['{name} owes you {owes}, which is less than {amount}. How much was the repayment?', { name: item.customer, owes: D.fmtR(owes), amount: D.fmtR(item.amount) }], { item });
  return proposal([item], [['{name} owes you {owes} now. After this it will be {left}.', { name: item.customer, owes: D.fmtR(owes), left: D.fmtR(owes - item.amount) }]]);
}
function checkDebt(item, state) {
  if (!item.customer) return ask('customer', ['Who owes you the money?', {}], { item, then: 'debt' });
  const owes = D.balanceOf(state, item.customer);
  return ask('debt', owes > 0
    ? ['{name} already owes you {owes} in your records. Is this {amount} a new sale on credit?', { name: item.customer, owes: D.fmtR(owes), amount: D.fmtR(item.amount) }]
    : ['Is this {amount} a new sale on credit to {name}, or money owed from before?', { name: item.customer, amount: D.fmtR(item.amount) }], { item }, [
    { say: ['New sale on credit', {}], value: 'credit' }, { say: ['Owed from before', {}], value: 'debt' }, ...(owes > 0 ? [{ say: ['It is already in my records', {}], value: 'known' }] : [])]);
}

// Carries on after a question. Returns null when the reply is clearly a new message instead of an answer.
function continueWith(partial, reply, state, today) {
  const q = norm(reply), s = prepare(reply);
  if (/^(cancel|stop|no|tjhe|kgansela|hlakola|lesa)$/.test(q)) return { kind: 'cancelled' };
  const item = partial.item ? { ...partial.item, assumed: [...(partial.item.assumed || [])] } : null;
  const amount = amountsIn(s)[0] ?? (/^\d+(\.\d+)?$/.test(s) ? Number(s) : null);
  const newMessage = ['sale', 'buy', 'repay', 'owes'].some(k => RE[k].test(q));
  const around = { before: partial.before || [], after: partial.after || [] };
  const finish = it => collect([...around.before, it, ...around.after]);
  const alone = !around.before.length && !around.after.length;
  // Keeps the other entries of the same message, whatever the answer to this question leads to.
  const again = r => (r.kind === 'clarify' ? { ...r, partial: { ...r.partial, ...around } } : r.kind === 'proposal' ? collect([...around.before, ...r.items, ...around.after], r.notes) : r);
  const dropped = r => (alone ? r : collect([...around.before, ...around.after], r.say ? [r.say] : []));
  const setEach = each => { const { given, ...rest } = item, n = item.qty || 1; return finish({ ...rest, amount: each ? D.r2(given * n) : given, unitPrice: each ? given : D.r2(given / n) }); };
  switch (partial.field) {
    case 'each':
      if (/EACH/.test(s)) return setEach(true);
      return /\b(total|all|together|kaofela|altogether)\b/.test(q) ? setEach(false) : null;
    case 'amount':
      if (!(amount > 0) || (newMessage && item.kind !== 'repayment')) return null;
      if (item.kind === 'repayment') return again(checkRepayment({ ...item, amount }, state));
      if (D.SALES.includes(item.kind)) {
        if (!(item.qty > 1)) return finish({ ...item, amount, unitPrice: amount });
        item.given = amount;
        return /EACH/.test(s) ? setEach(true) : /\b(total|all|together|kaofela)\b/.test(q) ? setEach(false) : again(askEach(item));
      }
      return finish({ ...item, amount });
    case 'qty': {
      const n = countIn(s).qty;
      return Number.isInteger(n) && n > 0 && !newMessage ? finish({ ...item, qty: n, amount: item.unitPrice ? D.r2(item.unitPrice * n) : null }) : null;
    }
    case 'customer': {
      if (newMessage || amount != null || RE.question.test(q)) return null;
      const name = findCustomer(reply, state) || titled(D.str(reply, 60).replace(/^(it was|it's|its|ke)\s+/i, '').replace(/[.!]+$/, ''));
      if (!name || name.split(' ').length > 4) return null;
      item.customer = name;
      if (item.kind === 'repayment') return again(checkRepayment(item, state));
      if (partial.then === 'debt') return again(checkDebt(item, state));
      if (partial.then === 'each') return again(askEach(item));
      if (partial.then === 'amount') return again(askSaleAmount(item));
      return finish(item);
    }
    case 'product': {
      const p = activeProducts(state).find(x => x.id === reply) || matchByName(activeProducts(state), reply).match;
      return p && !newMessage ? finish({ ...item, productId: p.id, name: p.name }) : null;
    }
    case 'debt':
      if (q === 'known' || /\balready\b/.test(q)) return dropped({ kind: 'cancelled', say: ['Nothing to record then. {name} owes you {owes}.', { name: item.customer, owes: D.fmtR(D.balanceOf(state, item.customer)) }] });
      if (q === 'debt' || /\b(before|old|kgale|khale|pele)\b/.test(q)) return finish({ ...item, kind: 'debt', name: 'Money owed from before' });
      if (q === 'credit' || /\b(new|ncha|ntjha|yes|ee)\b/.test(q)) return finish({ ...item, kind: 'credit', name: 'Credit sale' });
      return null;
    case 'noDebt':
      if (q === 'cancel') return dropped({ kind: 'cancelled' });
      if (q === 'sale' || /\b(bought|sale|rekile)\b/.test(q)) return finish({ ...item, kind: 'sale', name: 'Sale', customer: '', productId: null, qty: null });
      if (q === 'olddebt' || /\b(old|before|kgale|khale)\b/.test(q)) return again(proposal([{ ...item, kind: 'debt', name: 'Money owed from before', method: 'Credit', assumed: [] }, { ...item }], [['The old debt is added first, then the repayment, so the balance is right.', {}]]));
      return null;
    case 'type': {
      const t = ['sale', 'expense', 'repayment', 'credit'].find(x => q.includes(x));
      if (!t) return null;
      const verb = { sale: 'sold', expense: 'spent', credit: 'on credit', repayment: 'paid back' }[t];
      return fromText(`${partial.text} ${verb}`, state, parseDate(partial.text, today).date || today);
    }
    case 'date': {
      const d = parseDate(reply, today).date;
      return d && d <= today ? fromText(partial.text, state, d) : null;
    }
    default: return null;
  }
}

/* ---------- topics for questions, most specific first ---------- */
// A word such as "business", "money" or "sell" alone is not enough to pick a topic: then IBA says that it does not understand.
const TOPICS = [
  ['regulated', /\b(loans?|lend|borrow|invest|investment|shares|crypto|bitcoin|tax|sars|vat|insurance|contract|legal|lawyer|sue|kadimo|kadima|lekgetho|lekhetho)\b/],
  ['greeting', /^(hi|hello|hey|heita|sawubona|dumela|dumelang|good (morning|afternoon|evening))( iba| there)?[ !?.,]*$/],
  ['thanks', /\b(thanks|thank you|leboha|lebohile)\b/],
  ['help', /^(help|help me|thusa|nthuse|ke kopa thuso)[ !.?]*$|\bwhat can you (do|help)|\bhow (do you|does (this|it|iba)) work|\bo ka (nthusa|etsa) (ka )?eng\b/],
  ['growMore', /\b(what else|anything else|any other|more (ideas|tips|advice)|hape ke eng|ke eng hape|mehopolo e meng)\b/],
  ['cash', /\b(how much (cash|money)|cash|money) (do (i|we) have|is left|have i got)\b|\bbank balance\b|\bke na le (tjhelete|chelete)\b|\b(tjhelete|chelete) e kae (eo )?ke nang le yona\b/],
  ['waste', /\b(wast(e|ed|ing)|left ?overs?|throw(ing)? away|thrown away|spoil\w*|go(es)? bad|senyeha|senyehang|masalla|lahla)\b/],
  ['quietDay', /\b(quiet\w*|slow\w*|worst|least|bad)\b.*\bdays?\b|\bdays?\b.*\b(quiet\w*|slow\w*|worst|least)\b|\bletsatsi\b.*\b(hanyane|fokolang|kgutsitseng)\b|\b(what special|run a special|promotions?|discounts?|combos?)\b/],
  ['worstProduct', /\b(worst|slow\w*|least)\b.*\b(sell\w*|product|item|food|popular)\b|\b(stop|not|isn't|doesn't|don't) (selling|sell)\b|\bsell(s|ing)? (the )?(least|badly|slowly)\b|\btlohela ho rekisa\b/],
  ['whySales', /\bwhy\b.*\b(sales|selling|sell|sold|business)\b|\bsales\b.*\b(low|lower|down|drop\w*|slow|decreas\w*|fall\w*|fell)\b|\bhobaneng\b.*\b(thekiso|dithekiso|rekis\w+|kgwebo)\b|\b(dithekiso|thekiso)\b.*\btheoh\w+/],
  ['customers', /\b(attract|get|find|keep|bring|more|new|lose|losing)\b.*\bcustomers\b|\badvertis\w*|\bmarket(ing)?\b|\bbareki ba (bangata|eketsehileng|batjha)\b/],
  ['grow', /\b(grow|growing|growth|expand|bigger|hodisa|holisa|atolosa)\b|\b(sell|earn|make) more money\b|\b(sell|earn) more\b|\bmore (sales|money|income)\b|\b(increase|boost|improve) (my |the )?(sales|business|income|shop)\b|\beketsa (dithekiso|thekiso|tjhelete)\b|\bdo (better|different(ly)?)\b/],
  ['overview', /\b(how|is|are)\b.*\b(business|things|shop)\b.*\b(doing|going|healthy|ok|okay|well|good)\b|\bhow('s| is) (my |the )?(business|shop)\b|\b(overview|summary|summari[sz]e)\b|\bkgwebo\b.*\b(jwang|joang|hantle)\b/],
  ['newProduct', /\b(should|can|could) i (also )?(start selling|sell|add|introduce)\b|\bnew (product|item|food)s?\b|\bnka (qala ho )?rekisa\b/],
  ['make', /\b(how many|bokae|kae|eng)\b.*\b(make|prepare|bake|cook|etsa|lokisa|apea|pheha)\b|\b(make|prepare|bake|etsa|lokisa|pheha|apea)\b.*\b(tomorrow|hosane|hosasane|kae)\b/],
  ['stockBudget', /\b(budget|tekanyetso)\b/],
  ['afford', /\b(afford|enough money|nka kgona ho reka)\b/],
  ['creditSales', /\b(who|which customers?|mang)\b.*\b(bought|took|rekile|nkile)\b.*\b(credit|sekoloto|mokitlane)\b/],
  ['soldItems', /\bwhat (did|have|had) (i|we) (sell|sold)\b|\bwhat (was|were|got) sold\b|\bwhich (products?|items?|foods?) did (i|we) sell\b|\bhow many\b.*\b(sell|sold)\b|\brekisitse( ke)? eng\b|\brekisitseng\b|\brekisitse\b.*\btse kae\b|\btse kae\b.*\brekisitse/],
  ['stockLevel', /\b(how much|how many)\b.*\b(do (i|we) have|left|remain\w*|in stock)\b|\bstock (level|left|value)\b|\b(ke na le|ho setse|e setseng|tse setseng)\b/],
  ['ingredientCost', /\bingredients?\b.*\b(costing|expensive|cost)\b|\b(cost|costing)\b.*\bingredients?\b/],
  ['buy', /\b(buy|restock|reka|reke|shopping|running low|run out|running out of stock|stock|ingredients?)\b/],
  ['compare', /\b(compare|compared|better than|improving|performed?|perform)\b/],
  ['busyDay', /\b(busiest|busy|best day|which day|when do i sell|letsatsi lefe)\b/],
  ['forecast', /\b(predict|forecast|expect|next week|tomorrow|hosane|hosasane|e tlang|look like)\b/],
  ['owed', /\b(owe|owes|owed|debts?|credit|nkolota|nkolotang|kolota|kolotang|ba kolotang|sekoloto|dikoloto|likoloto|outstanding)\b/],
  ['price', /\b(prices?|charge|adjust|raise|too cheap|theko)\b/],
  ['margin', /\b(margin|improve|more profit|increase (my )?profit|eketsa phaello|ntlafatsa)\b/],
  ['bestSeller', /\bsell(s|ing)? (the )?(most|best)\b|\bbest ?sell\w*|\bpopular\b|\bmost sold\b|\brek(is)?wang (haholo|ka ho fetisisa|ho feta)\b/],
  ['bestProduct', /\b(most profitable|best sell\w*|best food|best product|popular|which (food|product)|me the most|sehlahiswa sefe)\b/],
  ['reserve', /\b(reserve|set aside|save|boloka)\b/],
  ['expenses', /\b(expenses?|spending|spend|spent|money going|ditshenyehelo|litsenyehelo|sebedisitse|sebedisa|going up|running out of money)\b/],
  ['profit', /\b(profit|loss|losing|phaello|tahlehelo|lahlehelwa)\b/],
  ['sales', /\b(sales|earn|earned|income|revenue|turnover|thekiso|dithekiso)\b|\bhow much\b.*\b(sell|sold|make|made|money)\b|\b(did|have) (i|we) (sell|sold)\b|\b(rekisitse|entse)\b.*\b(bokae|e kae)\b|\bbokae\b.*\b(rekisitse|entse)\b/],
  ['grow', /\b(advice|advise|tips?|ideas?|suggest\w*|recommend\w*|keletso|eletsa)\b|\bwhat (should|can|must) i do( now| next| today)?[ ?.!]*$|\bke etse eng[ ?.!]*$/]
];
function classify(text) { const q = norm(text), t = TOPICS.find(([, re]) => re.test(q)); return t ? t[0] : null; }

return { norm, stems, detectLanguage, prepare, parseDate, parsePeriod, matchByName, methodIn, understand, classify, findCustomer, checkRepayment };
});
