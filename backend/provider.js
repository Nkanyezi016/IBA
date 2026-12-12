'use strict';
/* Talks to outside services (Claude, Google, Vulavula): time limits, one careful retry, and clear errors.
 * Also remembers whether each service answered last time, so the app never shows a service as working just because a key exists. */
const { HttpError } = require('../shared/domain');

const TIMEOUT_MS = 40000, RETRY_WAIT_MS = 600;
const httpError = (status, message, extra) => new HttpError(status, message, extra);
const health = {}; // service -> {state: 'working' | 'error', reason, at}
const mark = (service, state, reason = null) => { health[service] = { state, reason, at: Date.now() }; };

const wait = ms => new Promise(r => setTimeout(r, ms));
function detailOf(data) {
  const e = data && data.error;
  const text = (e && typeof e.message === 'string' && e.message) || (typeof e === 'string' && e) || (data && typeof data.message === 'string' && data.message) || '';
  return text.slice(0, 240);
}
// Turns a provider's refusal into one message an owner can act on. Keys are never part of it.
function explain(status, detail) {
  const more = detail ? ` (${detail})` : '';
  if (status === 402 || /credit balance|billing|insufficient (credit|quota|funds)/i.test(detail)) return { status: 503, code: 'no-credit', message: 'The AI account has no credit left. Top it up with the provider to switch this on again.' };
  if (status === 401 || status === 403) return { status: 502, code: 'key', message: 'The AI service did not accept the API key. Check the key on the server and that the service is enabled.' + more };
  if (status === 429) return { status: 429, code: 'busy', message: 'The AI service is busy right now. Wait a minute and try again.' };
  if (status === 404 && /model/i.test(detail)) return { status: 502, code: 'model', message: 'The AI model name on the server is not available. Check IBA_AI_MODEL.' + more };
  if (status >= 400 && status < 500) return { status: 502, code: 'rejected', message: 'The service rejected the request' + (detail ? ': ' + detail : '.') };
  return { status: 502, code: 'down', message: 'The AI service returned an error. Try again.' };
}

// `d` may replace fetch and the environment in tests.
async function request(service, url, options, d = {}) {
  const fetch = d.fetch || globalThis.fetch;
  for (let attempt = 0; ; attempt++) {
    let res, data;
    try {
      res = await fetch(url, { ...options, signal: AbortSignal.timeout(d.timeoutMs || TIMEOUT_MS) });
      data = await res.json().catch(err => { if (err instanceof SyntaxError) return null; throw err; });
    } catch (err) {
      const timedOut = err.name === 'TimeoutError' || err.name === 'AbortError';
      if (!timedOut && attempt === 0) { await wait(d.retryWaitMs ?? RETRY_WAIT_MS); continue; }
      console.error(`${service}: no answer (${err.name})`);
      mark(service, 'error', timedOut ? 'timeout' : 'network');
      throw httpError(timedOut ? 504 : 502, timedOut ? 'The AI service took too long to answer. Try again.' : 'The AI service could not be reached. Check the internet connection and try again.');
    }
    if (res.ok) {
      if (!data || typeof data !== 'object') { mark(service, 'error', 'unreadable'); throw httpError(502, 'The AI service sent an answer that could not be read. Try again.'); }
      mark(service, 'working');
      return data;
    }
    if ([500, 502, 503, 529].includes(res.status) && attempt === 0) { await wait(d.retryWaitMs ?? RETRY_WAIT_MS); continue; }
    const detail = detailOf(data), e = explain(res.status, detail);
    console.error(`${service}: HTTP ${res.status} ${detail}`);
    mark(service, 'error', e.code);
    throw Object.assign(httpError(e.status, e.message), { detail, code: e.code });
  }
}
const postJson = (service, url, headers, body, d) => request(service, url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }, d);

module.exports = { request, postJson, httpError, health };
