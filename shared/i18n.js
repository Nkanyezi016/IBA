/* English and Sesotho text. The English sentence is the key, so a missing translation shows English, never a blank.
 * The Sesotho lives in sesotho.js and is a draft: it needs review by a fluent speaker (docs/SESOTHO_REVIEW.md). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./sesotho'));
  else root.IBAI18n = factory(root.IBASesotho);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (S) {
'use strict';

const ST = new Map(Object.entries({ ...S.UI, ...S.ANSWERS, ...S.MESSAGES }));
const has = en => ST.has(en);
// Values: plain text or numbers stay as they are. {t: 'Monday'} is itself translated, {list: [...]} is a translated list.
function value(lang, v) {
  if (v == null) return '';
  if (typeof v === 'object') return v.list ? v.list.map(x => t(lang, x)).join(', ') : t(lang, v.t);
  return String(v);
}
function t(lang, en, vars) {
  const text = (lang === 'st' && ST.get(en)) || en;
  return vars ? text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? value(lang, vars[k]) : m)) : text;
}

// Messages from the server and the rules arrive as finished English sentences. They are matched back to their template.
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PATTERNS = Object.entries(S.MESSAGES).filter(([en]) => en.includes('{')).map(([en, st]) => {
  const names = [];
  const re = new RegExp('^' + en.split(/(\{\w+\})/).map(p => (/^\{\w+\}$/.test(p) ? (names.push(p.slice(1, -1)), '(.+?)') : escapeRe(p))).join('') + '$', 's');
  return { re, names, st, fixed: en.replace(/\{\w+\}/g, '').length };
}).sort((a, b) => b.fixed - a.fixed);
// Returns the translated message, or the English one when it is not known (never a wrong guess).
function message(lang, en) {
  if (lang !== 'st' || !en) return en;
  if (ST.has(en)) return ST.get(en);
  for (const p of PATTERNS) {
    const m = p.re.exec(en);
    if (m) return p.st.replace(/\{(\w+)\}/g, (_, k) => { const v = m[p.names.indexOf(k) + 1]; const whole = message(lang, v); return whole === v ? v.split('; ').map(x => message(lang, x)).join('; ') : whole; });
  }
  return en;
}
return { t, message, has };
});
