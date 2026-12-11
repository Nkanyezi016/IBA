'use strict';
/* IBA server: serves the frontend and a small JSON API. No dependencies beyond Node 18+. */
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const L = require('./lib');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.IBA_DATA || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'iba.json');
const FRONTEND = path.join(__dirname, '..', 'frontend');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };

let state;

async function load() {
  try {
    state = L.normalize(JSON.parse(await fs.readFile(DATA_FILE, 'utf8')));
  } catch {
    state = L.seed();
    await persist();
  }
}
async function persist() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(state, null, 2));
  await fs.rename(tmp, DATA_FILE); // atomic replace, so a crash cannot leave half a file
}

function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
async function readBody(req) {
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 5e6) throw new L.HttpError(413, 'Request too large.');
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

async function api(req, res, url) {
  const { pathname } = url;
  if (req.method === 'GET' && pathname === '/api/state') return send(res, 200, state);
  if (req.method === 'PUT' && pathname === '/api/state') {
    state = L.normalize(await readBody(req));
    await persist();
    return send(res, 200, state);
  }
  if (req.method === 'POST' && pathname === '/api/batches') {
    const body = await readBody(req);
    L.applyBatch(state, body.productId, body.batches);
    await persist();
    return send(res, 200, state);
  }
  if (req.method === 'POST' && pathname === '/api/purchases') {
    L.applyPurchase(state, await readBody(req));
    await persist();
    return send(res, 200, state);
  }
  if (req.method === 'POST' && pathname === '/api/reset') {
    state = L.seed();
    await persist();
    return send(res, 200, state);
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
    if (err instanceof L.HttpError) return send(res, err.status, { error: err.message });
    console.error(err);
    send(res, 500, { error: 'Something went wrong on the server.' });
  }
});

load().then(() => server.listen(PORT, () => {
  console.log(`IBA running at http://localhost:${PORT}`);
  console.log(`Data file: ${DATA_FILE}`);
}));
