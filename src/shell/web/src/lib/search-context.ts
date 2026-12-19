export const MAX_SEARCH_CONTEXT_LINES = 1000;

export type SearchContextMode = 'none' | 'before' | 'after' | 'around';

export interface SearchContextWindow {
  before: number;
  after: number;
}

export function normalizeContextCount(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    return 0;
  }
  return Math.min(MAX_SEARCH_CONTEXT_LINES, Math.max(0, Math.trunc(parsed)));
}

export function contextWindow(mode: SearchContextMode, count: unknown): SearchContextWindow {
  const lines = normalizeContextCount(count);
  return {
    before: mode === 'before' || mode === 'around' ? lines : 0,
    after: mode === 'after' || mode === 'around' ? lines : 0,
  };
}
