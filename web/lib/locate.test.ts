import assert from 'node:assert/strict';
import { test } from 'node:test';
import { locateInPieces, locateInText } from './locate';

test('a table-row quote is found across the cells of a PDF page, every time it occurs', () => {
  const pieces = ['ADF', 'Sam Carter', '7', 'ALP', 'Sam Carter', '7'];
  assert.deepEqual(locateInPieces(pieces, '| Sam Carter | 7 |'), [[1, 2], [4, 5]]);
  assert.deepEqual(locateInPieces(pieces, 'nothing like this'), []);
});

test('a quote is found in a text file despite different spacing', () => {
  const text = 'Intro.\nReturns are accepted\n within 30 days.';
  const [a, b] = locateInText(text, 'Returns are accepted within 30 days')!;
  assert.equal(text.slice(a, b), 'Returns are accepted\n within 30 days');
  assert.equal(locateInText(text, '|'), null);
});
