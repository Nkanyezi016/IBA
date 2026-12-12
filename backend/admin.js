'use strict';
/* Owner tools, run on the server computer:
 *   node backend/admin.js import <iba.json> --user <name> [--real]   move an old data file into an account
 *   node backend/admin.js reset-password --user <name>               set a new password
 *   node backend/admin.js backup                                     copy the database to the backups folder
 * The old file is only read, never changed. */
const fs = require('node:fs');
const readline = require('node:readline/promises');
const { readConfig } = require('./config');
const { Store } = require('./db');
const { Auth } = require('./auth');
const L = require('./lib');

const option = (args, name) => { const i = args.indexOf('--' + name); return i < 0 ? null : args[i + 1]; };

// Puts the records of an old data file into an account that has none yet.
function importFile(store, file, username, { real = false } = {}) {
  const user = store.sql('SELECT id FROM users WHERE username = ?').get(String(username || '').toLowerCase());
  if (!user) throw new Error(`There is no user called "${username}". Open IBA, create the account, then run this again.`);
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
  catch (err) { throw new Error(`The file could not be read as IBA data (${err.message}). Nothing was imported and the file was not changed.`); }
  const state = L.normalize(raw); // converts older versions and refuses damaged records
  const demo = !real && L.looksLikeDemo(state);
  const business = store.businessOf(user.id), now = store.state(business.id);
  if (now.tx.length || now.stock.length || now.products.length) throw new Error(`"${business.name}" already has records, so nothing was imported. Create a new account for the old data.`);
  store.change(business.id, null, 'import', draft => { const { requests, migratedFrom, ...rest } = state; Object.assign(draft, rest); });
  if (demo) store.sql('UPDATE businesses SET is_demo = 1 WHERE id = ?').run(business.id);
  // Read back from the database and compare, so success is checked and not assumed.
  store.cache.delete(business.id);
  const saved = store.state(business.id);
  for (const k of ['tx', 'stock', 'products', 'purchases', 'productions', 'checks', 'movements']) if (saved[k].length !== state[k].length) throw new Error(`Only ${saved[k].length} of ${state[k].length} ${k} records were found after importing.`);
  const a = L.records(state), b = L.records(saved);
  for (const k of ['sales', 'expenses', 'purchases', 'moneyReceived', 'outstandingTotal', 'costOfSales']) if (a[k] !== b[k]) throw new Error(`The ${k} total changed while importing (${a[k]} became ${b[k]}).`);
  return { business: business.name, demo, entries: saved.tx.length, ingredients: saved.stock.length, products: saved.products.length, sales: b.sales };
}

async function main(args) {
  const config = readConfig(), store = new Store(config.dbFile);
  try {
    if (args[0] === 'import' && args[1] && option(args, 'user')) {
      const r = importFile(store, args[1], option(args, 'user'), { real: args.includes('--real') });
      console.log(`Imported into "${r.business}": ${r.entries} entries, ${r.ingredients} ingredients, ${r.products} products, ${L.fmtR(r.sales)} in sales. Totals match the old file.`);
      if (r.demo) console.log('These records came from the demo, so the business is marked as demo data. Use --real if they are your own records.');
      console.log('Restart the server if it is running.');
    } else if (args[0] === 'reset-password' && option(args, 'user')) {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      const password = await rl.question('New password (at least 8 characters, shown while you type): ');
      rl.close();
      await new Auth(store).setPassword(option(args, 'user'), password.trim());
      console.log('The password was changed. The user was signed out on all devices.');
    } else if (args[0] === 'backup') console.log('Backup saved: ' + store.backup(new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')));
    else { console.log('Use: import <file> --user <name> [--real] | reset-password --user <name> | backup'); process.exitCode = 1; }
  } finally { store.close(); }
}
module.exports = { importFile };
if (require.main === module) main(process.argv.slice(2)).catch(err => { console.error(err.message); process.exitCode = 1; });
