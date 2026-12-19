import {
  normalizeSpans,
  sameSpans,
  spanBetween,
  spansContain,
  spansCount,
  type SelectionKey,
  type SelectionSpan,
} from './types.ts';

/**
 * Whole-row selection intent. `multi` records that Ctrl/Command-click entered
 * toggle mode (even when only one row currently remains), so Shift extends by
 * union instead of replacing. `anchor` is the most recent toggle row, or the
 * base of a contiguous gesture.
 */
export interface RowSelectionState {
  spans: readonly SelectionSpan[];
  anchor: SelectionKey | null;
  multi: boolean;
}

export function emptyRowSelection(): RowSelectionState {
  return { spans: [], anchor: null, multi: false };
}

export function replaceSelection(key: SelectionKey): RowSelectionState {
  return { spans: [{ start: key, end: key }], anchor: key, multi: false };
}

export function rangeSelection(base: SelectionKey, focus: SelectionKey): RowSelectionState {
  return { spans: [spanBetween(base, focus)], anchor: base, multi: false };
}

/** Toggle one whole row, splitting a span when removing its middle. */
export function toggleRow(state: RowSelectionState, key: SelectionKey): RowSelectionState {
  const next: SelectionSpan[] = [];
  let removed = false;
  for (const span of normalizeSpans(state.spans)) {
    if (key < span.start || key > span.end) {
      next.push({ ...span });
      continue;
    }
    removed = true;
    if (span.start < key) {
      next.push({ start: span.start, end: key - 1 });
    }
    if (key < span.end) {
      next.push({ start: key + 1, end: span.end });
    }
  }
  if (!removed) {
    next.push({ start: key, end: key });
  }
  return { spans: normalizeSpans(next), anchor: key, multi: true };
}

/**
 * Shift extension: contiguous selections replace with anchor..key; once in
 * toggle mode the interval merges into the existing non-contiguous rows.
 */
export function extendRowSelection(
  state: RowSelectionState,
  key: SelectionKey,
): RowSelectionState {
  const anchor = state.anchor ?? key;
  if (state.multi) {
    return {
      spans: normalizeSpans([...state.spans, spanBetween(anchor, key)]),
      anchor,
      multi: true,
    };
  }
  return { spans: [spanBetween(anchor, key)], anchor, multi: false };
}

export function rowSelectionContains(state: RowSelectionState, key: SelectionKey): boolean {
  return spansContain(state.spans, key);
}

export function rowSelectionCount(state: RowSelectionState): number {
  return spansCount(state.spans);
}

export { sameSpans };
