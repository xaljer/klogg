import { windowCount, type WindowPolicy } from './scroll-model.ts';

/**
 * The window the main viewport asks the server for.
 *
 * The steady-state window and the enlarged one a splitter drag asks for share
 * this baseline, so the two cannot drift apart.
 */
export interface ViewportWindow {
  visibleLines: number;
  /** Columns the server composes; 0 means whole lines. */
  visibleColumns: number;
}

/**
 * Rows read per frame: the grid plus a few lines, so a small height change
 * needs no new fetch. Wrapping grows the margin because one source line can
 * become several rows.
 */
function fileViewPolicy(wrap: boolean): WindowPolicy {
  return { lead: 0, overscan: wrap ? 24 : 6, cap: 2000, floor: 0 };
}

export function viewportWindow(cols: number, termRows: number, wrap: boolean): ViewportWindow {
  return {
    visibleLines: windowCount(termRows, fileViewPolicy(wrap)),
    visibleColumns: wrap ? 0 : Math.max(cols * 2, 200),
  };
}
