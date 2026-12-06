import assert from 'node:assert/strict';
import test from 'node:test';

import { planDragRelayout, type FrameWindow } from '../src/lib/drag-relayout.ts';
import type { ViewportLine } from '../src/lib/types.ts';

function line(text: string, lineNumber: number): ViewportLine {
  return {
    text,
    parts: [{ line: 0, start: 0, length: text.length }],
    chunks: [],
    lineNumber,
    displayLineNumber: lineNumber + 1,
    flags: 0,
    foreColor: '#ff000000',
    backColor: '#ffffffff',
  };
}

function windowOf(count: number, overrides: Partial<FrameWindow> = {}): FrameWindow {
  return {
    lines: Array.from({ length: count }, (_, index) => line(`line ${index}`, index)),
    firstLine: 0,
    cols: 80,
    wrap: false,
    hOffset: 0,
    ...overrides,
  };
}

test('a taller grid inside the cached window needs no request', () => {
  const plan = planDragRelayout({
    frame: windowOf(30),
    cols: 80,
    termRows: 30,
    wrap: false,
    hOffset: 0,
    firstLine: 0,
    totalLines: 1000,
  });
  assert.equal(plan.complete, true);
  assert.equal(plan.rows.length, 30);
});

test('growing past the cached window asks for one larger fetch', () => {
  const plan = planDragRelayout({
    frame: windowOf(30),
    cols: 80,
    termRows: 40,
    wrap: false,
    hOffset: 0,
    firstLine: 0,
    totalLines: 1000,
  });
  assert.equal(plan.complete, false);
  assert.equal(plan.rows.length, 30);
  // Doubled against the steady-state window so the next drag step is covered.
  assert.equal(plan.fetch.visibleLines, 80);
  assert.equal(plan.fetch.visibleColumns, 200);
});

test('a window that already reaches the end of the file needs no request', () => {
  const plan = planDragRelayout({
    frame: windowOf(13),
    cols: 80,
    termRows: 40,
    wrap: false,
    hOffset: 0,
    firstLine: 0,
    totalLines: 13,
  });
  assert.equal(plan.complete, true);
  assert.equal(plan.rows.length, 13);
});

test('a width change falls back to a fetch', () => {
  const plan = planDragRelayout({
    frame: windowOf(30),
    cols: 100,
    termRows: 30,
    wrap: false,
    hOffset: 0,
    firstLine: 0,
    totalLines: 1000,
  });
  assert.deepEqual(plan.rows, []);
  assert.equal(plan.complete, false);
});

test('a wrap or column-window change falls back to a fetch', () => {
  const wrapped = planDragRelayout({
    frame: windowOf(30),
    cols: 80,
    termRows: 30,
    wrap: true,
    hOffset: 0,
    firstLine: 0,
    totalLines: 1000,
  });
  assert.deepEqual(wrapped.rows, []);
  assert.equal(wrapped.complete, false);
  assert.equal(wrapped.fetch.visibleColumns, 0);

  const scrolled = planDragRelayout({
    frame: windowOf(30),
    cols: 80,
    termRows: 30,
    wrap: false,
    hOffset: 20,
    firstLine: 0,
    totalLines: 1000,
  });
  assert.deepEqual(scrolled.rows, []);
  assert.equal(scrolled.complete, false);
});

test('a moved window still paints while its fetch is pending', () => {
  const plan = planDragRelayout({
    frame: windowOf(30),
    cols: 80,
    termRows: 30,
    wrap: false,
    hOffset: 0,
    firstLine: 10,
    totalLines: 1000,
  });
  assert.equal(plan.rows.length, 30);
  assert.equal(plan.complete, false);
});

test('without a cached frame there is nothing to paint', () => {
  const plan = planDragRelayout({
    frame: null,
    cols: 80,
    termRows: 30,
    wrap: false,
    hOffset: 0,
    firstLine: 0,
    totalLines: 1000,
  });
  assert.deepEqual(plan.rows, []);
  assert.equal(plan.complete, false);
  assert.equal(plan.fetch.visibleLines, 60);
});

test('a wrapped frame is re-split for the taller grid', () => {
  const plan = planDragRelayout({
    frame: {
      lines: [line('ab中cd', 0)],
      firstLine: 0,
      cols: 3,
      wrap: true,
      hOffset: 0,
    },
    cols: 3,
    termRows: 3,
    wrap: true,
    hOffset: 0,
    firstLine: 0,
    totalLines: 1,
  });
  assert.deepEqual(
    plan.rows.map((row) => row.text),
    ['ab', '中c', 'd'],
  );
  assert.equal(plan.complete, true);
});
