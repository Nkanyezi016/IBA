'use strict';
/* AI features: answers and advice (Anthropic Claude), Zulu <-> English translation and speech-to-text (Google Cloud).
 * Keys are read from environment variables on the server only. They are never sent to the browser or logged.
 *   ANTHROPIC_API_KEY   enables advice and smart answers
 *   GOOGLE_API_KEY      enables translation and transcription (Cloud Translation and Speech-to-Text APIs must be enabled)
 *   IBA_AI_MODEL        optional Claude model name (default below)
 * The service URLs can be pointed at a test server with IBA_ANTHROPIC_URL, IBA_TRANSLATE_URL and IBA_SPEECH_URL. */
const L = require('./lib');
const analysis = require('./analysis');

const DEFAULT_MODEL = 'claude-sonnet-5-5';
const LANGS = ['en', 'zu'];
const GOOGLE_CODE = { en: 'en', zu: 'zu' };
const SPEECH_CODE = { en: 'en-ZA', zu: 'zu-ZA' };
const SPEECH_ENCODING = { webm: 'WEBM_OPUS', ogg: 'OGG_OPUS', wav: 'LINEAR16' };
const TIMEOUT_MS = 25000;
const MAX_MESSAGE = 1000;
const MAX_AUDIO_CHARS = 6e6; // base64; about 4 MB of audio

const SYSTEM = [
  'You are IBA, a business assistant for small food businesses in South African townships.',
  'Answer only from the business data you are given. Quote figures exactly as they appear in the data.',
  'Never invent amounts, prices, stock levels, profits or customer names. If the data is incomplete (for example, sales with unknown food costs,',
  'or estimated stock), say so and say what would make it complete.',
  'Give practical, plain-language financial guidance: cash flow, pricing, collecting credit, reducing waste and spending, and what the history shows.',
  'You are not a registered financial adviser, accountant or lawyer. For tax, loans, legal matters or large decisions, recommend a qualified professional.',
  'Keep answers short. Use a few clear steps when they help. Reply in English.'
].join(' ');

function deps(d = {}) {
  return { env: d.env || process.env, fetch: d.fetch || globalThis.fetch };
}
function httpError(status, message) { return new L.HttpError(status, message); }

function status(d = {}) {
  const env = deps(d).env;
  return {
    advice: !!env.ANTHROPIC_API_KEY,
    translate: !!env.GOOGLE_API_KEY,
    transcribe: !!env.GOOGLE_API_KEY,
    languages: LANGS,
    model: env.IBA_AI_MODEL || DEFAULT_MODEL
  };
}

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
    console.error(`AI service returned HTTP ${res.status}`);
    if (res.status === 401 || res.status === 403) throw httpError(502, 'The AI service did not accept the API key. Check the key on the server and that the service is enabled.');
    if (res.status === 429) throw httpError(429, 'The AI service is busy right now. Wait a minute and try again.');
    throw httpError(502, 'The AI service returned an error. Try again.');
  }
  return data;
}

/* ---------- translation ---------- */
async function translate(text, from, to, d = {}) {
  const env = deps(d).env;
  if (!env.GOOGLE_API_KEY) throw httpError(503, 'Translation is not set up on this server. Ask the owner to add GOOGLE_API_KEY.');
  if (!LANGS.includes(from) || !LANGS.includes(to)) throw httpError(422, 'Only Zulu and English are supported.');
  if (from === to) return text;
  const url = env.IBA_TRANSLATE_URL || 'https://translation.googleapis.com/language/translate/v2';
  const data = await postJson(url, { 'X-goog-api-key': env.GOOGLE_API_KEY },
    { q: text, source: GOOGLE_CODE[from], target: GOOGLE_CODE[to], format: 'text' }, d);
  const out = data && data.data && data.data.translations && data.data.translations[0];
  if (!out || typeof out.translatedText !== 'string') throw httpError(502, 'The translation service returned no text. Try again.');
  return out.translatedText;
}

/* ---------- speech to text ---------- */
async function transcribe(audioBase64, mime, lang, d = {}) {
  const env = deps(d).env;
  if (!env.GOOGLE_API_KEY) throw httpError(503, 'Voice input is not set up on this server. Ask the owner to add GOOGLE_API_KEY.');
  if (!LANGS.includes(lang)) throw httpError(422, 'Choose Zulu or English for voice input.');
  if (typeof audioBase64 !== 'string' || !audioBase64 || audioBase64.length > MAX_AUDIO_CHARS) throw httpError(413, 'The recording is empty or too long. Keep it under about 60 seconds.');
  const type = String(mime || '').split(';')[0].trim().toLowerCase();
  const key = type.includes('webm') ? 'webm' : type.includes('ogg') ? 'ogg' : type.includes('wav') ? 'wav' : null;
  if (!key) throw httpError(422, 'This browser recorded audio in a format the speech service cannot read yet. Try Chrome or Edge.');
  const url = env.IBA_SPEECH_URL || 'https://speech.googleapis.com/v1/speech:recognize';
  const data = await postJson(url, { 'X-goog-api-key': env.GOOGLE_API_KEY }, {
    config: { encoding: SPEECH_ENCODING[key], languageCode: SPEECH_CODE[lang], enableAutomaticPunctuation: true },
    audio: { content: audioBase64 }
  }, d);
  const text = ((data && data.results) || []).map(r => (r.alternatives && r.alternatives[0] && r.alternatives[0].transcript) || '').join(' ').trim();
  return text;
}

/* ---------- advice and answers ---------- */
async function askClaude(question, context, d = {}) {
  const env = deps(d).env;
  if (!env.ANTHROPIC_API_KEY) throw httpError(503, 'Smart answers are not set up on this server.');
  const url = env.IBA_ANTHROPIC_URL || 'https://api.anthropic.com/v1/messages';
  const data = await postJson(url, { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' }, {
    model: env.IBA_AI_MODEL || DEFAULT_MODEL,
    max_tokens: 700,
    system: SYSTEM,
    messages: [{ role: 'user', content: `Business data (amounts in rand, null means not known):\n${JSON.stringify(context)}\n\nQuestion: ${question}` }]
  }, d);
  const text = ((data && data.content) || []).filter(c => c.type === 'text').map(c => c.text).join('\n').trim();
  if (!text) throw httpError(502, 'The AI service gave an empty answer. Try asking again.');
  return text;
}

// Full chat turn. Zulu is translated to English for the model, and the answer is translated back.
async function chat({ message, lang }, state, d = {}) {
  const env = deps(d).env;
  const text = String(message || '').trim();
  if (!text) throw httpError(422, 'Type a question first.');
  if (text.length > MAX_MESSAGE) throw httpError(422, `Keep messages under ${MAX_MESSAGE} characters.`);
  if (!LANGS.includes(lang)) throw httpError(422, 'Choose Zulu or English.');
  if (!env.ANTHROPIC_API_KEY) throw httpError(503, 'Smart answers are not set up on this server.');
  if (lang === 'zu' && !env.GOOGLE_API_KEY) throw httpError(503, 'Zulu needs the translation service. Ask the owner to add GOOGLE_API_KEY.');
  const question = lang === 'zu' ? await translate(text, 'zu', 'en', d) : text;
  const english = await askClaude(question, analysis.buildContext(state), d);
  const reply = lang === 'zu' ? await translate(english, 'en', 'zu', d) : english;
  return { reply, english: lang === 'zu' ? english : null, question: lang === 'zu' ? question : null, lang };
}

module.exports = { status, translate, transcribe, chat, askClaude, SYSTEM, LANGS, DEFAULT_MODEL };
