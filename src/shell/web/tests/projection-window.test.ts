import assert from 'node:assert/strict';
import test from 'node:test';

import {
  sortedIndexAtOrBefore,
  windowContains,
} from '../src/lib/selection/projection-window.ts';

test('windowContains checks the half-open window', () => {
  assert.equal(windowContains(200, 200, 200), true);
  assert.equal(windowContains(200, 200, 399), true);
  assert.equal(windowContains(200, 200, 400), false);
  assert.equal(windowContains(200, 200, 199), false);
});

test('sortedIndexAtOrBefore floors onto the mark list', () => {
  const marks = [0, 5, 9, 20];
  assert.equal(sortedIndexAtOrBefore(marks, 0), 0);
  assert.equal(sortedIndexAtOrBefore(marks, 4), 0);
  assert.equal(sortedIndexAtOrBefore(marks, 5), 1);
  assert.equal(sortedIndexAtOrBefore(marks, 19), 2);
  assert.equal(sortedIndexAtOrBefore(marks, 1000), 3);
  assert.equal(sortedIndexAtOrBefore([], 3), null);
  assert.equal(sortedIndexAtOrBefore([5, 9], 4), null);
});
