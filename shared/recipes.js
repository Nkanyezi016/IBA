/* Turns a short description ("Russian kota R35 with cheese") into a product draft that the owner checks and saves.
 * It only proposes: nothing here changes the records. Amounts come from, in this order: what the owner said, the owner's own
 * most similar product, the AI model (when the server has one), and a small list of typical amounts. Every amount the owner
 * did not say is marked as a guess. A price is never guessed, and neither is an amount that does not fit the owner's unit. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./domain'), require('./nlu'), require('./i18n'));
  else root.IBARecipes = factory(root.IBADomain, root.IBANlu, root.IBAI18n);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D, N, I) {
'use strict';

/* ---------- typical amounts: a starting point to correct, not a measurement ---------- */
// One ingredient: the names it may have in the owner's list, then the same amount in different units.
const ITEMS = {
  bread: [['Bread'], [0.25, 'loaves']], chips: [['Potato chips', 'Slap chips', 'Potatoes'], [1, 'portion'], [200, 'g']], potato: [['Potatoes'], [1, 'pieces'], [200, 'g']], achaar: [['Achaar'], [1, 'portion'], [30, 'g']],
  polony: [['Polony'], [1, 'pieces']], cheese: [['Cheese'], [1, 'pieces'], [20, 'g']], egg: [['Eggs'], [1, 'pieces']], vienna: [['Viennas'], [1, 'pieces']], russian: [['Russians'], [1, 'pieces']],
  burger: [['Burger patties'], [1, 'pieces']], bacon: [['Bacon'], [2, 'pieces'], [40, 'g']], chicken: [['Chicken'], [200, 'g'], [1, 'pieces']], meat: [['Meat'], [200, 'g']], fish: [['Fish'], [1, 'pieces'], [150, 'g']], wors: [['Boerewors'], [100, 'g'], [1, 'pieces']],
  lettuce: [['Lettuce'], [20, 'g']], tomato: [['Tomatoes'], [0.25, 'pieces'], [30, 'g']], onion: [['Onions'], [0.25, 'pieces'], [30, 'g']], sauce: [['Sauce'], [20, 'ml']], bun: [['Buns'], [1, 'pieces']],
  flour: [['Flour'], [1, 'kg']], yeast: [['Yeast'], [10, 'g']], sugar: [['Sugar'], [50, 'g']], salt: [['Salt'], [10, 'g']], oil: [['Cooking oil'], [30, 'ml'], [0.04, 'bottle']], milk: [['Milk'], [250, 'ml']], margarine: [['Margarine'], [125, 'g']], baking: [['Baking powder'], [20, 'g']],
  maize: [['Maize meal'], [150, 'g']], rice: [['Rice'], [100, 'g']], samp: [['Samp'], [80, 'g']], beans: [['Beans'], [50, 'g']]
};
const COUNTED = ['egg', 'vienna', 'russian', 'burger']; // one filling is one piece. A slice of cheese or a spoon of sauce is not that clear
const OPEN = []; // the ingredient belongs in this food, but the amount differs from shop to shop: it stays open
// One food: the words it is known by, how many one batch makes (none: made to order), and its ingredients. A list overrides the amounts above.
const FOODS = [
  // A kota is a quarter loaf with chips. That is what the word means, so the bread is no guess. How much of the rest goes in is for the owner to say.
  { words: ['kota', 'sphahlo', 'skhambane', 'bunny'], quarter: true, items: { bread: [[D.LOAF_PER_KOTA, 'loaves']], chips: OPEN, achaar: OPEN } },
  { words: ['burger'], items: { bun: 0, burger: 0, lettuce: 0, tomato: 0, sauce: 0 } },
  { words: ['hotdog', 'roll'], items: { bun: 0, vienna: 0, sauce: 0 } },
  { words: ['sandwich', 'toast'], items: { bread: [[0.12, 'loaves']], margarine: [[10, 'g']] } },
  { words: ['chips'], items: { chips: [[1, 'portion'], [300, 'g']], oil: 0 } },
  { words: ['vetkoek'], batch: 20, items: { flour: 0, yeast: 0, sugar: 0, salt: 0, oil: [[500, 'ml'], [0.7, 'bottle']] } },
  { words: ['scone'], batch: 12, items: { flour: [[500, 'g']], baking: 0, sugar: [[100, 'g']], margarine: 0, egg: 0, milk: 0 } },
  { words: ['muffin', 'cupcake', 'queencake'], batch: 12, items: { flour: [[300, 'g']], baking: [[10, 'g']], sugar: [[150, 'g']], egg: [[2, 'pieces']], milk: 0, oil: [[100, 'ml'], [0.13, 'bottle']] } },
  { words: ['cake'], batch: 10, items: { flour: [[400, 'g']], baking: 0, sugar: [[250, 'g']], margarine: [[200, 'g']], egg: [[4, 'pieces']], milk: 0 } },
  { words: ['dombolo', 'dumpling'], batch: 8, items: { flour: [[500, 'g']], yeast: 0, sugar: [[30, 'g']], salt: [[5, 'g']] } },
  { words: ['pap'], items: { maize: 0, salt: [[2, 'g']] } },
  { words: ['rice'], items: { rice: 0, salt: [[2, 'g']] } },
  { words: ['samp'], items: { samp: 0, beans: 0, salt: [[2, 'g']] } }
];
const ALIAS = { atchar: 'achaar', archar: 'achaar', atjhara: 'achaar', patty: 'burger', fries: 'chips', beef: 'meat', stew: 'meat', boerewors: 'wors', ham: 'polony', butter: 'margarine', ketchup: 'sauce', mayonnaise: 'sauce', mealie: 'maize', mieliemeal: 'maize', wing: 'chicken' };

/* ---------- units ---------- */
const UNIT = { gram: 'g', grams: 'g', litre: 'l', litres: 'l', liter: 'l', liters: 'l', loaf: 'loaves', piece: 'pieces', slice: 'pieces', slices: 'pieces', unit: 'pieces', units: 'pieces', item: 'pieces', items: 'pieces', portions: 'portion', bottles: 'bottle', packets: 'packet', packs: 'packet', pack: 'packet', spoons: 'spoon', spoonful: 'spoon', spoonfuls: 'spoon', handfuls: 'handful', cups: 'cup', tablespoon: 'tbsp', tablespoons: 'tbsp', teaspoon: 'tsp', teaspoons: 'tsp' };
const unitOf = u => { const n = D.normUnit(u || ''); return UNIT[n] || n; };
const SPOON = { cup: 250, tbsp: 15, tsp: 5 }; // millilitres: only for something that is poured
const NEW_UNITS = ['pieces', 'loaves', 'g', 'kg', 'ml', 'l', 'packet', 'portion', 'bottle'];
const POURED = ['oil', 'milk', 'sauce', 'water'];
// The amount in a unit the owner's ingredient understands, or null when it cannot be converted.
function fit([qty, unit], ing, key) {
  if (!unit && !ing && key === 'bread') unit = 'loaves'; // "a quarter bread" is a quarter of a loaf
  // A cup of milk is 250 ml. A cup of flour stays a cup: its weight would be a guess.
  if (SPOON[unit]) [qty, unit] = ing ? (['ml', 'l'].includes(D.normUnit(ing.unit)) ? [qty * SPOON[unit], 'ml'] : [qty, unit === 'cup' ? 'cup' : 'spoon']) : POURED.includes(key) ? [qty * SPOON[unit], 'ml'] : [qty, unit === 'cup' ? 'cup' : 'spoon'];
  qty = D.r4(qty);
  if (D.MEASURES.includes(unit)) return { qty, unit: ing && D.amountIn({ qty, unit }, ing) != null ? ing.unit : unit };
  if (!ing) return { qty, unit: NEW_UNITS.includes(unit) ? unit : 'pieces' };
  if (!unit && ing.tracking === 'approx') return { qty, unit: 'pieces' }; // "one potato" is one piece, also when potatoes are only followed by level
  if (!unit || unitOf(unit) === unitOf(ing.unit)) return { qty, unit: ing.unit };
  try { D.convert(1, unit, ing.unit); return { qty, unit: D.normUnit(unit) }; } catch { return null; }
}

/* ---------- ingredients ---------- */
const singular = s => N.stems(s);
// The name on the owner's list is used as it is. A new name keeps the owner's own word ("atchar"), tidied up ("potato" becomes "Potatoes").
const keyOf = name => singular(name).map(w => ALIAS[w] || w).find(w => ITEMS[w]) || null;
// amounts: [[qty, unit], …] to try in order. Without amounts the typical one is used.
function ingredient(state, names, amounts, said) {
  const stock = state.stock.filter(s => !s.archived), key = keyOf(names[0]);
  let ing = null;
  for (const n of key ? [...names, ...ITEMS[key][0]] : names) { const m = N.matchByName(stock, n); ing = m.match || m.options[0] || null; if (ing) break; }
  const tries = amounts || (key ? ITEMS[key].slice(1) : []);
  const amount = tries.map(a => fit(a, ing, key)).find(Boolean) || { qty: null, unit: ing ? ing.unit : key ? ITEMS[key][1][1] : 'pieces' };
  const listed = key && ITEMS[key][0].find(n => singular(n).join() === singular(names[0]).join());
  return { stockId: ing ? ing.id : null, name: ing ? ing.name : title(listed || names[0]), ...amount, guess: !said && amount.qty != null };
}
const title = s => { const t = D.str(s, 60); return t.charAt(0).toUpperCase() + t.slice(1); };
const same = (a, b) => (a.stockId ? a.stockId === b.stockId : !b.stockId && singular(a.name).join(' ') === singular(b.name).join(' '));
// Lines from a better source come first; a later line for the same ingredient is dropped.
const join = (...lists) => lists.flat().reduce((out, r) => (out.some(x => same(x, r)) ? out : [...out, r]), []);

/* ---------- reading the description ---------- */
const PRICE = /\b(?:(?:that |which )?(?:i )?(?:sells?|selling|sold|costs?|price[ds]?|rekiswa|theko)\s*)?(?:it )?(?:is )?(?:for|at|ka|@)?\s*R(\d+(?:\.\d+)?)(?:\s*EACH)?/;
const MAKES = /\b(?:(?:one |a |each )?batch )?(?:makes?|gives?|batch of|e etsa)\s+(\d+)(?: items?| pieces?)?(?: (?:per|in (?:a|one)) batch)?|\b(\d+) (?:items? |pieces? )?(?:per|in (?:a|one)) batch\b/;
const LIST = /\b(?:(?:i|we|it|they) (?:use|put in|add|has|have)|made using|ke sebedisa|re sebedisa|ke kenya|with|using|made (?:with|from|of)|ingredients?(?: are| is)?|recipe(?: is)?|uses|needs|contains|e nang le|ka metswako(?: ya)?)\b/;
const QTY = '(\\d+(?:\\.\\d+)?)', MEASURES = 'kg|g|ml|l|grams?|lit(?:re|er)s?|loaf|loaves|slices?|pieces?|portions?|cups?|tbsp|tablespoons?|tsp|teaspoons?|spoons?|spoonfuls?|packets?|packs?|handfuls?|bottles?';
// "a little oil", "a handful of cheese", "some salt" (some says nothing about how much)
const LOOSE = /^(?:(?:an?|1|the)\s+)?(little|bit|pinch|splash|handful)\s+(?:bit\s+)?(?:of\s+)?(.+)$/;
function read(text) {
  let s = String(text || '').replace(/½/g, ' half ').replace(/¼/g, ' quarter ').replace(/&/g, ' and ').replace(/\b(a |one )?quarter( of)?( an?)?\b/gi, ' 0.25 ').replace(/\b(a )?half( of)?( an?)?\b/gi, ' 0.5 ').replace(/\bkotara\b/gi, ' 0.25 ').replace(/\bhalofo\b/gi, ' 0.5 ');
  s = N.prepare(s).replace(/^(?:(?:please|iba|can you|could you|help me(?: to)?|i want to|i would like to|ke batla ho|nthuse ho|how do i|how can i|(?:i|we) (?:also )?(?:sell|make|cook|bake)|[kr]e (?:rekisa|etsa|pheha))\s+)*/, '')
    .replace(/^(?:add|create|put|set up|new|kenya|eketsa|theha)\b\s*/, '').replace(/^(?:an?|my|the)\s+/, '').replace(/^new\s+/, '')
    .replace(/^(?:batch\s+)?(?:product|recipe|menu item|food|sehlahiswa(?: se setjha)?)\b\s*(?:called|named|for|e bitswang)?\s*,?\s*/, '').replace(/\b(?:to|on|in|ho) (?:my |the )?(?:products?|menu|menyu|list|dihlahiswa)(?: list)?\b/, ' ');
  const price = s.match(PRICE), makes = s.match(MAKES), batch = !!makes || /\bbatch(es)?\b/.test(s);
  s = s.replace(PRICE, ' , ').replace(MAKES, ' , ').replace(/\b(?:made |sold )?(?:in )?batch(?:es)?\b/g, ' ');
  const at = s.search(LIST), tidy = t => t.replace(/\bEACH\b/g, ' ').replace(/\s+/g, ' ').replace(/^[ ,.-]+|[ ,.-]+$/g, '').replace(/\s+(?:and|le|ka|for|at)$/, '');
  const name = tidy((at < 0 ? s : s.slice(0, at)).split(' , ').map(tidy).filter(Boolean)[0] || ''), rest = at < 0 ? '' : s.slice(at).replace(LIST, ' ');
  const items = rest.split(/ , | and | plus | le | \+ |\. /).map(tidy).filter(Boolean).map(t => {
    t = t.replace(/^(?:(?:then|also|some|the|my|i (?:also )?(?:use|put in|add))\s+)+/, '');
    t = t.replace(new RegExp(`^an?\\s+(?=(?:${MEASURES})\\b)`), '1 ');
    const loose = t.match(LOOSE);
    if (loose) return { name: loose[2], qty: 1, unit: loose[1] === 'handful' ? 'handful' : 'little' };
    const a = t.match(new RegExp(`^${QTY}\\s*(?:(${MEASURES})\\b)?\\s*(?:of )?(.+)$`)), b = !a && t.match(new RegExp(`^(.+?)\\s+${QTY}\\s*(${MEASURES})?$`));
    return a ? { name: a[3], qty: Number(a[1]), unit: unitOf(a[2]) } : b ? { name: b[1], qty: Number(b[2]), unit: unitOf(b[3]) } : { name: t, qty: null, unit: '' };
  }).filter(i => /[a-z]/.test(i.name)).slice(0, 20);
  return { name: title(name.replace(/\b(?:di)?kotas?\b/g, 'kota')), price: price && Number(price[1]) > 0 ? D.r2(Number(price[1])) : null, batch, batchSize: makes ? Number(makes[1] || makes[2]) : null, items };
}

/* ---------- building the draft ---------- */
// The owner's own product that shares the most words, for example "Cheese kota" for "Russian & cheese kota".
function similar(state, name) {
  const words = new Set(singular(name)), base = singular(name).pop();
  const best = state.products.filter(p => !p.archived && p.batchIngredients.length).map(p => { const s = singular(p.name), hits = s.filter(w => words.has(w)).length; return { p, s, hits, score: hits * 2 - s.length * 0.5, base: s.includes(base) }; })
    .filter(e => e.base && e.hits).sort((a, b) => b.score - a.score)[0];
  return best || null;
}
function ownRecipe(state, e, name) {
  const words = new Set(singular(name)), extra = e.s.filter(w => !words.has(w));
  // A filling that only the other product has in its name ("cheese") is left out.
  return e.p.batchIngredients.map(r => ({ r, ing: D.findStock(state, r.stockId) })).filter(x => x.ing && !singular(x.ing.name).some(w => extra.includes(w)))
    .map(({ r, ing }) => ({ stockId: ing.id, name: ing.name, qty: r.qty, unit: r.unit || ing.unit, guess: r.qty != null }));
}
// ai: {name, prep, batchSize, ingredients: [{name, qty, unit}]} from the model, already checked to be plain values. Optional.
function draft(text, state, ai = null) {
  const d = read(text), name = d.name || (ai && title(ai.name)) || '', words = singular(name);
  const food = FOODS.find(f => f.words.some(w => words.includes(w)));
  const like = similar(state, name), before = like ? ownRecipe(state, like, name) : [];
  // An amount the owner did not give stays open. It is only filled in from the owner's own similar product, as an estimate.
  const said = d.items.map(i => {
    if (!i.qty && food && food.quarter && keyOf(i.name) === 'bread') return ingredient(state, [i.name], [[D.LOAF_PER_KOTA, 'loaves']], true);
    const r = ingredient(state, [i.name], i.qty ? [[i.qty, i.unit]] : [], !!i.qty), known = r.qty == null && before.find(b => same(b, r) && b.qty != null);
    return known ? { ...known } : r;
  });
  const full = d.items.length >= 3; // the owner listed what goes in, so nothing is added to it
  const own = full ? null : like;
  // Fillings in the name, such as "russian" and "cheese" in "Russian and cheese kota".
  const fillings = full ? [] : words.filter(w => !(food && food.words.includes(w))).map(w => ALIAS[w] || w).filter(w => ITEMS[w]).map(w => ingredient(state, [ITEMS[w][0][0]], food && food.quarter && !COUNTED.includes(w) ? OPEN : null, false));
  let source = 'said', rows = said;
  if (own) { source = 'similar'; rows = join(said, before, fillings); }
  else if (!full && ai && ai.ingredients.length) { source = 'ai'; rows = join(said, ai.ingredients.map(i => ingredient(state, [i.name], i.qty ? [[i.qty, unitOf(i.unit)]] : null, false))); }
  else if (!full && (food || fillings.length)) { source = 'typical'; rows = join(said, food ? Object.entries(food.items).map(([k, a]) => ingredient(state, ITEMS[k][0], a || null, !!food.quarter && k === 'bread')) : [], fillings); }
  else if (!said.length) source = 'none';
  const usual = own ? (own.p.prep === 'batch' ? own.p.batchSize : null) : source === 'ai' ? (ai.prep === 'batch' ? ai.batchSize : null) : food ? food.batch || null : null;
  const batch = d.batch || !!usual;
  // "Makes 25" with a recipe for 20: the guessed amounts grow with it.
  if (usual && d.batchSize && d.batchSize !== usual) rows = rows.map(r => (r.guess && r.qty != null && !said.includes(r) ? { ...r, qty: r.unit === 'pieces' ? Math.max(1, Math.round(r.qty * d.batchSize / usual)) : D.r2(r.qty * d.batchSize / usual) } : r));
  return {
    name, price: d.price, prep: batch ? 'batch' : 'made', batchSize: batch ? d.batchSize || usual || null : 1, packagingCost: own ? D.num(own.p.packagingCost) : 0, extraCost: own ? D.num(own.p.extraCost) : 0,
    rows: rows.slice(0, 20), source, complete: full, basedOn: own ? own.p.name : null
  };
}
// What the owner must know about the draft, in one language.
function explain(d, lang, { batchFirst = false } = {}) {
  const t = (en, v) => I.t(lang, en, v), fresh = d.rows.filter(r => !r.stockId).map(r => r.name), guessed = d.rows.some(r => r.guess && r.qty != null);
  if (!d.name && !d.rows.length) return t('Tell me the name, the price and what goes in, for example “Russian kota R35 with cheese and chips”. Or fill in the form yourself.');
  return [
    batchFirst ? t('{name} is not in your products yet, so I prepared the product first. Record the batch after you have saved it.', { name: d.name }) : t('I prepared {name}. Check every amount, change what is wrong, and save. Nothing is saved yet.', { name: d.name || { t: 'the product' } }),
    d.source === 'similar' ? t('The recipe starts from your {name}.', { name: d.basedOn }) : d.source === 'none' ? t('I do not know this recipe, so add the ingredients and the amounts you use.') : !guessed ? '' : d.source === 'ai' ? t('The AI estimated the amounts you did not give. Measure once and correct them.') : t('Amounts you did not give are typical for this food, not measured by you. Measure once and correct them.'),
    d.rows.some(r => r.qty == null) ? t('I do not know how much you use of: {list}. Fill it in if you know, or leave it for later.', { list: d.rows.filter(r => r.qty == null).map(r => r.name).join(', ') }) : '',
    d.price == null ? t('Fill in your selling price.') : '',
    d.prep === 'batch' && !d.batchSize ? t('Fill in how many items one batch makes.') : '',
    fresh.length ? t('New ingredients that are added when you save: {list}.', { list: fresh.join(', ') }) : ''
  ].filter(Boolean).join(' ');
}
return { draft, explain, read, NEW_UNITS, TYPICAL: Object.keys(ITEMS) };
});
