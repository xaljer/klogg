// Row lookup helpers for the filtered projection, unit tested instead of being
// re-derived inside the component. Which rows a read has to cover is the
// scroll model's job.

export function windowContains(from: number, count: number, index: number): boolean {
  return index >= from && index < from + count;
}

/**
 * Index of the last entry at or before `line` in a sorted list, or null when the
 * line is before every entry. Mirrors the session's filtered-line lookup for the
 * marks-only projection, which has no server-side index.
 */
export function sortedIndexAtOrBefore(entries: readonly number[], line: number): number | null {
  let low = 0;
  let high = entries.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (entries[middle] <= line) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found >= 0 ? found : null;
}
