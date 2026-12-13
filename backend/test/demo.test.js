'use strict';
/* The demo business Kido & Sponza, its account, and the rules it depends on: a kota is a quarter loaf, and what nobody measured stays unknown. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const L = require('../lib');
const { Store, MIGRATIONS } = require('../db');
const { Auth } = require('../auth');

const named = (list, name) => list.find(x => x.name === name);
const seed = L.seed(), clean = s => { const { requests, ...rest } = s; return rest; };

test('the menu has the prices, the quarter loaf and the chips the shop gave', () => {
  const want = { 'Achaar + Lengola + Polony': 16, 'Achaar + Lengola + Polony + Cheese': 23, 'Achaar + Lengola + Polony + Cheese + Special': 25, 'Achaar + Lengola + Vienna': 27, 'Achaar + Lengola + Cheese + Egg + Special': 28, 'Achaar + Lengola + Vienna + Cheese': 28, 'Achaar + Lengola + Vienna + Cheese + Special': 30, 'Achaar + Lengola + Cheese + Burger + Egg': 35, 'Achaar + Lengola + Russian + Cheese': 40, 'Achaar + Lengola + Burger + Cheese + Russian': 45, 'Achaar + Lengola + Polony + Special Cheese + Egg + Vienna + Russian + Burger': 50 };
  const extras = { Special: 3, Polony: 2, Cheese: 5, Russian: 20, Vienna: 15, Egg: 5, Lengola: 1, Burger: 15 };
  const kotas = seed.products.filter(p => !p.name.startsWith('Extra '));
  assert.deepEqual(Object.fromEntries(kotas.map(p => [p.name, p.price])), want);
  assert.deepEqual(Object.fromEntries(seed.products.filter(p => p.name.startsWith('Extra ')).map(p => [p.name.slice(6), p.price])), extras);
  const bread = named(seed.stock, 'Bread').id, chips = named(seed.stock, 'Potatoes (for chips)').id;
  for (const p of kotas) {
    assert.deepEqual(p.batchIngredients.find(r => r.stockId === bread), { stockId: bread, qty: 0.25, unit: 'loaves' }, p.name);
    assert.equal(p.batchIngredients.find(r => r.stockId === chips).qty, null, 'nobody measured the chips');
    for (const r of p.batchIngredients) if (r.stockId !== bread && r.qty != null) assert.equal(r.est, true, 'one piece is an estimate until the shop confirms it');
    assert.equal(L.costing(seed, p).total, null, 'so no exact cost is claimed');
  }
  assert.match(named(kotas, 'Achaar + Lengola + Vienna + Cheese + Special').note, /confirm this price/);
});
test('4 kotas use 1 loaf, 8 use 2, and deleting the sale puts the bread back', () => {
  const s = L.clone(seed), bread = named(s.stock, 'Bread'), p = s.products[0];
  bread.onHand = 10;
  L.recordSale(s, { productId: p.id, qty: 4, method: 'Cash' }); assert.equal(bread.onHand, 9);
  const { id } = L.recordSale(s, { productId: p.id, qty: 8, method: 'Cash' }); assert.equal(bread.onHand, 7);
  L.applyChange(s, 'DELETE', `/api/transactions/${id}`, { requestId: 'del' }); assert.equal(bread.onHand, 9);
});
test('the sample records add up, cover several weeks and are recognised as a demo', () => {
  const s = L.clone(seed), now = L.today(); L.normalize(s);
  const all = L.records(s), day = L.records(s, now, now);
  assert.ok(new Set(s.tx.map(x => x.date)).size >= 35);
  for (const m of ['Cash', 'Card', 'EFT']) assert.ok(all.moneyIn.some(x => x.method === m && x.amount > 0), m);
  assert.equal(all.outstandingTotal, L.r2(all.creditSales - all.repaymentsReceived)); assert.ok(all.outstandingTotal > 0);
  assert.ok(day.sales > 0 && day.expenses > 0);
  assert.ok(L.shopping(s, L.addDays(now, 1)).lines.length > 0, 'the shopping list has something on it');
  for (const x of s.stock) if (x.tracking !== 'approx') assert.ok(x.onHand >= 0, x.name);
  // Every kota took a quarter loaf: what was bought less what is left is what was sold.
  const bread = named(s.stock, 'Bread'), sold = s.tx.filter(t => t.productId && !t.name.startsWith('Extra ')).reduce((n, t) => n + t.qty, 0);
  const bought = s.purchases.flatMap(p => p.lines).filter(l => l.stockId === bread.id).reduce((n, l) => n + l.qty, 0);
  assert.equal(L.r4(bought - bread.onHand), sold * 0.25);
  assert.ok(L.looksLikeDemo(s)); assert.ok(s.purchases.every(p => /sample/i.test(p.notes)));
  for (const t of s.tx) if (t.customer) assert.match(t.customer, /\(sample\)/);
});
test('loading the menu again adds nothing, and gives the same records every time', () => {
  const s = L.clone(seed);
  assert.deepEqual(L.addDemoMenu(s), { ingredients: 0, products: 0 });
  assert.deepEqual(L.records(L.seed()), L.records(seed));
});
test('the demo account: hashed, repeatable, refreshed only when nobody changed it', async t => {
  const store = new Store(':memory:'), auth = new Auth(store); t.after(() => store.close());
  assert.equal((await L.ensureDemoAccount(store, auth, { env: {} })).done, 'new');
  const { email, password } = L.accountOf({}), count = k => store.sql(`SELECT COUNT(*) AS n FROM ${k}`).get().n;
  const saved = store.sql('SELECT password FROM users WHERE username = ?').get(email).password;
  assert.ok(!saved.includes(password));
  const { business, userId } = await auth.login({ username: 'TestAccount@email.com', password });
  assert.deepEqual([business.name, business.type, business.demo], ['Kido & Sponza', 'Township food / Skhambane business', true]);
  await assert.rejects(auth.login({ username: email, password: 'something-else' }), e => e.status === 401);
  const before = L.records(store.state(business.id)), rows = [count('users'), count('businesses'), count('transactions'), count('products')];
  assert.equal((await L.ensureDemoAccount(store, auth, { env: {} })).done, 'kept');
  assert.deepEqual([count('users'), count('businesses'), count('transactions'), count('products')], rows);
  // Yesterday's untouched samples move to today.
  const old = L.addDays(L.today(), -1), key = () => store.sql("UPDATE idempotency_keys SET key = replace(key, ?, ?) WHERE key LIKE 'demo-seed-%'").run(L.today(), old);
  key(); assert.equal((await L.ensureDemoAccount(store, auth, { env: {} })).done, 'refreshed');
  assert.deepEqual(L.records(store.state(business.id)), before);
  // What somebody recorded is kept, until a reset is asked for.
  store.change(business.id, 'mine', 'x', d => L.applyChange(d, 'POST', '/api/transactions', { requestId: 'mine', type: 'expense', name: 'Mine', amount: 5, method: 'Cash', date: L.today() }));
  key(); assert.equal((await L.ensureDemoAccount(store, auth, { env: {} })).done, 'kept');
  assert.ok(store.state(business.id).tx.some(x => x.name === 'Mine'));
  assert.equal((await L.ensureDemoAccount(store, auth, { env: {}, reset: true })).done, 'reset');
  assert.deepEqual(L.records(store.state(business.id)), before);
  assert.equal(store.businessOf(userId).id, business.id);
});
test('the demo account is never created next to a real business', async t => {
  const store = new Store(':memory:'), auth = new Auth(store); t.after(() => store.close());
  store.createBusiness({ name: 'A real shop' });
  await assert.rejects(L.ensureDemoAccount(store, auth, { env: {} }), e => e.status === 409);
  assert.equal(store.sql('SELECT COUNT(*) AS n FROM users').get().n, 0);
});
test('the password is not in anything the browser can load', () => {
  for (const dir of ['frontend', 'shared']) for (const f of fs.readdirSync(path.join(__dirname, '../..', dir), { recursive: true })) {
    const file = path.join(__dirname, '../..', dir, f);
    if (/\.(js|html|css|webmanifest)$/.test(f)) assert.ok(!fs.readFileSync(file, 'utf8').includes('passw@rd'), f);
  }
});

/* ---------- unknown amounts ---------- */
const shop = () => { const s = L.emptyState(); return { s, go: (method, url, body) => L.applyChange(s, method, url, { requestId: L.randomId(), ...body }) }; };
test('a product can be saved with amounts, guesses and unknowns, sold at once, and completed later', () => {
  const { s, go } = shop();
  const p = go('POST', '/api/products', { name: 'Standard kota', price: 25, batchIngredients: [{ name: 'Bread', qty: 0.25, unit: 'whole' }, { name: 'Egg', qty: 1, unit: 'pieces', est: true }, { name: 'Polony', qty: '' }, { name: 'Cooking oil', unit: 'little' }] });
  assert.deepEqual(p.batchIngredients.map(r => [r.qty, r.unit, !!r.est]), [[0.25, 'loaves', false], [1, 'pieces', true], [null, 'pieces', false], [1, 'little', false]]);
  assert.deepEqual(L.costing(s, p).noAmount, ['Polony', 'Cooking oil']);
  const sale = go('POST', '/api/sales', { productId: p.id, qty: 2, method: 'Cash' });
  assert.deepEqual([sale.amount, sale.cost], [50, null]); // never counted, so nothing blocks the sale and no cost is claimed
  assert.equal(L.totals(s.tx).estimatedProfit, null);
  const ids = Object.fromEntries(s.stock.map(x => [x.name, x.id]));
  go('POST', '/api/purchases', { method: 'Cash', lines: [{ stockId: ids.Bread, qty: 4, total: 68 }, { stockId: ids.Egg, qty: 6, total: 15 }] });
  go('PUT', `/api/products/${p.id}`, { ...p, batchIngredients: [{ stockId: ids.Bread, qty: 0.25 }, { stockId: ids.Egg, qty: 1, est: true }] });
  const c = L.costing(s, named(s.products, 'Standard kota'));
  assert.deepEqual([c.total, c.profit, c.estimated], [6.75, 18.25, true]);
});
test('a product without a recipe can be sold', () => {
  const { go } = shop(), p = go('POST', '/api/products', { name: 'Cold drink', price: 12, batchIngredients: [] });
  assert.equal(go('POST', '/api/sales', { productId: p.id, qty: 1, method: 'Card' }).cost, null);
});
test('a sale that really happened can be saved when the count is too low, and stock never goes below zero', () => {
  const { s, go } = shop();
  const bread = go('POST', '/api/ingredients', { name: 'Bread', unit: 'loaves', tracking: 'exact', onHand: 1, totalCost: 16 });
  const p = go('POST', '/api/products', { name: 'Kota', price: 20, batchIngredients: [{ stockId: bread.id, qty: 0.25, unit: 'loaves' }] });
  assert.throws(() => go('POST', '/api/sales', { productId: p.id, qty: 8, method: 'Cash' }), e => e.status === 409 && e.extra.short === true);
  const sale = go('POST', '/api/sales', { productId: p.id, qty: 8, method: 'Cash', allowShort: true });
  assert.deepEqual([sale.amount, sale.cost, named(s.stock, 'Bread').onHand], [160, 32, 0]);
  L.applyChange(s, 'DELETE', `/api/transactions/${sale.id}`, { requestId: 'del' }); assert.equal(named(s.stock, 'Bread').onHand, 1, 'only what was taken comes back');
  L.normalize(L.clone(s));
});
test('a purchase can name something new, and undoing it makes the stock uncounted again', () => {
  const { s, go } = shop(), buy = go('POST', '/api/purchases', { method: 'Cash', lines: [{ name: 'Potatoes', unit: 'kg', qty: 5, total: 60 }] });
  assert.deepEqual([s.stock[0].name, s.stock[0].onHand, buy.total], ['Potatoes', 5, 60]);
  const u = go('POST', '/api/ingredients', { name: 'Cheese', unit: 'pieces', tracking: 'exact' }); assert.equal(L.stockStatus(u), 'unknown');
  const b = go('POST', '/api/purchases', { method: 'Cash', lines: [{ stockId: u.id, qty: 10, total: 50 }] }); assert.equal(L.stockStatus(named(s.stock, 'Cheese')), 'ok');
  go('DELETE', `/api/purchases/${b.id}`); assert.equal(L.stockStatus(named(s.stock, 'Cheese')), 'unknown');
});
test('a database from the earlier version keeps its records when it is upgraded, and a copy is made first', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iba-up-')), file = path.join(dir, 'iba.db'); let store;
  t.after(() => { if (store) store.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  // The old layout, filled the way the old version did.
  const s = L.emptyState(), bread = L.createIngredient(s, { name: 'Bread', unit: 'loaves', tracking: 'exact', onHand: 4, totalCost: 60 }), p = L.createProduct(s, { name: 'Kota', price: 30, batchIngredients: [{ stockId: bread.id, qty: 0.25, unit: 'loaves' }] });
  const db = new DatabaseSync(file); db.exec(MIGRATIONS[0]); db.exec('PRAGMA user_version = 1');
  db.prepare('INSERT INTO businesses (id, owner_id, name, is_demo, created_at) VALUES (?, NULL, ?, 0, 1)').run('b1', 'Old shop');
  const put = (table, o) => { const known = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name)), k = Object.keys(o).filter(x => known.has(x)); db.prepare(`INSERT INTO ${table} (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...k.map(x => o[x])); };
  put('ingredients', { business_id: 'b1', id: bread.id, pos: 0, name: 'Bread', category: '', unit: 'loaves', tracking: 'exact', on_hand: 4, avg_cost_e4: 150000, last_price_e4: 150000, archived: 0, legacy_cost: 0 });
  put('products', { business_id: 'b1', id: p.id, pos: 0, name: 'Kota', price_cents: 3000, prep: 'made', batch_size: 1, finished: 0, packaging_cents: 0, extra_cents: 0, archived: 0 });
  put('recipe_items', { business_id: 'b1', product_id: p.id, pos: 0, ingredient_id: bread.id, qty: 0.25, unit: 'loaves' });
  db.close();
  let copy = null; store = new Store(file, { onMigrate: f => { copy = f; } });
  assert.ok(copy && fs.existsSync(copy));
  const now = store.state('b1');
  assert.deepEqual([now.stock[0].onHand, now.products[0].price, now.products[0].batchIngredients[0].qty, L.costing(now, now.products[0]).total], [4, 30, 0.25, 3.75]);
  store.change('b1', 'k', 'x', d => L.applyChange(d, 'PUT', `/api/products/${p.id}`, { requestId: 'k', ...now.products[0], note: 'hello', batchIngredients: [{ stockId: bread.id, qty: null }] }));
  store.cache.clear();
  assert.deepEqual([store.state('b1').products[0].batchIngredients[0].qty, store.state('b1').products[0].note], [null, 'hello']);
});

/* ---------- finding the right product, and whole shopping amounts ---------- */
test('a kota is found by its fillings or its price, and a best seller is not called the most profitable', () => {
  const s = L.seed(), say = message => require('../../shared/assistant').localReply({ message, lang: 'auto', fallback: 'en' }, s);
  const price = text => { const i = say(text).items[0]; return (s.products.find(p => p.id === i.productId) || {}).price; };
  assert.equal(price('sold 2 russian kotas for R80 cash'), 40);
  assert.equal(price('sold 1 kota for R50 cash'), 50);
  assert.match(say('Which product sells the most?').text, /sells the most: \d+ sold/);
  assert.match(say('Which product makes the most profit?').text, /food cost is not known yet/);
});
test('the shopping list asks for whole loaves', () => {
  const { s, go } = shop(), bread = go('POST', '/api/ingredients', { name: 'Bread', unit: 'loaves', tracking: 'exact', onHand: 0.5 });
  const p = go('POST', '/api/products', { name: 'Kota', price: 20, batchIngredients: [{ stockId: bread.id, qty: 0.25, unit: 'loaves' }] });
  assert.equal(L.shopping(s, L.addDays(L.today(), 1), '', { [p.id]: 5 }).lines[0].buyQty, 1);
  assert.deepEqual([L.unitWord('loaves', 1), L.unitWord('loaves', 2), L.unitWord('packet', 3), L.unitWord('kg', 1)], ['loaf', 'loaves', 'packets', 'kg']);
});
test('“one potato” is one potato, not a portion', () => {
  const s = L.seed(), d = require('../../shared/recipes').draft('I sell standard kotas for R25. I use a quarter loaf of bread, one potato and polony.', s);
  const r = d.rows.find(x => /potato/i.test(x.name || (L.findStock(s, x.stockId) || {}).name)); assert.deepEqual([r.qty, r.unit], [1, 'pieces']);
});

/* ---------- a deployed server ---------- */
test('a deployed server with IBA_DEMO_ACCOUNT=1 keeps the test account and its records through a restart', { timeout: 60000 }, async t => {
  const { spawn } = require('node:child_process'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iba-live-')); let child;
  const up = env => new Promise((ok, no) => {
    let out = ''; child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, NODE_ENV: 'production', PORT: '0', IBA_DATA: dir, IBA_DEMO: '', IBA_SIGNUP: '', IBA_DEMO_EMAIL: '', IBA_DEMO_PASSWORD: '', ANTHROPIC_API_KEY: '', ...env } });
    const read = d => { out += d; const m = /running at (\S+)/.exec(out); if (m && /Demo: (on|off)/.test(out)) ok({ base: m[1], out }); };
    child.stdout.on('data', read); child.stderr.on('data', read); child.on('exit', () => no(new Error(out)));
  });
  const down = () => new Promise(ok => { child.removeAllListeners('exit'); child.on('exit', ok); child.kill(); });
  t.after(async () => { if (child && child.exitCode === null && !child.killed) await down(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  const call = (base, url, body, cookie) => fetch(base + url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body && JSON.stringify(body) });
  const login = async (base, password = L.accountOf({}).password) => { const r = await call(base, '/api/auth/login', { username: 'testaccount@email.com', password }); return { status: r.status, cookie: (r.headers.get('set-cookie') || '').split(';')[0] }; };
  // Without the setting there is no such account.
  let s = await up({ IBA_DEMO_ACCOUNT: '' }); assert.equal((await login(s.base)).status, 401); await down();
  s = await up({ IBA_DEMO_ACCOUNT: '1' });
  let me = await login(s.base); assert.equal(me.status, 200);
  const first = await (await call(s.base, '/api/state', null, me.cookie)).json(); assert.ok(first.products.length === 19 && first.tx.length > 300);
  assert.equal((await call(s.base, '/api/auth/register', { business: 'X', username: 'someone', password: 'a-long-password' })).status, 403, 'new accounts are off next to a public password');
  assert.equal((await call(s.base, '/api/transactions', { requestId: 'mine', type: 'expense', name: 'Mine', amount: 5, method: 'Cash', date: L.today() }, me.cookie)).status, 200);
  await down();
  s = await up({ IBA_DEMO_ACCOUNT: '1' });
  assert.ok((await (await call(s.base, '/api/state', null, me.cookie)).json()).tx.some(x => x.name === 'Mine'), 'the records and the sign-in are still there');
  assert.equal((await login(s.base)).status, 200); await down();
  // Another password in the settings is used at the next start.
  s = await up({ IBA_DEMO_ACCOUNT: '1', IBA_DEMO_PASSWORD: 'another-password' });
  assert.deepEqual([(await login(s.base)).status, (await login(s.base, 'another-password')).status], [401, 200]); await down();
});
test('a server with a real business still starts, but gets no test account', { timeout: 30000 }, async t => {
  const { spawnSync } = require('node:child_process'), { readConfig } = require('../config');
  assert.deepEqual([readConfig({ NODE_ENV: 'production' }), readConfig({ NODE_ENV: 'production', IBA_DEMO_ACCOUNT: '1' }), readConfig({ IBA_DEMO_ACCOUNT: '1', IBA_SIGNUP: '1' })].map(c => [c.demoAccount, c.demo, c.signup]), [[false, false, true], [true, true, false], [true, true, true]]);
  assert.equal(readConfig({ IBA_DEMO_ACCOUNT: '1', IBA_DEMO: '0' }).problems.length, 1);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iba-real-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const store = new Store(path.join(dir, 'iba.db')); store.createBusiness({ name: 'A real shop' }); store.close();
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'server.js')], { timeout: 5000, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'production', PORT: '0', IBA_DATA: dir, IBA_DEMO: '', IBA_SIGNUP: '', IBA_DEMO_ACCOUNT: '1', ANTHROPIC_API_KEY: '' } });
  assert.match(r.stdout, /running at/); assert.match(r.stderr, /1 real business\(es\), so the demo account is not created/);
});
