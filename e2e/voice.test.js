'use strict';
/* Voice without a speech key: the browser's own recognition is replaced by a stand-in that "hears" one sentence. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, startServer, watch } = require('./helpers');

let browser, server;
test.before(async () => { browser = await launch(); server = await startServer({ GOOGLE_API_KEY: '' }); });
test.after(async () => { await browser.close(); await server.stop(); });

test('the words of the browser appear as soon as the owner stops talking', { timeout: 60000 }, async () => {
  const page = await (await browser.newContext({ viewport: { width: 375, height: 850 } })).newPage(), seen = watch(page);
  await page.addInitScript(() => {
    window.SpeechRecognition = class {
      start() { window.hears = text => { if (text) this.onresult({ results: [[{ transcript: text }]] }); this.onend(); }; }
      stop() { this.onend(); }
      abort() { this.onend(); }
    };
  });
  await page.goto(server.base); await page.click('[data-demo]'); await page.waitForSelector('.metric');
  await page.evaluate(() => { location.hash = 'assistant'; }); await page.waitForSelector('#chatInput');

  // One tap to start; the browser stops by itself after the sentence. No second tap.
  for (const words of ['sold 2 standard kota for R60 cash', 'spent R50 on gas']) {
    await page.click('#mic'); await page.waitForSelector('.voice');
    await page.evaluate(w => window.hears(w), words);
    await page.waitForFunction(w => document.querySelector('#chatInput').value === w, words, { timeout: 5000 });
    assert.match(await page.innerText('main'), /Check the words, correct them if needed/);
    assert.equal(await page.locator('.voice').count(), 0);
  }
  // Silence says so, also without a second tap
  await page.click('#mic'); await page.waitForSelector('.voice'); await page.evaluate(() => window.hears(''));
  await page.waitForFunction(() => /Nothing was heard/.test(document.querySelector('main').innerText), null, { timeout: 5000 });
  // A product can also be described by voice: the words land in the box, and nothing is filled in or saved before the owner says so
  const products = await page.evaluate(() => state.products.length);
  await page.evaluate(() => { location.hash = 'stock'; }); await page.click('[data-stab=products]'); await page.click('[data-padd]');
  await page.click('[data-speak=draft]'); await page.waitForSelector('.voice');
  await page.evaluate(() => window.hears('cheese toast R20 with two slices of bread'));
  await page.waitForFunction(() => /cheese toast R20/.test((document.querySelector('#draftform [name=text]') || {}).value || ''), null, { timeout: 5000 });
  await page.click('#draftform .primary'); await page.waitForSelector('#productform');
  assert.equal(await page.inputValue('#productform [name=price]'), '20');
  assert.equal(await page.evaluate(() => state.products.length), products);
  assert.deepEqual(seen.problems, []);
});
