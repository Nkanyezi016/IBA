'use strict';
/* The final check of the demo account: an owner who was told nothing does the seven everyday things, on a small phone and on a computer.
 * Only words that are visible on the screen are used to find the way, never an address or a hidden name. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, startServer, watch, overflow } = require('./helpers');

let browser, server; // every screen starts with a fresh demo account
test.before(async () => { browser = await launch(); });
test.beforeEach(async () => { server = await startServer({ GOOGLE_API_KEY: '' }, 'start-demo.js'); });
test.afterEach(async () => { if (server) await server.stop(); server = null; });
test.after(async () => { if (browser) await browser.close(); });

for (const [name, width, height] of [['phone', 360, 740], ['computer', 1280, 800]]) test(`an owner finds the seven everyday tasks, on a ${name}`, { timeout: 180000 }, async () => {
  const page = await (await browser.newContext({ viewport: { width, height }, isMobile: name === 'phone', hasTouch: name === 'phone' })).newPage(), seen = watch(page);
  page.setDefaultTimeout(15000); page.on('dialog', d => d.accept());
  let n = 0;
  const look = async what => { assert.deepEqual(await overflow(page), [], `${what} is too wide`); if (process.env.IBA_SHOTS) { await page.waitForTimeout(400); n++; await page.screenshot({ path: `${process.env.IBA_SHOTS}/${name}-${String(n).padStart(2, '0')}-${what}.png`, fullPage: !!process.env.IBA_FULL }); } };
  const tap = (label, exact = false) => page.getByRole('button', { name: label, exact }).first().click();
  const menu = label => page.locator('#nav').getByText(label).click();
  const main = () => page.locator('main').innerText();
  const figure = async label => (await page.locator('.metric', { hasText: label }).first().locator('strong').innerText()).replace(/[^\d.-]/g, '');
  const count = () => page.evaluate(() => state.tx.length);

  await page.goto(server.base);
  await page.getByLabel('User name or email').fill('testaccount@email.com'); await page.getByLabel('Password').fill('passw@rd');
  await look('sign-in');
  await page.locator('#authform').getByRole('button', { name: 'Sign in' }).click();
  await page.waitForSelector('.metric');
  assert.match(await page.locator('#demo').innerText(), /made-up records/);
  assert.match(await page.locator('#foot').innerText(), /Kido & Sponza/);

  // 1. Today's sales are on the first screen, without scrolling, and are the sum of today's records.
  const box = await page.locator('.metric', { hasText: "Today's sales" }).boundingBox(); assert.ok(box.y + box.height < height, 'visible without scrolling');
  const real = await page.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => D.totals(s.tx.filter(x => x.date === today()))));
  assert.deepEqual([await figure("Today's sales"), await figure('Money received today'), await figure('Money spent today')].map(Number), [real.sales, real.moneyReceived, real.moneyPaidOut]);
  assert.match(await page.locator('.metric', { hasText: 'Profit today' }).innerText(), /Under R[\s\S]*not known yet/, 'an incomplete profit is never shown as exact');
  await look('home');

  // 2. Record a sale: two kotas, with a check before saving and an undo after it.
  const before = await count(), sales = Number(await figure("Today's sales")), bread = await page.evaluate(() => state.stock.find(s => s.name === 'Bread').onHand);
  await page.locator('main').getByRole('button', { name: 'Record a sale' }).click();
  await look('sale-choose');
  await page.locator('.pick', { hasText: 'R16.00' }).click();
  await page.getByRole('button', { name: 'One more' }).click();
  assert.match(await main(), /Total\s*R32\.00/);
  await look('sale-amount');
  await page.getByRole('button', { name: 'Next' }).click();
  assert.equal(await count(), before, 'nothing is saved before the owner says yes');
  assert.match(await page.locator('[data-check]').innerText(), /2 × Achaar \+ Lengola \+ Polony\s+R32\.00\s+Cash/);
  await look('sale-check');
  await tap('Yes, save the sale'); await page.waitForSelector('.saved');
  assert.equal(await count(), before + 1);
  assert.equal(await page.evaluate(() => state.stock.find(s => s.name === 'Bread').onHand), bread - 0.5, 'two kotas are half a loaf');
  await look('sale-saved');
  await tap('Undo'); await page.waitForFunction(b => state.tx.length === b, before);
  assert.equal(await page.evaluate(() => state.stock.find(s => s.name === 'Bread').onHand), bread);
  // and one on credit, that counts as a sale but not as money received
  await tap('I made a sale'); await page.locator('.pick', { hasText: 'R23.00' }).click(); await page.getByRole('radio', { name: 'Credit (pays later)' }).check();
  await page.getByLabel('Who will pay later?').fill('Nomsa (sample)'); await page.getByRole('button', { name: 'Next' }).click(); await tap('Yes, save the sale'); await page.waitForSelector('.saved');
  await menu('Home');
  assert.equal(Number(await figure("Today's sales")), sales + 23); assert.equal(Number(await figure('Money received today')), real.moneyReceived);

  // 3. Add a product by describing it.
  await menu('Stock'); await tap('Products', true); await tap('Add product');
  await look('describe');
  await page.getByLabel('What do you sell?').fill('I sell standard kotas for R25. I use a quarter loaf of bread, one potato, polony, cheese, atchar and cooking oil.');
  await tap('Fill in for me'); await page.waitForSelector('#productform');
  assert.equal(await page.getByLabel('Product name').inputValue(), 'Standard kota'); assert.equal(await page.getByLabel('Selling price (R)').inputValue(), '25');
  assert.deepEqual(await page.locator('#productform [name=ramount]').evaluateAll(l => l.map(e => e.value)), ['quarter', 'one', 'unknown', 'unknown', 'unknown', 'unknown']);
  await look('product-check');
  await page.locator('#productform [data-row]').nth(2).locator('[name=ramount]').selectOption({ label: 'Pieces' });
  await page.locator('#productform [data-row]').nth(2).getByLabel('Number').fill('2');
  await page.locator('#productform').getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForFunction(() => state.products.some(p => p.name === 'Standard kota'));
  const recipe = await page.evaluate(() => state.products.find(p => p.name === 'Standard kota').batchIngredients.map(r => [stockName(r.stockId), r.qty]));
  assert.deepEqual(recipe.slice(0, 3), [['Bread', 0.25], [recipe[1][0], 1], ['Polony', 2]]); assert.equal(recipe[3][1], null);
  const card = page.locator('.product', { hasText: 'Standard kota' });
  assert.match(await card.innerText(), /Add a few details to see what you keep/);
  await look('products');

  // 4. Understand which ingredients are needed.
  await tap('Shopping list', true);
  assert.match(await main(), /See what you need to buy\.[\s\S]*(You need about|Running low|So you do not run out)[\s\S]*Check these on your shelf/);
  await look('shopping');

  // 5. Record money spent: what, how much, done.
  await menu('Home'); await tap('Record money spent');
  await page.locator('#txform').getByRole('button', { name: 'Transport' }).click(); await page.getByLabel('Amount (R)').fill('35');
  await look('expense');
  await page.locator('#txform').getByRole('button', { name: 'Save', exact: true }).click(); await page.waitForSelector('.saved');
  assert.match(await page.locator('.saved').innerText(), /Transport, R35\.00/);

  // 6. See how much customers owe, and record that one of them paid.
  await look('money');
  const owed = await page.evaluate(() => D.sumMoney(D.balances(state.tx).map(b => b.balance)));
  assert.match((await page.locator('#credit').innerText()).replace(/\s+/g, ' '), new RegExp(`Money customers owe you R${owed.toFixed(2)} .*Nomsa \\(sample\\)`));
  await page.locator('#credit .stockrow', { hasText: 'Nomsa' }).getByRole('button', { name: 'Paid me' }).click();
  await page.getByLabel('Amount (R)').fill('23'); await page.locator('#txform').getByRole('button', { name: 'Save', exact: true }).click(); await page.waitForSelector('.saved');
  assert.equal(await page.evaluate(() => D.sumMoney(D.balances(state.tx).map(b => b.balance))), owed - 23);

  // 7. Ask IBA for advice. Every answer comes from the records.
  await menu('Assistant');
  const ask = async label => { const c = await page.locator('.bubble.user').count(); await tap(label, true); await page.waitForFunction(x => document.querySelectorAll('.bubble.user').length > x && !ui.thinking, c); return page.locator('.bubble.assistant').last().innerText(); };
  assert.match(await ask('My money today'), /recorded sales for today are R\d/);
  assert.match(await ask('Best seller'), /sells the most: \d+ sold for R/);
  assert.match(await ask('Most profit'), /food cost is not known yet/);
  assert.match(await ask('My spending'), /In the last 7 days you spent R/);
  assert.match(await ask('What to buy'), /For tomorrow you need|covers the sales/);
  assert.match(await ask('Who owes me'), /Customers owe you R/);
  await look('assistant');
  // Every page, in both languages, fits the screen.
  await page.locator('#lang').click();
  for (const p of ['Lehae', 'Tjhelete', 'Setoko']) { await menu(p); await look(`st-${p}`); }
  await page.locator('#lang').click(); await menu('Insights'); await look('insights');
  for (const t of ['Ingredients', 'Stock history']) { await menu('Stock'); await tap(t, true); await look(t.toLowerCase().replace(' ', '-')); }
  assert.deepEqual(seen.problems, []);
  // Back to how it was for the next run.
  await page.locator('#foot').getByRole('button', { name: 'Reset demo' }).click(); await page.waitForFunction(b => state.tx.length === b, before);
  await page.context().close();
});
