import assert from 'node:assert/strict';
import test from 'node:test';

import { createFlagWindowCache } from '../src/lib/flag-window.ts';

test('a line is asked for once per scope', () => {
  const cache = createFlagWindowCache();
  cache.sync('1:2:3');
  assert.deepEqual(cache.missing([10, 11, 12]), [10, 11, 12]);
  cache.remember('1:2:3', [10, 11, 12], [1, 0, 2]);
  assert.deepEqual(cache.missing([11, 12, 13]), [13]);
  assert.equal(cache.get(10), 1);
  assert.equal(cache.get(12), 2);
  assert.equal(cache.get(13), 0);
});

test('a new scope drops the flags read from the old one', () => {
  const cache = createFlagWindowCache();
  cache.sync('1:2:3');
  cache.remember('1:2:3', [10], [1]);
  cache.sync('1:2:4');
  assert.deepEqual(cache.missing([10]), [10]);
  assert.equal(cache.get(10), 0);
});

test('an answer for a scope that is gone is not stored', () => {
  const cache = createFlagWindowCache();
  cache.sync('1:2:3');
  cache.remember('1:2:3', [10], [1]);
  cache.sync('1:2:4');
  cache.remember('1:2:3', [11], [2]);
  assert.deepEqual(cache.missing([10, 11]), [10, 11]);
});

test('a line the answer left out is remembered as plain', () => {
  const cache = createFlagWindowCache();
  cache.sync('1:2:3');
  cache.remember('1:2:3', [10, 11], [1]);
  assert.equal(cache.get(11), 0);
  assert.deepEqual(cache.missing([10, 11]), []);
});

test('the cache stays bounded', () => {
  const cache = createFlagWindowCache(4);
  cache.sync('1:2:3');
  cache.remember('1:2:3', [1, 2, 3], [1, 1, 1]);
  cache.remember('1:2:3', [4, 5, 6], [1, 1, 1]);
  assert.ok(cache.size <= 4);
  assert.deepEqual(cache.missing([1, 2, 3]), [1, 2, 3]);
});
