'use strict';
/* The PDF of the history: a valid file, with every entry, however long the history is. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const P = require('../../frontend/pdf');

const doc = days => ({ title: 'Transaction history', about: ['Lerato’s Kota (Corner)'], note: '', summary: [['Money from sales', 'R60.00', 'Cash']], empty: 'No entries in this period.', page: (n, of) => `Page ${n} of ${of}`, days });
const text = bytes => Buffer.from(bytes).toString('latin1');

test('the file is a well-formed PDF: every object is where the index says it is', () => {
  const pdf = text(P.historyPdf(doc([{ name: 'Today', sums: 'Sales R60.00', rows: [{ name: '2 × Kota', about: 'Sale · Cash', amount: 'R60.00' }] }])));
  assert.ok(pdf.startsWith('%PDF-1.4\n') && pdf.endsWith('%%EOF\n'));
  const start = Number(/startxref\n(\d+)/.exec(pdf)[1]); assert.equal(pdf.slice(start, start + 4), 'xref');
  const at = [...pdf.slice(start).matchAll(/^(\d{10}) 00000 n/gm)].map(m => Number(m[1]));
  at.forEach((n, i) => assert.ok(pdf.slice(n).startsWith(`${i + 1} 0 obj`)));
  for (const m of pdf.matchAll(/\/Length (\d+) >>\nstream\n/g)) assert.equal(pdf.slice(m.index + m[0].length + Number(m[1])).slice(0, 10), '\nendstream');
  assert.ok(pdf.includes('(Lerato\x92s Kota \\(Corner\\))'), 'brackets and quotes in a name cannot break the file');
});
test('a long history fills more pages and loses nothing', () => {
  const days = Array.from({ length: 60 }, (_, d) => ({ name: `Day ${d}`, sums: '', rows: Array.from({ length: 12 }, (_, i) => ({ name: `item-${d}-${i}`, about: 'Sale', amount: 'R1.00' })) }));
  const pdf = text(P.historyPdf(doc(days))), pages = Number(/\/Count (\d+)/.exec(pdf)[1]);
  assert.ok(pages > 10); assert.ok(pdf.includes(`(Page ${pages} of ${pages})`));
  for (let d = 0; d < 60; d++) for (let i = 0; i < 12; i++) assert.ok(pdf.includes(`(item-${d}-${i})`));
  assert.equal((pdf.match(/\(Day \d+( \x85)?\)/g) || []).length >= pages, true, 'each page names a day');
  for (const m of pdf.matchAll(/ (-?[\d.]+) Td /g)) assert.ok(Number(m[1]) > 20 && Number(m[1]) < 800, 'everything is on the page');
});
test('long names are divided over lines, strange signs cannot break the file, and an empty period says so', () => {
  assert.deepEqual(P.wrap('', 100, 10), ['']);
  const lines = P.wrap(`Achaar + Lengola + Polony ${'x'.repeat(90)}`, 120, 10); assert.ok(lines.length > 3); assert.equal(lines.join('').replace(/ /g, ''), `Achaar+Lengola+Polony${'x'.repeat(90)}`);
  assert.equal(P.encode('Kota 🍞 − š\n'), 'Kota ? - \x9a ');
  assert.ok(text(P.historyPdf(doc([]))).includes('(No entries in this period.)'));
});
