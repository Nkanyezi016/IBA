'use strict';
/* Accounts, sign-in sessions and rate limits. Passwords are stored only as salted scrypt hashes. The browser keeps a random
 * token in a cookie that page scripts cannot read; the database keeps only its hash. */
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { HttpError } = require('../shared/domain');

const scrypt = promisify(crypto.scrypt);
const COST = { N: 32768, r: 8, p: 3, maxmem: 128 * 1024 * 1024 };
const SESSION_MS = 30 * 86400000, DEMO_MS = 7 * 86400000;
const COOKIE = 'iba_session';
const sha = s => crypto.createHash('sha256').update(s).digest('hex');

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password.normalize('NFKC'), salt, 32, COST);
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64'), key.toString('base64')].join('$');
}
async function checkPassword(password, stored) {
  const [, N, r, p, salt, key] = stored.split('$');
  const want = Buffer.from(key, 'base64');
  const got = await scrypt(String(password).normalize('NFKC'), Buffer.from(salt, 'base64'), want.length, { N: +N, r: +r, p: +p, maxmem: COST.maxmem });
  return crypto.timingSafeEqual(want, got);
}
let decoy; // checked when the user name does not exist, so both cases take the same time

function cleanUsername(v) {
  const name = String(v ?? '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(name) && !(name.length <= 60 && /^[a-z0-9][a-z0-9._+-]*@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(name))) throw new HttpError(422, 'Choose a user name of 3 to 30 letters or numbers, without spaces, or use your email address.');
  return name;
}
function cleanPassword(v, username) {
  const p = typeof v === 'string' ? v : '';
  if (p.length < 8 || p.length > 200) throw new HttpError(422, 'Choose a password with at least 8 characters.');
  if (p.toLowerCase() === username || /^(.)\1+$/.test(p) || ['password', '12345678', '123456789', 'password1', 'qwertyui'].includes(p.toLowerCase())) throw new HttpError(422, 'That password is too easy to guess. Choose another one.');
  return p;
}

class Auth {
  constructor(store) { this.store = store; }
  async register({ username, password, business }) {
    const name = cleanUsername(username), pass = cleanPassword(password, name);
    const title = String(business ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 60);
    if (!title) throw new HttpError(422, 'Enter the name of your business.');
    const hash = await hashPassword(pass);
    const id = crypto.randomUUID();
    try { this.store.sql('INSERT INTO users (id, username, password, created_at) VALUES (?, ?, ?, ?)').run(id, name, hash, Date.now()); }
    catch (err) { if (/UNIQUE/.test(err.message)) throw new HttpError(409, 'That user name is taken. Choose another one, or sign in.'); throw err; }
    try { return { userId: id, business: this.store.createBusiness({ name: title, ownerId: id }) }; }
    catch (err) { this.store.sql('DELETE FROM users WHERE id = ?').run(id); throw err; }
  }
  // For accounts that the server creates itself (the demo account).
  async addUser(username, password) {
    const id = crypto.randomUUID();
    this.store.sql('INSERT INTO users (id, username, password, created_at) VALUES (?, ?, ?, ?)').run(id, cleanUsername(username), await hashPassword(password), Date.now());
    return id;
  }
  async setHash(id, password) { this.store.sql('UPDATE users SET password = ? WHERE id = ?').run(await hashPassword(password), id); }
  async login({ username, password }) {
    const user = this.store.sql('SELECT id, password FROM users WHERE username = ?').get(String(username ?? '').trim().toLowerCase());
    decoy = decoy || await hashPassword(crypto.randomBytes(12).toString('hex'));
    const ok = await checkPassword(String(password ?? '').slice(0, 200), user ? user.password : decoy);
    if (!user || !ok) throw new HttpError(401, 'The user name or password is not correct.');
    return { userId: user.id, business: this.store.businessOf(user.id) };
  }
  async setPassword(username, password) {
    const name = cleanUsername(username), hash = await hashPassword(cleanPassword(password, name));
    const user = this.store.sql('SELECT id FROM users WHERE username = ?').get(name);
    if (!user) throw new HttpError(404, `There is no user called ${name}.`);
    this.store.transaction(() => {
      this.store.sql('UPDATE users SET password = ? WHERE id = ?').run(hash, user.id);
      this.store.sql('DELETE FROM sessions WHERE user_id = ?').run(user.id); // signed out everywhere
    });
  }
  open(userId, businessId, demo = false) {
    const token = crypto.randomBytes(32).toString('base64url'), life = demo ? DEMO_MS : SESSION_MS;
    this.store.sql('INSERT INTO sessions (token_hash, user_id, business_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(sha(token), userId, businessId, Date.now(), Date.now() + life);
    return { token, maxAge: Math.floor(life / 1000) };
  }
  session(token) {
    if (!token) return null;
    const s = this.store.sql('SELECT s.user_id, s.business_id, u.username FROM sessions s LEFT JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?').get(sha(token), Date.now());
    if (!s) return null;
    const business = this.store.business(s.business_id);
    // The business must belong to this user, or be a demo business that belongs to nobody.
    if (!business || (business.ownerId || null) !== (s.user_id || null)) return null;
    return { userId: s.user_id, username: s.username, business };
  }
  close(token) { if (token) this.store.sql('DELETE FROM sessions WHERE token_hash = ?').run(sha(token)); }
}
const readToken = req => ((req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`)) || [])[1] || null;
const cookie = (token, maxAge, secure) => `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;

// Counts requests per key in fixed time windows, in memory.
class Limiter {
  constructor() { this.hits = new Map(); }
  take(key, max, windowMs, message) {
    const now = Date.now();
    if (this.hits.size > 20000) for (const [k, h] of this.hits) if (h.until <= now) this.hits.delete(k);
    let h = this.hits.get(key);
    if (!h || h.until <= now) this.hits.set(key, h = { n: 0, until: now + windowMs });
    if (++h.n > max) throw new HttpError(429, message || 'Too many requests. Wait a moment and try again.', { retryAfter: Math.ceil((h.until - now) / 1000) });
  }
  clear(key) { this.hits.delete(key); }
}
module.exports = { Auth, Limiter, readToken, cookie, COOKIE };
