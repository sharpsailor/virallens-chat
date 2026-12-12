import assert from 'node:assert/strict';
import { test } from 'node:test';
import { itemsToBlocks, parseDocument, parseText, UserError, type Item } from './parse.js';

const w = (str: string, x: number, y: number): Item => ({ str, x, y, w: str.length * 5, h: 10 });

test('aligned rows become a markdown table between two paragraphs', () => {
  const items = [
    w('Intro text here', 50, 700),
    w('Item', 50, 650), w('Qty', 200, 650), w('Price', 300, 650),
    w('Bolt', 50, 636), w('10', 200, 636), w('1.50', 300, 636),
    w('Nut', 50, 622), w('20', 200, 622), w('0.75', 300, 622),
    w('Closing text', 50, 560),
  ];
  const b = itemsToBlocks(items);
  assert.deepEqual(b.map((x) => x.kind), ['text', 'table', 'text']);
  assert.equal(b[1].text, '| Item | Qty | Price |\n| --- | --- | --- |\n| Bolt | 10 | 1.50 |\n| Nut | 20 | 0.75 |');
  assert.ok(!b[1].lowConfidence);
});

test('a ragged table is flagged low-confidence instead of trusted', () => {
  const items = [
    w('A', 50, 650), w('B', 200, 650), w('C', 300, 650),
    w('x', 50, 636), w('y', 200, 636),
    w('p', 50, 622), w('q', 300, 622),
    w('m', 50, 608), w('n', 200, 608), w('o', 300, 608),
  ];
  const t = itemsToBlocks(items).find((x) => x.kind === 'table');
  assert.ok(t?.lowConfidence);
});

test('two aligned rows are prose, not a table', () => {
  const items = [w('a', 50, 650), w('b', 200, 650), w('c', 50, 636), w('d', 200, 636)];
  assert.ok(itemsToBlocks(items).every((x) => x.kind === 'text'));
});

test('rejects a fake PDF and an empty text file with user-safe errors', async () => {
  await assert.rejects(parseDocument('x.pdf', new TextEncoder().encode('hello')), UserError);
  assert.throws(() => parseText(new TextEncoder().encode('  \n\n ')), UserError);
});

test('a page with tens of thousands of words is processed quickly (no quadratic blow-up)', () => {
  const items = Array.from({ length: 20_000 }, (_, i) => w('w' + i, (i % 50) * 14, 800 - Math.floor(i / 50) * 12));
  const t0 = Date.now();
  itemsToBlocks(items);
  assert.ok(Date.now() - t0 < 2000);
});

test('an absurdly wide row is not turned into a padded table', () => {
  const wide = Array.from({ length: 100 }, (_, i) => w('c' + i, 20 + i * 30, 650));
  const items = [...wide, w('a', 20, 636), w('b', 200, 636), w('c', 20, 622), w('d', 200, 622)];
  const blocks = itemsToBlocks(items);
  assert.ok(blocks.every((b) => b.kind === 'text'));
  assert.ok(blocks.reduce((n, b) => n + b.text.length, 0) < 1000);
});

test('a huge scanned page is rejected before it is rendered', async () => {
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 14400 14400]>>'];
  let pdf = '%PDF-1.4\n';
  const at = objs.map((o, i) => {
    const offset = pdf.length;
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 4\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<</Size 4/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  await assert.rejects(parseDocument('huge.pdf', new TextEncoder().encode(pdf)), /too large to read/);
});
