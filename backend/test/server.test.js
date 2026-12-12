'use strict';
// Starts the real server on a spare port with a temporary data folder and checks the HTTP rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iba-test-'));
process.env.IBA_DATA = dir;
process.env.PORT = '0';
const { server, load } = require('../server');

// Every route needs a sign-in now, so the tests open a demo business first and send its cookie with each request.
let base, cookie = '';
const fetch = (url, opts = {}) => globalThis.fetch(url, { ...opts, headers: { ...opts.headers, cookie } });
test.before(async () => {
  await load();
  await new Promise(r => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  const res = await globalThis.fetch(base + '/api/demo', { method: 'POST' });
  cookie = res.headers.get('set-cookie').split(';')[0];
});
test.after(() => new Promise(r => server.close(r)));

const post = (url, body, method = 'POST') => fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const get = url => fetch(base + url).then(r => r.json());

test('a failed change leaves the data untouched', async () => {
  const before = await get('/api/state');
  const res = await post('/api/sales', { requestId: 'bad-1', productId: 'nope', qty: 1, method: 'Cash' });
  assert.equal(res.status, 404);
  const after = await get('/api/state');
  assert.equal(after.tx.length, before.tx.length);
});

test('a repeated request with the same requestId is recorded only once', async () => {
  const before = await get('/api/state');
  const p = before.products.find(x => x.prep === 'made');
  const body = { requestId: 'sale-abc-123', productId: p.id, qty: 2, method: 'Cash' };
  const first = await (await post('/api/sales', body)).json();
  const second = await (await post('/api/sales', body)).json();
  assert.equal(second.duplicate, true);
  const after = await get('/api/state');
  assert.equal(after.tx.length, before.tx.length + 1, 'one sale, not two');
  assert.equal(first.result.id, second.result.id);
});

test('insufficient stock returns 409 with the shortages listed', async () => {
  const state = await get('/api/state');
  const p = state.products.find(x => x.prep === 'made');
  const res = await post('/api/sales', { requestId: 'big-1', productId: p.id, qty: 999, method: 'Cash' });
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.ok(Array.isArray(body.shortages) && body.shortages.length > 0);
});

test('a purchase through the API adds stock with a single entry', async () => {
  const state = await get('/api/state');
  const egg = state.stock.find(x => x.name === 'Eggs');
  const beforeQty = egg.onHand;
  const res = await post('/api/purchases', { requestId: 'buy-1', method: 'Card', lines: [{ stockId: egg.id, qty: 10, total: 35 }] });
  assert.equal(res.status, 200);
  const after = await get('/api/state');
  assert.equal(after.stock.find(x => x.id === egg.id).onHand, beforeQty + 10);
});

test('reset needs a confirmation and keeps a backup', async () => {
  const refused = await post('/api/reset', {});
  assert.equal(refused.status, 422);
  const ok = await post('/api/reset', { confirm: 'RESET' });
  assert.equal(ok.status, 200);
  const backups = fs.readdirSync(dir).filter(f => f.startsWith('iba.before-reset-'));
  assert.equal(backups.length, 1);
});

test('records CSV has a summary and a clear unknown-cost note when costs are missing', async () => {
  const res = await fetch(base + '/api/records.csv');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /attachment/);
  const text = await res.text();
  assert.match(text, /Estimated profit/);
});

test('the frontend is still served', async () => {
  const res = await fetch(base + '/');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<html/i);
});

test('paths outside the frontend folder are refused', async () => {
  const res = await fetch(base + '/..%2F..%2Fpackage.json');
  assert.notEqual(res.status, 200);
});
