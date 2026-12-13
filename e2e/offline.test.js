'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { launch, startServer, watch, overflow } = require('./helpers');

let server, browser;
before(async () => { server = await startServer(); browser = await launch(); });
after(async () => { if (browser) await browser.close(); if (server) await server.stop(); });

const open = async context => { const page = await context.newPage(); page.setDefaultTimeout(10000); page.on('dialog', d => d.accept()); await page.goto(server.base); return page; };
const register = async (page, user) => {
  await page.waitForSelector('#authform');
  await page.click('[data-auth=register]');
  await page.fill('[name=business]', `Shop of ${user}`); await page.fill('[name=username]', user); await page.fill('[name=password]', 'a-long-password');
  await page.click('#authform .primary'); await page.waitForSelector('#nav a');
};
const login = async (page, user) => { await page.click('[data-auth=login]'); await page.fill('[name=username]', user); await page.fill('[name=password]', 'a-long-password'); await page.click('#authform .primary'); await page.waitForSelector('#nav a'); };
const expense = async (page, name, amount) => {
  await page.click('#nav a[href="#money"]'); await page.click('.bigbtn[data-spend]'); await page.fill('#txform [name=name]', name); await page.fill('#txform [name=amount]', String(amount));
  await page.click('#txform .primary'); await page.waitForSelector('#txform', { state: 'detached' });
};
const remote = page => page.evaluate(() => fetch('/api/state').then(r => r.json()));
const synced = page => page.waitForFunction(() => document.querySelector('#sync').hidden && Store.waiting.length === 0, null, { timeout: 25000 });
const ready = page => page.evaluate(() => navigator.serviceWorker.ready.then(() => true));

test('when the answer gets lost on the way, the entry is still saved once', { timeout: 60000 }, async () => {
  const context = await browser.newContext(), page = await open(context);
  await register(page, 'lost-answer');
  let lost = 0;
  await page.route('**/api/transactions', async route => { if (lost++) return route.continue(); await route.fetch(); return route.abort(); }); // the server saved it, but the phone never hears so
  await expense(page, 'Gas', 80);
  await synced(page);
  assert.ok(lost >= 2, 'it was sent again');
  const { tx } = await remote(page);
  assert.deepEqual(tx.map(x => [x.name, x.amount]), [['Gas', 80]]);
  assert.equal(await page.evaluate(() => state.tx.length), 1);
  await context.close();
});

test('an entry the server refuses is kept, explained, and can be tried again or deleted', { timeout: 60000 }, async () => {
  const context = await browser.newContext(), page = await open(context), second = await open(context);
  await register(page, 'refused');
  await page.evaluate(async () => {
    const s = await Store.act('POST', '/api/ingredients', { name: 'Bread', unit: 'loaves', tracking: 'exact', onHand: 2, totalCost: 30 }, newId());
    await Store.act('POST', '/api/products', { name: 'Kota', price: 30, prep: 'made', batchSize: 1, batchIngredients: [{ stockId: s.result.id, qty: 1, unit: 'loaves' }] }, newId());
  });
  await ready(page);
  await context.setOffline(true);
  await page.evaluate(async () => { const p = state.products[0].id; await Store.act('POST', '/api/sales', { productId: p, qty: 2, method: 'Cash', date: today() }, newId()); });
  await expense(page, 'Transport', 15);
  // Meanwhile somebody else used the bread: a stock check on the server brings it to 1.
  const jar = (await context.cookies()).map(c => `${c.name}=${c.value}`).join('; ');
  const call = (method, path, body) => fetch(server.base + path, { method, headers: { Cookie: jar, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }).then(r => r.json());
  const s = await call('GET', '/api/state');
  await call('POST', '/api/stock-checks', { requestId: 'other-phone', lines: [{ ingredientId: s.stock[0].id, observed: 1 }] });
  await context.setOffline(false);
  await page.waitForSelector('#sync.attention');
  await page.waitForFunction(() => Store.waiting.length === 1);
  assert.match(await page.locator('#sync').innerText(), /Needs attention[\s\S]*2 × Kota[\s\S]*Not enough stock/);
  assert.deepEqual((await remote(page)).tx.map(x => x.name), ['Transport'], 'the entry after it was still saved');
  await page.reload(); await page.waitForSelector('#sync.attention'); // it survives a reload
  await call('POST', '/api/stock-checks', { requestId: 'other-phone-2', lines: [{ ingredientId: s.stock[0].id, observed: 5 }] });
  await page.click('[data-syncretry]');
  await synced(page);
  const now = await remote(page);
  assert.deepEqual(now.tx.map(x => x.name).sort(), ['Kota', 'Transport']);
  assert.equal(now.stock[0].onHand, 3);
  await second.close(); await context.close();
});

test('two owners on one phone never see or send each other’s records', { timeout: 60000 }, async () => {
  const context = await browser.newContext(), page = await open(context);
  await register(page, 'first-owner');
  await ready(page);
  await page.evaluate(() => fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })); // the session ends elsewhere
  await expense(page, 'Secret expense', 99); // kept on the phone
  await page.waitForSelector('#authform');
  assert.match(await page.locator('#app').innerText(), /safe on this device/);
  await register(page, 'second-owner');
  assert.equal(await page.evaluate(() => Store.waiting.length + state.tx.length), 0);
  assert.equal((await remote(page)).tx.length, 0);
  await page.click('[data-signout]'); await page.waitForSelector('#authform');
  await login(page, 'first-owner');
  await synced(page);
  assert.deepEqual((await remote(page)).tx.map(x => x.name), ['Secret expense']);
  await context.close();
});

test('records survive closing the app, and a server restart', { timeout: 60000 }, async () => {
  const context = await browser.newContext(), page = await open(context);
  await register(page, 'restart');
  await ready(page);
  await server.down();
  await expense(page, 'Airtime', 12);
  await page.close();
  const again = await context.newPage();
  await again.goto(server.base); await again.waitForSelector('#nav a');
  await again.waitForFunction(() => Store.waiting.length === 1);
  await server.up();
  await again.evaluate(() => Store.sync());
  await synced(again);
  assert.deepEqual((await remote(again)).tx.map(x => [x.name, x.amount]), [['Airtime', 12]]);
  await context.close();
});

test('purchase, stock check, batch, shopping list and undo work on a phone screen', { timeout: 90000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true }), page = await open(context), seen = watch(page);
  await register(page, 'stock-screens');
  const stock = name => page.evaluate(n => state.stock.find(s => s.name === n).onHand, name);
  await page.click('#nav a[href="#stock"]');
  await page.click('[data-sadd]'); await page.fill('#ingredientform [name=name]', 'Flour'); await page.selectOption('#ingredientform [name=unit]', 'kg'); await page.click('#ingredientform .primary');
  await page.waitForSelector('.ingcard:has-text("Flour")');
  await page.click('.ingcard [data-purchase-open]');
  await page.fill('#purchaseform [name=qty]', '2500'); await page.selectOption('#purchaseform [name=unit]', 'g'); await page.fill('#purchaseform [name=total]', '50');
  assert.match(await page.locator('#ptotal').innerText(), /R50\.00/);
  await page.click('#purchaseform .actions >> text=Save purchase');
  await page.waitForSelector('.ingcard:has-text("2.5 kg")');
  assert.deepEqual(await overflow(page), []);
  await page.click('.ingcard [data-check-open]'); await page.fill('#checkform [name^=obs]', '2'); await page.click('#checkform .primary');
  await page.waitForSelector('.ingcard:has-text("2 kg")');
  await page.click('.subtabs [data-stab=products]'); await page.click('[data-padd]'); await page.click('[data-manual]');
  await page.fill('#productform [name=name]', 'Scones'); await page.fill('#productform [name=price]', '5'); await page.selectOption('#productform [name=rid]', { label: 'Flour' }); await page.selectOption('#productform [name=ramount]', 'exact'); await page.fill('#productform [name=rnum]', '1'); await page.selectOption('#productform [name=runit]', 'kg');
  await page.click('#productform .more summary'); await page.selectOption('#productform [name=prep]', 'batch'); await page.fill('#productform [name=batchSize]', '12');
  await page.click('#productform .actions >> text=Save');
  await page.waitForSelector('[data-batch-open]'); await page.click('[data-batch-open]'); await page.click('.batchform .primary');
  await page.waitForSelector('.panel:has-text("12 ready to sell")');
  assert.equal(await stock('Flour'), 1);
  await page.click('.subtabs [data-stab=shopping]'); await page.click('details:has(> #shopform) > summary'); await page.fill('#shopform [data-target]', '60'); await page.fill('#shopform [name=budget]', '30'); await page.click('#shopform .primary');
  await page.waitForSelector('[data-buy]'); // 60 - 12 finished = 4 batches = 4 kg, 1 kg is there, so buy 3 at R20
  assert.equal(await page.inputValue('[data-buy]'), '3');
  assert.match(await page.locator('#shopsum').innerText(), /R60\.00[\s\S]*Over your budget by R30\.00/);
  await page.fill('[data-buy]', '1.5');
  assert.match(await page.locator('#shopsum').innerText(), /R30\.00[\s\S]*Within your budget/);
  const before = await page.evaluate(() => state.tx.length);
  await page.click('[data-shop-record]'); await page.waitForSelector('#purchaseform');
  assert.equal(await page.evaluate(() => state.tx.length), before, 'nothing is recorded before the owner saves it');
  assert.equal(await page.inputValue('#purchaseform [name=qty]'), '1.5');
  await page.click('#purchaseform .actions >> text=Save purchase');
  await page.waitForSelector('.ingcard:has-text("2.5 kg")');
  await page.click('.subtabs [data-stab=history]');
  await page.locator('[data-undo-purchase]').first().click();
  await page.waitForFunction(() => state.purchases.length === 1);
  await page.locator('[data-undo-batch]').first().click();
  await page.waitForFunction(() => state.productions.length === 0);
  assert.equal(await stock('Flour'), 2);
  assert.deepEqual(await overflow(page), []);
  assert.deepEqual(seen.problems, []);
  await context.close();
});
