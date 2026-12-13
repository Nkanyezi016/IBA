'use strict';
/* One entry point for every assistant message. It decides who answers: the owner's open question first, then Claude when it
 * is available, and fixed rules otherwise. It only reads. Whatever it proposes is saved later, after the owner confirms,
 * through the same /api/bulk operation the app uses, with the same checks. */
const L = require('./lib');
const N = require('../shared/nlu');
const A = require('../shared/assistant');
const V = require('../shared/advisor');
const AI = require('./ai');

const REASONS = { 503: 'not available', 429: 'busy', 504: 'too slow' };
// Fields of a half-finished entry that the browser may send back. Anything else is dropped.
function cleanPartial(p) {
  if (!p || typeof p !== 'object' || typeof p.field !== 'string' || JSON.stringify(p).length > 8000) return null;
  return { ...p, before: Array.isArray(p.before) ? p.before : [], after: Array.isArray(p.after) ? p.after : [], lang: p.lang === 'st' ? 'st' : 'en', ...(p.text == null ? {} : { text: String(p.text) }) };
}

async function reply(body, state, d = {}) {
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (!message) throw new L.HttpError(422, 'Type a message first.');
  if (message.length > AI.MAX_MESSAGE) throw new L.HttpError(422, `Keep messages under ${AI.MAX_MESSAGE} characters.`);
  if (body.lang != null && !AI.CHAT_LANGS.includes(body.lang)) throw new L.HttpError(422, 'Choose English, Sesotho or Automatic.');
  const now = L.today(), partial = cleanPartial(body.partial);
  const ask = { message, lang: body.lang || 'auto', fallback: body.fallback, partial, last: V.TOPICS.includes(body.last) ? body.last : null };
  if (partial) {
    let next;
    try { next = A.localReply(ask, state, now); } catch { next = null; } // a damaged draft is treated as a new message
    if (next && !['unknown', 'answer'].includes(next.kind)) return next;
    ask.partial = null;
  }
  const local = () => A.localReply(ask, state, now);
  const lang = A.replyLanguage(ask.lang, message, ask.fallback), rules = N.understand(message, state, { today: now });
  if (rules.kind === 'product') return product(rules, state, lang, d);
  if (!AI.status(d).advice) return local();

  try {
    if (rules.kind !== 'question') {
      const found = await AI.extract({ message, date: now }, state, d);
      if (found.items.length) return combine(found.items, rules, state, lang, now);
      // Claude saw nothing to record but the rules did: the owner still gets the preview or the question.
      if (found.intent !== 'question' && rules.kind !== 'unknown') return A.present(rules, state, lang, now);
    }
    const a = await AI.chat({ message, lang, history: body.history }, state, d);
    return { kind: 'answer', engine: 'claude', lang: a.lang, text: a.reply, english: a.english, note: a.note, unverified: a.unverified };
  } catch (err) {
    if (!(err instanceof L.HttpError)) throw err;
    // The owner still gets an answer, and is told that it came from the simple rules and why.
    return { ...local(), fallback: { reason: REASONS[err.status] || 'failed', message: err.message } };
  }
}
// A product with its recipe, for the owner to check. Claude is asked only when the owner's own products cannot give the recipe.
async function product(u, state, lang, d = {}) {
  const local = A.presentProduct(u, state, lang);
  if (!AI.status(d).advice || local.draft.source === 'similar' || local.draft.complete || !local.draft.name) return local;
  try { return A.presentProduct(u, state, lang, await AI.draftProduct(u.text, state, d)); }
  catch (err) {
    if (!(err instanceof L.HttpError)) throw err;
    return { ...local, fallback: { reason: REASONS[err.status] || 'failed', message: err.message } };
  }
}
// The same for the "Describe it" box of the product form.
async function draftProduct(body, state, d = {}) {
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) throw new L.HttpError(422, 'Describe the product first.');
  if (text.length > AI.MAX_MESSAGE) throw new L.HttpError(422, `Keep messages under ${AI.MAX_MESSAGE} characters.`);
  return product({ text }, state, body.lang === 'st' ? 'st' : 'en', d);
}
// Claude reads the sentence; the rules decide where money could be wrong: "5 for R25" (each or total?), a repayment by
// someone who owes nothing, and whether "Thabo owes me R50" is a new sale or an old debt.
function combine(items, rules, state, lang, now) {
  if (items.length === 1) {
    if (rules.kind === 'clarify' && ['each', 'debt', 'noDebt', 'date'].includes(rules.partial.field)) return A.present(rules, state, lang, now);
    if (items[0].kind === 'repayment') { const checked = N.checkRepayment(items[0], state); return { ...A.present(checked, state, lang, now), engine: 'claude' }; }
  }
  return { kind: 'proposal', engine: 'claude', lang, text: A.proposalText(items, lang), items };
}
module.exports = { reply, draftProduct };
