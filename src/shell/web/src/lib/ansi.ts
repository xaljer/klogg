/**
 * ANSI processing modes shared by the settings, both log views and
 * copy-with-colour. The mode names match the server's `ansiProcessing` option;
 * the line APIs answer with a different vocabulary (`raw`/`strip`/`segments`),
 * so the mapping lives here instead of at each call site.
 */

export type AnsiProcessing = 'none' | 'strip' | 'renderColors';

export const ANSI_PROCESSING_VALUES: readonly AnsiProcessing[] = [
  'none',
  'strip',
  'renderColors',
];

// The Web UI painted ANSI colours unconditionally before the mode existed;
// keeping that default preserves what users already see.
export const DEFAULT_ANSI_PROCESSING: AnsiProcessing = 'renderColors';

export function isAnsiProcessing(value: unknown): value is AnsiProcessing {
  return (
    typeof value === 'string' && (ANSI_PROCESSING_VALUES as readonly string[]).includes(value)
  );
}

export function normalizeAnsiProcessing(value: unknown): AnsiProcessing {
  return isAnsiProcessing(value) ? value : DEFAULT_ANSI_PROCESSING;
}

export type LineAnsiMode = 'raw' | 'strip' | 'segments';

/** `lines.getBatch` / `search.filteredLines`: segments carry the colours. */
export function lineAnsiMode(mode: AnsiProcessing): LineAnsiMode {
  switch (mode) {
    case 'none':
      return 'raw';
    case 'strip':
      return 'strip';
    default:
      return 'segments';
  }
}

/** `render.viewport` / `render.linesHtml` take the setting verbatim. */
export function renderAnsiOption(mode: AnsiProcessing): AnsiProcessing {
  return mode;
}
