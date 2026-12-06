/**
 * Where a reload of the filtered projection lands.
 *
 * A reload that keeps the result set (a mark toggled, a live refresh) must not
 * move the view: the desktop `AbstractLogView::updateData()` keeps its top line
 * and only crops the selection. A reload that replaces the result set drops the
 * rows and reopens at the line the user was on.
 */

export interface ReloadPlanInput {
  /** The caller asks to keep the loaded window (a mark toggled, a live refresh). */
  keepWindow: boolean;
  follow: boolean;
  /** Source line the user was on, or null when there is none. */
  previousLine: number | null;
  nextTotal: number;
  loadedFrom: number;
  rowsLength: number;
  page: number;
}

export interface ReloadPlan {
  /** Source line to reveal after the load, or null for none. */
  revealLine: number | null;
  /** Index the window is loaded from. */
  targetFrom: number;
}

/**
 * Whether a reload keeps the loaded window: the caller has to ask for it and
 * rows have to be loaded. The view clears the rows before the count arrives, so
 * both sides read the same definition here.
 */
export function keepsWindow(keepWindow: boolean, rowsLength: number): boolean {
  return keepWindow && rowsLength > 0;
}

export function planReload(input: ReloadPlanInput): ReloadPlan {
  const { keepWindow, follow, previousLine, nextTotal, loadedFrom, rowsLength, page } = input;

  if (keepsWindow(keepWindow, rowsLength)) {
    return {
      revealLine: null,
      targetFrom: follow
        ? Math.max(0, nextTotal - page)
        : Math.min(loadedFrom, Math.max(0, nextTotal - rowsLength)),
    };
  }

  return {
    revealLine: follow ? null : previousLine,
    targetFrom: follow ? Math.max(0, nextTotal - page) : 0,
  };
}
