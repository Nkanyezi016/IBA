'use strict';
/* The demo business: Kido & Sponza, a skhambane (kota) shop.
 *
 * What is real: the products, their names and their selling prices. They come from the shop's printed menu.
 * What is made up: everything else. Sales, customers, purchases, ingredient prices, expenses and stock are samples, so the
 * app has something to show. They are not records of the real business, and they are only loaded into a business that is
 * marked as a demo. Nobody measured how much polony, cheese, achaar, lengola, special or potato goes in, so those amounts
 * are left open, and IBA does not claim a profit per kota. */
const D = require('../shared/domain');
const { today, addDays, weekdayOf, HttpError } = D;

const BUSINESS = { name: 'Kido & Sponza', type: 'Township food / Skhambane business' };
const HISTORY_DAYS = 42; // six weeks: enough for the sales forecast to be tested against its own past
const SAMPLE = 'Made-up sample';

/* ---------- the menu ---------- */
// Lengola and Special are the shop's own names. They are kept as they are.
const POTATOES = 'Potatoes (for chips)';
// [name on the menu, price, what goes in besides a quarter loaf and chips, note]
const MENU = [
  ['Achaar + Lengola + Polony', 16, ['Achaar', 'Lengola', 'Polony']],
  ['Achaar + Lengola + Polony + Cheese', 23, ['Achaar', 'Lengola', 'Polony', 'Cheese']],
  ['Achaar + Lengola + Polony + Cheese + Special', 25, ['Achaar', 'Lengola', 'Polony', 'Cheese', 'Special']],
  ['Achaar + Lengola + Vienna', 27, ['Achaar', 'Lengola', 'Vienna']],
  ['Achaar + Lengola + Cheese + Egg + Special', 28, ['Achaar', 'Lengola', 'Cheese', 'Egg', 'Special']],
  ['Achaar + Lengola + Vienna + Cheese', 28, ['Achaar', 'Lengola', 'Vienna', 'Cheese']],
  ['Achaar + Lengola + Vienna + Cheese + Special', 30, ['Achaar', 'Lengola', 'Vienna', 'Cheese', 'Special'], 'Please confirm this price. The menu has a handwritten change to R30.'],
  ['Achaar + Lengola + Cheese + Burger + Egg', 35, ['Achaar', 'Lengola', 'Cheese', 'Burger', 'Egg']],
  ['Achaar + Lengola + Russian + Cheese', 40, ['Achaar', 'Lengola', 'Russian', 'Cheese']],
  ['Achaar + Lengola + Burger + Cheese + Russian', 45, ['Achaar', 'Lengola', 'Burger', 'Cheese', 'Russian']],
  ['Achaar + Lengola + Polony + Special Cheese + Egg + Vienna + Russian + Burger', 50, ['Achaar', 'Lengola', 'Polony', 'Special', 'Cheese', 'Egg', 'Vienna', 'Russian', 'Burger'], 'Please confirm the recipe. The menu says “Special Cheese”, so both Special and Cheese are listed.']
];
const EXTRAS = [['Special', 3], ['Polony', 2], ['Cheese', 5], ['Russian', 20], ['Vienna', 15], ['Egg', 5], ['Lengola', 1], ['Burger', 15]];
// Counted one by one. "One per kota" is an estimate until the shop confirms it. The rest is followed by level (full, half, low).
const COUNTED = { Egg: 'pieces', Vienna: 'pieces', Russian: 'pieces', Burger: 'pieces' };

// Adds what is missing from the menu. Nothing that exists is changed, so running it again adds nothing.
function addDemoMenu(state) {
  const added = { ingredients: 0, products: 0 };
  const find = name => state.stock.find(s => !s.archived && s.name.toLowerCase() === name.toLowerCase());
  for (const name of ['Bread', POTATOES, 'Achaar', 'Lengola', 'Special', 'Polony', 'Cheese', ...Object.keys(COUNTED)]) {
    if (find(name)) continue;
    const unit = name === 'Bread' ? 'loaves' : COUNTED[name];
    D.createIngredient(state, unit ? { name, tracking: 'exact', unit, minQty: name === 'Bread' ? 2 : 6 } : { name, tracking: 'approx', unit: 'portion', level: 'unknown' });
    added.ingredients++;
  }
  const row = name => (COUNTED[name] ? { stockId: find(name).id, qty: 1, unit: 'pieces', est: true } : { stockId: find(name).id, qty: null });
  const add = (name, price, batchIngredients, note = '') => {
    if (state.products.some(p => p.name.toLowerCase() === name.toLowerCase())) return;
    D.createProduct(state, { name, price, prep: 'made', batchIngredients, note });
    added.products++;
  };
  for (const [name, price, fillings, note] of MENU) add(name, price, [{ stockId: find('Bread').id, qty: D.LOAF_PER_KOTA, unit: 'loaves' }, row(POTATOES), ...fillings.map(row)], note);
  for (const [name, price] of EXTRAS) add(`Extra ${name}`, price, [row(name)]);
  return added;
}

/* ---------- made-up trading ---------- */
// The same numbers every time, so the demo always looks the same for the same day.
function dice(n) { let a = n; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const POPULAR = [0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 3, 4, 5, 5, 6, 6, 7, 8, 8, 9, 10]; // places in MENU: cheaper kotas sell more often
// [ingredient, how many, sample price]: bought when fewer than `below` are left
const RESTOCK = [['Egg', 30, 75, 8], ['Vienna', 24, 96, 6], ['Russian', 12, 108, 5], ['Burger', 12, 84, 5]];
// Twice a week. Sample amounts for what is followed by level.
const SHOPPING = { 0: [[POTATOES, 85], ['Polony', 60], ['Cheese', 75]], 3: [[POTATOES, 85], ['Achaar', 55], ['Lengola', 40], ['Special', 35]] };

function seed() {
  const state = D.emptyState(), now = today(), roll = dice(1604);
  addDemoMenu(state);
  const stock = name => state.stock.find(s => s.name === name), product = name => state.products.find(p => p.name === name);
  const buy = (date, lines, method = 'Cash') => D.purchase(state, { date, method, supplier: 'Sample supplier', notes: SAMPLE, lines: lines.map(([name, qty, total]) => ({ stockId: stock(name).id, qty, total })) });
  const sell = (date, name, qty, method, customer) => D.recordSale(state, { productId: product(name).id, qty, method, customer, date });
  const spend = (date, name, amount) => D.addEntry(state, { type: 'expense', name, amount, method: 'Cash', date });

  for (let i = HISTORY_DAYS - 1; i >= 0; i--) {
    const date = addDays(now, -i), wd = weekdayOf(date), first = i === HISTORY_DAYS - 1;
    if (i === 17) { state.days[date] = 'closed'; continue; } // one day the sample shop stayed closed
    // Shopping comes before selling, so there is always enough for what is sold.
    if (first) buy(date, [...SHOPPING[0], ...SHOPPING[3]].filter(([n], k, all) => all.findIndex(x => x[0] === n) === k).map(([n, total]) => [n, '', total]));
    else if (SHOPPING[wd] && i > 1) buy(date, SHOPPING[wd].map(([n, total]) => [n, '', total]), wd === 3 ? 'Card' : 'Cash');
    for (const [name, qty, total, below] of RESTOCK) if (stock(name).onHand < below) buy(date, [[name, qty, total]]);
    if (stock('Bread').onHand < 5) buy(date, [['Bread', 6, i > 12 ? 102 : 108]]); // R17 a loaf, later R18

    const sales = (wd === 4 ? 9 : wd === 5 ? 8 : wd === 6 ? 4 : 5) + Math.floor(roll() * 2);
    for (let n = 0; n < sales; n++) {
      const r = roll(), method = r < 0.68 ? 'Cash' : r < 0.9 ? 'Card' : 'EFT';
      sell(date, MENU[POPULAR[Math.floor(roll() * POPULAR.length)]][0], roll() < 0.3 ? 2 : 1, method);
    }
    if (roll() < 0.6) sell(date, `Extra ${EXTRAS[Math.floor(roll() * EXTRAS.length)][0]}`, 1, 'Cash');
    if (wd === 0 || wd === 3) spend(date, 'Transport', 40);
    if (wd === 2) spend(date, 'Packaging', 35);
    if (i === 33 || i === 19 || i === 4) spend(date, 'Gas', i === 4 ? 180 : 160);
    if (i === 0) spend(date, 'Airtime', 20);

    if (i === 9) sell(date, MENU[1][0], 2, 'Credit', 'Thabo (sample)');
    if (i === 6) sell(date, MENU[8][0], 2, 'Credit', 'Lerato (sample)');
    if (i === 3) D.addEntry(state, { type: 'repayment', customer: 'Thabo (sample)', amount: 30, method: 'Cash', date });
    if (i === 1) D.addEntry(state, { type: 'repayment', customer: 'Lerato (sample)', amount: 50, method: 'EFT', date });
    if (i === 0) sell(date, MENU[2][0], 1, 'Credit', 'Sipho (sample)');
  }
  // What a look at the shelf would show today.
  const levels = { [POTATOES]: 'low', Achaar: 'half', Lengola: 'mostly', Special: 'half', Polony: 'mostly', Cheese: 'low' };
  D.stockCheck(state, { date: now, lines: Object.entries(levels).map(([name, level]) => ({ ingredientId: stock(name).id, level, note: DEMO_NOTE })) });
  return state;
}
const DEMO_NOTE = 'Demo stock check';
// Records created by any version of the demo carry this note, so an old demo file is recognised when it is imported.
const looksLikeDemo = state => state.movements.some(m => m.note === DEMO_NOTE) || state.checks.some(c => c.lines.some(l => l.note === DEMO_NOTE));

/* ---------- the demo account ---------- */
// For a presentation. It is created on the server only, never mixed with real businesses, and never sent to the browser.
const ACCOUNT = { email: 'testaccount@email.com', password: 'passw@rd' };
const accountOf = (env = process.env) => ({ email: (env.IBA_DEMO_EMAIL || ACCOUNT.email).trim().toLowerCase(), password: env.IBA_DEMO_PASSWORD || ACCOUNT.password });
const KEY = 'demo-seed-';
/* Makes sure the account exists with its sample records. Safe to run as often as you like:
 *   new       the account is created and filled
 *   kept      it is there, and somebody changed the records, or they are from today: nothing happens
 *   refreshed nobody changed anything and the samples are from an earlier day, so "today" would be empty
 *   reset     asked for: the samples are put back */
async function ensureDemoAccount(store, auth, { reset = false, env = process.env } = {}) {
  const real = store.sql('SELECT COUNT(*) AS n FROM businesses WHERE is_demo = 0').get().n;
  if (real) throw new HttpError(409, `This data folder holds ${real} real business(es), so the demo account is not created here. Give the demo its own data folder: "npm run demo" does that by itself, and on a server you set IBA_DATA to an empty folder.`);
  const { email, password } = accountOf(env);
  let user = store.sql('SELECT id FROM users WHERE username = ?').get(email), done = 'kept';
  if (!user) {
    user = { id: await auth.addUser(email, password) };
    done = 'new';
  } else if (!await auth.login({ username: email, password }).then(() => true, () => false)) await auth.setHash(user.id, password); // the settings decide the password, so the sign-in always works
  const business = store.businessOf(user.id) || store.createBusiness({ ...BUSINESS, ownerId: user.id, demo: true });
  const last = store.sql(`SELECT key, result_json FROM idempotency_keys WHERE business_id = ? AND key LIKE '${KEY}%' ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(business.id);
  const untouched = last && JSON.parse(last.result_json).rev === business.rev, old = last && last.key.slice(KEY.length, KEY.length + 10) !== today();
  if (!last) done = 'new'; else if (reset) done = 'reset'; else if (untouched && old) done = 'refreshed'; else return { done: 'kept', email, business: business.name };
  store.change(business.id, `${KEY}${today()}-${business.rev}`, 'demo seed', draft => { const { requests, ...fresh } = seed(); Object.assign(draft, fresh); return { rev: business.rev + 1 }; });
  return { done, email, business: business.name };
}

module.exports = { seed, addDemoMenu, looksLikeDemo, ensureDemoAccount, accountOf, BUSINESS, MENU, EXTRAS, HISTORY_DAYS };
