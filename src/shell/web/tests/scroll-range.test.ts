import assert from 'node:assert/strict';
import test from 'node:test';

import { maxFirstLineFor } from '../src/lib/scroll-range.ts';

test('the last line can be scrolled one row up', () => {
  assert.equal(maxFirstLineFor(100, 30), 71);
});

test('the bottom row of the file is reachable', () => {
  assert.equal(maxFirstLineFor(100, 1), 100);
});

test('a file shorter than the view cannot scroll', () => {
  assert.equal(maxFirstLineFor(10, 30), 0);
  assert.equal(maxFirstLineFor(0, 30), 0);
});
