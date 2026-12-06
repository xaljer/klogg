/**
 * Row geometry shared by the log view and the filtered view.
 *
 * The log view draws through xterm, whose DOM renderer derives the cell size
 * from the font's em box; the filtered view lays out its own rows. Both panes
 * have to show the same line spacing, so both derive it here with xterm's
 * formula instead of one view measuring the other.
 *
 * Measuring the font needs a DOM, so it lives in `font-metrics.ts`: these
 * formulas stay usable without one.
 */

/** xterm's default line height, and the value both views start from. */
export const DEFAULT_LINE_HEIGHT = 1.2;

export interface FontBox {
  /** Advance of one cell, in CSS pixels. */
  width: number;
  /** Font em box (ascent + descent), in CSS pixels. */
  height: number;
}

/**
 * Cell height in CSS pixels, as xterm's DOM renderer computes it: the em box
 * rounded up to whole device pixels, scaled by the line height, rounded down.
 */
export function cellHeight(box: FontBox, lineHeight: number, dpr: number): number {
  const deviceCharHeight = Math.ceil(box.height * dpr);
  return Math.floor(deviceCharHeight * lineHeight) / dpr;
}

/** Cell width in CSS pixels, as xterm's DOM renderer computes it. */
export function cellWidth(box: FontBox, dpr: number, letterSpacing = 0): number {
  return (box.width * dpr + Math.round(letterSpacing)) / dpr;
}
