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

export function viewportWindow(cols: number, termRows: number, wrap: boolean): ViewportWindow {
  return {
    // A few lines past the grid so a small height change needs no new fetch.
    visibleLines: Math.min(2000, termRows + (wrap ? 24 : 6)),
    visibleColumns: wrap ? 0 : Math.max(cols * 2, 200),
  };
}
