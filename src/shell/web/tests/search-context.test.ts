import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MAX_SEARCH_CONTEXT_LINES,
  contextWindow,
  normalizeContextCount,
} from '../src/lib/search-context.ts';

test('context modes map to the engine before/after pair', () => {
  assert.deepEqual(contextWindow('none', 12), { before: 0, after: 0 });
  assert.deepEqual(contextWindow('before', 12), { before: 12, after: 0 });
  assert.deepEqual(contextWindow('after', 12), { before: 0, after: 12 });
  assert.deepEqual(contextWindow('around', 12), { before: 12, after: 12 });
});

test('context counts are clamped to the API range', () => {
  assert.equal(normalizeContextCount(undefined), 0);
  assert.equal(normalizeContextCount('not a number'), 0);
  assert.equal(normalizeContextCount(-1), 0);
  assert.equal(normalizeContextCount(5.9), 5);
  assert.equal(normalizeContextCount(1001), MAX_SEARCH_CONTEXT_LINES);
});
