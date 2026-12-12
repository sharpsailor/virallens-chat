import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chunkPages } from './chunk.js';

test('packs small paragraphs into one chunk per page and keeps page numbers', () => {
  const c = chunkPages([
    { page: 1, blocks: [{ kind: 'text', text: 'alpha' }, { kind: 'text', text: 'beta' }] },
    { page: 2, blocks: [{ kind: 'text', text: 'gamma' }] },
  ]);
  assert.deepEqual(c.map((x) => [x.page, x.content]), [[1, 'alpha\n\nbeta'], [2, 'gamma']]);
  assert.deepEqual(c.map((x) => x.idx), [0, 1]);
});

test('splits an oversized paragraph and never exceeds the limit', () => {
  const big = 'word '.repeat(2000);
  const c = chunkPages([{ page: 1, blocks: [{ kind: 'text', text: big }] }]);
  assert.ok(c.length > 1);
  assert.ok(c.every((x) => x.content.length <= 1800));
});

test('a big table is split by rows with the header repeated, and flagged confidence is kept', () => {
  const header = '| Item | Price |\n|---|---|';
  const rows = Array.from({ length: 300 }, (_, i) => `| thing ${i} | ${i}.00 |`).join('\n');
  const c = chunkPages([{ page: 3, blocks: [{ kind: 'table', text: `${header}\n${rows}`, lowConfidence: true }] }]);
  assert.ok(c.length > 1);
  assert.ok(c.every((x) => x.kind === 'table' && x.lowConfidence && x.content.startsWith(header)));
  const seen = c.flatMap((x) => x.content.split('\n').slice(2));
  assert.equal(seen.length, 300); // no row lost
});

test('a table never merges into surrounding text', () => {
  const c = chunkPages([
    { page: 1, blocks: [{ kind: 'text', text: 'before' }, { kind: 'table', text: '| a |\n|---|\n| 1 |' }, { kind: 'text', text: 'after' }] },
  ]);
  assert.deepEqual(c.map((x) => x.kind), ['text', 'table', 'text']);
});

test('a table chunk carries the headings above it, and OCR doubt is kept', () => {
  const [text, table] = chunkPages([
    {
      page: 1,
      blocks: [
        { kind: 'text', text: 'Married Filing Jointly', lowConfidence: true },
        { kind: 'table', text: '| At least | Amount |\n| --- | --- |\n| 790 | 16 |' },
      ],
    },
  ]);
  assert.equal(text.lowConfidence, true);
  assert.ok(table.content.startsWith('Married Filing Jointly\n| At least | Amount |'));
});

test('one section\'s table never leaks into the next, and a heading carries over a page break', () => {
  const table = (n: number) => ({ kind: 'table' as const, text: `| User | Count |\n| --- | --- |\n| Sam | ${n} |` });
  const tables = chunkPages([
    { page: 1, blocks: [{ kind: 'text', text: 'Alpha deal' }, table(7), { kind: 'text', text: 'Beta deal' }, table(3), { kind: 'text', text: 'Gamma deal' }] },
    { page: 2, blocks: [table(5)] },
  ]).filter((c) => c.kind === 'table');
  assert.deepEqual(tables.map((c) => c.content.split('\n')[0]), ['Alpha deal', 'Beta deal', 'Gamma deal']);
  assert.ok(!tables[1].content.includes('| 7 |'));
});
