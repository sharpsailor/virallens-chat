import assert from 'node:assert/strict';
import { test } from 'node:test';
import { storedName } from './names.js';

test('stored name carries the upload time and no unsafe characters', () => {
  const at = new Date('2026-12-12T06:19:21.500Z');
  assert.equal(storedName('Q3 report (final)/../x.PDF', at), 'Q3_report_final_.._x_20261212T061921.pdf');
  assert.equal(storedName('résumé.md', at), 'r_sum__20261212T061921.md');
});
