'use strict';
/* Makes a real PDF file on the device itself, so it also works offline and no records leave the phone.
 * makePdf only knows about text and lines. historyPdf decides what is on the pages. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.IBAPdf = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
// The widths of the letters of Helvetica, from space to ~, in thousandths of the text size.
const WIDTHS = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
// The standard PDF letters cover English and Sesotho. Anything else (an emoji, another script) becomes a question mark.
const SPECIAL = { '€': 128, '…': 133, 'Š': 138, 'Ž': 142, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, 'š': 154, 'ž': 158, '−': 45 };
const encode = s => [...String(s ?? '').replace(/\s/g, ' ')].map(c => { const n = c.codePointAt(0); return SPECIAL[c] ? String.fromCharCode(SPECIAL[c]) : (n >= 32 && n < 127) || (n >= 160 && n < 256) ? c : n < 32 || n === 0xfe0f ? '' : '?'; }).join('');
const width = (s, size, bold) => [...encode(s)].reduce((n, c) => n + (WIDTHS[c.charCodeAt(0) - 32] || 556), 0) / 1000 * size * (bold ? 1.07 : 1);
function wrap(text, max, size, bold) {
  const lines = []; let line = '';
  for (let word of String(text ?? '').split(/\s+/).filter(Boolean)) {
    if (line && width(`${line} ${word}`, size, bold) <= max) { line += ` ${word}`; continue; }
    if (line) lines.push(line);
    while (width(word, size, bold) > max) { let n = word.length - 1; while (n > 1 && width(word.slice(0, n), size, bold) > max) n--; lines.push(word.slice(0, n)); word = word.slice(n); }
    line = word;
  }
  return lines.concat(line || !lines.length ? [line] : []);
}
const literal = s => `(${encode(s).replace(/[\\()]/g, '\\$&')})`;

const W = 595, H = 842; // A4
// pages: a list of pages, each a list of { text, x, y, size, bold, color, right } or { line: [x1, x2], y }. y is counted from the top.
function makePdf(pages, title) {
  const draw = o => (o.line ? `0.85 G 0.7 w ${o.line[0]} ${H - o.y} m ${o.line[1]} ${H - o.y} l S`
    : `BT ${(o.color || [0.16, 0.16, 0.18]).join(' ')} rg /${o.bold ? 'F2' : 'F1'} ${o.size} Tf ${(o.right ? o.x - width(o.text, o.size, o.bold && /[a-z]/.test(o.text)) : o.x).toFixed(2)} ${(H - o.y).toFixed(2)} Td ${literal(o.text)} Tj ET`);
  const font = name => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${6 + i * 2} 0 R`).join(' ')}] >>`, font('Helvetica'), font('Helvetica-Bold'), `<< /Title ${literal(title)} /Producer (IBA) >>`];
  pages.forEach((list, i) => {
    const body = list.map(draw).join('\n');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + i * 2} 0 R >>`, `<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
  });
  let out = '%PDF-1.4\n'; const at = [];
  objects.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const start = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Uint8Array.from(out, c => c.charCodeAt(0)); // every character is one byte by now
}

/* d: { title, about: [lines], note, summary: [[name, value, remark]], days: [{ name, sums, rows: [{ name, about, amount }] }], empty, page: (n, of) => text } */
function historyPdf(d) {
  const L = 48, R = W - 48, END = H - 60, SOFT = [0.41, 0.41, 0.43], PINK = [0.74, 0.03, 0.36];
  const pages = []; let page, y;
  const open = () => { page = []; pages.push(page); y = 60; };
  const room = n => { if (y + n <= END) return false; open(); return true; };
  const put = (text, o) => page.push({ text, x: L, y, size: 10, ...o });
  open();
  put('IBA', { size: 13, bold: true, color: PINK }); y += 28;
  for (const l of wrap(d.title, R - L, 21, true)) { put(l, { size: 21, bold: true }); y += 25; }
  for (const a of d.about) for (const l of wrap(a, R - L, 10)) { put(l, { color: SOFT }); y += 14; }
  if (d.note) for (const l of wrap(d.note, R - L, 10, true)) { put(l, { bold: true, color: PINK }); y += 14; }
  y += 14;
  for (const [name, value, remark] of d.summary) {
    put(name, { size: 11 }); put(value, { size: 11, bold: true, x: R, right: true });
    if (remark) { y += 13; put(remark, { size: 9, color: SOFT }); }
    y += 8; page.push({ line: [L, R], y }); y += 16;
  }
  y += 6;
  if (!d.days.length) put(d.empty, {});
  for (const day of d.days) {
    room(70);
    put(day.name, { size: 12, bold: true }); y += 14;
    if (day.sums) { put(day.sums, { size: 9, color: SOFT }); y += 8; }
    page.push({ line: [L, R], y }); y += 16;
    for (const r of day.rows) {
      const name = wrap(r.name, 370, 10), about = wrap(r.about, 370, 8.5);
      if (room(name.length * 13 + about.length * 11)) { put(`${day.name} …`, { size: 9, bold: true, color: SOFT }); y += 18; } // every page says which day it is about
      put(r.amount, { x: R, right: true });
      for (const l of name) { put(l, {}); y += 12; }
      for (const l of about) { put(l, { size: 8.5, color: SOFT }); y += 11; }
      y += 7;
    }
    y += 12;
  }
  pages.forEach((p, i) => p.push({ text: d.page(i + 1, pages.length), x: R, y: H - 32, size: 8.5, right: true, color: SOFT }));
  return makePdf(pages, d.title);
}
return { historyPdf, makePdf, wrap, encode };
});
