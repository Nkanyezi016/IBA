'use strict';
/* The database: round trips, undo on failure, backups, damage, and moving old files in. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { execFileSync } = require('node:child_process');
const L = require('../lib');
const shop = require('./fixtures/shop');
const { Store } = require('../db');
const { Auth } = require('../auth');
const { importFile } = require('../admin');

const opened = [];
const folder = t => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'iba-db-'));
  t.after(() => { for (const s of opened.splice(0)) try { s.close(); } catch { /* closed in the test */ } fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  return d;
};
const open = (t, file, opts) => { const s = new Store(file, opts); opened.push(s); return s; };
const spend = (s, id, key, amount = 10) => s.change(id, key, `spend ${amount}`, d => L.applyChange(d, 'POST', '/api/transactions', { requestId: key, type: 'expense', name: 'Gas', amount, method: 'Cash', date: L.today() }));

test('everything comes back from the file exactly as it was saved', t => {
  const file = path.join(folder(t), 'iba.db'), a = open(t, file), seed = shop.seed(), b = a.createBusiness({ name: 'Shop', state: seed });
  a.close();
  const again = open(t, file).state(b.id), { requests, ...want } = L.normalize(seed);
  for (const k of ['tx', 'stock', 'products', 'purchases', 'productions', 'checks', 'movements', 'days', 'settings']) assert.deepEqual(JSON.parse(JSON.stringify(again[k])), JSON.parse(JSON.stringify(want[k])), k);
  assert.deepEqual(L.records(again), L.records(want));
});
test('a retry with the same key is saved once, and a reused key for something else is refused', t => {
  const s = open(t, path.join(folder(t), 'iba.db')), b = s.createBusiness({ name: 'Shop' });
  const first = spend(s, b.id, 'k1'), second = spend(s, b.id, 'k1');
  assert.equal(second.duplicate, true); assert.deepEqual(JSON.parse(JSON.stringify(second.result)), JSON.parse(JSON.stringify(first.result)));
  assert.equal(s.state(b.id).tx.length, 1);
  assert.throws(() => spend(s, b.id, 'k1', 99), e => e.status === 409 && e.extra.code === 'request-reused');
});
test('a failure in the middle of saving leaves the old records', t => {
  const s = open(t, path.join(folder(t), 'iba.db')), b = s.createBusiness({ name: 'Shop' });
  spend(s, b.id, 'ok');
  s.db.exec("CREATE TRIGGER broken BEFORE UPDATE ON businesses BEGIN SELECT RAISE(ABORT, 'disk problem'); END");
  assert.throws(() => spend(s, b.id, 'bad'), /disk problem/);
  assert.equal(s.state(b.id).tx.length, 1);
  s.db.exec('DROP TRIGGER broken');
  assert.equal(spend(s, b.id, 'bad').duplicate, false, 'the key was not used up by the failure');
  assert.equal(s.state(b.id).tx.length, 2);
});
test('a change that would break the records is refused as a whole', t => {
  const s = open(t, path.join(folder(t), 'iba.db')), b = s.createBusiness({ name: 'Shop' });
  assert.throws(() => s.change(b.id, 'x', 'x', d => { d.tx.push({ id: 'a', type: 'sale', amount: -1, date: 'never' }); }), e => e.status === 422);
  assert.equal(s.state(b.id).tx.length, 0);
});
test('a damaged file is reported, kept as it is, and a backup opens', t => {
  const dir = folder(t), file = path.join(dir, 'iba.db'), s = open(t, file), b = s.createBusiness({ name: 'Shop' });
  spend(s, b.id, 'k'); const copy = s.backup('test'); s.close();
  const junk = Buffer.from('this is not a database at all, '.repeat(200)); fs.writeFileSync(file, junk);
  assert.throws(() => new Store(file), e => e.code === 'IBA_DB_DAMAGED' && /backups/.test(e.message));
  assert.deepEqual(fs.readFileSync(file), junk);
  assert.equal(open(t, copy).state(b.id).tx.length, 1);
});
test('a file from a newer version is not touched', t => {
  const file = path.join(folder(t), 'iba.db'); open(t, file).close();
  const raw = new DatabaseSync(file); raw.exec('PRAGMA user_version = 999'); raw.close();
  assert.throws(() => new Store(file), /newer version/);
});
test('daily backups are made once a day and only 14 are kept', t => {
  const dir = folder(t), s = open(t, path.join(dir, 'iba.db')), kept = path.join(dir, 'backups');
  fs.mkdirSync(kept); for (let i = 1; i <= 20; i++) fs.writeFileSync(path.join(kept, `iba-day-2020-01-${String(i).padStart(2, '0')}.db`), '');
  fs.writeFileSync(path.join(kept, 'my-own-copy.db'), '');
  assert.ok(s.dailyBackup()); assert.equal(s.dailyBackup(), null);
  const left = fs.readdirSync(kept);
  assert.equal(left.filter(f => f.startsWith('iba-day-')).length, 14); assert.ok(left.includes('my-own-copy.db')); assert.ok(left.includes(`iba-day-${L.today()}.db`));
});
test('old demo visitors are cleaned up, owners never are', async t => {
  const s = open(t, path.join(folder(t), 'iba.db')), auth = new Auth(s);
  const { business } = await auth.register({ username: 'lerato', password: 'a-long-password', business: 'Shop' });
  const demo = s.createBusiness({ name: 'Demo', demo: true, state: shop.seed() }); auth.open(null, demo.id, true);
  s.cleanup(); assert.ok(s.business(demo.id));
  s.cleanup(Date.now() + 400 * 86400000);
  assert.equal(s.business(demo.id), undefined); assert.ok(s.business(business.id));
});
test('moving an old data file in keeps every record, and refuses damaged or second imports', async t => {
  const dir = folder(t), db = path.join(dir, 'iba.db'), s = open(t, db), auth = new Auth(s), old = path.join(dir, 'old.json');
  for (const u of ['lerato', 'thabo']) await auth.register({ username: u, password: 'a-long-password', business: u });
  const own = shop.seed(); own.tx.forEach(x => { x.name = 'My ' + x.name; }); fs.writeFileSync(old, JSON.stringify(own)); const bytes = fs.readFileSync(old);
  assert.throws(() => importFile(s, old, 'nobody'), /no user/);
  const r = importFile(s, old, 'lerato', { real: true });
  assert.equal(r.entries, own.tx.length); assert.equal(r.demo, false); assert.equal(r.sales, L.records(own).sales);
  assert.deepEqual(fs.readFileSync(old), bytes);
  assert.throws(() => importFile(s, old, 'lerato'), /already has records/);
  fs.writeFileSync(old, '{"tx": [broken'); assert.throws(() => importFile(s, old, 'thabo'), /could not be read/);
  own.tx[0].amount = 'lots'; fs.writeFileSync(old, JSON.stringify(own)); assert.throws(() => importFile(s, old, 'thabo'), L.HttpError);
  // the same through the command line
  fs.writeFileSync(old, JSON.stringify(shop.seed())); s.close();
  const out = execFileSync(process.execPath, [path.join(__dirname, '..', 'admin.js'), 'import', old, '--user', 'thabo'], { env: { ...process.env, IBA_DATA: dir }, encoding: 'utf8' });
  assert.match(out, /Totals match the old file/); assert.match(out, /marked as demo data/);
});
