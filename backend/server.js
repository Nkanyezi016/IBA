'use strict';
/* IBA server: serves the frontend and a JSON API. No dependencies beyond Node 18+.
 * Every change goes through one serial queue: the state is copied, the change is applied to the copy,
 * and the copy is saved before it replaces the live state. A failed change leaves the data untouched. */
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const L = require('./lib');
const AI = require('./ai');
const analysis = require('./analysis');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.IBA_DATA || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'iba.json');
const FRONTEND = path.join(__dirname, '..', 'frontend');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };

let state = null;
let queue = Promise.resolve();

async function exists(p) { try { await fs.access(p); return true; } catch { return false; } }
async function writeAtomic(file, text) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  await fs.writeFile(tmp, text);
  await fs.rename(tmp, file); // atomic replace: a crash cannot leave a half-written file
}
async function persist(next) {
  await writeAtomic(DATA_FILE, JSON.stringify(next, null, 2));
}

async function load() {
  if (!(await exists(DATA_FILE))) {
    state = L.seed();
    await persist(state);
    return;
  }
  const raw = JSON.parse(await fs.readFile(DATA_FILE, 'utf8'));
  if (raw.version !== L.VERSION) {
    // Keep the old file untouched before converting, so nothing is lost.
    const backup = path.join(DATA_DIR, `iba.v${raw.version || 'old'}.backup.json`);
    if (!(await exists(backup))) await writeAtomic(backup, JSON.stringify(raw, null, 2));
  }
  state = L.normalize(raw);
  if (raw.version !== L.VERSION) await persist(state);
}

// Runs one change serially. `fn(draft)` edits a copy; the copy is saved, then it becomes the live state.
function change(requestId, fn) {
  const job = queue.then(async () => {
    if (requestId && state.requests[requestId]) return { result: state.requests[requestId].result, state, duplicate: true };
    const draft = structuredClone(state);
    const result = fn(draft);
    if (requestId) {
      draft.requests[requestId] = { result, at: Date.now() };
      const keys = Object.keys(draft.requests);
      for (const k of keys.slice(0, Math.max(0, keys.length - L.KEEP_REQUESTS))) delete draft.requests[k];
    }
    L.normalize(draft); // validates the shape; throws if it would be invalid
    await persist(draft);
    state = draft;
    return { result, state };
  });
  queue = job.catch(() => {});
  return job;
}

function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
async function readBody(req) {
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 8e6) throw new L.HttpError(413, 'Request too large.');
  }
  try { return data ? JSON.parse(data) : {}; }
  catch { throw new L.HttpError(400, 'Invalid JSON.'); }
}
function range(url) {
  const from = url.searchParams.get('from'), to = url.searchParams.get('to');
  const ok = v => !v || /^\d{4}-\d{2}-\d{2}$/.test(v);
  if (!ok(from) || !ok(to)) throw new L.HttpError(400, 'Dates must look like YYYY-MM-DD.');
  return { from: from || '', to: to || '' };
}
const reqId = body => (typeof body.requestId === 'string' && body.requestId.length <= 80) ? body.requestId : null;
const sendChange = (res, job, status = 200) => job.then(({ result, state: s, duplicate }) =>
  send(res, status, { result, state: s, duplicate: !!duplicate }));

async function api(req, res, url) {
  const { pathname } = url;
  const m = (method, re) => req.method === method && re.exec(pathname);
  if (req.method === 'GET' && pathname === '/api/state') return send(res, 200, state);

  // AI features (read-only: they never change records; record changes still go through the operations above)
  if (req.method === 'GET' && pathname === '/api/ai/status') return send(res, 200, AI.status());
  if (req.method === 'GET' && pathname === '/api/analysis') return send(res, 200, analysis.buildContext(state));
  if (req.method === 'POST' && pathname === '/api/ai/extract') {
    // Understands a message as a proposed record. Read-only: the owner must confirm before anything is saved.
    const body = await readBody(req);
    return send(res, 200, await AI.extract({ message: body.message, date: body.date }, state));
  }
  if (req.method === 'POST' && pathname === '/api/ai/chat') {
    const body = await readBody(req);
    return send(res, 200, await AI.chat(body, state));
  }
  if (req.method === 'POST' && pathname === '/api/ai/translate') {
    const body = await readBody(req);
    const text = String(body.text || '').slice(0, 2000);
    if (!text.trim()) throw new L.HttpError(422, 'Enter some text to translate.');
    return send(res, 200, { text: await AI.translate(text, body.from, body.to) });
  }
  if (req.method === 'POST' && pathname === '/api/ai/transcribe') {
    const body = await readBody(req);
    return send(res, 200, await AI.transcribe(body.audio, body.mime, body.lang));
  }

  if (req.method === 'GET' && pathname === '/api/records') {
    const { from, to } = range(url);
    return send(res, 200, L.records(state, from, to));
  }
  if (req.method === 'GET' && pathname === '/api/records.csv') {
    const { from, to } = range(url);
    const name = `IBA-records${from ? '-' + from : ''}${to ? '-to-' + to : ''}.csv`;
    return send(res, 200, '﻿' + L.toCSV(L.records(state, from, to)), 'text/csv; charset=utf-8',
      { 'Content-Disposition': `attachment; filename="${name}"` });
  }
  if (req.method === 'GET' && pathname === '/api/shopping') {
    let targets = {};
    try { targets = JSON.parse(url.searchParams.get('targets') || '{}'); } catch { throw new L.HttpError(400, 'Targets are not valid.'); }
    return send(res, 200, L.shopping(state, url.searchParams.get('day') || '', url.searchParams.get('budget') || '', targets));
  }
  if (req.method === 'GET' && pathname === '/api/history') {
    const movements = [...state.movements].sort((a, b) => b.ts - a.ts).slice(0, 300);
    return send(res, 200, {
      movements,
      checks: [...state.checks].reverse().slice(0, 100),
      purchases: [...state.purchases].reverse().slice(0, 100),
      productions: [...state.productions].reverse().slice(0, 100),
      tx: [...state.tx].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 300)
    });
  }

  // Writes: every one returns { result, state }.
  if (req.method === 'POST' && pathname === '/api/reset') {
    const body = await readBody(req);
    if (body.confirm !== 'RESET') throw new L.HttpError(422, 'Type RESET to confirm.');
    const job = queue.then(async () => {
      const backup = path.join(DATA_DIR, `iba.before-reset-${Date.now()}.json`);
      await writeAtomic(backup, JSON.stringify(state, null, 2));
      const fresh = L.seed();
      await persist(fresh);
      state = fresh;
      return { result: { reset: true, backup }, state };
    });
    queue = job.catch(() => {});
    return sendChange(res, job);
  }

  if (req.method === 'POST' && pathname === '/api/sales') {
    const body = await readBody(req);
    return sendChange(res, change(reqId(body), d => L.recordSale(d, body)));
  }
  if (req.method === 'POST' && pathname === '/api/transactions') {
    const body = await readBody(req);
    return sendChange(res, change(reqId(body), d => L.addEntry(d, body)));
  }
  if (req.method === 'POST' && pathname === '/api/purchases') {
    const body = await readBody(req);
    return sendChange(res, change(reqId(body), d => L.purchase(d, body)));
  }
  if (req.method === 'POST' && pathname === '/api/stock-checks') {
    const body = await readBody(req);
    return sendChange(res, change(reqId(body), d => L.stockCheck(d, body)));
  }
  if (req.method === 'POST' && pathname === '/api/batches') {
    const body = await readBody(req);
    return sendChange(res, change(reqId(body), d => L.batch(d, body)));
  }
  if (req.method === 'POST' && pathname === '/api/ingredients') {
    const body = await readBody(req);
    return sendChange(res, change(reqId(body), d => L.createIngredient(d, body)));
  }
  if (req.method === 'POST' && pathname === '/api/demo-menu') {
    const body = await readBody(req);
    return sendChange(res, change(reqId(body), d => L.addDemoMenu(d)));
  }
  if (req.method === 'POST' && pathname === '/api/products') {
    const body = await readBody(req);
    return sendChange(res, change(reqId(body), d => L.createProduct(d, body)));
  }
  let r;
  if ((r = m('PUT', /^\/api\/ingredients\/([\w-]+)$/))) {
    const body = await readBody(req);
    return sendChange(res, change(reqId(body), d => L.updateIngredient(d, r[1], body)));
  }
  if ((r = m('DELETE', /^\/api\/ingredients\/([\w-]+)$/))) {
    const body = await readBody(req);
    return sendChange(res, change(reqId(body), d => { L.deleteIngredient(d, r[1]); return { deleted: r[1] }; }));
  }
  if ((r = m('PUT', /^\/api\/products\/([\w-]+)$/))) {
    const body = await readBody(req);
    return sendChange(res, change(reqId(body), d => L.updateProduct(d, r[1], body)));
  }
  if ((r = m('DELETE', /^\/api\/products\/([\w-]+)$/))) {
    const body = await readBody(req);
    return sendChange(res, change(reqId(body), d => { L.deleteProduct(d, r[1]); return { deleted: r[1] }; }));
  }
  if ((r = m('PUT', /^\/api\/transactions\/([\w-]+)$/))) {
    const body = await readBody(req);
    return sendChange(res, change(reqId(body), d => L.updateTransaction(d, r[1], body)));
  }
  if ((r = m('DELETE', /^\/api\/transactions\/([\w-]+)$/))) {
    const body = await readBody(req);
    return sendChange(res, change(reqId(body), d => { L.deleteTransaction(d, r[1]); return { deleted: r[1] }; }));
  }
  throw new L.HttpError(404, 'Not found.');
}

async function staticFile(res, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
  const file = path.resolve(FRONTEND, rel);
  if (!file.startsWith(FRONTEND + path.sep)) return send(res, 403, 'Forbidden', 'text/plain');
  try {
    const body = await fs.readFile(file);
    return send(res, 200, body, MIME[path.extname(file)] || 'application/octet-stream');
  } catch {
    return send(res, 404, 'Not found', 'text/plain');
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) await api(req, res, url);
    else await staticFile(res, url.pathname);
  } catch (err) {
    if (err instanceof L.HttpError) return send(res, err.status, { error: err.message, ...(err.extra || {}) });
    console.error(err);
    send(res, 500, { error: 'Something went wrong on the server. Your data was not changed.' });
  }
});

module.exports = { server, load, DATA_FILE };

if (require.main === module) {
  load().then(() => server.listen(PORT, () => {
    console.log(`IBA running at http://localhost:${PORT}`);
    console.log(`Data file: ${DATA_FILE}`);
  }));
}
