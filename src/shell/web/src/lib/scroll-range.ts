/**
 * The first line the main view may scroll to.
 *
 * The desktop scroll bar range is totalLines - visibleLines + 1: the last line
 * can be scrolled one row up, leaving a blank row at the bottom. A growth
 * handler needs that range for the totals it has just received, before the
 * reactive derived value catches up, so it is computed here instead of read
 * from state.
 */
export function maxFirstLineFor(totalLines: number, rows: number): number {
  return Math.max(0, totalLines - rows + 1);
}
