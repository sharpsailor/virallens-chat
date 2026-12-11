import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseError } from 'sequelize';
import { safeError } from './log.js';

test('Sequelize errors never leak SQL, parameters or row values', () => {
  const pg = Object.assign(new Error('Key (name)=(secret-contract.pdf) already exists'), {
    code: '23505', sql: "insert into chunks values ('secret clause text')", parameters: ['secret clause text'],
  });
  const out = safeError(new DatabaseError(pg));
  assert.ok(!out.includes('secret'));
  assert.match(out, /23505/);
});

test('plain errors keep their message', () => {
  assert.equal(safeError(new Error('embed failed: 500')), 'Error: embed failed: 500');
});
