/* The assistant without an AI model: understands a message with fixed rules and answers from the records.
 * The server uses it when Claude is off or fails, and the browser uses it offline, so both give the same answers.
 * A reply is one of: proposal (entries to check and confirm), product (a product to check and save), clarify (one question back), answer, cancelled, unknown. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./domain'), require('./nlu'), require('./advisor'), require('./i18n'), require('./recipes'));
  else root.IBAAssistant = factory(root.IBADomain, root.IBANlu, root.IBAAdvisor, root.IBAI18n, root.IBARecipes);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D, N, V, I, P) {
'use strict';

// "Automatic" follows the language of the message. A mixed message gets a Sesotho answer.
// A message without clues ("R50", a tapped choice) keeps the language of the conversation.
function replyLanguage(wanted, message, fallback) {
  if (wanted === 'en' || wanted === 'st') return wanted;
  const found = N.detectLanguage(message);
  return found === 'en' ? 'en' : found ? 'st' : fallback === 'st' ? 'st' : 'en';
}
const ASSUMED = { method: 'it was cash', qty: 'the quantity', amount: 'your usual price' };
function proposalText(items, lang) {
  const guessed = [...new Set(items.flatMap(i => i.assumed || []))].filter(k => ASSUMED[k]);
  const open = items.some(i => (i.choices && !i.productId) || (i.stockChoices && !i.stockId) || i.needsQty || !(i.amount > 0 || i.kind === 'batch'));
  return [
    I.t(lang, items.length > 1 ? 'I found {n} entries. Check them and change anything that is wrong. Nothing is saved until you confirm.' : 'I found this. Check it and change anything that is wrong. Nothing is saved until you confirm.', { n: items.length }),
    guessed.length ? I.t(lang, 'I assumed {what}.', { what: { list: guessed.map(k => ASSUMED[k]) } }) : '',
    open ? I.t(lang, 'Please fill in what is missing.') : ''
  ].filter(Boolean).join(' ');
}
// A product form that is already filled in. ai: the recipe from the AI model, when there is one.
function presentProduct(u, state, lang, ai = null) {
  const draft = P.draft(u.text, state, ai);
  return { engine: draft.source === 'ai' ? 'claude' : 'rules', lang, kind: 'product', text: P.explain(draft, lang, u), draft };
}
// Turns the result of understand() into a reply in one language.
function present(u, state, lang, now = D.today()) {
  const say = ([en, vars]) => I.t(lang, en, vars), base = { engine: 'rules', lang };
  switch (u.kind) {
    case 'proposal': return { ...base, kind: 'proposal', text: [proposalText(u.items, lang), ...(u.notes || []).map(say)].join(' '), items: u.items };
    case 'clarify': return { ...base, kind: 'clarify', text: say(u.say), options: u.options.map(o => ({ label: o.label || say(o.say), value: o.value })), partial: { ...u.partial, lang } };
    case 'product': return presentProduct(u, state, lang);
    case 'cancelled': return { ...base, kind: 'cancelled', text: u.say ? say(u.say) : I.t(lang, 'Cancelled. No records were changed.') };
    default: {
      const a = V.reply(u.kind === 'question' ? u : { topic: 'unknown' }, state, now);
      return { ...base, kind: a.topic === 'unknown' ? 'unknown' : 'answer', topic: a.topic, text: V.render(a, lang) };
    }
  }
}
function localReply({ message, lang, fallback, partial, last }, state, now = D.today()) {
  const language = replyLanguage(lang, message, (partial && partial.lang) || fallback);
  return present(N.understand(message, state, { today: now, partial, last }), state, partial && partial.lang && !N.detectLanguage(message) ? partial.lang : language, now);
}
return { localReply, present, presentProduct, proposalText, replyLanguage };
});
