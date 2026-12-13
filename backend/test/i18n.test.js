'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const I = require('../../shared/i18n');
const S = require('../../shared/sesotho');

const root = path.join(__dirname, '..', '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const LIT = String.raw`('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")`;
const value = lit => new Function(`return ${lit}`)(); // only string literals from our own files reach this
const all = { ...S.UI, ...S.ANSWERS, ...S.MESSAGES };
const slots = s => [...new Set(s.match(/\{\w+\}/g) || [])].sort().join();

test('every text on the screens has a Sesotho version', () => {
  const missing = [];
  for (const f of ['core', 'pages', 'stock', 'voice', 'app', 'pdf']) {
    const src = read(`frontend/${f}.js`);
    for (const m of src.matchAll(new RegExp(String.raw`\b(?:tr|T|K)\(${LIT}|\{ t: ${LIT}`, 'g'))) { const en = value(m[1] || m[2]); if (!(en in all)) missing.push(`${f}: ${en}`); }
    // T(x ? 'a' : 'b')
    for (const m of src.matchAll(new RegExp(String.raw`\b(?:tr|T)\([^()']*\? ${LIT} : ${LIT}`, 'g'))) for (const l of [m[1], m[2]]) if (!(value(l) in all)) missing.push(`${f}: ${value(l)}`);
  }
  assert.deepEqual(missing, []);
});
test('every sentence of the assistant has a Sesotho version', () => {
  const missing = [];
  for (const f of ['advisor', 'assistant', 'nlu', 'recipes']) {
    const src = read(`shared/${f}.js`).replace(/^\s*(\/\/|\*|\/\*).*$/gm, '').replace(/\s\/\/ .*$/gm, '');
    for (const m of src.matchAll(new RegExp(LIT, 'g'))) { const en = value(m[1]); if (/^[A-Z{].* .*[.?:!]$/.test(en) && !(en in all)) missing.push(`${f}: ${en}`); }
  }
  assert.deepEqual(missing, []);
});
test('every refusal of the rules and the server has a Sesotho version', () => {
  const missing = [];
  const files = { 'shared/domain.js': /\bfail\(\s*(`(?:[^`\\]|\\.)*`|'(?:[^'\\]|\\.)*')/g, 'backend/server.js': /HttpError\(\d+, ('(?:[^'\\]|\\.)*')/g, 'backend/auth.js': /HttpError\((?:422|409|401), ('(?:[^'\\]|\\.)*')/g, 'backend/provider.js': /message: ('(?:[^'\\]|\\.)*')/g, 'frontend/store.js': /new Error\(('(?:[^'\\]|\\.)*')\)/g };
  const technical = /^(Bad request|Invalid JSON|Send the request as JSON|The request id|This request came from|Type RESET|Targets are|storage|The data does not pass)/; // an owner using the app cannot cause these
  for (const [f, re] of Object.entries(files)) {
    for (const m of read(f).matchAll(re)) {
      // A template with ${...} is tried with example values, the way it arrives from the server.
      const en = m[1].startsWith('`') ? m[1].slice(1, -1).replace(/\$\{cap\(what\)\}/g, 'The amount').replace(/\$\{what\}/g, 'the amount').replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, 'X1') : value(m[1]).replace(/request$/, 'request.'); // this one continues with a detail
      if (!technical.test(en) && I.message('st', en) === en) missing.push(`${f}: ${en}`);
    }
  }
  assert.deepEqual(missing, []);
});
test('both versions of a sentence have the same slots, and no Lesotho spelling slips in', () => {
  for (const [en, st] of Object.entries(all)) {
    assert.equal(slots(st), slots(en), en);
    assert.ok(st.trim(), en);
    assert.ok(!/\b(li[a-z]{3,}|chelete|khoeli|kh'olo|lits[a-z]+)\b/i.test(st.replace(/\b(lipalangoang|litara)\b/g, '')), `${en} -> ${st}`);
  }
});
test('finished sentences from the server are matched back, with their values', () => {
  assert.equal(I.message('en', 'Only 2 Scones are ready. Record a batch first.'), 'Only 2 Scones are ready. Record a batch first.');
  assert.equal(I.message('st', 'Only 2 Scones are ready. Record a batch first.'), 'Ke Scones tse 2 feela tse lokileng. Ngola batch pele.');
  const st = I.message('st', 'Nothing was saved. Entry 2 (Kota): Not enough stock. Bread: need 4 loaves, have 1 loaves; Oil: need 2 l, have 0 l. Do a stock check first if the count is wrong.');
  assert.match(st, /^Ha ho letho le bolokilweng\. Rekoto ya 2 \(Kota\): Setoko ha se a lekana\. Bread: ho hlokahala 4 loaves, ho na le 1 loaves; Oil: ho hlokahala 2 l/);
  assert.equal(I.message('st', 'Something nobody translated'), 'Something nobody translated');
});
test('weekdays are the correct South African Sesotho names', () => {
  assert.deepEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map(d => I.t('st', d)), ['Mantaha', 'Labobedi', 'Laboraro', 'Labone', 'Labohlano', 'Moqebelo', 'Sontaha']);
});
