'use strict';
/* Everything between the screens and the server: sign-in, saving, the copy on this device, and syncing.
 * - Every user action has one key. It is made when the form opens and reused for every retry, so nothing is saved twice.
 * - When the server cannot be reached, new entries are checked with the same rules, kept in IndexedDB and sent later,
 *   in order, with the same key. What was recorded is never thrown away without the owner choosing to.
 * - Each business has its own copy and its own waiting list. They are never mixed. */
const Store = (() => {
  const TIMEOUT = 15000, WAITS = [5000, 15000, 60000, 300000], MAX_SERVER_ERRORS = 5;
  let db = null, base = null, waiting = [], syncing = false, timer = null, waitStep = 0;
  const net = { online: true, lastSync: null, signedOut: false };
  let onChange = () => {};
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('iba') : null;

  /* ---------- IndexedDB, with memory as a fallback when the browser blocks it ---------- */
  const memory = { kv: new Map(), snapshots: new Map(), outbox: new Map(), audio: new Map() };
  const KEY = { kv: 'key', snapshots: 'businessId', outbox: 'opId', audio: 'id' };
  const ask = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  async function openDb() {
    if (!window.indexedDB) return;
    try {
      const r = indexedDB.open('iba', 1);
      r.onupgradeneeded = () => { for (const [name, keyPath] of Object.entries(KEY)) if (!r.result.objectStoreNames.contains(name)) r.result.createObjectStore(name, { keyPath }); };
      db = await ask(r);
      db.onversionchange = () => db.close();
    } catch { db = null; }
  }
  const run = (name, mode, fn, fallback) => (db ? new Promise((ok, no) => {
    const t = db.transaction(name, mode), r = fn(t.objectStore(name));
    t.oncomplete = () => ok(r && r.result); t.onerror = t.onabort = () => no(t.error || new Error('storage'));
  }) : Promise.resolve(fallback(memory[name])));
  const put = (name, v) => run(name, 'readwrite', s => s.put(v), m => { m.set(v[KEY[name]], v); });
  const get = (name, k) => run(name, 'readonly', s => s.get(k), m => m.get(k));
  const del = (name, k) => run(name, 'readwrite', s => s.delete(k), m => { m.delete(k); });
  const all = name => run(name, 'readonly', s => s.getAll(), m => [...m.values()]);

  /* ---------- talking to the server ---------- */
  class NetError extends Error { constructor(kind) { super('The server could not be reached. Check your connection.'); this.net = true; this.kind = kind; } }
  // Resolves with the parsed answer. Throws NetError when it is unknown whether the server received the request.
  async function call(method, path, body, { timeout = TIMEOUT, signal } = {}) {
    const stop = new AbortController(), t = setTimeout(() => stop.abort(), timeout);
    if (signal) signal.addEventListener('abort', () => stop.abort());
    let res, data;
    try {
      const headers = { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(session && session.business ? { 'X-IBA-Business': session.business.id } : {}) };
      res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: stop.signal, credentials: 'same-origin', cache: 'no-store' });
      data = await res.json();
    } catch (err) {
      if (signal && signal.aborted) throw Object.assign(new Error('Cancelled.'), { cancelled: true });
      if (res && res.status >= 400 && res.status < 500) data = {}; // refused, but by something that does not speak JSON
      else { setOnline(false); throw new NetError(err.name === 'AbortError' ? 'timeout' : 'network'); }
    } finally { clearTimeout(t); }
    if ([502, 503, 504].includes(res.status) && !data.error) { setOnline(false); throw new NetError('gateway'); }
    setOnline(true);
    if (!res.ok) {
      const err = Object.assign(new Error(data.error || 'Something went wrong. Please try again.'), { status: res.status, code: data.code, data });
      if (data.code === 'signed-out') net.signedOut = true;
      throw err;
    }
    return data;
  }
  function setOnline(v) {
    if (net.online === v) return;
    net.online = v;
    if (v) scheduleSync(0); else scheduleSync();
    onChange();
  }

  /* ---------- the copy on this device ---------- */
  function applyChanges(target, changes) {
    for (const [k, c] of Object.entries(changes)) {
      if (k === 'days' || k === 'settings') { target[k] = c; continue; }
      const gone = new Set(c.del), now = new Map(c.set.map(x => [x.id, x]));
      target[k] = target[k].filter(x => !gone.has(x.id)).map(x => { const n = now.get(x.id); now.delete(x.id); return n || x; });
      target[k].push(...now.values());
    }
  }
  // Shows the server copy plus the entries that still wait here, worked out with the same rules the server uses.
  function rebuild() {
    if (!base) { state = null; return; }
    let view = D.clone(base);
    for (const op of waiting) {
      if (op.status === 'attention') continue;
      const trial = D.clone(view);
      try { D.applyChange(trial, op.method, op.path, op.body); view = trial; } catch { /* the server will decide; until then it is listed as waiting */ }
    }
    state = view; memo = new Map();
  }
  const saveSnapshot = () => put('snapshots', { businessId: session.business.id, state: base, lastSync: net.lastSync }).catch(() => {});
  async function accept(data) {
    if (data.duplicate || data.baseRev !== base.rev) return refresh();
    applyChanges(base, data.changes);
    base.rev = data.rev; net.lastSync = Date.now();
    rebuild(); saveSnapshot();
    if (channel) channel.postMessage({ business: session.business.id, rev: base.rev });
    return undefined;
  }
  async function refresh() {
    const fresh = await call('GET', '/api/state');
    base = fresh; net.lastSync = Date.now();
    rebuild(); saveSnapshot(); onChange();
  }
  if (channel) channel.onmessage = e => { if (session && session.business && base && e.data.business === session.business.id && e.data.rev !== base.rev) loadWaiting().then(refresh).catch(() => {}); };

  /* ---------- saving ---------- */
  // Saves one change. Gives {result, where: 'server' | 'device'}, or throws with the form still open and the key unchanged.
  async function act(method, path, body, key) {
    const op = { opId: key, businessId: session.business.id, method, path, body: { ...body, requestId: key }, at: Date.now() };
    const route = D.findRoute(method, path), canWait = !!(route && route.offline);
    if (waiting.some(o => o.status !== 'attention') && net.online) await sync();
    const behind = waiting.some(o => o.status !== 'attention'); // earlier entries go first, because this one may depend on them
    if (!behind) {
      try { const data = await call(method, path, op.body); await accept(data).catch(() => {}); return { result: data.result, where: 'server' }; }
      catch (err) {
        if (err.code === 'request-reused') { await refresh().catch(() => {}); throw new Error('Your earlier change was saved after all. Check the entry before you change it again.'); }
        const signedOut = err.code === 'signed-out'; // the entry is kept and sent after signing in again
        if (!err.net && !(signedOut && canWait)) throw err;
        if (!canWait) throw new Error('This change needs a connection. Nothing was lost: try again when you are online.');
      }
    } else if (!canWait) throw new Error('Wait until your earlier entries are synced, then make this change.');
    // The server may or may not have this already. Keeping it with the same key makes sending it again safe.
    const trial = D.clone(state), result = D.applyChange(trial, method, path, op.body);
    await enqueue(op);
    state = trial; memo = new Map();
    return { result, where: 'device' };
  }
  async function enqueue(op) {
    op.seq = Math.max(Date.now(), 1 + waiting.reduce((m, o) => Math.max(m, o.seq), 0)); op.status = 'waiting'; op.tries = 0;
    await put('outbox', op);
    waiting.push(op);
    scheduleSync(); onChange();
  }
  const loadWaiting = async () => { waiting = (await all('outbox')).filter(o => session && session.business && o.businessId === session.business.id).sort((a, b) => a.seq - b.seq); };

  /* ---------- syncing ---------- */
  function scheduleSync(delay = WAITS[Math.min(waitStep, WAITS.length - 1)]) {
    clearTimeout(timer);
    if (!session || !session.business || net.signedOut || (net.online && !waiting.some(o => o.status !== 'attention'))) return;
    timer = setTimeout(sync, delay);
  }
  async function sync() {
    if (syncing || !session || !session.business) return;
    syncing = true; onChange();
    const mine = session.business.id;
    // Only one tab sends at a time. Even without this, the keys would prevent double entries.
    const work = async () => {
      await loadWaiting(); // another tab may have sent some already
      if (!waiting.length) { if (!net.online) await refresh(); return; }
      for (const op of waiting.filter(o => o.status !== 'attention')) {
        if (!session || !session.business || session.business.id !== mine) return;
        op.status = 'syncing'; onChange();
        try {
          const data = await call(op.method, op.path, op.body);
          await del('outbox', op.opId);
          waiting = waiting.filter(o => o !== op);
          await accept(data);
        } catch (err) {
          op.status = 'waiting';
          if (!waiting.includes(op)) throw err; // it was saved, only the refresh failed
          if (err.net || err.status === 401 || err.status === 429 || err.code === 'business-changed') throw err;
          if (err.status >= 500 && ++op.tries < MAX_SERVER_ERRORS) { await put('outbox', op); throw err; }
          // The server refused it for good, for example because there is not enough stock. The owner decides what to do.
          op.status = 'attention'; op.error = err.message;
          await put('outbox', op);
        }
      }
    };
    try {
      if (navigator.locks) await navigator.locks.request('iba-sync-' + mine, work); else await work();
      waitStep = 0;
    } catch { waitStep++; }
    finally { syncing = false; if (base && session && session.business) rebuild(); scheduleSync(); onChange(); }
  }
  async function retry(opId) {
    const op = waiting.find(o => o.opId === opId);
    if (!op) return;
    Object.assign(op, { status: 'waiting', tries: 0, error: null });
    await put('outbox', op);
    rebuild(); await sync();
  }
  async function discard(opId) { await del('outbox', opId); waiting = waiting.filter(o => o.opId !== opId); rebuild(); onChange(); }

  /* ---------- signing in and out ---------- */
  async function enter(s) {
    session = s.signedIn ? s : { ...s, business: null };
    base = null; waiting = []; net.signedOut = false; state = null;
    await put('kv', { key: 'session', value: s.signedIn ? s : null }).catch(() => {});
    if (!s.signedIn) return;
    await loadWaiting();
    const saved = await get('snapshots', s.business.id).catch(() => null);
    if (saved) { base = saved.state; net.lastSync = saved.lastSync; rebuild(); }
    try { await refresh(); if (waiting.length) sync(); }
    catch (err) { if (!base) throw err; }
  }
  // Opens the app. Without a connection it continues with the last business used on this device.
  async function start(changed) {
    onChange = changed;
    await openDb();
    let s;
    try { s = await call('GET', '/api/session'); }
    catch (err) {
      const last = await get('kv', 'session').catch(() => null);
      if (!last || !last.value) throw err;
      s = last.value;
    }
    await enter(s);
    window.addEventListener('online', () => { waitStep = 0; sync(); });
    window.addEventListener('offline', () => setOnline(false));
    document.addEventListener('visibilitychange', () => { if (!document.hidden && (!net.online || waiting.length)) sync(); });
  }
  async function signIn(path, body) { await enter(await call('POST', path, body, { timeout: 30000 })); }
  async function signOut() {
    const id = session.business && session.business.id;
    await call('POST', '/api/auth/logout', {}); // without a connection this fails and the owner stays signed in
    clearTimeout(timer);
    if (id) await del('snapshots', id).catch(() => {}); // the figures leave this device; entries that still wait are kept
    await enter({ signedIn: false, demoAvailable: session.demoAvailable, signupAvailable: session.signupAvailable });
  }
  async function reset() { const data = await call('POST', '/api/reset', { confirm: 'RESET' }); for (const o of waiting) await del('outbox', o.opId); waiting = []; await refresh(); return data.result; }

  return {
    start, signIn, signOut, act, sync, retry, discard, refresh, reset, call, net,
    get waiting() { return waiting; }, get syncing() { return syncing; },
    recordings: async () => (await all('audio').catch(() => [])).filter(a => session && session.business && a.businessId === session.business.id),
    keepRecording: rec => put('audio', { id: newId(), businessId: session.business.id, at: Date.now(), ...rec }), dropRecording: id => del('audio', id)
  };
})();
