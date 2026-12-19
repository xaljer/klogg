// Shared selection vocabulary for the main log view and the filtered view.
// The key space is view specific (source line number vs. filtered result
// index), but the gesture and range rules are not.

export type SelectionKey = number;

/** Inclusive run of selected rows, always ordered as start <= end. */
export interface SelectionSpan {
  start: SelectionKey;
  end: SelectionKey;
}

export interface SelectionSnapshot {
  /** Normalized, ordered, disjoint and non-adjacent row runs. */
  spans: readonly SelectionSpan[];
  /** First and last selected key (the hull; gaps between spans stay unselected). */
  start: SelectionKey;
  end: SelectionKey;
  /** Number of selected rows, not the width of the hull. */
  count: number;
  startText: string;
  endText: string;
}

export type SelectionMode = 'rows-only' | 'rows-or-native';
export type SelectionPhase = 'idle' | 'pressed' | 'dragging';

export function spanBetween(a: SelectionKey, b: SelectionKey): SelectionSpan {
  return a <= b ? { start: a, end: b } : { start: b, end: a };
}

/** Merge overlapping and adjacent runs into the canonical sorted form. */
export function normalizeSpans(spans: readonly SelectionSpan[]): SelectionSpan[] {
  const sorted = spans
    .filter((span) => Number.isFinite(span.start) && Number.isFinite(span.end))
    .map((span) => spanBetween(span.start, span.end))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: SelectionSpan[] = [];
  for (const span of sorted) {
    const previous = merged[merged.length - 1];
    if (previous && span.start <= previous.end + 1) {
      previous.end = Math.max(previous.end, span.end);
    } else {
      merged.push({ ...span });
    }
  }
  return merged;
}

export function spansCount(spans: readonly SelectionSpan[]): number {
  return spans.reduce((total, span) => total + span.end - span.start + 1, 0);
}

export function spansContain(spans: readonly SelectionSpan[], key: SelectionKey): boolean {
  return spans.some((span) => key >= span.start && key <= span.end);
}

export function spansToKeys(spans: readonly SelectionSpan[]): SelectionKey[] {
  const keys: SelectionKey[] = [];
  for (const span of spans) {
    for (let key = span.start; key <= span.end; key++) {
      keys.push(key);
    }
  }
  return keys;
}

export function sameSpans(
  a: readonly SelectionSpan[],
  b: readonly SelectionSpan[],
): boolean {
  return (
    a.length === b.length &&
    a.every((span, index) => span.start === b[index].start && span.end === b[index].end)
  );
}
