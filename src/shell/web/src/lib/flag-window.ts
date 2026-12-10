/**
 * Gutter flags of the source lines a projection window already asked for.
 *
 * A reload that keeps its window re-reads the same lines, and the engine only
 * changes a line's flags when a mark, a match or an event moves - each of which
 * reloads the projection. Keying the cache on the file, the search and the
 * projection revision keeps a flag from outliving the state it was read from.
 */
export interface FlagWindowCache {
  /** Drops everything that was read from another scope. */
  sync(scope: string): void;
  /** The lines of `lines` this cache cannot answer yet, in request order. */
  missing(lines: readonly number[]): number[];
  /** Remembers one flag per line, in the same order as `lines`. */
  remember(scope: string, lines: readonly number[], flags: readonly number[]): void;
  get(line: number): number;
  readonly size: number;
}

export function createFlagWindowCache(limit = 2000): FlagWindowCache {
  let currentScope = '';
  let entries = new Map<number, number>();

  return {
    sync(scope: string): void {
      if (scope === currentScope) {
        return;
      }
      currentScope = scope;
      entries = new Map();
    },
    missing(lines: readonly number[]): number[] {
      return lines.filter((line) => !entries.has(line));
    },
    remember(scope: string, lines: readonly number[], flags: readonly number[]): void {
      // An answer that arrives after the projection moved on belongs to a scope
      // that is already gone; storing it would answer the next window wrongly.
      if (scope !== currentScope) {
        return;
      }
      if (entries.size + lines.length > limit) {
        entries = new Map();
      }
      lines.forEach((line, index) => {
        entries.set(line, flags[index] ?? 0);
      });
    },
    get(line: number): number {
      return entries.get(line) ?? 0;
    },
    get size() {
      return entries.size;
    },
  };
}
