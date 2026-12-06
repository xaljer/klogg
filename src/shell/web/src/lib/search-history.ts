const HISTORY_KEY = 'klogg.web.searchHistory';
const MIN_HISTORY = 5;
const MAX_HISTORY = 200;

/** A pane's setting, clamped to the range the stored list can hold. */
function boundedLimit(limit: number): number {
  return Math.max(MIN_HISTORY, Math.min(MAX_HISTORY, limit));
}

export function loadSearchHistory(limit = 20): string[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed
          .filter((value): value is string => typeof value === 'string')
          .slice(0, boundedLimit(limit))
      : [];
  } catch {
    return [];
  }
}

export function clearSearchHistory(): void {
  try {
    localStorage.removeItem(HISTORY_KEY);
  } catch {
    // storage disabled
  }
}

export function removeSearchHistory(pattern: string, limit = 20): string[] {
  const next = loadSearchHistory(limit).filter((item) => item !== pattern);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    // storage disabled
  }
  return next;
}

/**
 * The list a pane shows: the patterns it ran itself first, then the global
 * history without the entries already listed. An entry both sides know appears
 * once, in the pane's own part.
 */
export function mergeSearchHistory(own: string[], global: string[], limit = 20): string[] {
  const cap = boundedLimit(limit);
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const entry of [...own, ...global]) {
    const trimmed = entry.trim();
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    merged.push(trimmed);
    if (merged.length >= cap) {
      break;
    }
  }
  return merged;
}

/**
 * What a pane shows right now. The global part is read on every call, so a pane
 * picks up the searches other panes ran since it last looked.
 */
export function searchHistoryFor(own: string[], limit = 20): string[] {
  return mergeSearchHistory(own, loadSearchHistory(limit), limit);
}

export function rememberSearch(pattern: string, limit = 20): string[] {
  const trimmed = pattern.trim();
  if (!trimmed) {
    return loadSearchHistory(limit);
  }
  const next = [trimmed, ...loadSearchHistory(limit).filter((item) => item !== trimmed)].slice(
    0,
    boundedLimit(limit),
  );
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    // storage disabled
  }
  return next;
}
