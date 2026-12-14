import { maxFirstLineFor } from './scroll-range.ts';

/**
 * Scroll position and window rules shared by both panes.
 *
 * The main view scrolls file lines and the search view scrolls result indices,
 * but both answer the same three questions: how far the first row may move,
 * which rows one read has to cover, and what stays on screen while that read is
 * in flight. Answering them here is what keeps the two panes from drifting.
 */

export interface ScrollWindow {
  from: number;
  count: number;
}

export interface WindowPolicy {
  /** Rows read above the first visible row. */
  lead: number;
  /** Rows read below the last visible row. */
  overscan: number;
  /** Upper bound on one read. */
  cap: number;
  /** Lower bound, so a short pane still has rows to scroll through. */
  floor: number;
}

export type ScrollPhase = 'idle' | 'ready' | 'seeking' | 'failed';

export interface ScrollModelState {
  total: number;
  visible: number;
  /** Row the user asked for; a thumb follows it at once. */
  target: number;
  /** Row the loaded window is anchored on; moves only when a window lands. */
  first: number;
  window: ScrollWindow;
  phase: ScrollPhase;
  seq: number;
}

export function maxFirst(total: number, visible: number): number {
  return maxFirstLineFor(total, visible);
}

export function clampFirst(first: number, total: number, visible: number): number {
  if (!Number.isFinite(first)) {
    return 0;
  }
  return Math.min(Math.max(0, Math.floor(first)), maxFirst(total, visible));
}

export function windowCount(visible: number, policy: WindowPolicy): number {
  const wanted = policy.lead + Math.max(0, visible) + policy.overscan;
  return Math.max(0, Math.min(policy.cap, Math.max(policy.floor, wanted)));
}

/**
 * A window that covers `first`. It is not anchored at `first`: near the end of
 * the space it is pulled up so it stays full, and the view renders it from
 * `first` down. A view that composes its rows server-side from an exact start
 * (the main viewport) asks for `windowCount` instead.
 */
export function windowFor(
  first: number,
  visible: number,
  total: number,
  policy: WindowPolicy,
): ScrollWindow {
  if (total <= 0) {
    return { from: 0, count: 0 };
  }
  const count = Math.min(windowCount(visible, policy), total);
  // The desktop range lets the last line scroll one row up, so `first` may sit
  // one past the last row; a window can only hold rows that exist.
  const anchor = Math.min(Math.max(0, Math.floor(first)), total - 1);
  const from = Math.max(0, Math.min(anchor - policy.lead, total - count));
  return { from, count };
}

export function windowCovers(window: ScrollWindow, index: number): boolean {
  return window.count > 0 && index >= window.from && index < window.from + window.count;
}

export interface ScrollPlan {
  seq: number;
  window: ScrollWindow;
}

export interface ScrollModel {
  readonly state: ScrollModelState;
  setTotal(total: number): void;
  setVisible(visible: number): void;
  /**
   * Replaces the window policy. A view whose rows cost different amounts to read
   * (wrapped rows need a height sample, composed rows cost engine time per row)
   * switches policy without dropping the loaded window; the next seek uses it.
   */
  setPolicy(policy: WindowPolicy): void;
  /** Forgets the loaded window, so the next seek reads it again. */
  invalidate(): void;
  /**
   * Window to read for `first`, or null when the loaded window already shows
   * it or a read in flight already covers it.
   */
  seek(first: number): ScrollPlan | null;
  /** Accepts the answer to plan `seq`; a stale answer is ignored. */
  settle(seq: number, window: ScrollWindow): boolean;
  fail(seq: number): void;
}

export function createScrollModel(initialPolicy: WindowPolicy): ScrollModel {
  let policy = initialPolicy;
  const state: ScrollModelState = {
    total: 0,
    visible: 0,
    target: 0,
    first: 0,
    window: { from: 0, count: 0 },
    phase: 'idle',
    seq: 0,
  };

  function anchorFor(first: number): number {
    return Math.min(Math.max(0, Math.floor(first)), Math.max(0, state.total - 1));
  }

  /** Whether the loaded window holds every row the pane would show from `first`. */
  function coversVisible(window: ScrollWindow, first: number, visible: number): boolean {
    const from = anchorFor(first);
    if (!windowCovers(window, from)) {
      return false;
    }
    const end = Math.min(state.total, from + Math.max(1, visible));
    return end <= window.from + window.count;
  }

  function clampPositions(): void {
    state.target = clampFirst(state.target, state.total, state.visible);
    state.first = clampFirst(state.first, state.total, state.visible);
  }

  function trimWindow(): void {
    if (state.total <= 0 || state.window.count <= 0) {
      state.window = { from: 0, count: 0 };
      return;
    }
    const from = Math.min(state.window.from, state.total - 1);
    state.window = { from, count: Math.min(state.window.count, state.total - from) };
  }

  // The read in flight, if any. Its answer is only accepted while it is
  // still the newest plan, so a window nobody is waiting for cannot land.
  let pending: ScrollPlan | null = null;

  /** Drops the read in flight: its rows would answer a position that is gone. */
  function voidPending(): void {
    if (!pending) {
      return;
    }
    pending = null;
    state.seq += 1;
  }

  return {
    get state(): ScrollModelState {
      return { ...state, window: { ...state.window } };
    },
    setTotal(total: number): void {
      state.total = Math.max(0, Math.floor(total));
      if (state.total === 0) {
        state.target = 0;
        state.first = 0;
        state.window = { from: 0, count: 0 };
        state.phase = 'idle';
        return;
      }
      clampPositions();
      trimWindow();
    },
    setVisible(visible: number): void {
      state.visible = Math.max(0, Math.floor(visible));
      clampPositions();
    },
    setPolicy(next: WindowPolicy): void {
      policy = next;
    },
    invalidate(): void {
      state.window = { from: 0, count: 0 };
      state.phase = 'idle';
      voidPending();
    },
    seek(first: number): ScrollPlan | null {
      state.target = clampFirst(first, state.total, state.visible);
      if (state.phase !== 'failed' && coversVisible(state.window, state.target, state.visible)) {
        state.first = state.target;
        state.phase = 'ready';
        // The window on screen answers this position, so a read that is
        // still in flight answers one the user has already left.
        voidPending();
        return null;
      }
      if (pending && coversVisible(pending.window, state.target, state.visible)) {
        // A read already heading there answers this position as well.
        return null;
      }
      const window = windowFor(state.target, state.visible, state.total, policy);
      state.seq += 1;
      state.phase = 'seeking';
      pending = { seq: state.seq, window };
      return { seq: state.seq, window };
    },
    settle(seq: number, window: ScrollWindow): boolean {
      if (seq !== state.seq) {
        return false;
      }
      pending = null;
      state.window = { from: window.from, count: window.count };
      if (windowCovers(state.window, anchorFor(state.target))) {
        state.first = state.target;
        state.phase = 'ready';
      } else {
        // The rows are real but the user moved on while they were in flight.
        state.phase = 'seeking';
      }
      return true;
    },
    fail(seq: number): void {
      if (seq === state.seq) {
        pending = null;
        state.phase = 'failed';
      }
    },
  };
}
