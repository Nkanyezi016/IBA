'use strict';
/* Sign-in, separation between businesses, and what the server refuses. Uses the real HTTP server. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iba-sec-'));
Object.assign(process.env, { IBA_DATA: dir, IBA_DEMO: '1', IBA_SIGNUP: '1', ANTHROPIC_API_KEY: '', GOOGLE_API_KEY: '', VULAVULA_API_KEY: '' });
const { server, load, getStore } = require('../server');
const L = require('../lib');
const { Auth } = require('../auth');
let base, port;
test.before(async () => { await load(); await new Promise(r => server.listen(0, r)); port = server.address().port; base = `http://localhost:${port}`; });
test.after(async () => { await new Promise(r => { server.close(r); server.closeAllConnections(); }); getStore().close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

const call = async (who, method, url, body, headers = {}) => {
  const res = await fetch(base + url, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(who ? { cookie: who } : {}), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
};
const PASSWORD = 'a-long-password';
// Straight into the store: the server allows only a few new accounts an hour from one address.
const register = async username => { const auth = new Auth(getStore()), r = await auth.register({ username, password: PASSWORD, business: `Shop ${username}` }); return `iba_session=${auth.open(r.userId, r.business.id).token}`; };
const gas = (requestId, amount = 10) => ({ requestId, type: 'expense', name: 'Gas', amount, method: 'Cash', date: L.today() });

test('nothing can be read or changed without signing in (B19)', async () => {
  for (const url of ['/api/state', '/api/analysis', '/api/forecast', '/api/records', '/api/records.csv', '/api/shopping', '/api/history', '/api/ai/status']) assert.equal((await call(null, 'GET', url)).status, 401, url);
  for (const url of ['/api/reset', '/api/demo-menu', '/api/transactions', '/api/sales', '/api/bulk', '/api/assistant', '/api/ai/transcribe', '/api/ingredients']) assert.equal((await call(null, 'POST', url, {})).status, 401, url);
  assert.equal((await call('iba_session=made-up-token', 'GET', '/api/state')).status, 401);
});
test('each owner only reaches their own business', async () => {
  const a = await register('owner-a'), b = await register('owner-b');
  const saved = (await call(a, 'POST', '/api/transactions', gas('a1', 77))).data.result;
  assert.equal((await call(b, 'GET', '/api/state')).data.tx.length, 0);
  assert.equal((await call(b, 'PUT', `/api/transactions/${saved.id}`, gas('b1', 1))).status, 404);
  assert.equal((await call(b, 'DELETE', `/api/transactions/${saved.id}`, { requestId: 'b2' })).status, 404);
  // the same request key belongs to each business separately
  assert.equal((await call(b, 'POST', '/api/transactions', gas('a1', 5))).data.duplicate, false);
  const state = (await call(a, 'GET', '/api/state')).data;
  assert.deepEqual(state.tx.map(x => x.amount), [77]); assert.equal(state.requests, undefined, 'the request log stays on the server');
  // an offline entry that belongs to another business is refused
  const other = (await call(a, 'GET', '/api/session')).data.business.id;
  const wrong = await call(b, 'POST', '/api/transactions', gas('b3'), { 'X-IBA-Business': other });
  assert.equal(wrong.status, 409); assert.equal(wrong.data.code, 'business-changed');
});
test('reset and the demo menu are refused for a real business, and reset keeps a copy in the demo (B20)', async () => {
  const a = await register('owner-reset'); await call(a, 'POST', '/api/transactions', gas('r1'));
  for (const url of ['/api/reset', '/api/demo-menu']) assert.equal((await call(a, 'POST', url, { confirm: 'RESET' })).status, 403);
  assert.equal((await call(a, 'GET', '/api/state')).data.tx.length, 1);
  const demo = (await call(null, 'POST', '/api/demo', {})).cookie;
  assert.equal((await call(demo, 'GET', '/api/session')).data.business.demo, true);
  assert.equal((await call(demo, 'POST', '/api/reset', {})).status, 422);
  assert.equal((await call(demo, 'POST', '/api/reset', { confirm: 'RESET' })).status, 200);
  assert.ok(fs.readdirSync(dir).some(f => f.startsWith('iba.before-reset-')));
});
test('sign-in: hidden password, strict cookie, same answer for a wrong name and a wrong password, sign-out works', async () => {
  const r = await call(null, 'POST', '/api/auth/register', { username: 'Cookie.Owner', password: PASSWORD, business: 'X' });
  const full = r.headers.get('set-cookie');
  assert.match(full, /HttpOnly/); assert.match(full, /SameSite=Strict/);
  const row = getStore().sql('SELECT password FROM users WHERE username = ?').get('cookie.owner');
  assert.match(row.password, /^scrypt\$/); assert.ok(!row.password.includes(PASSWORD));
  const token = r.cookie.split('=')[1];
  assert.equal(getStore().sql('SELECT COUNT(*) AS n FROM sessions WHERE token_hash = ?').get(token).n, 0, 'only a hash of the token is stored');
  const wrong = await call(null, 'POST', '/api/auth/login', { username: 'cookie.owner', password: 'not-this-one' }), nobody = await call(null, 'POST', '/api/auth/login', { username: 'nobody', password: 'not-this-one' });
  assert.equal(wrong.status, 401); assert.deepEqual(wrong.data, nobody.data);
  assert.equal((await call(null, 'POST', '/api/auth/login', { username: 'COOKIE.owner', password: PASSWORD })).status, 200);
  await call(r.cookie, 'POST', '/api/auth/logout', {});
  assert.equal((await call(r.cookie, 'GET', '/api/state')).status, 401);
  for (const [username, password, status] of [['ab', PASSWORD, 422], ['ok-name', 'short', 422], ['ok-name', 'password', 422], ['cookie.owner', PASSWORD, 409], ["x' OR 1=1", PASSWORD, 422]]) assert.equal((await call(null, 'POST', '/api/auth/register', { username, password, business: 'X' })).status, status, username);
});
test('guessing a password is slowed down', async () => {
  let last; for (let i = 0; i < 9; i++) last = await call(null, 'POST', '/api/auth/login', { username: 'slow-me', password: 'guess-' + i });
  assert.equal(last.status, 429); assert.ok(Number(last.headers.get('retry-after')) > 0);
});
test('another website cannot act for a signed-in owner', async () => {
  const a = await register('owner-csrf');
  assert.equal((await call(a, 'POST', '/api/transactions', gas('c1'), { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await call(a, 'POST', '/api/transactions', gas('c1'), { Origin: 'null' })).status, 403);
  assert.equal((await call(a, 'POST', '/api/transactions', JSON.stringify(gas('c1')), { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await call(a, 'POST', '/api/transactions', gas('c1'), { Origin: base })).status, 200);
});
test('bad requests get a clear answer and never stop the server (B21, B22)', async () => {
  const a = await register('owner-bad');
  assert.equal((await call(a, 'POST', '/api/transactions', '{"a":')).status, 400);
  assert.equal((await call(a, 'POST', '/api/transactions', '[]')).status, 400);
  assert.equal((await call(a, 'POST', '/api/transactions', { ...gas('x'), notes: 'y'.repeat(300000) })).status, 413);
  for (const id of ['', 'a b', '../x', 'x'.repeat(81), 5, {}]) assert.equal((await call(a, 'POST', '/api/transactions', { ...gas('x'), requestId: id })).status, 422, JSON.stringify(id));
  // a key that is also a JavaScript word used to be answered as "already saved" without saving
  const odd = await call(a, 'POST', '/api/transactions', gas('constructor'));
  assert.equal(odd.data.duplicate, false); assert.equal((await call(a, 'GET', '/api/state')).data.tx.length, 1);
  assert.equal((await call(a, 'POST', '/api/transactions', gas('constructor', 99))).status, 409, 'the same key for another change');
  const raw = line => new Promise(ok => { const s = net.connect(port, 'localhost', () => s.write(`${line}\r\nHost: x\r\nConnection: close\r\n\r\n`)); let out = ''; s.on('data', d => { out += d; }); s.on('close', () => ok(out)); });
  for (const line of ['GET // HTTP/1.1', 'GET //api/state HTTP/1.1', 'GET /%zz HTTP/1.1', 'GET /..%2f..%2fpackage.json HTTP/1.1', 'GET /shared/..%2fbackend/server.js HTTP/1.1', 'GET /shared/%2e%2e/package.json HTTP/1.1']) assert.match(await raw(line), /^HTTP\/1\.1 4\d\d/, line);
  assert.equal((await call(a, 'GET', '/api/session')).status, 200);
});
test('two requests at the same moment with one key save one record', async () => {
  const a = await register('owner-race');
  const all = await Promise.all(Array.from({ length: 8 }, () => call(a, 'POST', '/api/transactions', gas('race'))));
  assert.ok(all.every(r => r.status === 200)); assert.equal(all.filter(r => !r.data.duplicate).length, 1);
  assert.equal((await call(a, 'GET', '/api/state')).data.tx.length, 1);
});
test('pages carry security headers; records are never cached; the offline worker gets a version', async () => {
  const a = await register('owner-head'), page = await call(null, 'GET', '/'), state = await call(a, 'GET', '/api/state');
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/); assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(state.headers.get('cache-control'), 'no-store');
  const sw = (await call(null, 'GET', '/sw.js')).data;
  assert.match(sw, /const VERSION = '[0-9a-f]{12}'/); assert.match(sw, /pathname\.startsWith\('\/api\/'\)/);
  const listed = [...sw.matchAll(/'(\/[\w./-]*)'/g)].map(m => m[1]).filter(f => f !== '/api/' && f !== '/sw.js');
  for (const f of new Set(listed)) assert.equal((await call(null, 'GET', f)).status, 200, f);
  for (const m of page.data.matchAll(/(?:src|href)="(\/[^"]+)"/g)) assert.ok(listed.includes(m[1]), `${m[1]} is not kept for offline use`);
});
test('no key or secret is in a file that the browser can load', () => {
  const root = path.join(__dirname, '..', '..');
  for (const d of ['frontend', 'shared']) for (const f of fs.readdirSync(path.join(root, d)).filter(x => /\.(js|html|css)$/.test(x))) assert.doesNotMatch(fs.readFileSync(path.join(root, d, f), 'utf8'), /API_KEY=|sk-ant-|AIza[\w-]{20}|X-CLIENT-TOKEN/i, f);
});
test('a letter that is split over two network packets arrives whole (B39)', async () => {
  const who = await register('owner-utf8'), body = Buffer.from(JSON.stringify({ ...gas('u1'), name: 'Tšhelete 🍞' })), cut = body.indexOf(0xc5) + 1;
  const status = await new Promise((ok, no) => {
    const c = net.connect(port, 'localhost', () => {
      c.write(`POST /api/transactions HTTP/1.1\r\nHost: localhost:${port}\r\nCookie: ${who}\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n`);
      c.write(body.subarray(0, cut)); setTimeout(() => c.write(body.subarray(cut)), 60);
    });
    c.on('data', d => ok(Number(String(d).split(' ')[1]))); c.on('error', no);
  });
  assert.equal(status < 300, true, String(status));
  assert.equal((await call(who, 'GET', '/api/state')).data.tx[0].name, 'Tšhelete 🍞');
});
