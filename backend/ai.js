'use strict';
/* AI features: understanding messages, answers and advice (Anthropic Claude), Sesotho/English translation and
 * speech-to-text (Google Cloud). Keys are read from environment variables on the server only. They are never sent
 * to the browser and never logged.
 *   ANTHROPIC_API_KEY   enables understanding, answers and advice
 *   GOOGLE_API_KEY      enables translation (replies in Sesotho) and transcription (Cloud Translation and Speech-to-Text)
 *   IBA_AI_MODEL        optional Claude model name
 *   IBA_SPEECH_LANG_ST  optional Sesotho speech code (default st-ZA; Google's support for it varies by region and version)
 * Service URLs can be pointed at a test server with IBA_ANTHROPIC_URL, IBA_TRANSLATE_URL and IBA_SPEECH_URL. */
const L = require('./lib');
const analysis = require('./analysis');

const DEFAULT_MODEL = 'claude-sonnet-4-5';
const LANGS = ['en', 'st'];
const CHAT_LANGS = ['auto', 'en', 'st'];
const GOOGLE_CODE = { en: 'en', st: 'st' };
const SPEECH_EN = 'en-ZA';
const SPEECH_ENCODING = { webm: 'WEBM_OPUS', ogg: 'OGG_OPUS', wav: 'LINEAR16' };
const TIMEOUT_MS = 25000;
const MAX_MESSAGE = 1000;
const MAX_AUDIO_CHARS = 6e6; // base64, about 4 MB of audio
const ENTRY_TYPES = ['sale', 'credit', 'repayment', 'expense'];
const METHODS = ['Cash', 'Card', 'EFT'];

const SYSTEM = [
  'You are IBA, a business assistant for small food businesses in South African townships.',
  'The owner may write in English, Sesotho, or a mix of both. Understand all of it.',
  'Answer only from the business data you are given. Quote figures exactly as they appear in the data.',
  'Never invent amounts, prices, stock levels, profits or customer names.',
  'If the data is incomplete (for example, sales with unknown food costs, or estimated stock), say so and say what would make it complete.',
  'For pricing, use the food cost and marginPercent in the data. If a food cost is null, say it is not known and do not guess one.',
  'Give practical, plain-language guidance: pricing, cash flow, collecting credit, reducing waste and spending, and what the history shows.',
  'You are not a registered financial adviser, accountant or lawyer. For tax, loans, legal matters or large decisions, recommend a qualified professional.',
  'Keep answers short and in plain words. Reply in English.'
].join(' ');

const EXTRACT_SYSTEM = [
  'You turn a business owner\'s message into a proposed record. The message may be in English, Sesotho, or a mix, for example',
  '"Ke rekisitse Standard kota 2 ka R30 cash" or "Ke rekile phofo ka R150 le oli ka R80".',
  'Return ONLY a JSON object, with no other text, in this shape:',
  '{"intent":"record"|"batch"|"question"|"unclear",',
  ' "entries":[{"type":"sale"|"credit"|"repayment"|"expense","productName":string|null,"description":string|null,"qty":integer|null,"unitPrice":number|null,"amount":number|null,"method":"Cash"|"Card"|"EFT"|null,"customer":string|null,"date":"YYYY-MM-DD"|null}],',
  ' "batch":{"productName":string,"batches":integer}|null}',
  'Rules:',
  '- Use only names, products and amounts stated in the message. Never guess an amount or a customer. Use null when not stated.',
  '- Amounts are South African rand (R). unitPrice is the price of one item.',
  '- "sale": the owner sold something. Use productName from the known products list when it matches.',
  '- "credit": a customer took something and will pay later. Needs a customer name.',
  '- "repayment": a customer paid money they owed. Needs a customer name.',
  '- "expense": the business spent money. Needs a description (for example "transport" or "gas").',
  '- "batch": the owner made or baked batches of a product.',
  '- "question": the owner is asking something, not recording anything.',
  '- Only set intent "record" for one entry or several expenses. Otherwise use "unclear".'
].join('\n');

function deps(d = {}) {
  return { env: d.env || process.env, fetch: d.fetch || globalThis.fetch };
}
function httpError(status, message) { return new L.HttpError(status, message); }

function status(d = {}) {
  const env = deps(d).env;
  return {
    advice: !!env.ANTHROPIC_API_KEY,
    understand: !!env.ANTHROPIC_API_KEY,
    translate: !!env.GOOGLE_API_KEY,
    transcribe: !!env.GOOGLE_API_KEY,
    languages: LANGS,
    model: env.IBA_AI_MODEL || DEFAULT_MODEL,
    speech: { en: SPEECH_EN, st: env.IBA_SPEECH_LANG_ST || 'st-ZA' }
  };
}

// Sends a request and returns the parsed body. Provider error messages are passed on (they never contain keys).
async function postJson(url, headers, body, d) {
  const { fetch } = deps(d);
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    console.error('AI request failed:', err.name || err.message);
    throw httpError(502, 'The AI service could not be reached. Check the internet connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data && data.error && typeof data.error.message === 'string' ? data.error.message.slice(0, 240) : '';
    console.error(`AI service returned HTTP ${res.status}: ${detail}`);
    if (res.status === 401 || res.status === 403) throw httpError(502, 'The AI service did not accept the API key. Check the key on the server and that the service is enabled.' + (detail ? ' (' + detail + ')' : ''));
    if (res.status === 429) throw httpError(429, 'The AI service is busy right now. Wait a minute and try again.');
    if (res.status === 400 || res.status === 404) { const e = httpError(502, 'The service rejected the request' + (detail ? ': ' + detail : '.')); e.detail = detail; throw e; }
    throw httpError(502, 'The AI service returned an error. Try again.' + (detail ? ' (' + detail + ')' : ''));
  }
  return data;
}

/* ---------- translation (Sesotho <-> English) ---------- */
async function translate(text, from, to, d = {}) {
  const env = deps(d).env;
  if (!env.GOOGLE_API_KEY) throw httpError(503, 'Translation is not set up on this server. Ask the owner to add GOOGLE_API_KEY.');
  if (!LANGS.includes(from) || !LANGS.includes(to)) throw httpError(422, 'Only Sesotho and English are supported.');
  if (from === to) return text;
  const url = env.IBA_TRANSLATE_URL || 'https://translation.googleapis.com/language/translate/v2';
  const data = await postJson(url, { 'X-goog-api-key': env.GOOGLE_API_KEY },
    { q: text, source: GOOGLE_CODE[from], target: GOOGLE_CODE[to], format: 'text' }, d);
  const out = data && data.data && data.data.translations && data.data.translations[0];
  if (!out || typeof out.translatedText !== 'string') throw httpError(502, 'The translation service returned no text. Try again.');
  return out.translatedText;
}

/* ---------- speech to text ---------- */
// lang: 'en' (English), 'st' (Sesotho), or 'auto' (English and Sesotho, whichever is spoken).
function speechConfig(lang, env, encoding) {
  const st = env.IBA_SPEECH_LANG_ST || 'st-ZA';
  const base = { encoding, enableAutomaticPunctuation: true };
  if (lang === 'en') return { ...base, languageCode: SPEECH_EN };
  if (lang === 'st') return { ...base, languageCode: st };
  return { ...base, languageCode: SPEECH_EN, alternativeLanguageCodes: [st] };
}
async function transcribe(audioBase64, mime, lang, d = {}) {
  const env = deps(d).env;
  if (!env.GOOGLE_API_KEY) throw httpError(503, 'Voice input is not set up on this server. Ask the owner to add GOOGLE_API_KEY.');
  if (!CHAT_LANGS.includes(lang)) throw httpError(422, 'Choose English, Sesotho or Automatic for voice input.');
  if (typeof audioBase64 !== 'string' || !audioBase64 || audioBase64.length > MAX_AUDIO_CHARS) throw httpError(413, 'The recording is empty or too long. Keep it under about 60 seconds.');
  const type = String(mime || '').split(';')[0].trim().toLowerCase();
  const key = type.includes('webm') ? 'webm' : type.includes('ogg') ? 'ogg' : type.includes('wav') ? 'wav' : null;
  if (!key) throw httpError(422, 'This browser recorded audio in a format the speech service cannot read. Use Chrome or Edge for voice input.');
  const url = env.IBA_SPEECH_URL || 'https://speech.googleapis.com/v1/speech:recognize';
  const headers = { 'X-goog-api-key': env.GOOGLE_API_KEY };
  const send = config => postJson(url, headers, { config, audio: { content: audioBase64 } }, d);
  let data, note = null;
  try {
    data = await send(speechConfig(lang, env, SPEECH_ENCODING[key]));
  } catch (err) {
    // Automatic mode should still work when the Sesotho code is not available: retry with English only and say so.
    if (lang !== 'auto' || !/language|locale|st-ZA|not supported/i.test(err.message + ' ' + (err.detail || ''))) throw err;
    data = await send({ ...speechConfig('en', env, SPEECH_ENCODING[key]) });
    note = 'Sesotho speech recognition is not available for this setup, so English was used. Check the words before sending.';
  }
  const results = (data && data.results) || [];
  const text = results.map(r => (r.alternatives && r.alternatives[0] && r.alternatives[0].transcript) || '').join(' ').trim();
  const detected = results.length && results[0].languageCode ? results[0].languageCode : null;
  return { text, detected, note };
}

/* ---------- understanding a message as a proposed record (never saves) ---------- */
function parseJsonObject(text) {
  const s = String(text || '').replace(/```json|```/g, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b < a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null));
const clean = (v, max = 100) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// Checks the model's JSON against the real products and rules. Returns a proposal or questions. Writes nothing.
function validateExtraction(raw, state, today) {
  const products = (state.products || []).filter(p => !p.archived);
  const findProduct = name => {
    const q = clean(name, 60).toLowerCase();
    if (!q) return null;
    return products.find(p => p.name.toLowerCase() === q) || products.find(p => q.includes(p.name.toLowerCase()) || p.name.toLowerCase().includes(q)) || null;
  };
  const questions = [];
  if (!raw || typeof raw !== 'object') return { intent: 'unclear', proposal: null, questions: ['Sorry, I did not understand that. Try “sold 2 Standard kota for R60 cash” or ask a question.'] };
  if (raw.intent === 'question') return { intent: 'question', proposal: null, questions: [] };

  if (raw.intent === 'batch' && raw.batch) {
    const product = findProduct(raw.batch.productName);
    const batches = Math.floor(num(raw.batch.batches) || 0);
    if (!product) questions.push('Which product was the batch? Use the product name you see in Stock.');
    if (!(batches >= 1)) questions.push('How many batches did you make?');
    if (questions.length) return { intent: 'batch', proposal: null, questions };
    return { intent: 'batch', proposal: { batch: true, productId: product.id, productName: product.name, batches }, questions: [] };
  }

  const entries = Array.isArray(raw.entries) ? raw.entries.slice(0, 10) : [];
  if (!entries.length) return { intent: 'unclear', proposal: null, questions: ['What would you like to record? Include the amount, for example “expense R50 transport”.'] };
  const items = [];
  for (const e of entries) {
    const type = ENTRY_TYPES.includes(e.type) ? e.type : null;
    if (!type) { questions.push('Is this a sale, a credit sale, a repayment or an expense?'); continue; }
    const date = /^\d{4}-\d{2}-\d{2}$/.test(e.date || '') ? e.date : today;
    const customer = clean(e.customer, 60);
    if ((type === 'credit' || type === 'repayment') && !customer) { questions.push(`Who is the ${type === 'credit' ? 'customer buying on credit' : 'customer paying back'}?`); continue; }
    if (type === 'sale' || type === 'credit') {
      const product = findProduct(e.productName);
      const qty = product ? Math.max(1, Math.floor(num(e.qty) || 1)) : Math.floor(num(e.qty) || 0);
      let amount = num(e.amount);
      if (amount == null && product && num(e.unitPrice) != null) amount = num(e.unitPrice) * qty;
      if (amount == null && product) amount = product.price * qty;
      if (!product && amount == null) { questions.push('What did the customer buy, and how much did it cost?'); continue; }
      if (!(amount > 0)) { questions.push(`How much was the ${product ? product.name : 'sale'}?`); continue; }
      const method = type === 'credit' ? 'Credit' : (METHODS.includes(e.method) ? e.method : null);
      if (!method) { questions.push('How did the customer pay: Cash, Card or EFT?'); continue; }
      items.push({ type, name: product ? product.name : (clean(e.description, 100) || 'Sale'), amount: Math.round(amount * 100) / 100, method, customer: type === 'credit' ? customer : '', date, productId: product ? product.id : null, qty: product ? qty : null, unitPrice: product ? (num(e.unitPrice) ?? product.price) : null });
    } else {
      const amount = num(e.amount);
      const name = clean(e.description, 100) || (type === 'repayment' ? 'Repayment' : 'Expense');
      if (!(amount > 0)) { questions.push(`How much was the ${type === 'expense' ? name : 'repayment'}?`); continue; }
      const method = METHODS.includes(e.method) ? e.method : 'Cash';
      items.push({ type, name, amount: Math.round(amount * 100) / 100, method, customer: type === 'repayment' ? customer : '', date, productId: null, qty: null, unitPrice: null });
    }
  }
  if (questions.length) return { intent: 'record', proposal: null, questions };
  if (!items.length) return { intent: 'unclear', proposal: null, questions: ['Sorry, I could not find an entry in that. Include the amount and what it was for.'] };
  // Only expenses can be saved together (they do not change stock). Sales are proposed one at a time.
  if (items.length > 1 && items.some(i => i.type !== 'expense')) return { intent: 'record', proposal: null, questions: ['Please record one sale at a time so the stock is updated correctly.'] };
  if (items.length === 1) return { intent: 'record', proposal: { ...items[0] }, questions: [] };
  return { intent: 'record', proposal: { multi: true, items: items.map(({ productId, qty, unitPrice, ...rest }) => rest) }, questions: [] };
}

async function extract({ message, date }, state, d = {}) {
  const env = deps(d).env;
  const text = String(message || '').trim();
  if (!text) throw httpError(422, 'Type a message first.');
  if (text.length > MAX_MESSAGE) throw httpError(422, `Keep messages under ${MAX_MESSAGE} characters.`);
  if (!env.ANTHROPIC_API_KEY) throw httpError(503, 'Smart understanding is not set up on this server.');
  const today = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : L.today();
  const known = {
    products: (state.products || []).filter(p => !p.archived).map(p => ({ name: p.name, price: p.price, prep: p.prep })),
    customers: [...new Set(state.tx.map(t => t.customer).filter(Boolean))].slice(0, 50),
    today
  };
  const url = env.IBA_ANTHROPIC_URL || 'https://api.anthropic.com/v1/messages';
  const data = await postJson(url, { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' }, {
    model: env.IBA_AI_MODEL || DEFAULT_MODEL,
    max_tokens: 500,
    system: EXTRACT_SYSTEM,
    messages: [{ role: 'user', content: `Known products and customers: ${JSON.stringify(known)}\n\nMessage: ${text}` }]
  }, d);
  const reply = ((data && data.content) || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
  return validateExtraction(parseJsonObject(reply), state, today);
}

/* ---------- answers and advice ---------- */
async function askClaude(question, context, d = {}) {
  const env = deps(d).env;
  if (!env.ANTHROPIC_API_KEY) throw httpError(503, 'Smart answers are not set up on this server.');
  const url = env.IBA_ANTHROPIC_URL || 'https://api.anthropic.com/v1/messages';
  const data = await postJson(url, { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' }, {
    model: env.IBA_AI_MODEL || DEFAULT_MODEL,
    max_tokens: 700,
    system: SYSTEM,
    messages: [{ role: 'user', content: `Business data (amounts in rand, null means not known):\n${JSON.stringify(context)}\n\nOwner's message: ${question}` }]
  }, d);
  const text = ((data && data.content) || []).filter(c => c.type === 'text').map(c => c.text).join('\n').trim();
  if (!text) throw httpError(502, 'The AI service gave an empty answer. Try asking again.');
  return text;
}

// A question or advice request. The owner's words go to the model as typed (English, Sesotho or mixed).
// The reply is in English; for lang 'st' it is translated to Sesotho when the translation service is set up.
async function chat({ message, lang }, state, d = {}) {
  const env = deps(d).env;
  const text = String(message || '').trim();
  if (!text) throw httpError(422, 'Type a question first.');
  if (text.length > MAX_MESSAGE) throw httpError(422, `Keep messages under ${MAX_MESSAGE} characters.`);
  if (!CHAT_LANGS.includes(lang)) throw httpError(422, 'Choose English, Sesotho or Automatic.');
  if (!env.ANTHROPIC_API_KEY) throw httpError(503, 'Smart answers are not set up on this server.');
  const english = await askClaude(text, analysis.buildContext(state), d);
  if (lang === 'st' && env.GOOGLE_API_KEY) {
    const sesotho = await translate(english, 'en', 'st', d);
    return { reply: sesotho, english, lang: 'st', note: null };
  }
  return { reply: english, english: null, lang: 'en', note: lang === 'st' ? 'The Sesotho translation service is not set up, so the answer is in English.' : null };
}

module.exports = { status, translate, transcribe, chat, extract, askClaude, validateExtraction, parseJsonObject, SYSTEM, EXTRACT_SYSTEM, LANGS, CHAT_LANGS, DEFAULT_MODEL };
