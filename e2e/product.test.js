'use strict';
/* The owner describes a product, IBA fills in the form, the owner corrects it and saves. Desktop and phone. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, startServer, watch, overflow } = require('./helpers');

let browser, server;
test.before(async () => { browser = await launch(); server = await startServer(); });
test.after(async () => { await browser.close(); await server.stop(); });

for (const [name, width] of [['desktop', 1200], ['mobile', 375]]) test(`adds a product by describing it, on ${name}`, { timeout: 90000 }, async () => {
  const page = await (await browser.newContext({ viewport: { width, height: 850 } })).newPage(), seen = watch(page);
  const remote = () => page.evaluate(() => fetch('/api/state').then(r => r.json())).catch(e => { throw new Error(`${e.message}\n${seen.problems.join('\n')}\n${server.errors}`); });
  const go = async hash => { await page.evaluate(h => { location.hash = h; }, hash); };
  await page.goto(server.base);
  await page.click('[data-auth=register]');
  for (const [k, v] of Object.entries({ business: 'Nomsa Foods', username: `nomsa-${name}`, password: 'a-long-password' })) await page.fill(`#authform [name=${k}]`, v);
  await page.click('#authform .primary'); await page.waitForSelector('.metric');

  // Stock, in a business without any ingredients: describe, correct, save
  await go('stock'); await page.click('[data-stab=products]'); await page.click('[data-padd]');
  await page.fill('#draftform [name=text]', 'magwinya R2, makes 25'); await page.click('#draftform .primary');
  await page.waitForFunction(() => (document.querySelector('#productform [name=name]') || {}).value === 'Magwinya');
  assert.equal(await page.inputValue('#productform [name=price]'), '2'); assert.equal(await page.inputValue('#productform [name=batchSize]'), '25');
  assert.match(await page.innerText('.formpanel'), /Estimate: check it/); assert.deepEqual(await overflow(page), []);
  if (process.env.IBA_SHOTS) await page.screenshot({ path: `${process.env.IBA_SHOTS}/${name}-product.png`, fullPage: true });
  const flour = page.locator('#productform [data-row]').first(); assert.equal(await flour.locator('[name=rname]').inputValue(), 'Flour');
  await flour.locator('[name=ramount]').selectOption('exact'); await flour.locator('[name=rnum]').fill('1.5'); await flour.locator('[name=runit]').selectOption('kg');
  await page.locator('#productform [data-row]').last().locator('[data-rmrow]').click(); // oil: not in this recipe
  await page.click('#productform .primary >> text=Save');
  await page.waitForSelector('.product'); // the message names the new ingredients, and what is still needed is said kindly
  assert.match(await page.innerText('main'), /Magwinya is saved\. You can sell it now\. New ingredients: Flour/);
  assert.match(await page.innerText('.product .todo'), /Add a few details to see what you keep/);
  const state = await remote();
  assert.deepEqual([state.products[0].name, state.products[0].batchSize, state.products[0].batchIngredients[0].qty, state.stock.length, state.tx.length], ['Magwinya', 25, 1.5, 4, 0]);

  // Assistant: nothing is saved before the owner presses Save
  await go('assistant'); await page.waitForSelector('#chatInput');
  await page.fill('#chatInput', 'Add a product: cheese kota R30'); await page.press('#chatInput', 'Enter');
  await page.waitForSelector('.chat #productform');
  assert.equal((await remote()).products.length, 1);
  assert.deepEqual(await overflow(page), []);
  if (process.env.IBA_SHOTS) await page.screenshot({ path: `${process.env.IBA_SHOTS}/${name}-chat.png`, fullPage: true });
  await page.fill('.chat #productform [name=price]', '32');
  await page.click('#lang'); await page.click('#lang'); // another language keeps what was typed
  assert.equal(await page.inputValue('.chat #productform [name=price]'), '32');
  await page.click('.chat #productform .primary >> text=Save');
  await page.waitForSelector('.chat #productform', { state: 'detached' });
  assert.match(await page.locator('.bubble').last().innerText(), /Cheese kota is saved.*New ingredients/s);
  assert.equal((await remote()).products[1].price, 32);

  // Cancel saves nothing
  await page.fill('#chatInput', 'Add a product: russian kota R35'); await page.press('#chatInput', 'Enter');
  await page.waitForSelector('.chat #productform'); await page.click('.chat #productform [data-pclose2]');
  await page.waitForSelector('.chat #productform', { state: 'detached' });
  assert.equal((await remote()).products.length, 2);

  // Offline the built-in recipes still fill in the form
  await go('stock'); await page.click('[data-stab=products]'); await page.click('[data-padd]');
  await page.context().setOffline(true);
  await page.fill('#draftform [name=text]', 'Egg kota R28'); await page.click('#draftform .primary');
  await page.waitForFunction(() => (document.querySelector('#productform [name=name]') || {}).value === 'Egg kota');
  assert.match(await page.innerText('.formpanel'), /starts from your Cheese kota/);
  await page.context().setOffline(false);
  assert.deepEqual(seen.problems.filter(p => !/ERR_INTERNET_DISCONNECTED|offline/i.test(p)), []);
});
