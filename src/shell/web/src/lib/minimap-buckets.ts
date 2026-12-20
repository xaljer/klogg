// Node runs the unit tests on the sources directly, so runtime imports need the
// explicit extension (see allowImportingTsExtensions in tsconfig.json).
import { toHtmlColor } from './highlighters.ts';
import type { Palette } from './theme.ts';
import { LineFlagEvent, LineFlagMark, LineFlagMatch } from './types.ts';

/**
 * Sampled lines and flag colours of a minimap.
 *
 * Each pane draws its own minimap over its own space (file lines, filtered
 * indices), so the sampling and the colour order live here rather than in one
 * component: two minimaps that sample or colour differently cannot be told
 * apart by a reader.
 */

/** Samples per minimap; the server answers one flag per sampled line. */
export const MINIMAP_SAMPLE_COUNT = 1200;

/**
 * Evenly spread lines of a `total`-line space, ascending and without
 * duplicates. A space shorter than the sample count is sampled whole, so a
 * mark on the first or the last line always shows up.
 */
export function sampleLines(total: number, count = MINIMAP_SAMPLE_COUNT): number[] {
  if (total <= 0) {
    return [];
  }
  const samples = Math.min(count, total);
  const lines: number[] = [];
  for (let i = 0; i < samples; i++) {
    lines.push(Math.min(total - 1, Math.round((i * (total - 1)) / Math.max(1, samples - 1))));
  }
  return [...new Set(lines)];
}

/**
 * Colour of one sampled line, or '' when it carries no flag worth drawing. The
 * palette carries `#aarrggbb` colours; the canvas needs `#rrggbb`.
 */
export function flagColor(flag: number, palette: Palette): string {
  if (flag & LineFlagEvent) {
    return toHtmlColor(palette.event);
  }
  if (flag & LineFlagMark) {
    return toHtmlColor(palette.mark);
  }
  if (flag & LineFlagMatch) {
    return toHtmlColor(palette.matchBack);
  }
  return '';
}
