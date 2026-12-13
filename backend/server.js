'use strict';
/* IBA server: serves the app and a JSON API. Uses only Node's built-in modules (Node 22.13 or newer, for SQLite).
 * Every /api route except sign-in needs a session, and a session can only reach its own business.
 * Every change runs the shared rules on a copy and is saved completely, or not at all (see db.js). */
const http = require('node:http');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const L = require('./lib');
const AI = require('./ai');
const assistant = require('./assistant');
const analysis = require('./analysis');
const forecasting = require('../shared/forecast');
const { readConfig } = require('./config');
const { Store } = require('./db');
const { Auth, Limiter, readToken, cookie } = require('./auth');

const config = readConfig();
const { dataDir: DATA_DIR, dbFile: DB_FILE } = config;
const FRONTEND = path.join(__dirname, '..', 'frontend');
const SHARED = path.join(__dirname, '..', 'shared');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json; charset=utf-8', '.ico': 'image/x-icon' };
const SECURITY = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()'
};
const BODY_LIMIT = 256 * 1024, AUDIO_LIMIT = 7 * 1024 * 1024;
const MINUTE = 60000, HOUR = 60 * MINUTE;
const gzip = promisify(zlib.gzip);

let store = null, auth = null;
const limits = new Limiter();

async function load() {
  if (store) return;
  store = new Store(DB_FILE, { onMigrate: copy => console.log(`The data file was updated. A copy of the old one is at ${copy}`) });
  auth = new Auth(store);
  store.cleanup();
  store.dailyBackup();
}

/* ---------- requests and replies ---------- */
async function send(req, res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  let data = typeof body === 'string' || Buffer.isBuffer(body) ? Buffer.from(body) : Buffer.from(JSON.stringify(body));
  const headers = { ...SECURITY, 'Content-Type': type, 'Cache-Control': 'no-store', ...extra };
  if (data.length > 1500 && /text|json|javascript|svg/.test(type) && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    data = await gzip(data);
    Object.assign(headers, { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
  }
  res.writeHead(status, { ...headers, 'Content-Length': data.length });
  res.end(req.method === 'HEAD' ? undefined : data);
}
async function readBody(req, limit = BODY_LIMIT) {
  if (Number(req.headers['content-length']) > limit) throw new L.HttpError(413, 'Request too large.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new L.HttpError(413, 'Request too large.');
    chunks.push(chunk);
  }
  if (!size) return {};
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw new L.HttpError(415, 'Send the request as JSON.');
  let body;
  try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw new L.HttpError(400, 'Invalid JSON.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new L.HttpError(400, 'Invalid JSON.');
  return body;
}
function requestId(body) {
  if (body.requestId == null) return null;
  if (typeof body.requestId !== 'string' || !/^[\w-]{1,80}$/.test(body.requestId)) throw new L.HttpError(422, 'The request id is not valid.');
  return body.requestId;
}
// Same change, same fingerprint, whatever order the fields arrive in.
const canonical = v => (Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])) : v);
const visitor = req => (config.trustProxy && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress || 'unknown';
// A page on another website must not be able to act for a signed-in owner.
function checkOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return;
  let host = null;
  try { host = new URL(origin).host; } catch { /* "null" or damaged */ }
  if (host !== req.headers.host) throw new L.HttpError(403, 'This request came from another website and was refused.');
}

/* ---------- sign-in ---------- */
const about = s => ({ signedIn: !!s, demoAvailable: config.demo, signupAvailable: config.signup, today: L.today(), ...(s ? { username: s.username, business: { id: s.business.id, name: s.business.name, type: s.business.type, demo: s.business.demo, rev: s.business.rev } } : {}) });
async function account(req, res, pathname) {
  const ip = visitor(req), old = readToken(req);
  if (req.method === 'GET' && pathname === '/api/session') return send(req, res, 200, about(auth.session(old)));
  if (req.method !== 'POST') return false;
  const start = (userId, business, demo) => {
    if (old) auth.close(old); // a new sign-in never continues an old session
    const { token, maxAge } = auth.open(userId, business.id, demo);
    return send(req, res, 200, about(auth.session(token)), undefined, { 'Set-Cookie': cookie(token, maxAge, config.secureCookies) });
  };
  if (pathname === '/api/auth/login') {
    const body = await readBody(req), key = `login:${ip}:${String(body.username || '').trim().toLowerCase().slice(0, 40)}`;
    const slow = 'Too many tries. Wait 15 minutes and try again.';
    limits.take(`login:${ip}`, 60, 15 * MINUTE, slow);
    limits.take(key, 8, 15 * MINUTE, slow);
    const r = await auth.login(body);
    if (!config.demo && String(body.username).trim().toLowerCase() === L.accountOf().email) throw new L.HttpError(403, 'The demo is switched off on this server.');
    limits.clear(key);
    return start(r.userId, r.business, false);
  }
  if (pathname === '/api/auth/register') {
    if (!config.signup) throw new L.HttpError(403, 'New accounts are switched off on this server.');
    const body = await readBody(req);
    limits.take(`register:${ip}`, 10, HOUR, 'Too many new accounts from this connection. Try again later.');
    const r = await auth.register(body);
    return start(r.userId, r.business, false);
  }
  if (pathname === '/api/demo') {
    await readBody(req);
    if (!config.demo) throw new L.HttpError(403, 'The demo is switched off on this server.');
    limits.take(`demo:${ip}`, 20, HOUR, 'Too many demos from this connection. Try again later.');
    return start(null, store.createBusiness({ ...L.BUSINESS, demo: true, state: L.seed() }), true);
  }
  if (pathname === '/api/auth/logout') {
    await readBody(req);
    auth.close(old);
    return send(req, res, 200, about(null), undefined, { 'Set-Cookie': cookie('', 0, config.secureCookies) });
  }
  return false;
}

/* ---------- API ---------- */
const RECENT = { movements: 300, checks: 100, purchases: 150, productions: 150 };
// What the app needs for its screens. Long stock history is cut to the newest part; money entries are always complete.
function forBrowser(state, rev) {
  const out = { ...state, rev };
  for (const [k, n] of Object.entries(RECENT)) out[k] = state[k].slice(-n);
  return out;
}
function range(url) { return L.checkRange(url.searchParams.get('from'), url.searchParams.get('to')); }

async function api(req, res, url) {
  const { pathname } = url;
  if (req.method !== 'GET') checkOrigin(req);
  if ((await account(req, res, pathname)) !== false) return undefined;
  const session = auth.session(readToken(req));
  if (!session) throw new L.HttpError(401, 'Please sign in first.', { code: 'signed-out' });
  const { business } = session, id = business.id;
  const reply = (status, body, type, extra) => send(req, res, status, body, type, extra);
  // Saved-up offline changes say which business they belong to. They must never land in another one.
  const claimed = req.headers['x-iba-business'];
  if (claimed && claimed !== id) throw new L.HttpError(409, 'You are signed in to a different business now. Nothing was saved.', { code: 'business-changed' });

  if (req.method === 'GET') {
    const { state, rev } = store.entry(id);
    switch (pathname) {
      case '/api/state': return reply(200, forBrowser(state, rev));
      case '/api/analysis': return reply(200, analysis.buildContext(state));
      case '/api/forecast': return reply(200, forecasting.forecast(state));
      case '/api/records': { const { from, to } = range(url); return reply(200, L.records(state, from, to)); }
      case '/api/records.csv': {
        const { from, to } = range(url);
        const name = `IBA-${business.demo ? 'DEMO-' : ''}records${from ? '-' + from : ''}${to ? '-to-' + to : ''}.csv`;
        return reply(200, '﻿' + L.toCSV(L.records(state, from, to)), 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="${name}"` });
      }
      case '/api/shopping': {
        let targets;
        try { targets = JSON.parse(url.searchParams.get('targets') || '{}'); } catch { throw new L.HttpError(400, 'Targets are not valid.'); }
        const day = L.dateOr(url.searchParams.get('day'), L.addDays(L.today(), 1));
        return reply(200, L.shopping(state, day, url.searchParams.get('budget') || '', targets, forecasting.demandFor(forecasting.forecast(state), day)));
      }
      case '/api/history': return reply(200, {
        movements: state.movements.slice(-1000).reverse(), checks: state.checks.slice(-200).reverse(),
        purchases: state.purchases.slice(-200).reverse(), productions: state.productions.slice(-200).reverse()
      });
      case '/api/ai/status': await AI.verify(); return reply(200, AI.status());
      default: throw new L.HttpError(404, 'Not found.');
    }
  }
  if (req.method === 'POST' && pathname === '/api/assistant') {
    const body = await readBody(req);
    limits.take(`ai:${id}`, 20, MINUTE, 'You are sending messages very fast. Wait a moment and try again.');
    return reply(200, await assistant.reply(body, store.state(id)));
  }
  if (req.method === 'POST' && pathname === '/api/products/draft') { // only prepares the form: saving is a separate step
    const body = await readBody(req);
    limits.take(`ai:${id}`, 20, MINUTE, 'You are sending messages very fast. Wait a moment and try again.');
    return reply(200, await assistant.draftProduct(body, store.state(id)));
  }
  if (req.method === 'POST' && pathname === '/api/ai/transcribe') {
    limits.take(`voice:${id}`, 10, MINUTE, 'You are sending recordings very fast. Wait a moment and try again.');
    const body = await readBody(req, AUDIO_LIMIT);
    return reply(200, await AI.transcribe(body.audio, body.mime, body.lang));
  }

  /* ---------- changes: every one returns the result and the rows that changed ---------- */
  const demoOnly = () => { if (!business.demo) throw new L.HttpError(403, 'This is only possible in the demo. Your real records were not changed.'); };
  let run = null;
  if (req.method === 'POST' && pathname === '/api/reset') {
    run = body => {
      demoOnly();
      if (body.confirm !== 'RESET') throw new L.HttpError(422, 'Type RESET to confirm.');
      limits.take(`reset:${id}`, 10, HOUR);
      fsSync.writeFileSync(path.join(DATA_DIR, `iba.before-reset-${Date.now()}.json`), JSON.stringify(store.state(id), null, 2), { flag: 'wx' });
      return draft => { const { requests, ...fresh } = L.seed(); Object.assign(draft, fresh); return { reset: true }; };
    };
  } else if (req.method === 'POST' && pathname === '/api/demo-menu') run = () => { demoOnly(); return draft => L.addDemoMenu(draft); };
  else if (L.findRoute(req.method, pathname)) run = body => draft => L.applyChange(draft, req.method, pathname, body);
  if (!run) throw new L.HttpError(404, 'Not found.');
  const body = await readBody(req), key = requestId(body);
  limits.take(`write:${id}`, 300, MINUTE);
  const { result, duplicate, rev, baseRev, changes } = store.change(id, key, `${req.method} ${pathname} ${JSON.stringify(canonical(body))}`, run(body));
  return reply(200, { result, duplicate, rev, baseRev, changes });
}

/* ---------- app files ---------- */
// The service worker gets a new version whenever any file of the app changes, so phones replace their offline copy.
async function appVersion() {
  const hash = crypto.createHash('sha256');
  for (const root of [FRONTEND, SHARED]) {
    for (const f of (await fs.readdir(root, { recursive: true, withFileTypes: true })).filter(x => x.isFile()).map(x => path.join(x.parentPath, x.name)).sort()) hash.update(path.relative(root, f)).update(await fs.readFile(f));
  }
  return hash.digest('hex').slice(0, 12);
}
async function staticFile(req, res, pathname) {
  if (!['GET', 'HEAD'].includes(req.method)) return send(req, res, 405, 'Method not allowed', 'text/plain');
  let rel;
  try { rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1)); } catch { return send(req, res, 400, 'Bad request', 'text/plain'); }
  const [root, name] = rel.startsWith('shared/') ? [SHARED, rel.slice(7)] : [FRONTEND, rel];
  const file = path.resolve(root, name);
  if (rel.includes('\0') || !file.startsWith(root + path.sep) || !MIME[path.extname(file)]) return send(req, res, 404, 'Not found', 'text/plain');
  if (rel === 'sw.js') return send(req, res, 200, (await fs.readFile(file, 'utf8')).replace('__VERSION__', await appVersion()), MIME['.js'], { 'Cache-Control': 'no-cache' });
  try {
    const { mtimeMs, size } = await fs.stat(file), etag = `"${size.toString(36)}-${Math.floor(mtimeMs).toString(36)}"`;
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ...SECURITY, ETag: etag }); return res.end(); }
    return await send(req, res, 200, await fs.readFile(file), MIME[path.extname(file)], { 'Cache-Control': 'no-cache', ETag: etag });
  } catch { return send(req, res, 404, 'Not found', 'text/plain'); }
}

const server = http.createServer(async (req, res) => {
  try {
    let url;
    try { url = new URL('http://localhost' + (req.url.startsWith('/') ? req.url : '/')); } catch { throw new L.HttpError(400, 'Bad request.'); }
    if (url.pathname.startsWith('/api/')) await api(req, res, url);
    else await staticFile(req, res, url.pathname);
  } catch (err) {
    if (res.headersSent) return res.destroy();
    const known = err instanceof L.HttpError;
    if (!known) console.error(err);
    const { problems, ...extra } = (known && err.extra) || {};
    await send(req, res, known ? err.status : 500, known ? { error: err.message, ...extra } : { error: 'Something went wrong on the server. Your data was not changed.' }, undefined,
      { ...(extra.retryAfter ? { 'Retry-After': String(extra.retryAfter) } : {}), ...(known && err.status === 413 ? { Connection: 'close' } : {}) }).catch(() => res.destroy());
  }
  return undefined;
});
server.requestTimeout = 60000;

// demoAccount: 'keep' or 'reset' also prepares the demo account (npm run demo).
function start({ demoAccount = null } = {}) {
  if (config.problems.length) {
    console.error('IBA cannot start. Fix these settings (see .env.example):\n' + config.problems.map(p => '  - ' + p).join('\n'));
    process.exit(1);
  }
  server.on('error', err => {
    console.error(err.code === 'EADDRINUSE' ? `Port ${config.port} is already in use. Stop the other program, or choose another port with PORT.` : err.message);
    process.exit(1);
  });
  load().then(async () => {
    const prepare = async reset => {
      const r = await L.ensureDemoAccount(store, auth, { reset });
      console.log(`Demo account ${r.email} (${r.business}): ${{ new: 'created with sample records', kept: 'ready, records kept as they are', refreshed: 'sample records moved to today', reset: 'sample records put back' }[r.done]}.`);
    };
    if (demoAccount) await prepare(demoAccount === 'reset');
    else if (config.demoAccount) {
      // A server that stays on also needs sales for "today". Records that somebody changed are never touched.
      const keep = () => prepare(false).catch(err => console.error(err.message));
      await keep(); setInterval(keep, 6 * HOUR).unref();
    }
    server.listen(config.port, () => {
      const ai = AI.status();
      console.log(`IBA running at http://localhost:${server.address().port}`);
      console.log(`Data file: ${DB_FILE}`);
      console.log(`AI answers: ${ai.advice ? 'key found' : 'off (simple rules are used)'}. Voice: ${ai.transcribe ? 'key found' : 'off (the browser may offer its own)'}. Demo: ${config.demo ? 'on' : 'off'}.`);
      const old = path.join(DATA_DIR, 'iba.json');
      if (fsSync.existsSync(old)) console.log(`An older data file was found: ${old}\n  To move it into your account, see "Move old records" in README.md. The file has not been changed.`);
    });
    setInterval(() => { try { store.cleanup(); store.dailyBackup(); } catch (err) { console.error('Clean-up failed:', err.message); } }, 6 * HOUR).unref();
    const stop = () => { server.close(() => { store.close(); process.exit(0); }); setTimeout(() => process.exit(0), 3000).unref(); };
    process.on('SIGINT', stop); process.on('SIGTERM', stop);
  }).catch(err => { console.error(err.message); process.exit(1); });
}
module.exports = { server, load, start, DB_FILE, getStore: () => store };
if (require.main === module) start();
