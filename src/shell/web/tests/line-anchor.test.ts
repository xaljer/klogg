import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  anchorAtCell,
  cellForAnchor,
  selectionRange,
  type AnchorRow,
} from '../src/lib/selection/line-anchor.ts';

function row(lineNumber: number, text: string, visStart = 0): AnchorRow {
  return { line: { lineNumber, text }, visStart, text };
}

test('a cell maps to its source line and UTF-16 column', () => {
  const rows = [row(10, 'abcdefghij'), row(11, 'eleven long text', 4)];
  assert.deepEqual(anchorAtCell(rows, 0, 3), { line: 10, column: 3 });
  assert.deepEqual(anchorAtCell(rows, 1, 2), { line: 11, column: 6 });
  assert.equal(anchorAtCell(rows, 5, 0), null);
});

test('wide characters count as two cells and one round trip stays on the glyph', () => {
  const rows = [row(1, '中文abc')];
  assert.deepEqual(anchorAtCell(rows, 0, 2), { line: 1, column: 1 });
  assert.deepEqual(anchorAtCell(rows, 0, 4), { line: 1, column: 2 });
  assert.deepEqual(cellForAnchor(rows, { line: 1, column: 1 }), { row: 0, cell: 2 });
  assert.deepEqual(cellForAnchor(rows, { line: 1, column: 2 }), { row: 0, cell: 4 });
});

test('an anchor at a wrap boundary belongs to the next visual row', () => {
  const rows = [row(7, 'abcde'), row(7, 'fgh', 5)];
  assert.deepEqual(cellForAnchor(rows, { line: 7, column: 5 }), { row: 1, cell: 0 });
  assert.deepEqual(cellForAnchor(rows, { line: 7, column: 8 }), { row: 1, cell: 3 });
});

test('an anchor on a line that is not in the frame is not found', () => {
  const rows = [row(10, 'abcdefghij')];
  assert.equal(cellForAnchor(rows, { line: 99, column: 0 }), null);
});

test('a selection becomes a linear cell range for xterm', () => {
  const rows = [row(10, 'abcdefghij'), row(11, 'eleven long text', 4)];
  const range = selectionRange(
    rows,
    20,
    { line: 10, column: 2 },
    { line: 11, column: 10 },
  );
  assert.deepEqual(range, { column: 2, row: 0, length: 24 });
  assert.equal(selectionRange(rows, 0, { line: 10, column: 2 }, { line: 11, column: 10 }), null);
  assert.equal(
    selectionRange(rows, 20, { line: 10, column: 4 }, { line: 10, column: 4 }),
    null,
  );
  assert.equal(
    selectionRange(rows, 20, { line: 10, column: 2 }, { line: 50, column: 1 }),
    null,
  );
});
