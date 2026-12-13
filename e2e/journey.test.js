'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { launch, startServer, watch, overflow, sell } = require('./helpers');

let server, browser;
before(async () => { server = await startServer(); browser = await launch(); });
after(async () => { if (browser) await browser.close(); if (server) await server.stop(); });

const SCREENS = { desktop: { viewport: { width: 1280, height: 800 } }, mobile: { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } };
for (const [name, screen] of Object.entries(SCREENS)) {
  test(`the whole journey of an owner, on ${name}`, { timeout: 180000 }, async t => {
    const context = await browser.newContext({ ...screen, locale: 'en-ZA', permissions: ['microphone'] });
    const page = await context.newPage(), seen = watch(page);
    page.setDefaultTimeout(10000);
    page.on('dialog', d => d.accept());
    const go = async p => { await page.click(`#nav a[href="#${p}"]`); await page.waitForFunction(x => document.querySelector(`#nav a[href="#${x}"]`).classList.contains('on'), p); assert.deepEqual(await overflow(page), [], `${p} is too wide`); };
    const text = s => page.locator(s).innerText();
    const stab = k => page.click(`.subtabs [data-stab="${k}"]`);
    const saved = async button => { const [file] = await Promise.all([page.waitForEvent('download'), page.click(button)]); return { name: file.suggestedFilename(), text: require('node:fs').readFileSync(await file.path(), 'latin1') }; };
    const metric = async label => (await page.locator('.metric', { hasText: label }).first().locator('strong').innerText()).replace(/\s/g, ' ');

    await t.test('1-2. opens the app and creates a business', async () => {
      await page.goto(server.base);
      assert.deepEqual(await overflow(page), []);
      await page.click('[data-auth=register]');
      await page.fill('[name=business]', 'Lerato’s Kota Corner');
      await page.fill('[name=username]', `lerato-${name}`);
      await page.fill('[name=password]', 'a-long-password');
      await page.click('#authform .primary');
      await page.waitForSelector('#nav a');
      assert.equal(await page.locator('#demo').isVisible(), false);
      assert.match(await text('#app'), /Start in three steps/);
    });
    await t.test('3. adds ingredients', async () => {
      await go('stock');
      for (const [n, unit, qty, cost, min] of [['Bread', 'loaves', '10', '150', ''], ['Potatoes', 'kg', '10', '100', '2']]) {
        await page.click('[data-sadd]');
        await page.fill('#ingredientform [name=name]', n);
        await page.selectOption('#ingredientform [name=unit]', unit);
        await page.fill('#ingredientform [name=onHand]', qty);
        await page.fill('#ingredientform [name=totalCost]', cost);
        if (min) { await page.click('#ingredientform .more summary'); await page.fill('#ingredientform [name=minQty]', min); }
        await page.click('#ingredientform .primary');
        await page.waitForSelector(`.ingcard:has-text("${n}")`);
      }
      assert.equal(await metric('What your stock is worth'), 'R250.00');
    });
    await t.test('4. creates a product with a recipe', async () => {
      await stab('products');
      await page.click('[data-padd]');
      await page.click('[data-manual]');
      await page.fill('#productform [name=name]', 'Kota');
      await page.fill('#productform [name=price]', '30');
      await page.locator('#productform [data-row]').nth(0).locator('[name=rid]').selectOption({ label: 'Bread' });
      await page.locator('#productform [data-row]').nth(0).locator('[name=ramount]').selectOption('quarter');
      await page.click('[data-addrow=recipe]');
      await page.locator('#productform [data-row]').nth(1).locator('[name=rid]').selectOption({ label: 'Potatoes' });
      await page.locator('#productform [data-row]').nth(1).locator('[name=ramount]').selectOption('exact');
      await page.locator('#productform [data-row]').nth(1).locator('[name=rnum]').fill('200');
      await page.locator('#productform [data-row]').nth(1).locator('[name=runit]').selectOption('g');
      await page.click('#productform .more summary');
      await page.fill('#productform [name=packagingCost]', '1.50');
      await page.click('#productform .primary >> text=Save');
      await page.waitForSelector('.product .keep');
      // 0.25 x R15 + 0.2 kg x R10 + R1.50 packaging = R7.25, so R22.75 is left of R30
      assert.match(await text('.product .keep'), /R22\.75 from each one \(76%\)/);
    });
    await t.test('5. records a sale, and a double tap saves it once', async () => {
      await go('money');
      await sell(page, { qty: 2 });
      assert.equal(await page.evaluate(() => state.tx.length), 0, 'nothing is saved before the owner says yes');
      await page.evaluate(() => { const b = document.querySelector('#quickform .step2 .primary'); b.click(); b.click(); });
      await page.waitForSelector('#quickform', { state: 'detached' });
      assert.equal(await metric('Money from sales'), 'R60.00');
      assert.equal(await page.locator('#rows .tx').count(), 1);
      assert.match(await text('#rows .day'), /^Today · .*Sales R60\.00/s);
      assert.match(await page.locator('#rows .day').innerText(), /^Today · [\s\S]*Sales R60\.00/);
    });
    await t.test('6. records an expense, and keeps what was typed when it is refused', async () => {
      await page.click('.bigbtn[data-spend]');
      await page.fill('#txform [name=name]', 'Transport');
      await page.fill('#txform [name=amount]', '20');
      await page.evaluate(() => { document.querySelector('#txform [name=date]').removeAttribute('max'); document.querySelector('#txform [name=date]').value = '2099-01-01'; });
      seen.allow.status = [422];
      await page.click('#txform .primary');
      await page.waitForFunction(() => /future/.test(document.querySelector('[data-err=tx]').textContent));
      seen.allow.status = [];
      assert.equal(await page.inputValue('#txform [name=name]'), 'Transport');
      await page.evaluate(() => { document.querySelector('#txform [name=date]').value = D.today(); });
      await page.click('#txform .primary');
      await page.waitForSelector('#txform', { state: 'detached' });
    });
    await t.test('7-8. records a credit sale and a part repayment', async () => {
      await sell(page, { customer: 'Thabo' });
      await page.click('#quickform .step2 .primary');
      await page.waitForSelector('[data-repay=Thabo]');
      await page.click('[data-repay=Thabo]');
      await page.fill('#txform [name=amount]', '10');
      await page.click('#txform .primary');
      await page.waitForSelector('#txform', { state: 'detached' });
      assert.equal(await text('#credit .bigmoney'), 'R20.00');
    });
    await t.test('9. the financial records add up', async () => {
      // sales 60 + 30 = 90, food cost 3 x 7.25 = 21.75, expense 20, so profit 48.25; received 60 + 10 = 70
      assert.equal(await metric('Money from sales'), 'R90.00');
      assert.equal(await metric('Money you received'), 'R70.00');
      assert.equal(await metric('Profit (estimate)'), 'R48.25');
      // The history is saved from the Money page itself, as a PDF and for Excel.
      const pdf = await saved('[data-pdf=history]');
      assert.match(pdf.name, /^IBA-history\.pdf$/); assert.match(pdf.text, /^%PDF-1\.4/);
      for (const words of ['(Transaction history)', '(2 \xd7 Kota)', '(R90.00)', '(-R20.00)', '(R48.25)', 'Thabo)']) assert.ok(pdf.text.includes(words), words);
      assert.match((await saved('[data-csv=history]')).text, /Transport/);
      await page.click('[data-go=records]');
      await page.waitForSelector('#statement');
      assert.equal(await metric('Estimated profit'), 'R48.25');
      const [file] = await Promise.all([page.waitForEvent('download'), page.click('[data-csv]')]);
      assert.match(file.suggestedFilename(), /^IBA-records.*\.csv$/);
      assert.match((await saved('[data-pdf=records]')).text, /^%PDF/);
      assert.deepEqual(await overflow(page), []);
    });
    await t.test('10. asks the assistant about profit', async () => {
      await go('assistant');
      await page.fill('#chatInput', 'How much profit did I make today?');
      await page.press('#chatInput', 'Enter');
      await page.waitForSelector('.bubble.assistant:has-text("48.25")');
      await page.fill('#chatInput', 'Ke mang ya nkolotang?');
      await page.press('#chatInput', 'Enter');
      await page.waitForSelector('.bubble.assistant:has-text("Thabo")');
      assert.match(await page.locator('.bubble.assistant').last().innerText(), /Bareki ba o kolota R20/);
    });
    await t.test('11-12. speaks, corrects the words, and confirms the entry', async () => {
      server.speech.calls = 0;
      await page.selectOption('#chatlang', 'en');
      await page.click('#mic');
      await page.waitForSelector('.voice');
      await page.waitForTimeout(1500);
      await page.click('[data-voice=stop]');
      await page.waitForFunction(() => /sold 2 kota/.test((document.querySelector('#chatInput') || {}).value || ''), null, { timeout: 20000 });
      assert.equal(server.speech.calls, 1);
      const before = await page.evaluate(() => state.tx.length);
      await page.fill('#chatInput', 'sold 3 kota for R90 cash');
      await page.click('#chatForm .primary');
      await page.waitForSelector('#previewform');
      assert.equal(await page.evaluate(() => state.tx.length), before, 'nothing is saved before confirming');
      await page.fill('#previewform [name=amount]', '85');
      await page.click('#confirmbtn');
      await page.waitForSelector('#previewform', { state: 'detached' });
      assert.equal(await page.evaluate(() => state.tx.length), before + 1);
      assert.equal(await page.evaluate(() => state.tx.at(-1).amount), 85);
      // cancelling saves nothing
      await page.fill('#chatInput', 'spent R50 on gas');
      await page.click('#chatForm .primary');
      await page.waitForSelector('#previewform');
      await page.click('[data-reject]');
      assert.equal(await page.evaluate(() => state.tx.length), before + 1);
    });
    await t.test('13. records a sale offline, also after a reload', async () => {
      await page.evaluate(() => navigator.serviceWorker.ready);
      seen.allow.offline = true;
      await context.setOffline(true);
      await page.reload();
      await page.waitForSelector('#nav a');
      assert.match(await text('#sync'), /offline/i);
      await go('money');
      assert.equal(await text('#credit .bigmoney'), 'R20.00');
      await sell(page);
      await page.click('#quickform .step2 .primary');
      await page.waitForSelector('#quickform', { state: 'detached' });
      await page.click('#sync summary');
      assert.match(await text('#sync'), /1 change\(s\) waiting to sync[\s\S]*Saved on this device/);
      await page.waitForSelector('#rows .tag:has-text("Waiting to sync")');
      assert.match((await saved('[data-pdf=history]')).text, /^%PDF/, 'the history can be saved without a connection');
      // the local assistant still works
      await go('assistant');
      await page.fill('#chatInput', 'spent R15 on airtime');
      await page.press('#chatInput', 'Enter');
      await page.waitForSelector('#previewform');
      await page.click('#confirmbtn');
      await page.waitForSelector('#previewform', { state: 'detached' });
      await page.reload();
      await page.waitForFunction(() => /2 change\(s\)/.test(document.querySelector('#sync').innerText));
    });
    await t.test('14. reconnects, and everything arrives once', async () => {
      const before = await page.evaluate(() => state.tx.length);
      await context.setOffline(false);
      await page.waitForFunction(() => document.querySelector('#sync').hidden, null, { timeout: 20000 });
      seen.allow.offline = false;
      const remote = await page.evaluate(() => fetch('/api/state').then(r => r.json()));
      assert.equal(remote.tx.length, before);
      assert.equal(new Set(remote.tx.map(x => x.id)).size, before);
      assert.equal(await page.evaluate(() => Store.waiting.length), 0);
    });
    await t.test('15. the forecast says honestly that there is too little data', async () => {
      await go('insights');
      assert.match(await text('#forecast'), /Not enough data yet[\s\S]*IBA needs 14 days|Not enough data yet[\s\S]*IBA needs \d+ days/);
    });
    await t.test('the keyboard reaches everything, and Sesotho keeps what was typed', async () => {
      await go('money');
      await page.click('[data-add]');
      await page.fill('#txform [name=name]', 'Gas bottle');
      await page.click('#lang');
      assert.match(await text('#app'), /Tjhelete ya hao/i);
      assert.equal(await page.inputValue('#txform [name=name]'), 'Gas bottle');
      for (const p of ['home', 'assistant', 'stock', 'insights', 'money']) await go(p);
      await page.click('#lang');
      const unnamed = await page.evaluate(() => [...document.querySelectorAll('button,a,input:not([type=hidden]),select,textarea')].filter(e => e.offsetParent && !(e.innerText || '').trim() && !e.getAttribute('aria-label') && !(e.labels && e.labels.length)).map(e => e.outerHTML.slice(0, 120)));
      assert.deepEqual(unnamed, []);
    });
    await t.test('signs out, and the next person sees nothing', async () => {
      await page.click('[data-signout]');
      await page.waitForSelector('#authform');
      assert.equal(await page.evaluate(() => state), null);
      const left = await page.evaluate(() => new Promise(ok => { const r = indexedDB.open('iba'); r.onsuccess = () => { const q = r.result.transaction('snapshots').objectStore('snapshots').count(); q.onsuccess = () => ok(q.result); }; }));
      assert.equal(left, 0);
    });
    assert.deepEqual(seen.problems, []);
    await context.close();
  });
}
test('the demo shows a labelled forecast with its past accuracy', { timeout: 60000 }, async () => {
  const context = await browser.newContext({ ...SCREENS.mobile, locale: 'en-ZA' }), page = await context.newPage(), seen = watch(page);
  await page.goto(server.base);
  await page.click('[data-demo]');
  await page.waitForSelector('#nav a');
  assert.match(await page.locator('#demo').innerText(), /made-up records/);
  await page.click('#nav a[href="#insights"]');
  assert.match(await page.locator('#forecast').innerText(), /An estimate from \d+ recorded trading days[\s\S]*How good are the estimates/);
  await page.locator('#forecast .chart [data-tip]').first().focus();
  assert.match(await page.locator('#tip').innerText(), /about R/);
  assert.deepEqual(await overflow(page), []);
  assert.deepEqual(seen.problems, []);
  await context.close();
});
