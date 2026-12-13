'use strict';
/* Storage. One SQLite file (built into Node, no packages) holds every business.
 * The rules in shared/domain.js work on one business as a plain object. This file loads that object from the tables,
 * lets a change run on a copy, checks the result, and saves only the rows that changed in one transaction.
 * If any step fails, nothing is saved. Money is stored in whole cents, and prices per unit in 1/10 000 rand. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const D = require('../shared/domain');

const KEEP_KEYS_MS = 180 * 86400000; // how long a repeated request is recognised
const CACHE_SIZE = 200;

/* ---------- tables. Each entry in MIGRATIONS moves the file one version up; never edit an old one ---------- */
const own = `seq INTEGER PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE, id TEXT NOT NULL`;
const later = 'DEFERRABLE INITIALLY DEFERRED';
const ref = (column, table) => `FOREIGN KEY (business_id, ${column}) REFERENCES ${table}(business_id, id) ${later}`;
const MIGRATIONS = [`
CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE businesses (id TEXT PRIMARY KEY, owner_id TEXT REFERENCES users(id), name TEXT NOT NULL, is_demo INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE INDEX businesses_owner ON businesses(owner_id);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id) ON DELETE CASCADE, business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX sessions_business ON sessions(business_id);
CREATE TABLE business_settings (business_id TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE, target_margin INTEGER NOT NULL CHECK (target_margin BETWEEN 0 AND 90));
CREATE TABLE trading_days (business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE, date TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('closed','zero','partial')), PRIMARY KEY (business_id, date));
CREATE TABLE customers (${own}, name TEXT NOT NULL, UNIQUE (business_id, id));
CREATE TABLE ingredients (${own}, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT '', tracking TEXT NOT NULL CHECK (tracking IN ('exact','package','approx')), unit TEXT NOT NULL,
  on_hand REAL CHECK (on_hand IS NULL OR on_hand >= 0), level TEXT, pack_size INTEGER, pack_label TEXT, min_qty REAL, avg_cost_e4 INTEGER, last_price_e4 INTEGER, est_price_e4 INTEGER,
  legacy_cost INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, UNIQUE (business_id, id));
CREATE TABLE products (${own}, name TEXT NOT NULL, price_cents INTEGER NOT NULL CHECK (price_cents > 0), prep TEXT NOT NULL CHECK (prep IN ('made','batch')), batch_size INTEGER NOT NULL CHECK (batch_size >= 1),
  packaging_cents INTEGER NOT NULL DEFAULT 0, extra_cents INTEGER NOT NULL DEFAULT 0, finished INTEGER NOT NULL DEFAULT 0 CHECK (finished >= 0), finished_cost_e4 INTEGER, archived INTEGER NOT NULL DEFAULT 0, UNIQUE (business_id, id));
CREATE TABLE recipe_items (business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE, product_id TEXT NOT NULL, pos INTEGER NOT NULL, ingredient_id TEXT NOT NULL, qty REAL NOT NULL CHECK (qty > 0), unit TEXT,
  PRIMARY KEY (business_id, product_id, pos), ${ref('product_id', 'products')}, ${ref('ingredient_id', 'ingredients')});
CREATE TABLE purchases (${own}, date TEXT NOT NULL, method TEXT NOT NULL, supplier TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', total_cents INTEGER, known_total_cents INTEGER NOT NULL, tx_id TEXT, UNIQUE (business_id, id));
CREATE TABLE purchase_lines (business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE, purchase_id TEXT NOT NULL, pos INTEGER NOT NULL, ingredient_id TEXT NOT NULL, name TEXT NOT NULL, qty REAL NOT NULL, packs REAL, unit TEXT, total_cents INTEGER, unit_price_e4 INTEGER, before_json TEXT,
  PRIMARY KEY (business_id, purchase_id, pos), ${ref('purchase_id', 'purchases')}, ${ref('ingredient_id', 'ingredients')});
CREATE TABLE transactions (${own}, type TEXT NOT NULL CHECK (type IN ('sale','credit','repayment','expense','purchase','debt')), name TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), method TEXT NOT NULL CHECK (method IN ('Cash','Card','EFT','Credit')),
  date TEXT NOT NULL, customer_id TEXT, cost_cents INTEGER, qty INTEGER, product_id TEXT, purchase_id TEXT, incomplete INTEGER, UNIQUE (business_id, id),
  ${ref('customer_id', 'customers')}, ${ref('product_id', 'products')}, ${ref('purchase_id', 'purchases')});
CREATE INDEX transactions_date ON transactions(business_id, date);
CREATE TABLE productions (${own}, product_id TEXT NOT NULL, product_name TEXT NOT NULL, batches REAL NOT NULL, produced REAL NOT NULL, date TEXT NOT NULL, cost_cents INTEGER, unit_cost_e4 INTEGER, legacy INTEGER, UNIQUE (business_id, id));
CREATE TABLE stock_checks (${own}, date TEXT NOT NULL, lines_json TEXT NOT NULL, UNIQUE (business_id, id));
CREATE TABLE stock_movements (${own}, ts INTEGER NOT NULL, date TEXT NOT NULL, kind TEXT NOT NULL, ingredient_id TEXT, product_id TEXT, qty REAL NOT NULL, ref_id TEXT, exact INTEGER, unit TEXT, note TEXT, UNIQUE (business_id, id),
  ${ref('ingredient_id', 'ingredients')}, ${ref('product_id', 'products')});
CREATE TABLE idempotency_keys (business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE, key TEXT NOT NULL, request_hash TEXT NOT NULL, result_json TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (business_id, key));
-- Credit sales, old debts and repayments per customer, read straight from the entries so it can never disagree with them.
CREATE VIEW credit_ledger AS SELECT t.business_id, c.name AS customer, t.date, t.type, CASE WHEN t.type = 'repayment' THEN -t.amount_cents ELSE t.amount_cents END AS change_cents, t.id AS transaction_id
  FROM transactions t JOIN customers c ON c.business_id = t.business_id AND c.id = t.customer_id WHERE t.type IN ('credit','debt','repayment');
`, `
-- A recipe can hold an amount that is not known yet (qty empty) or only estimated. An ingredient can be not counted yet.
CREATE TABLE recipe_items_new (business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE, product_id TEXT NOT NULL, pos INTEGER NOT NULL, ingredient_id TEXT NOT NULL, qty REAL CHECK (qty IS NULL OR qty > 0), unit TEXT, est INTEGER,
  PRIMARY KEY (business_id, product_id, pos), ${ref('product_id', 'products')}, ${ref('ingredient_id', 'ingredients')});
INSERT INTO recipe_items_new (business_id, product_id, pos, ingredient_id, qty, unit) SELECT business_id, product_id, pos, ingredient_id, qty, unit FROM recipe_items;
DROP TABLE recipe_items;
ALTER TABLE recipe_items_new RENAME TO recipe_items;
ALTER TABLE ingredients ADD COLUMN counted INTEGER;
ALTER TABLE products ADD COLUMN note TEXT;
ALTER TABLE businesses ADD COLUMN type TEXT;
`];

/* ---------- fields <-> columns. Kinds: t text, n number, m money in cents, u unit price in e4, b yes/no, j JSON. "?" = leave out when empty ---------- */
const MAP = {
  stock: { table: 'ingredients', cols: [['name', 't'], ['category', 't'], ['tracking', 't'], ['unit', 't'], ['onHand', 'n', 'on_hand'], ['level', 't'], ['packSize', 'n?', 'pack_size'], ['packLabel', 't?', 'pack_label'], ['minQty', 'n', 'min_qty'], ['avgCost', 'u', 'avg_cost_e4'], ['lastPrice', 'u', 'last_price_e4'], ['estPrice', 'u', 'est_price_e4'], ['legacyCost', 'b', 'legacy_cost'], ['archived', 'b'], ['counted', 'b?']] },
  products: { table: 'products', cols: [['name', 't'], ['price', 'm', 'price_cents'], ['prep', 't'], ['batchSize', 'n', 'batch_size'], ['packagingCost', 'm', 'packaging_cents'], ['extraCost', 'm', 'extra_cents'], ['finished', 'n'], ['finishedCost', 'u', 'finished_cost_e4'], ['archived', 'b'], ['note', 't?']],
    child: { field: 'batchIngredients', table: 'recipe_items', parent: 'product_id', cols: [['stockId', 't', 'ingredient_id'], ['qty', 'n'], ['unit', 't'], ['est', 'b?']] } },
  purchases: { table: 'purchases', cols: [['date', 't'], ['method', 't'], ['supplier', 't'], ['notes', 't'], ['total', 'm', 'total_cents'], ['knownTotal', 'm', 'known_total_cents'], ['txId', 't?', 'tx_id']],
    child: { field: 'lines', table: 'purchase_lines', parent: 'purchase_id', cols: [['stockId', 't', 'ingredient_id'], ['name', 't'], ['qty', 'n'], ['packs', 'n'], ['unit', 't'], ['total', 'm', 'total_cents'], ['unitPrice', 'u', 'unit_price_e4'], ['before', 'j?', 'before_json']] } },
  tx: { table: 'transactions', cols: [['type', 't'], ['name', 't'], ['amount', 'm', 'amount_cents'], ['method', 't'], ['date', 't'], ['customer', 'c', 'customer_id'], ['cost', 'm', 'cost_cents'], ['qty', 'n?'], ['productId', 't?', 'product_id'], ['purchaseId', 't?', 'purchase_id'], ['incomplete', 'b?']] },
  productions: { table: 'productions', cols: [['productId', 't', 'product_id'], ['productName', 't', 'product_name'], ['batches', 'n'], ['produced', 'n'], ['date', 't'], ['cost', 'm', 'cost_cents'], ['unitCost', 'u', 'unit_cost_e4'], ['legacy', 'b?']] },
  checks: { table: 'stock_checks', cols: [['date', 't'], ['lines', 'j', 'lines_json']] },
  movements: { table: 'stock_movements', cols: [['ts', 'n'], ['date', 't'], ['kind', 't'], ['ingredientId', 't?', 'ingredient_id'], ['productId', 't?', 'product_id'], ['qty', 'n'], ['refId', 't', 'ref_id'], ['exact', 'b'], ['unit', 't?'], ['note', 't?']] }
};
const column = c => c[2] || c[0];
const NOT_NULL_TEXT = new Set(['category', 'supplier', 'notes']);
function encode(kind, v, field) {
  const k = kind[0];
  if (k === 'c') return v ? D.customerKey(v) : null;
  if (k === 'b') return v == null ? (kind[1] ? null : 0) : v ? 1 : 0;
  if (v == null) return k === 't' && NOT_NULL_TEXT.has(field) ? '' : null;
  return k === 'm' ? D.cents(v) : k === 'u' ? Math.round(D.r4(v) * 10000) : k === 'j' ? JSON.stringify(v) : k === 'n' ? Number(v) : String(v);
}
function decode(kind, v, customers) {
  const k = kind[0];
  if (k === 'c') return v == null ? '' : customers.get(v);
  if (v == null) return null;
  return k === 'm' ? v / 100 : k === 'u' ? v / 10000 : k === 'j' ? JSON.parse(v) : k === 'b' ? v === 1 : v;
}
function toObject(cols, row, customers) {
  const out = {};
  for (const c of cols) { const v = decode(c[1], row[column(c)], customers); if (v != null || !c[1].endsWith('?')) out[c[0]] = v; }
  return out;
}

class Store {
  constructor(file, { onMigrate } = {}) {
    this.file = file;
    this.cache = new Map();
    this.prepared = new Map();
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    const existed = file !== ':memory:' && fs.existsSync(file) && fs.statSync(file).size > 0;
    try {
      this.db = new DatabaseSync(file);
      const check = this.db.prepare('PRAGMA quick_check').get();
      if (Object.values(check)[0] !== 'ok') throw new Error(Object.values(check)[0]);
    } catch (err) {
      try { this.db.close(); } catch { /* it never opened */ }
      throw Object.assign(new Error(`The data file ${file} is damaged or is not an IBA database (${err.message}). It was not changed. Move it to a safe place, then copy the newest file from the "backups" folder next to it to ${path.basename(file)} and start again.`), { code: 'IBA_DB_DAMAGED' });
    }
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
    const from = this.db.prepare('PRAGMA user_version').get().user_version;
    if (from > MIGRATIONS.length) { this.db.close(); throw new Error(`The data file was made by a newer version of IBA (version ${from}). Update IBA before opening it.`); }
    if (from < MIGRATIONS.length) {
      if (existed && from > 0) { const copy = this.backup(`before-v${MIGRATIONS.length}`); if (onMigrate) onMigrate(copy); }
      this.transaction(() => { for (let v = from; v < MIGRATIONS.length; v++) this.db.exec(MIGRATIONS[v]); this.db.exec(`PRAGMA user_version = ${MIGRATIONS.length}`); });
    }
  }
  close() { this.db.close(); }
  sql(text) { let s = this.prepared.get(text); if (!s) { s = this.db.prepare(text); this.prepared.set(text, s); } return s; }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); this.db.exec('COMMIT'); return r; }
    catch (err) { try { this.db.exec('ROLLBACK'); } catch { /* SQLite already rolled back */ } throw err; }
  }
  // A complete, consistent copy of the database, safe to take while the server runs.
  backup(label) {
    const dir = path.join(path.dirname(this.file), 'backups');
    fs.mkdirSync(dir, { recursive: true });
    let file, n = 0;
    do { file = path.join(dir, `iba-${label}${n ? '-' + n : ''}.db`); n++; } while (fs.existsSync(file));
    this.db.prepare('VACUUM INTO ?').run(file);
    return file;
  }
  // Keeps one copy per day on which the server was started, and the newest 14 of them.
  dailyBackup() {
    const dir = path.join(path.dirname(this.file), 'backups'), name = `iba-day-${D.today()}.db`;
    if (fs.existsSync(path.join(dir, name))) return null;
    const made = this.backup(`day-${D.today()}`);
    const daily = fs.readdirSync(dir).filter(f => /^iba-day-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
    for (const f of daily.slice(0, -14)) fs.rmSync(path.join(dir, f));
    return made;
  }

  /* ---------- businesses ---------- */
  createBusiness({ name, type = null, ownerId = null, demo = false, state = D.emptyState() }) {
    const id = crypto.randomUUID();
    D.normalize(state);
    this.transaction(() => {
      this.sql('INSERT INTO businesses (id, owner_id, name, is_demo, created_at, type) VALUES (?, ?, ?, ?, ?, ?)').run(id, ownerId, name, demo ? 1 : 0, Date.now(), type);
      this.write(id, null, state);
    });
    return this.business(id);
  }
  business(id) {
    const b = this.sql('SELECT id, owner_id, name, is_demo, rev, type FROM businesses WHERE id = ?').get(id);
    return b && { id: b.id, ownerId: b.owner_id, name: b.name, demo: !!b.is_demo, rev: b.rev, type: b.type };
  }
  businessOf(userId) { const b = this.sql('SELECT id FROM businesses WHERE owner_id = ? ORDER BY created_at LIMIT 1').get(userId); return b && this.business(b.id); }
  state(id) { return this.entry(id).state; }
  entry(id) {
    let e = this.cache.get(id);
    if (e) this.cache.delete(id); // put back at the end: the least used business leaves the cache first
    else {
      const b = this.business(id);
      if (!b) throw new D.HttpError(404, 'This business no longer exists.');
      e = { rev: b.rev, state: this.read(id) };
    }
    this.cache.set(id, e);
    if (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value);
    return e;
  }
  read(id) {
    const customers = new Map(this.sql('SELECT id, name FROM customers WHERE business_id = ?').all(id).map(c => [c.id, c.name]));
    const state = D.emptyState();
    for (const [field, m] of Object.entries(MAP)) {
      const rows = this.sql(`SELECT * FROM ${m.table} WHERE business_id = ? ORDER BY seq`).all(id);
      state[field] = rows.map(r => ({ id: r.id, ...toObject(m.cols, r, customers) }));
      if (!m.child) continue;
      const byId = new Map(state[field].map(x => { x[m.child.field] = []; return [x.id, x]; }));
      for (const r of this.sql(`SELECT * FROM ${m.child.table} WHERE business_id = ? ORDER BY pos`).all(id)) byId.get(r[m.child.parent])[m.child.field].push(toObject(m.child.cols, r, customers));
    }
    for (const r of this.sql('SELECT date, status FROM trading_days WHERE business_id = ?').all(id)) state.days[r.date] = r.status;
    const s = this.sql('SELECT target_margin FROM business_settings WHERE business_id = ?').get(id);
    if (s) state.settings.targetMargin = s.target_margin;
    delete state.requests; // request keys live in their own table and never leave the server
    return state;
  }
  // Saves the difference between two versions of a business. Returns the changed rows, so the browser can do the same.
  write(id, before, after) {
    const changes = {};
    for (const t of after.tx) if (t.customer) this.sql('INSERT INTO customers (business_id, id, name) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(id, D.customerKey(t.customer), t.customer);
    for (const [field, m] of Object.entries(MAP)) {
      const old = new Map(before ? before[field].map(x => [x.id, JSON.stringify(x)]) : []), now = new Set();
      const set = [], del = [];
      const names = ['business_id', 'id', ...m.cols.map(column)];
      const upsert = this.sql(`INSERT INTO ${m.table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')}) ON CONFLICT (business_id, id) DO UPDATE SET ${m.cols.map(c => `${column(c)} = excluded.${column(c)}`).join(', ')}`);
      const c = m.child, clear = c && this.sql(`DELETE FROM ${c.table} WHERE business_id = ? AND ${c.parent} = ?`);
      const child = c && this.sql(`INSERT INTO ${c.table} (business_id, ${c.parent}, pos, ${c.cols.map(column).join(', ')}) VALUES (?, ?, ?, ${c.cols.map(() => '?').join(', ')})`);
      for (const x of after[field]) {
        now.add(x.id);
        if (old.get(x.id) === JSON.stringify(x)) continue;
        upsert.run(id, x.id, ...m.cols.map(col => encode(col[1], x[col[0]], col[0])));
        if (c) { clear.run(id, x.id); (x[c.field] || []).forEach((l, i) => child.run(id, x.id, i, ...c.cols.map(col => encode(col[1], l[col[0]], col[0])))); }
        set.push(x);
      }
      for (const key of old.keys()) if (!now.has(key)) { if (c) clear.run(id, key); this.sql(`DELETE FROM ${m.table} WHERE business_id = ? AND id = ?`).run(id, key); del.push(key); }
      if (set.length || del.length) changes[field] = { set, del };
    }
    const days = after.days || {}, oldDays = (before && before.days) || {};
    if (JSON.stringify(days) !== JSON.stringify(oldDays)) {
      this.sql('DELETE FROM trading_days WHERE business_id = ?').run(id);
      for (const [d, s] of Object.entries(days)) this.sql('INSERT INTO trading_days (business_id, date, status) VALUES (?, ?, ?)').run(id, d, s);
      changes.days = days;
    }
    if (!before || before.settings.targetMargin !== after.settings.targetMargin) {
      this.sql('INSERT INTO business_settings (business_id, target_margin) VALUES (?, ?) ON CONFLICT (business_id) DO UPDATE SET target_margin = excluded.target_margin').run(id, after.settings.targetMargin);
      changes.settings = after.settings;
    }
    return changes;
  }
  // Runs one change. `fn(draft)` edits a copy; the copy is checked and saved completely, or not at all.
  // The same request key always gives the first result back, so a retry can never save twice.
  change(id, requestId, fingerprint, fn) {
    const hash = crypto.createHash('sha256').update(fingerprint).digest('hex');
    const cur = this.entry(id);
    if (requestId) {
      const seen = this.sql('SELECT request_hash, result_json FROM idempotency_keys WHERE business_id = ? AND key = ?').get(id, requestId);
      if (seen) {
        if (seen.request_hash !== hash) throw new D.HttpError(409, 'This request was already used for a different change. Nothing new was saved.', { code: 'request-reused' });
        return { result: JSON.parse(seen.result_json), duplicate: true, rev: cur.rev, baseRev: cur.rev, changes: {} };
      }
    }
    const draft = structuredClone(cur.state);
    const result = fn(draft);
    const problems = D.validateState(draft);
    if (problems.length) throw new D.HttpError(422, `Nothing was saved. ${problems[0]}`);
    let changes;
    try {
      changes = this.transaction(() => {
        const diff = this.write(id, cur.state, draft);
        this.sql('UPDATE businesses SET rev = rev + 1 WHERE id = ?').run(id);
        if (requestId) this.sql('INSERT INTO idempotency_keys (business_id, key, request_hash, result_json, created_at) VALUES (?, ?, ?, ?, ?)').run(id, requestId, hash, JSON.stringify(result ?? null), Date.now());
        return diff;
      });
    } catch (err) {
      this.cache.delete(id); // reload from the file, which still has the last good version
      throw err;
    }
    this.cache.set(id, { rev: cur.rev + 1, state: draft });
    return { result, duplicate: false, rev: cur.rev + 1, baseRev: cur.rev, changes };
  }
  // Removes expired sign-ins, old request keys, and demo visitors' businesses that nobody can open any more.
  cleanup(now = Date.now()) {
    this.transaction(() => {
      this.sql('DELETE FROM sessions WHERE expires_at < ?').run(now);
      this.sql('DELETE FROM idempotency_keys WHERE created_at < ?').run(now - KEEP_KEYS_MS);
      for (const b of this.sql('SELECT id FROM businesses b WHERE is_demo = 1 AND owner_id IS NULL AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.business_id = b.id)').all()) this.remove(b.id);
    });
  }
  remove(id) {
    for (const t of ['stock_movements', 'transactions', 'purchase_lines', 'recipe_items', 'purchases', 'products', 'ingredients', 'customers']) this.sql(`DELETE FROM ${t} WHERE business_id = ?`).run(id);
    this.sql('DELETE FROM businesses WHERE id = ?').run(id);
    this.cache.delete(id);
  }
}
module.exports = { Store, MIGRATIONS };
