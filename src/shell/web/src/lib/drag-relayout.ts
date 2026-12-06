import type { ViewportLine } from './types.ts';
import { buildRows, type VisualRow } from './viewport-cells.ts';
import { viewportWindow } from './viewport-fetch.ts';

/**
 * The raw window of the last successful viewport fetch.
 *
 * A splitter drag only changes the height, so the fetched lines can be laid out
 * again for the new row count without asking the server again.
 */
export interface FrameWindow {
  lines: ViewportLine[];
  firstLine: number;
  /** Columns the frame was laid out for (terminal columns minus the gutter). */
  cols: number;
  wrap: boolean;
  hOffset: number;
}

export interface DragRelayoutPlan {
  rows: VisualRow[];
  /** The cached frame covers the whole grid at the current size. */
  complete: boolean;
  /** One fetch that would cover the grid at the current size. */
  fetch: { visibleLines: number; visibleColumns: number };
}

export interface DragRelayoutInput {
  frame: FrameWindow | null;
  cols: number;
  termRows: number;
  wrap: boolean;
  hOffset: number;
  firstLine: number;
  totalLines: number;
}

// Doubled against the steady-state window so a growing pane is covered by the
// next fetch instead of one fetch per pointer move.
function fetchParams(cols: number, termRows: number, wrap: boolean) {
  const base = viewportWindow(cols, termRows, wrap);
  return {
    visibleLines: Math.min(2000, Math.max(termRows * 2, base.visibleLines)),
    visibleColumns: base.visibleColumns,
  };
}

export function planDragRelayout(input: DragRelayoutInput): DragRelayoutPlan {
  const { frame, cols, termRows, wrap, hOffset, firstLine, totalLines } = input;
  const fetch = fetchParams(cols, termRows, wrap);

  if (!frame || frame.lines.length === 0) {
    return { rows: [], complete: false, fetch };
  }

  // The server cuts wrap parts at wrapColumns and colour runs at the column
  // window, so a cached frame is only exact while that layout is unchanged.
  if (frame.cols !== cols || frame.wrap !== wrap || frame.hOffset !== hOffset) {
    return { rows: [], complete: false, fetch };
  }

  const rows = buildRows(frame.lines, wrap ? cols : 0, wrap ? 0 : hOffset, cols);
  const atEnd = frame.firstLine + frame.lines.length >= totalLines;
  const complete = frame.firstLine === firstLine && (rows.length >= termRows || atEnd);

  return { rows, complete, fetch };
}
