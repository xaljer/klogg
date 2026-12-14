// Source-line anchoring of a native (cell-range) selection.
//
// The viewport rewrites the whole terminal frame on every scroll step, so a
// selection that xterm keeps by cell position would end up covering different
// log lines. These helpers map a cell position to the source line and column it
// shows and back, so the selection can be re-applied to the rows that replaced
// the frame, or dropped when its lines scrolled out.

import { textCells, utf16IndexAtCell } from '../viewport-cells.ts';

export interface AnchorRow {
  line: { lineNumber: number; text: string };
  /** First UTF-16 index of the row's text inside the source line. */
  visStart: number;
  text: string;
}

export interface SourceAnchor {
  line: number;
  /** UTF-16 offset in the whole source line. */
  column: number;
}

/** Source position the cell (row, cell) of the current frame shows, if any. */
export function anchorAtCell(
  rows: readonly AnchorRow[],
  row: number,
  cell: number,
): SourceAnchor | null {
  const visual = rows[row];
  if (!visual) {
    return null;
  }
  const index = Math.min(Math.max(0, cell), visual.text.length);
  return {
    line: visual.line.lineNumber,
    column: visual.visStart + utf16IndexAtCell(visual.text, index),
  };
}

/** Cell of the frame rows that shows the source anchor, or null when hidden. */
export function cellForAnchor(
  rows: readonly AnchorRow[],
  anchor: SourceAnchor,
): { row: number; cell: number } | null {
  let fallback: { row: number; cell: number } | null = null;
  for (let index = 0; index < rows.length; index++) {
    const visual = rows[index];
    if (visual.line.lineNumber !== anchor.line) {
      continue;
    }
    if (anchor.column < visual.visStart) {
      continue;
    }
    const start = visual.visStart;
    const end = visual.visStart + visual.text.length;
    if (anchor.column < end) {
      return { row: index, cell: textCells(visual.text.slice(0, anchor.column - start)) };
    }
    // At or past this row's end: a wrap boundary belongs to the next part of the
    // same line, which the loop reaches; past the whole line stays at its end.
    fallback = { row: index, cell: textCells(visual.text) };
  }
  return fallback;
}

/**
 * xterm's linear `select(column, row, length)` form of a source-cell selection.
 * The end anchor is exclusive, matching getSelectionPosition().
 */
export function selectionRange(
  rows: readonly AnchorRow[],
  columns: number,
  start: SourceAnchor,
  end: SourceAnchor,
): { column: number; row: number; length: number } | null {
  if (columns <= 0) {
    return null;
  }
  const from = cellForAnchor(rows, start);
  const to = cellForAnchor(rows, end);
  if (!from || !to) {
    return null;
  }
  const startLinear = from.row * columns + from.cell;
  const endLinear = to.row * columns + to.cell;
  if (endLinear <= startLinear) {
    return null;
  }
  return { column: from.cell, row: from.row, length: endLinear - startLinear };
}
