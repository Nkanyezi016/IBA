'use strict';
/* Speech to text. Two providers behind one function:
 *   Google Cloud Speech-to-Text (GOOGLE_API_KEY): English, and Southern Sesotho (st-ZA) with its "latest_long" model.
 *   Lelapa AI Vulavula (VULAVULA_API_KEY): South African languages. Used for Sesotho and automatic mode when it is set up.
 * The text always goes back to the owner for checking. Audio is passed on to the provider and never stored here.
 * Sesotho accuracy must be judged with real recordings: see docs/MANUAL_CHECKS.md. */
const { request, postJson, httpError } = require('./provider');

const LANGS = ['auto', 'en', 'st'];
const SPEECH_EN = 'en-ZA';
const ENCODING = { webm: 'WEBM_OPUS', ogg: 'OGG_OPUS', wav: 'LINEAR16' };
const MAX_AUDIO_CHARS = 6e6; // base64, about 4 MB of audio
const NO_SESOTHO = 'Sesotho speech recognition is not available for this setup, so English was used. Check the words before sending.';
const BAD_FORMAT = 'This browser recorded audio in a format the speech service cannot read. Use Chrome or Edge for voice input.';

const sesothoCode = env => env.IBA_SPEECH_LANG_ST || 'st-ZA';
const available = env => !!(env.GOOGLE_API_KEY || env.VULAVULA_API_KEY);
const status = env => ({
  en: SPEECH_EN, st: sesothoCode(env),
  english: env.GOOGLE_API_KEY ? 'google-speech' : env.VULAVULA_API_KEY ? 'vulavula' : null,
  sesotho: env.VULAVULA_API_KEY ? 'vulavula' : env.GOOGLE_API_KEY ? 'google-speech' : null
});

/* ---------- Google ---------- */
function speechConfig(lang, env, encoding) {
  const base = { encoding, enableAutomaticPunctuation: true };
  if (lang === 'en') return { ...base, languageCode: SPEECH_EN };
  // Google lists Southern Sesotho only for its "latest" models, not for the default one.
  if (lang === 'st') return { ...base, languageCode: sesothoCode(env), model: 'latest_long' };
  return { ...base, languageCode: SPEECH_EN, alternativeLanguageCodes: [sesothoCode(env)] };
}
async function google(audio, format, lang, env, d) {
  const url = env.IBA_SPEECH_URL || 'https://speech.googleapis.com/v1/speech:recognize';
  const send = async l => {
    const data = await postJson('google-speech', url, { 'X-goog-api-key': env.GOOGLE_API_KEY }, { config: speechConfig(l, env, ENCODING[format]), audio: { content: audio } }, d);
    const results = Array.isArray(data.results) ? data.results : [];
    return {
      text: results.map(r => (r.alternatives && r.alternatives[0] && r.alternatives[0].transcript) || '').join(' ').trim(),
      detected: results.length && results[0].languageCode ? results[0].languageCode : null
    };
  };
  if (lang !== 'auto') return { ...(await send(lang)), note: null };
  let first, note = null;
  try { first = await send('auto'); }
  catch (err) {
    // Automatic mode should still work when Sesotho is refused together with English: retry in English and say so.
    if (!/language|locale|st-ZA|not supported/i.test(err.message + ' ' + (err.detail || ''))) throw err;
    first = await send('en'); note = NO_SESOTHO;
  }
  if (/^st/i.test(first.detected || '')) return { ...first, note };
  // The owner may have spoken Sesotho. Listen for it separately and offer both versions, instead of silently keeping English.
  const st = await send('st').catch(() => null);
  if (!st || !st.text || st.text.toLowerCase() === first.text.toLowerCase()) return { ...first, note };
  if (!first.text) return { text: st.text, detected: sesothoCode(env), note: null };
  return { ...first, note: null, alternatives: [{ lang: 'en', text: first.text }, { lang: 'st', text: st.text }] };
}

/* ---------- Vulavula. Takes a WAV file; without a language code it detects the language itself ---------- */
async function vulavula(audio, lang, env, d) {
  const url = new URL(env.IBA_VULAVULA_URL || 'https://vulavula-services.lelapa.ai/api/v2alpha/transcribe/fast');
  if (lang !== 'auto') url.searchParams.set('lang_code', lang === 'st' ? 'sot' : 'eng');
  const body = new FormData();
  body.append('upload', new Blob([Buffer.from(audio, 'base64')], { type: 'audio/wav' }), 'message.wav');
  const data = await request('vulavula', url.toString(), { method: 'POST', headers: { 'X-CLIENT-TOKEN': env.VULAVULA_API_KEY }, body }, d);
  const code = data.lang_code || null;
  return { text: String(data.text || '').trim(), detected: code === 'sot' ? 'st-ZA' : code === 'eng' ? SPEECH_EN : code, note: null };
}

// lang: 'en' (English), 'st' (Sesotho), or 'auto' (whichever is spoken).
async function transcribe(audioBase64, mime, lang, d = {}) {
  const env = d.env || process.env;
  if (!available(env)) throw httpError(503, 'Voice input is not set up on this server. Ask the owner to add GOOGLE_API_KEY.');
  if (!LANGS.includes(lang)) throw httpError(422, 'Choose English, Sesotho or Automatic for voice input.');
  if (typeof audioBase64 !== 'string' || !audioBase64 || audioBase64.length > MAX_AUDIO_CHARS) throw httpError(413, 'The recording is empty or too long. Keep it under about 60 seconds.');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(audioBase64)) throw httpError(422, 'The recording arrived damaged. Try again.');
  const type = String(mime || '').split(';')[0].trim().toLowerCase();
  const format = ['webm', 'ogg', 'wav'].find(k => type.includes(k));
  if (!format) throw httpError(422, BAD_FORMAT);
  if (env.VULAVULA_API_KEY && format === 'wav' && (lang !== 'en' || !env.GOOGLE_API_KEY)) {
    try { return await vulavula(audioBase64, lang, env, d); }
    catch (err) { if (!env.GOOGLE_API_KEY) throw err; } // Google takes over when Vulavula fails
  }
  if (!env.GOOGLE_API_KEY) throw httpError(422, BAD_FORMAT);
  return google(audioBase64, format, lang, env, d);
}
module.exports = { transcribe, available, status };
