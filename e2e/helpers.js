'use strict';
/* Starts a real IBA server on an empty temporary data folder and drives a real browser. The speech service is a local
 * stand-in, so no key, no money and no real audio are used. Set IBA_BROWSER=chrome (or chromium) to use another browser. */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const channel = process.env.IBA_BROWSER || 'msedge';
const launch = () => chromium.launch({ ...(channel === 'chromium' ? {} : { channel }), args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const freePort = () => new Promise(ok => { const s = http.createServer().listen(0, () => { const { port } = s.address(); s.close(() => ok(port)); }); });

// script: 'start-demo.js' starts the demo account the way `npm run demo` does.
async function startServer(env = {}, script = 'server.js') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iba-e2e-')), port = await freePort();
  const speech = { text: 'sold 2 kota for R60 cash', calls: 0 };
  const mock = http.createServer((req, res) => {
    req.resume().on('end', () => { speech.calls++; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ results: [{ alternatives: [{ transcript: speech.text, confidence: 0.9 }], languageCode: 'en-za' }] })); });
  });
  await new Promise(ok => mock.listen(0, ok));
  const settings = { ...process.env, PORT: String(port), IBA_DATA: dir, IBA_DEMO_DATA: dir, IBA_DEMO: '1', ANTHROPIC_API_KEY: '', VULAVULA_API_KEY: '', GOOGLE_API_KEY: 'test-key', IBA_SPEECH_URL: `http://127.0.0.1:${mock.address().port}/speech`, ...env };
  const state = { dir, speech, base: `http://localhost:${port}`, errors: '' };
  let child = null;
  state.up = () => new Promise((ok, no) => {
    child = spawn(process.execPath, [path.join(__dirname, '..', 'backend', script)], { env: settings });
    child.stdout.on('data', d => /running at/.test(d) && ok());
    child.stderr.on('data', d => { state.errors += d; });
    child.on('exit', code => code && no(new Error(`server stopped: ${state.errors}`)));
  });
  state.down = () => new Promise(ok => { child.removeAllListeners('exit'); child.on('exit', ok); child.kill(); });
  state.stop = async () => { await state.down(); mock.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); };
  await state.up();
  return state;
}
// Collects everything that should never happen while somebody uses the app.
function watch(page) {
  const problems = [];
  const allow = { offline: false, status: [] }; // a test says which failures it causes itself
  page.on('pageerror', e => problems.push(`script error: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !(allow.offline || allow.status.length) ) problems.push(`console: ${m.text()}`); });
  page.on('response', r => { if (r.status() >= 400 && !allow.status.includes(r.status())) problems.push(`HTTP ${r.status()} ${r.url()}`); });
  page.on('requestfailed', r => { if (!allow.offline) problems.push(`failed: ${r.url()} ${r.failure() && r.failure().errorText}`); });
  return { problems, allow };
}
// Anything wider than the screen, except tables and tab rows that scroll on purpose.
const overflow = page => page.evaluate(() => (document.documentElement.scrollWidth > innerWidth ? [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.tablewrap,.subtabs')).slice(0, 5).map(e => `${e.tagName}.${e.className}`) : []));

// Records a sale the way an owner does: choose, how many, how paid, check, save.
async function sell(page, { qty = 1, customer = '', product = '' } = {}) {
  await page.click('.bigbtn[data-sell]');
  await page.locator('.pick[data-quick]', { hasText: product }).first().click();
  await page.fill('#quickform [name=qty]', String(qty));
  if (customer) { await page.getByRole('radio', { name: 'Credit (pays later)' }).check(); await page.fill('#quickform [name=customer]', customer); }
  await page.click('#quickform .step1 .primary');
  await page.waitForSelector('#quickform .step2:not([hidden])');
}

module.exports = { launch, startServer, watch, overflow, sell };
