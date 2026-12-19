/**
 * View state handed to a window opened with the tab menu's "open in new
 * window".
 *
 * The desktop UI passes the top line, the view context and the search text to
 * the new window, then only fills the pattern fields — the user still has to
 * start the search. A separate browser window shares no memory with this one,
 * so the state travels in the URL and is removed again once the receiving pane
 * has read it.
 *
 * Query parameters (all optional, `file` is owned by the caller):
 *   line          first visible line, integer >= 0
 *   wrap          1 | 0
 *   visibility    marks-matches | marks-matches-events | marks | matches | events
 *   split         main pane share of the splitter, 0..100, two decimals
 *   search        text prefilled into the search box, never run automatically
 *   searchCase    1 | 0
 *   searchRegex   1 | 0
 *   searchInvert  1 | 0
 *   contextMode   none | before | after | around
 *   contextCount  0..1000
 */

import type { SearchContextMode } from './search-context.ts';

export const VIEW_HANDOFF_PARAMS = [
  'line',
  'wrap',
  'visibility',
  'split',
  'search',
  'searchCase',
  'searchRegex',
  'searchInvert',
  'contextMode',
  'contextCount',
] as const;

export const VIEW_VISIBILITIES = [
  'marks-matches',
  'marks-matches-events',
  'marks',
  'matches',
  'events',
] as const;

export type ViewVisibility = (typeof VIEW_VISIBILITIES)[number];

export interface ViewHandoffState {
  line?: number;
  wrap?: boolean;
  visibility?: ViewVisibility;
  split?: number;
  search?: string;
  searchCase?: boolean;
  searchRegex?: boolean;
  searchInvert?: boolean;
  contextMode?: SearchContextMode;
  contextCount?: number;
}

const CONTEXT_MODES: readonly SearchContextMode[] = ['none', 'before', 'after', 'around'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isVisibility(value: unknown): value is ViewVisibility {
  return typeof value === 'string' && (VIEW_VISIBILITIES as readonly string[]).includes(value);
}

function isLine(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isSplit(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
}

function roundSplit(value: number): number {
  return Math.round(value * 100) / 100;
}

function formatSplit(value: number): string {
  return String(roundSplit(value));
}

function booleanParam(value: string | null): boolean | null {
  if (value === '1') {
    return true;
  }
  return value === '0' ? false : null;
}

/**
 * Validated handoff of a pane session (`CrawlerPane.getSession()`), augmented
 * with `split` because the pane keeps the splitter share outside the session
 * snapshot. Returns null when the record carries nothing that can be handed
 * over, so a caller can keep the plain `?file=` URL.
 */
export function viewHandoffState(
  session: Record<string, unknown> | null | undefined,
): ViewHandoffState | null {
  if (!isRecord(session)) {
    return null;
  }
  const state: ViewHandoffState = {};
  if (isLine(session.firstLine)) {
    state.line = session.firstLine;
  }
  if (typeof session.wrap === 'boolean') {
    state.wrap = session.wrap;
  }
  if (isVisibility(session.visibility)) {
    state.visibility = session.visibility;
  }
  if (isSplit(session.split)) {
    state.split = roundSplit(session.split);
  }
  if (typeof session.searchPattern === 'string' && session.searchPattern.length > 0) {
    state.search = session.searchPattern;
  }
  if (typeof session.searchCase === 'boolean') {
    state.searchCase = session.searchCase;
  }
  if (typeof session.searchRegex === 'boolean') {
    state.searchRegex = session.searchRegex;
  }
  if (typeof session.searchInvert === 'boolean') {
    state.searchInvert = session.searchInvert;
  }
  if (CONTEXT_MODES.includes(session.searchContextMode as SearchContextMode)) {
    state.contextMode = session.searchContextMode as SearchContextMode;
  }
  if (
    typeof session.searchContextCount === 'number' &&
    Number.isSafeInteger(session.searchContextCount) &&
    session.searchContextCount >= 0 &&
    session.searchContextCount <= 1000
  ) {
    state.contextCount = session.searchContextCount;
  }
  return Object.keys(state).length > 0 ? state : null;
}

/** Writes the state into the URL, replacing any handoff parameters it had. */
export function applyViewHandoff(url: URL, state: ViewHandoffState | null): URL {
  stripViewHandoff(url);
  if (!state) {
    return url;
  }
  if (state.line !== undefined) {
    url.searchParams.set('line', String(state.line));
  }
  if (state.wrap !== undefined) {
    url.searchParams.set('wrap', state.wrap ? '1' : '0');
  }
  if (state.visibility !== undefined) {
    url.searchParams.set('visibility', state.visibility);
  }
  if (state.split !== undefined) {
    url.searchParams.set('split', formatSplit(state.split));
  }
  if (state.search !== undefined) {
    url.searchParams.set('search', state.search);
  }
  if (state.searchCase !== undefined) {
    url.searchParams.set('searchCase', state.searchCase ? '1' : '0');
  }
  if (state.searchRegex !== undefined) {
    url.searchParams.set('searchRegex', state.searchRegex ? '1' : '0');
  }
  if (state.searchInvert !== undefined) {
    url.searchParams.set('searchInvert', state.searchInvert ? '1' : '0');
  }
  if (state.contextMode !== undefined) {
    url.searchParams.set('contextMode', state.contextMode);
  }
  if (state.contextCount !== undefined) {
    url.searchParams.set('contextCount', String(state.contextCount));
  }
  return url;
}

/**
 * Reads a handoff back. `search` is `window.location.search`, with or without
 * the leading `?`; malformed values are dropped and null means no handoff.
 */
export function readViewHandoff(search: string): ViewHandoffState | null {
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search);
  } catch {
    return null;
  }

  const state: ViewHandoffState = {};
  const line = params.get('line');
  if (line !== null && /^\d+$/.test(line)) {
    const value = Number(line);
    if (Number.isSafeInteger(value)) {
      state.line = value;
    }
  }
  const wrap = booleanParam(params.get('wrap'));
  if (wrap !== null) {
    state.wrap = wrap;
  }
  const visibility = params.get('visibility');
  if (isVisibility(visibility)) {
    state.visibility = visibility;
  }
  const split = params.get('split');
  if (split !== null && /^\d+(?:\.\d+)?$/.test(split)) {
    const value = Number(split);
    if (isSplit(value)) {
      state.split = roundSplit(value);
    }
  }
  const text = params.get('search');
  if (text) {
    state.search = text;
  }
  const searchCase = booleanParam(params.get('searchCase'));
  if (searchCase !== null) {
    state.searchCase = searchCase;
  }
  const searchRegex = booleanParam(params.get('searchRegex'));
  if (searchRegex !== null) {
    state.searchRegex = searchRegex;
  }
  const searchInvert = booleanParam(params.get('searchInvert'));
  if (searchInvert !== null) {
    state.searchInvert = searchInvert;
  }
  const contextMode = params.get('contextMode');
  if (contextMode && CONTEXT_MODES.includes(contextMode as SearchContextMode)) {
    state.contextMode = contextMode as SearchContextMode;
  }
  const contextCount = params.get('contextCount');
  if (contextCount !== null && /^\d+$/.test(contextCount)) {
    const value = Number(contextCount);
    if (Number.isSafeInteger(value) && value <= 1000) {
      state.contextCount = value;
    }
  }
  return Object.keys(state).length > 0 ? state : null;
}

/** Drops exactly the handoff parameters, keeping everything else. */
export function stripViewHandoff(url: URL): URL {
  for (const key of VIEW_HANDOFF_PARAMS) {
    url.searchParams.delete(key);
  }
  return url;
}
