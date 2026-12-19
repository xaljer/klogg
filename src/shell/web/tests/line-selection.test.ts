import assert from 'node:assert/strict';
import test from 'node:test';

import {
  emptyRowSelection,
  extendRowSelection,
  rangeSelection,
  replaceSelection,
  toggleRow,
} from '../src/lib/selection/line-selection.ts';
import { normalizeSpans, spansCount, spansToKeys } from '../src/lib/selection/types.ts';

test('spans normalize, merge adjacent rows and count only selected rows', () => {
  const spans = normalizeSpans([
    { start: 8, end: 10 },
    { start: 2, end: 3 },
    { start: 4, end: 4 },
    { start: 9, end: 12 },
  ]);
  assert.deepEqual(spans, [
    { start: 2, end: 4 },
    { start: 8, end: 12 },
  ]);
  assert.equal(spansCount(spans), 8);
  assert.deepEqual(spansToKeys(spans), [2, 3, 4, 8, 9, 10, 11, 12]);
});

test('toggle adds, merges, removes and splits non-contiguous spans', () => {
  let state = toggleRow(emptyRowSelection(), 4);
  assert.deepEqual(state.spans, [{ start: 4, end: 4 }]);
  assert.equal(state.multi, true);
  state = toggleRow(state, 2);
  state = toggleRow(state, 3);
  assert.deepEqual(state.spans, [{ start: 2, end: 4 }]);
  state = toggleRow(state, 3);
  assert.deepEqual(state.spans, [
    { start: 2, end: 2 },
    { start: 4, end: 4 },
  ]);
  state = toggleRow(state, 2);
  state = toggleRow(state, 4);
  assert.deepEqual(state.spans, []);
});

test('toggle folds a plain range into the set before changing one row', () => {
  const toggled = toggleRow(rangeSelection(5, 7), 6);
  assert.deepEqual(toggled.spans, [
    { start: 5, end: 5 },
    { start: 7, end: 7 },
  ]);
  assert.equal(toggled.anchor, 6);
  assert.equal(toggled.multi, true);
});

test('shift replaces in a plain selection and unions in toggle mode', () => {
  const plain = extendRowSelection(replaceSelection(5), 2);
  assert.deepEqual(plain.spans, [{ start: 2, end: 5 }]);
  assert.equal(plain.multi, false);

  let multi = toggleRow(emptyRowSelection(), 1);
  multi = toggleRow(multi, 5);
  const extended = extendRowSelection(multi, 3);
  assert.deepEqual(extended.spans, [
    { start: 1, end: 1 },
    { start: 3, end: 5 },
  ]);
  assert.equal(extended.anchor, 5);
  assert.equal(extended.multi, true);
});
