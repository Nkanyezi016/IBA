'use strict';
// AI tests use a fake service in place of Claude and Google. No network calls are made.
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../lib');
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
  return L.seed();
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
  const st = L.seed();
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
  const st = L.seed();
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
  assert.ok(calls[0].body.system.includes('not a registered financial adviser'));
});

test('chat in Zulu translates the question, answers in English, and translates back', async () => {
  const st = sampleState();
  const { fetch, calls } = fakeFetch({
    'translation': (body) => {
      if (body.source === 'zu') return jsonRes(200, { data: { translations: [{ translatedText: 'How much profit did I make?' }] } });
      return jsonRes(200, { data: { translations: [{ translatedText: 'Uthole inzuzo engu-R3 195.' }] } });
    },
    'anthropic': () => jsonRes(200, { content: [{ type: 'text', text: 'Estimated profit is R3 195.' }] })
  });
  const out = await AI.chat({ message: 'Ngiyithola kanjani inzuzo?', lang: 'zu' }, st, { env: KEYS, fetch });
  assert.equal(out.question, 'How much profit did I make?');
  assert.equal(out.english, 'Estimated profit is R3 195.');
  assert.equal(out.reply, 'Uthole inzuzo engu-R3 195.');
  const t = calls.filter(c => c.url.includes('translation'));
  assert.deepEqual([t[0].body.source, t[0].body.target], ['zu', 'en']);
  assert.deepEqual([t[1].body.source, t[1].body.target], ['en', 'zu']);
  assert.equal(t[0].headers['X-goog-api-key'], 'test-google');
});

test('chat in Zulu without a translation key is refused before calling anything', async () => {
  const { fetch, calls } = fakeFetch({ 'anthropic': () => jsonRes(200, {}) });
  await throwsStatus(AI.chat({ message: 'Molo', lang: 'zu' }, sampleState(), { env: { ANTHROPIC_API_KEY: 'x' }, fetch }), 503);
  assert.equal(calls.length, 0);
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
  await throwsStatus(AI.translate('Molo', 'zu', 'en', { env: KEYS, fetch: broken }), 502);
  const busy = fakeFetch({ 'translation': () => jsonRes(429, {}) }).fetch;
  await throwsStatus(AI.translate('Molo', 'zu', 'en', { env: KEYS, fetch: busy }), 429);
});

test('translate: same language is returned unchanged; unsupported languages refused', async () => {
  assert.equal(await AI.translate('Sawubona', 'zu', 'zu', { env: KEYS, fetch: fakeFetch({}).fetch }), 'Sawubona');
  await throwsStatus(AI.translate('Bonjour', 'fr', 'en', { env: KEYS, fetch: fakeFetch({}).fetch }), 422);
});

test('transcribe: sends Zulu speech as WEBM_OPUS with the zu-ZA code and returns the text', async () => {
  const { fetch, calls } = fakeFetch({
    'speech': () => jsonRes(200, { results: [{ alternatives: [{ transcript: 'Ngithengise iKota' }] }] })
  });
  const text = await AI.transcribe('QUJD', 'audio/webm;codecs=opus', 'zu', { env: KEYS, fetch });
  assert.equal(text, 'Ngithengise iKota');
  assert.equal(calls[0].body.config.encoding, 'WEBM_OPUS');
  assert.equal(calls[0].body.config.languageCode, 'zu-ZA');
  assert.equal(calls[0].body.audio.content, 'QUJD');
  assert.equal(calls[0].headers['X-goog-api-key'], 'test-google');
});

test('transcribe: empty results give empty text; unsupported formats and missing keys are refused', async () => {
  const empty = fakeFetch({ 'speech': () => jsonRes(200, {}) }).fetch;
  assert.equal(await AI.transcribe('QUJD', 'audio/webm', 'en', { env: KEYS, fetch: empty }), '');
  await throwsStatus(AI.transcribe('QUJD', 'audio/mp4', 'en', { env: KEYS, fetch: empty }), 422);
  await throwsStatus(AI.transcribe('QUJD', 'audio/webm', 'en', { env: {}, fetch: empty }), 503);
  await throwsStatus(AI.transcribe('', 'audio/webm', 'en', { env: KEYS, fetch: empty }), 413);
});
