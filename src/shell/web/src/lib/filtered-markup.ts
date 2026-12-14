import { sanitizeControlText } from './control-chars.ts';
import type { AnsiSegment } from './types';

export interface TextRange {
  start: number;
  end: number;
}

export interface StyledRange extends TextRange {
  style: string;
  /** Presentation tag of the run, e.g. a colour label; never derived from log text. */
  className?: string;
}

export interface RowMarkupInput {
  text: string;
  segments: AnsiSegment[];
  wordRanges: TextRange[];
  searchRanges: TextRange[];
  ruleRanges: StyledRange[];
  labelRanges: StyledRange[];
  /** Paint ANSI foreground colours under every other highlight. */
  ansiColors: boolean;
  /** The text still holds escape sequences: show their characters as symbols. */
  rawControls: boolean;
}

export interface ColorRange extends TextRange {
  color: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function styleAttribute(style: string): string {
  return style ? ` style="${style}"` : '';
}

function clampRange(range: TextRange, length: number): TextRange | null {
  const start = Math.max(0, Math.min(length, Math.trunc(range.start)));
  const end = Math.max(0, Math.min(length, Math.trunc(range.end)));
  return end > start ? { start, end } : null;
}

/** ANSI colours the server reports: "#aarrggbb" (older builds sent "rrggbb"). */
function ansiColor(fg: string): string {
  const value = typeof fg === 'string' ? fg.trim().toLowerCase() : '';
  const hex = value.startsWith('#') ? value.slice(1) : value;
  if (!/^[0-9a-f]{6}(?:[0-9a-f]{2})?$/.test(hex)) {
    return '';
  }
  // Eight digits are "#aarrggbb": CSS reads eight digits as #rrggbbaa, so the
  // alpha prefix has to go.
  return `#${hex.length === 8 ? hex.slice(2) : hex}`;
}

/**
 * Sorted, clamped colour runs. The server answers clean segments, but a stale
 * cache or a future producer must not break the row: unsorted and overlapping
 * runs are accepted, and the last run over a character wins like the engine's
 * later-match rule.
 */
export function ansiColorRanges(segments: AnsiSegment[], length: number): ColorRange[] {
  const ranges: ColorRange[] = [];
  for (const segment of segments) {
    const fg = typeof segment?.fg === 'string' ? ansiColor(segment.fg) : '';
    const range = fg ? clampRange(segment, length) : null;
    if (range) {
      ranges.push({ ...range, color: fg });
    }
  }
  return ranges.sort((left, right) => left.start - right.start);
}

function colorAt(ranges: ColorRange[], start: number, end: number): string {
  let color = '';
  for (const range of ranges) {
    if (range.start <= start && range.end >= end) {
      color = range.color;
    }
  }
  return color;
}

/**
 * The filtered view's row HTML, layered in the order the core composes a line:
 * highlighter rules first, then ANSI segments, then search, colour labels and
 * the word hit. An ANSI run therefore overrides an overlapping rule, including
 * its background, just like the rendered frame.
 */
export function composeRowMarkup(input: RowMarkupInput): string {
  const text = input.text;
  if (!text) {
    return '';
  }
  const visible = input.rawControls ? sanitizeControlText(text) : text;
  const wordRanges = input.wordRanges
    .map((range) => clampRange(range, text.length))
    .filter((range): range is TextRange => range !== null);
  const searchRanges = input.searchRanges
    .map((range) => clampRange(range, text.length))
    .filter((range): range is TextRange => range !== null);
  const ruleRanges = input.ruleRanges
    .map((range): StyledRange | null => {
      const clamped = clampRange(range, text.length);
      if (!clamped) {
        return null;
      }
      const styled: StyledRange = { ...clamped, style: range.style };
      if (range.className) {
        styled.className = range.className;
      }
      return styled;
    })
    .filter((range): range is StyledRange => range !== null);
  const labelRanges = input.labelRanges
    .map((range) => {
      const clamped = clampRange(range, text.length);
      return clamped ? { ...clamped, style: range.style } : null;
    })
    .filter((range): range is StyledRange => range !== null);
  const colors = input.ansiColors ? ansiColorRanges(input.segments, text.length) : [];

  const boundaries = new Set<number>([0, text.length]);
  for (const range of [
    ...wordRanges,
    ...searchRanges,
    ...ruleRanges,
    ...labelRanges,
    ...colors,
  ]) {
    boundaries.add(range.start);
    boundaries.add(range.end);
  }
  const sorted = [...boundaries].sort((left, right) => left - right);

  let result = '';
  for (let index = 0; index < sorted.length - 1; index++) {
    const start = sorted[index];
    const end = sorted[index + 1];
    const content = escapeHtml(visible.slice(start, end));
    const rule = ruleRanges.find((range) => range.start <= start && range.end >= end) ?? null;
    if (wordRanges.some((range) => range.start < end && range.end > start)) {
      result += `<span class="word-hit"${styleAttribute(rule?.style ?? '')}>${content}</span>`;
      continue;
    }
    const label = labelRanges.find((range) => range.start <= start && range.end >= end);
    if (label) {
      result += `<span class="color-label" style="${label.style}">${content}</span>`;
      continue;
    }
    if (searchRanges.some((range) => range.start < end && range.end > start)) {
      result += `<mark>${content}</mark>`;
      continue;
    }
    const color = colorAt(colors, start, end);
    if (color) {
      result += `<span style="color:${color}">${content}</span>`;
      continue;
    }
    if (rule) {
      const className = rule.className ? ` class="${rule.className}"` : '';
      result += `<span${className}${styleAttribute(rule.style)}>${content}</span>`;
      continue;
    }
    result += content;
  }
  return result;
}
