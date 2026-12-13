'use strict';
// AI tests use a fake service in place of Claude and Google. No network calls are made.
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../lib');
const shop = require('./fixtures/shop');
const analysis = require('../analysis');
const AI = require('../ai');

const KEYS = { ANTHROPIC_API_KEY: 'test-claude', GOOGLE_API_KEY: 'test-google' };
const jsonRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

// Routes each request by URL and records what was sent.
function fakeFetch(routes) {
  const calls = [];
  const fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push({ url, headers: opts.headers, body });
    const key = Object.keys(routes).find(k => url.includes(k));
    if (!key) throw new Error('unexpected URL ' + url);
    return routes[key](body, opts);
  };
  return { fetch, calls };
}
const throwsStatus = async (p, status) => {
  await assert.rejects(p, err => err instanceof L.HttpError && err.status === status);
};

function sampleState() {
  return shop.seed();
}

test('context: every figure matches the records calculation', () => {
  const s = sampleState();
  const ctx = analysis.buildContext(s, L.today());
  const rec = L.records(s);
  assert.equal(ctx.allTime.sales, rec.sales);
  assert.equal(ctx.allTime.estimatedProfit, rec.estimatedProfit);
  assert.equal(ctx.allTime.outstandingCredit, rec.outstandingTotal);
  assert.equal(ctx.weeklyTrend.length, 8);
  assert.equal(ctx.currency, 'ZAR');
});

test('context: unknown food costs stay null and are counted, never R0', () => {
  const st = shop.seed();
  const egg = st.stock.find(x => x.name === 'Eggs');
  egg.avgCost = null; // price now unknown
  const kota = st.products.find(p => p.name === 'Standard kota');
  const tx = L.recordSale(st, { productId: kota.id, qty: 1, method: 'Cash', date: L.today() });
  assert.equal(tx.cost, null, 'a new sale with an unknown ingredient price has an unknown cost');
  const ctx = analysis.buildContext(st, L.today());
  const row = ctx.products.find(p => p.name === 'Standard kota');
  assert.equal(row.foodCost, null);
  assert.equal(row.estimatedGrossProfit, null);
  assert.ok(ctx.dataNotes.salesWithUnknownFoodCost >= 1);
  assert.ok(ctx.dataNotes.ingredientsWithoutKnownCost >= 1);
});

test('history: past sales keep their cost when prices change', () => {
  const st = shop.seed();
  const before = analysis.buildContext(st, L.today()).products.find(p => p.name === 'Standard kota').foodCost;
  st.stock.find(x => x.name === 'Eggs').avgCost = 999;
  const after = analysis.buildContext(st, L.today()).products.find(p => p.name === 'Standard kota').foodCost;
  assert.equal(after, before);
});

test('context: weekday averages and stock attention are included', () => {
  const ctx = analysis.buildContext(sampleState(), L.today());
  assert.equal(ctx.weekdayAverageSales.length, 7);
  assert.ok(Array.isArray(ctx.stockNeedingAttention));
  assert.ok(ctx.customerBalances.some(c => c.customer === 'Customer A'));
});

test('status: reports what is configured without revealing keys', () => {
  const none = AI.status({ env: {} });
  assert.deepEqual([none.advice, none.translate, none.transcribe], [false, false, false]);
  const on = AI.status({ env: KEYS });
  assert.deepEqual([on.advice, on.translate, on.transcribe], [true, true, true]);
  assert.ok(!JSON.stringify(on).includes('test-claude'));
});

test('chat without keys is refused with a clear message', async () => {
  await throwsStatus(AI.chat({ message: 'How is my business?', lang: 'en' }, sampleState(), { env: {} }), 503);
});

test('chat in English sends the real figures and returns the answer', async () => {
  const st = sampleState();
  const { fetch, calls } = fakeFetch({
    'anthropic': () => jsonRes(200, { content: [{ type: 'text', text: 'Sales are R4 700 so far.' }] })
  });
  const out = await AI.chat({ message: 'How is my business doing?', lang: 'en' }, st, { env: KEYS, fetch });
  assert.equal(out.reply, 'Sales are R4 700 so far.');
  assert.equal(out.english, null);
  assert.equal(calls.length, 1, 'English makes one call only');
  assert.equal(calls[0].headers['x-api-key'], 'test-claude');
  const prompt = calls[0].body.messages[0].content;
  assert.ok(prompt.includes('"allTime"'), 'context is included');
  assert.ok(prompt.includes('How is my business doing?'));
  assert.equal(calls[0].body.model, AI.DEFAULT_MODEL);
  assert.ok(calls[0].body.system.toLowerCase().includes('licensed financial advisor') || calls[0].body.system.toLowerCase().includes('financial adviser'));
});



test('chat rejects empty, very long and unknown-language messages', async () => {
  const d = { env: KEYS, fetch: fakeFetch({}).fetch };
  await throwsStatus(AI.chat({ message: '   ', lang: 'en' }, sampleState(), d), 422);
  await throwsStatus(AI.chat({ message: 'x'.repeat(1001), lang: 'en' }, sampleState(), d), 422);
  await throwsStatus(AI.chat({ message: 'hi', lang: 'fr' }, sampleState(), d), 422);
});

test('a provider rejecting the key gives a helpful error, and the key is not shown', async () => {
  const { fetch } = fakeFetch({ 'anthropic': () => jsonRes(401, { error: 'bad key' }) });
  await assert.rejects(AI.chat({ message: 'hi', lang: 'en' }, sampleState(), { env: KEYS, fetch }), err => {
    assert.equal(err.status, 502);
    assert.match(err.message, /did not accept the API key/);
    assert.ok(!err.message.includes('test-claude'));
    return true;
  });
});

test('network failure and rate limits give clear statuses', async () => {
  const broken = async () => { throw new TypeError('fetch failed'); };
  await throwsStatus(AI.translate('Molo', 'st', 'en', { env: KEYS, fetch: broken }), 502);
  const busy = fakeFetch({ 'translation': () => jsonRes(429, {}) }).fetch;
  await throwsStatus(AI.translate('Molo', 'st', 'en', { env: KEYS, fetch: busy }), 429);
});

test('translate: same language is returned unchanged; unsupported languages refused', async () => {
  assert.equal(await AI.translate('Sawubona', 'st', 'st', { env: KEYS, fetch: fakeFetch({}).fetch }), 'Sawubona');
  await throwsStatus(AI.translate('Bonjour', 'fr', 'en', { env: KEYS, fetch: fakeFetch({}).fetch }), 422);
});



// ---- Sesotho chat: the owner\'s words go to Claude as typed; the reply is translated to Sesotho ----
test('chat in Sesotho sends the words as typed and translates only the answer', async () => {
  const st = sampleState();
  const { fetch, calls } = fakeFetch({
    'anthropic': () => jsonRes(200, { content: [{ type: 'text', text: 'Estimated profit is R3 157.50.' }] }),
    'translation': () => jsonRes(200, { data: { translations: [{ translatedText: 'Phaello e lekantsoeng ke R3 157.50.' }] } })
  });
  const out = await AI.chat({ message: 'Phaello ea ka e kae kajeno?', lang: 'st' }, st, { env: KEYS, fetch });
  assert.equal(out.reply, 'Phaello e lekantsoeng ke R3 157.50.');
  assert.equal(out.english, 'Estimated profit is R3 157.50.');
  const claude = calls.find(c => c.url.includes('anthropic'));
  assert.ok(claude.body.messages[0].content.includes('Phaello ea ka e kae kajeno?'), 'Sesotho question reaches Claude unchanged');
  const t = calls.filter(c => c.url.includes('translation'));
  assert.equal(t.length, 1, 'only the answer is translated');
  assert.deepEqual([t[0].body.source, t[0].body.target], ['en', 'st']);
});

test('chat in Sesotho without the translation key asks Claude for Sesotho and says it was not checked', async () => {
  const { fetch } = fakeFetch({ 'anthropic': () => jsonRes(200, { content: [{ type: 'text', text: 'Stock is fine.' }] }) });
  const out = await AI.chat({ message: 'Polokelo e joang?', lang: 'st' }, sampleState(), { env: { ANTHROPIC_API_KEY: 'x' }, fetch });
  assert.equal(out.reply, 'Stock is fine.');
  assert.match(out.note, /English/);
});

// ---- Voice ----
test('transcribe: Sesotho is sent as WEBM_OPUS with the Sesotho code and returns the text', async () => {
  const { fetch, calls } = fakeFetch({
    'speech': () => jsonRes(200, { results: [{ alternatives: [{ transcript: 'Ke rekisitse kota' }], languageCode: 'st-ZA' }] })
  });
  const r = await AI.transcribe('QUJD', 'audio/webm;codecs=opus', 'st', { env: KEYS, fetch });
  assert.equal(r.text, 'Ke rekisitse kota');
  assert.equal(r.detected, 'st-ZA');
  assert.equal(calls[0].body.config.encoding, 'WEBM_OPUS');
  assert.equal(calls[0].body.config.languageCode, 'st-ZA');
  assert.equal(calls[0].body.config.model, 'latest_long', 'Google lists st-ZA only for its latest models');
  assert.equal(calls[0].headers['X-goog-api-key'], 'test-google');
});

test('transcribe: automatic mode listens for English and Sesotho', async () => {
  const { fetch, calls } = fakeFetch({ 'speech': () => jsonRes(200, { results: [{ alternatives: [{ transcript: 'sale R20' }] }] }) });
  await AI.transcribe('QUJD', 'audio/webm', 'auto', { env: KEYS, fetch });
  assert.equal(calls[0].body.config.languageCode, 'en-ZA');
  assert.deepEqual(calls[0].body.config.alternativeLanguageCodes, ['st-ZA']);
});

test('transcribe: automatic mode retries in English when Sesotho is not available, and says so', async () => {
  let n = 0;
  const { fetch, calls } = fakeFetch({ 'speech': () => { n++; return n === 1
    ? jsonRes(400, { error: { message: 'Recognition language st-ZA is not supported.' } })
    : jsonRes(200, { results: [{ alternatives: [{ transcript: 'sale R20' }] }] }); } });
  const r = await AI.transcribe('QUJD', 'audio/webm', 'auto', { env: KEYS, fetch });
  assert.equal(r.text, 'sale R20');
  assert.match(r.note, /English was used/);
  assert.deepEqual(calls[1].body.config.alternativeLanguageCodes, undefined);
});

test('transcribe: the provider reason is shown (without the key)', async () => {
  const { fetch } = fakeFetch({ 'speech': () => jsonRes(400, { error: { message: 'Bad audio encoding.' } }) });
  await assert.rejects(AI.transcribe('QUJD', 'audio/webm', 'en', { env: KEYS, fetch }), err => {
    assert.equal(err.status, 502);
    assert.match(err.message, /Bad audio encoding/);
    assert.ok(!err.message.includes('test-google'));
    return true;
  });
});

test('transcribe: empty results give empty text; unsupported formats and missing keys are refused', async () => {
  const empty = fakeFetch({ 'speech': () => jsonRes(200, {}) }).fetch;
  assert.equal((await AI.transcribe('QUJD', 'audio/webm', 'en', { env: KEYS, fetch: empty })).text, '');
  await throwsStatus(AI.transcribe('QUJD', 'audio/mp4', 'en', { env: KEYS, fetch: empty }), 422);
  await throwsStatus(AI.transcribe('QUJD', 'audio/webm', 'en', { env: {}, fetch: empty }), 503);
  await throwsStatus(AI.transcribe('', 'audio/webm', 'en', { env: KEYS, fetch: empty }), 413);
});

// ---- Understanding a message as a proposed record (never saves) ----
const extractWith = (obj, message, state = sampleState()) => {
  const { fetch, calls } = fakeFetch({ 'anthropic': () => jsonRes(200, { content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj) }] }) });
  return AI.extract({ message, date: '2026-12-12' }, state, { env: KEYS, fetch }).then(r => ({ r, calls, state }));
};
const kota = st => st.products.find(p => p.name === 'Standard kota');

test('extract: a Sesotho sale becomes a proposal with the real product price and changes nothing', async () => {
  const st = sampleState();
  const before = st.tx.length;
  const { r, calls } = await extractWith({ intent: 'record', entries: [{ type: 'sale', productName: 'Standard kota', qty: 2, unitPrice: null, amount: null, method: 'Cash', customer: null, date: null }] }, 'Ke rekisitse Standard kota 2 ka cash', st);
  assert.equal(r.proposal.type, 'sale');
  assert.equal(r.proposal.productId, kota(st).id);
  assert.equal(r.proposal.qty, 2);
  assert.equal(r.proposal.amount, kota(st).price * 2);
  assert.equal(r.proposal.date, '2026-12-12');
  assert.equal(st.tx.length, before, 'nothing is saved by understanding a message');
  assert.equal(calls.length, 1);
});

test('extract: an expense in a mixed message is proposed with its amount', async () => {
  const { r } = await extractWith({ intent: 'record', entries: [{ type: 'expense', description: 'phofo', amount: 150, method: 'Cash' }] }, 'Ke rekile phofo ka R150 cash');
  assert.equal(r.proposal.type, 'expense');
  assert.equal(r.proposal.name, 'phofo');
  assert.equal(r.proposal.amount, 150);
});

test('extract: missing details become questions, not a guessed record', async () => {
  const unknownProduct = await extractWith({ intent: 'record', entries: [{ type: 'sale', productName: 'Dragon bread', qty: 1 }] }, 'sold dragon bread');
  assert.equal(unknownProduct.r.proposal, null);
  assert.ok(unknownProduct.r.questions.length > 0);
  const noCustomer = await extractWith({ intent: 'record', entries: [{ type: 'credit', productName: 'Standard kota', qty: 1 }] }, 'kota on credit');
  assert.equal(noCustomer.r.proposal, null);
  assert.match(noCustomer.r.questions[0], /customer/);
  const noAmount = await extractWith({ intent: 'record', entries: [{ type: 'expense', description: 'gas', amount: null }] }, 'gas');
  assert.equal(noAmount.r.proposal, null);
});

test('extract: a credit sale needs a customer and is recorded on credit', async () => {
  const { r } = await extractWith({ intent: 'record', entries: [{ type: 'credit', productName: 'Standard kota', qty: 1, customer: 'Thabo' }] }, 'Thabo owes kota');
  assert.equal(r.proposal.type, 'credit');
  assert.equal(r.proposal.method, 'Credit');
  assert.equal(r.proposal.customer, 'Thabo');
});

test('extract: several expenses can be confirmed together, but a sale cannot be mixed with them', async () => {
  const two = await extractWith({ intent: 'record', entries: [{ type: 'expense', description: 'phofo', amount: 150 }, { type: 'expense', description: 'oli', amount: 80 }] }, 'phofo R150 le oli R80');
  assert.equal(two.r.proposal.multi, true);
  assert.equal(two.r.proposal.items.length, 2);
  const mixed = await extractWith({ intent: 'record', entries: [{ type: 'sale', productName: 'Standard kota', qty: 1 }, { type: 'expense', description: 'gas', amount: 30 }] }, 'mixed');
  assert.equal(mixed.r.proposal, null);
});

test('extract: batches are proposed for a known product', async () => {
  const { r } = await extractWith({ intent: 'batch', batch: { productName: 'Standard kota', batches: 2 } }, 'Ke entse li-batch tse 2');
  assert.equal(r.proposal.batch, true);
  assert.equal(r.proposal.batches, 2);
});

test('extract: questions and unreadable replies do not create proposals', async () => {
  const q = await extractWith({ intent: 'question' }, 'Phaello ea ka e kae?');
  assert.equal(q.r.intent, 'question');
  assert.equal(q.r.proposal, null);
  const junk = await extractWith('I am not sure what you mean', '???');
  assert.equal(junk.r.proposal, null);
  assert.ok(junk.r.questions.length > 0);
  const fenced = await extractWith('\`\`\`json\n{"intent":"question"}\n\`\`\`', 'hi');
  assert.equal(fenced.r.intent, 'question');
});

test('extract: refused without the Claude key, with a clear message', async () => {
  await throwsStatus(AI.extract({ message: 'sale R20' }, sampleState(), { env: {}, fetch: fakeFetch({}).fetch }), 503);
});

test('pricing: the context gives food cost per item and the price for a 40% margin', () => {
  const st = sampleState();
  const kota = st.products.find(p => p.name === 'Standard kota');
  const row = analysis.buildContext(st, L.today()).products.find(p => p.name === 'Standard kota');
  assert.equal(row.foodCostPerItem, Math.round(row.foodCost / row.units * 100) / 100);
  assert.equal(row.priceForFortyPercentMargin, Math.round(row.foodCostPerItem / 0.6 * 100) / 100);
  assert.ok(kota);
});
