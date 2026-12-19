import { createDragAutoScroll, type DragAutoScroll } from '../drag-autoscroll.ts';
import {
  emptyRowSelection,
  extendRowSelection,
  rangeSelection,
  replaceSelection,
  rowSelectionContains,
  rowSelectionCount,
  sameSpans,
  toggleRow,
  type RowSelectionState,
} from './line-selection.ts';
import type { SelectionSurface } from './selection-surface.ts';
import {
  normalizeSpans,
  spanBetween,
  type SelectionKey,
  type SelectionPhase,
  type SelectionSnapshot,
  type SelectionSpan,
} from './types.ts';

type ModifierEvent = Pick<MouseEvent, 'ctrlKey' | 'metaKey'>;

function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  return /Mac|iPhone|iPad|iPod/i.test(`${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`);
}

/** Cmd toggles rows on macOS; Ctrl does so on Windows and Linux. */
export function isPrimarySelectionModifier(
  event: ModifierEvent,
  mac: boolean = isMacPlatform(),
): boolean {
  return mac ? event.metaKey : event.ctrlKey;
}

export interface RowSelectionOptions {
  surface: SelectionSurface;
  onRangeChange?: (spans: readonly SelectionSpan[], snapshot: SelectionSnapshot | null) => void;
  /** Movement in pixels before a press becomes a drag. */
  clickThresholdPx?: number;
  /** Injectable platform check for tests; defaults to Cmd on macOS, Ctrl elsewhere. */
  primaryModifier?: (event: ModifierEvent) => boolean;
}

interface PinnedEndpoints {
  start: SelectionKey;
  end: SelectionKey;
  startText: string;
  endText: string;
}

/**
 * One pointer/ranges/autoscroll state machine for both log views.
 *
 * The controller never touches xterm, DOM rows or the API: the surface maps
 * pointer coordinates to keys, performs scrolling and renders the selected
 * spans. Both views therefore share first-click thresholds, Shift handling,
 * Ctrl/Command-click toggling, click suppression, edge autoscroll and
 * release-to-edge behavior.
 */
export class RowSelectionController {
  private readonly surface: SelectionSurface;
  private readonly onRangeChange?: RowSelectionOptions['onRangeChange'];
  private readonly primaryModifier: (event: ModifierEvent) => boolean;
  private readonly clickThresholdPx: number;
  private readonly autoScroll: DragAutoScroll;

  private phase: SelectionPhase = 'idle';
  private state: RowSelectionState = emptyRowSelection();
  private pointerId: number | null = null;
  private pressX = 0;
  private pressY = 0;
  private dragStartKey: SelectionKey | null = null;
  private baseKey: SelectionKey | null = null;
  private focusKey: SelectionKey | null = null;
  private rowMode = false;
  private moved = false;
  private suppressClick = false;
  private pinned: PinnedEndpoints | null = null;
  private shiftExtension = false;
  private shiftWasMulti = false;
  private shiftBaseline: readonly SelectionSpan[] | null = null;
  private attached = false;

  constructor(options: RowSelectionOptions) {
    this.surface = options.surface;
    this.onRangeChange = options.onRangeChange;
    this.primaryModifier = options.primaryModifier ?? ((event) => isPrimarySelectionModifier(event));
    this.clickThresholdPx = options.clickThresholdPx ?? 4;
    this.autoScroll = createDragAutoScroll({
      isActive: () => this.phase === 'dragging' && this.rowMode,
      onStep: (direction, step) => this.stepScroll(direction, step),
    });
  }

  get currentRanges(): readonly SelectionSpan[] {
    return this.state.spans;
  }

  get dragging(): boolean {
    return this.phase === 'dragging';
  }

  get rowDrag(): boolean {
    return this.rowMode;
  }

  attach(): void {
    if (this.attached) {
      return;
    }
    const element = this.surface.element;
    element.addEventListener('pointerdown', this.handlePointerDown, true);
    element.addEventListener('click', this.handleClick, true);
    element.addEventListener('dblclick', this.handleDoubleClick, true);
    element.addEventListener('lostpointercapture', this.handleLostPointerCapture);
    window.addEventListener('pointermove', this.handlePointerMove, true);
    window.addEventListener('pointerup', this.handlePointerUp, true);
    window.addEventListener('pointercancel', this.handlePointerCancel, true);
    window.addEventListener('blur', this.handleBlur);
    this.attached = true;
  }

  detach(): void {
    if (!this.attached) {
      return;
    }
    const element = this.surface.element;
    element.removeEventListener('pointerdown', this.handlePointerDown, true);
    element.removeEventListener('click', this.handleClick, true);
    element.removeEventListener('dblclick', this.handleDoubleClick, true);
    element.removeEventListener('lostpointercapture', this.handleLostPointerCapture);
    window.removeEventListener('pointermove', this.handlePointerMove, true);
    window.removeEventListener('pointerup', this.handlePointerUp, true);
    window.removeEventListener('pointercancel', this.handlePointerCancel, true);
    window.removeEventListener('blur', this.handleBlur);
    this.attached = false;
    this.reset();
  }

  reset(): void {
    this.autoScroll.stop();
    this.phase = 'idle';
    this.pointerId = null;
    this.dragStartKey = null;
    this.baseKey = null;
    this.focusKey = null;
    this.rowMode = false;
    this.moved = false;
    this.suppressClick = false;
    this.shiftExtension = false;
    this.shiftWasMulti = false;
    this.shiftBaseline = null;
    this.setState(emptyRowSelection(), true);
  }

  contains(key: SelectionKey): boolean {
    return rowSelectionContains(this.state, key);
  }

  /** Programmatic selection (context menu, select-all, navigation). */
  selectKey(key: SelectionKey, extend = false): void {
    this.setState(extend ? extendRowSelection(this.state, key) : replaceSelection(key));
  }

  selectRange(start: SelectionKey, end: SelectionKey): void {
    this.setState(rangeSelection(start, end));
  }

  /** Drop the row ranges without ending a pointer gesture. */
  clear(): void {
    this.setState(emptyRowSelection());
  }

  snapshot(): SelectionSnapshot | null {
    if (this.state.spans.length === 0) {
      return null;
    }
    const spans = this.state.spans;
    const start = spans[0].start;
    const end = spans[spans.length - 1].end;
    const pinned = this.pinned;
    return {
      spans: spans.map((span) => ({ ...span })),
      start,
      end,
      count: rowSelectionCount(this.state),
      startText:
        pinned?.start === start && pinned.startText
          ? pinned.startText
          : this.surface.endpointText(start),
      endText:
        pinned?.end === end && pinned.endText
          ? pinned.endText
          : this.surface.endpointText(end),
    };
  }

  /**
   * Called after the view rendered a new frame or loaded a different page.
   * Main-view scrolling is asynchronous, so its edgeKey is stale until the
   * frame arrives; this is where the focus catches up.
   */
  handleSurfaceFrame(): void {
    if (this.phase !== 'dragging' || !this.rowMode) {
      this.refreshEndpoints();
      return;
    }
    const direction = this.autoScroll.direction;
    if (direction === 0) {
      this.refreshEndpoints();
      return;
    }
    this.extendToEdge(direction);
    this.refreshEndpoints();
  }

  /** Re-read endpoint texts after a virtual window loaded new rows. */
  refreshEndpoints(): void {
    if (this.state.spans.length === 0) {
      return;
    }
    const before = this.pinned;
    this.pinEndpoints(this.state.spans);
    if (
      before &&
      this.pinned &&
      (before.start !== this.pinned.start ||
        before.end !== this.pinned.end ||
        before.startText !== this.pinned.startText ||
        before.endText !== this.pinned.endText)
    ) {
      this.onRangeChange?.(this.state.spans, this.snapshot());
    }
  }

  private handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || this.phase !== 'idle') {
      return;
    }
    const key = this.surface.keyAt(event.clientX, event.clientY);
    if (key === null && !this.surface.allowEmptyStart) {
      return;
    }

    // A primary-modifier pointer gesture is a pure click-to-toggle. Apply it
    // here so it never turns into a drag or disturbs the other selected rows.
    if (key !== null && this.primaryModifier(event) && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      this.surface.clearNativeSelection?.();
      this.surface.onCurrentKeyChange?.(key);
      this.toggleKey(key);
      this.suppressClick = true;
      this.surface.onClick?.(key, event);
      return;
    }

    this.phase = 'pressed';
    this.pointerId = event.pointerId;
    this.pressX = event.clientX;
    this.pressY = event.clientY;
    this.dragStartKey = key;
    this.moved = false;
    this.suppressClick = false;
    this.rowMode = this.surface.mode === 'rows-only';
    this.baseKey = key;
    this.focusKey = key;
    this.shiftExtension =
      event.shiftKey && this.state.spans.length > 0 && this.state.anchor !== null;
    this.shiftWasMulti = this.shiftExtension && this.state.multi;
    this.shiftBaseline = this.shiftExtension ? this.state.spans : null;

    if (key !== null) {
      this.surface.onCurrentKeyChange?.(key);
    }

    if (this.shiftExtension && this.state.anchor !== null) {
      this.baseKey = this.state.anchor;
      this.focusKey = key ?? this.state.anchor;
      if (this.rowMode && key !== null) {
        this.surface.clearNativeSelection?.();
        this.capturePointer();
        this.commitGestureRange();
      }
    } else if (this.rowMode) {
      this.surface.clearNativeSelection?.();
      if (key !== null) {
        this.setState(replaceSelection(key));
      } else {
        this.setState(emptyRowSelection());
      }
      this.capturePointer();
    } else {
      // A new native/column gesture must not keep the previous row selection
      // on screen. A later row drag or click handler anchors the new line.
      this.setState(emptyRowSelection());
    }
  };

  private handlePointerMove = (event: PointerEvent): void => {
    if (this.phase === 'idle' || event.pointerId !== this.pointerId) {
      return;
    }
    if ((event.buttons & 1) === 0) {
      this.finish();
      return;
    }

    const distance = Math.hypot(event.clientX - this.pressX, event.clientY - this.pressY);
    if (!this.moved && distance <= this.clickThresholdPx) {
      return;
    }
    if (!this.moved) {
      this.moved = true;
      this.phase = 'dragging';
    }

    const key = this.surface.keyAt(event.clientX, event.clientY);
    const rect = this.surface.viewportRect();
    const outsideY = event.clientY < rect.top || event.clientY > rect.bottom;

    if (!this.rowMode && this.surface.mode === 'rows-or-native') {
      // Keep the main view's native within-line (column) selection: only a
      // different line, or leaving the viewport vertically, starts a row drag.
      const changedLine =
        key !== null && (this.dragStartKey === null || key !== this.dragStartKey);
      if (changedLine || (key === null && outsideY)) {
        this.rowMode = true;
        this.surface.clearNativeSelection?.();
        event.preventDefault();
        event.stopPropagation();
        this.capturePointer();
      }
    }

    if (this.rowMode) {
      if (this.baseKey === null && key !== null) {
        this.baseKey = key;
      }
      if (key !== null) {
        this.focusKey = key;
      }
      this.commitGestureRange();
      event.preventDefault();
      this.autoScroll.update(event.clientY, rect);
    }
  };

  private handlePointerUp = (event: PointerEvent): void => {
    if (this.phase === 'idle' || event.pointerId !== this.pointerId) {
      return;
    }
    if (this.rowMode && this.autoScroll.direction !== 0) {
      this.extendToEdge(this.autoScroll.direction);
    }
    const moved = this.moved;
    if (moved) {
      this.suppressClick = true;
    }
    this.finish();
    this.surface.onGestureEnd?.(moved);
  };

  private handlePointerCancel = (event: PointerEvent): void => {
    if (this.phase === 'idle' || event.pointerId !== this.pointerId) {
      return;
    }
    this.finish();
  };

  private handleBlur = (): void => {
    if (this.phase !== 'idle') {
      this.finish();
    }
  };

  private handleLostPointerCapture = (): void => {
    if (this.phase !== 'idle') {
      this.finish();
    }
  };

  private handleClick = (event: MouseEvent): void => {
    if (this.suppressClick) {
      this.suppressClick = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const key = this.surface.keyAt(event.clientX, event.clientY);
    if (key === null) {
      return;
    }
    if (this.primaryModifier(event) && !event.shiftKey) {
      // Synthetic click without a preceding pointerdown still behaves like a
      // toggle; real gestures already toggled in pointerdown and are swallowed.
      this.toggleKey(key);
    } else if (event.shiftKey && this.state.spans.length > 0) {
      this.setState(extendRowSelection(this.state, key));
    } else {
      this.setState(replaceSelection(key));
    }
    this.surface.onClick?.(key, event);
  };

  private handleDoubleClick = (event: MouseEvent): void => {
    const key = this.surface.keyAt(event.clientX, event.clientY);
    if (key === null) {
      return;
    }
    // A word/column selection is not line anchored.
    this.setState(emptyRowSelection());
    this.surface.onDoubleClick?.(key, event);
  };

  private toggleKey(key: SelectionKey): void {
    this.setState(toggleRow(this.state, key));
  }

  private commitGestureRange(): void {
    if (this.baseKey === null || this.focusKey === null) {
      return;
    }
    if (this.shiftExtension && this.shiftBaseline) {
      if (this.shiftWasMulti) {
        this.setState({
          spans: normalizeSpans([
            ...this.shiftBaseline,
            spanBetween(this.baseKey, this.focusKey),
          ]),
          anchor: this.baseKey,
          multi: true,
        });
      } else {
        this.setState(rangeSelection(this.baseKey, this.focusKey));
      }
      return;
    }
    this.setState(rangeSelection(this.baseKey, this.focusKey));
  }

  private stepScroll(direction: -1 | 1, step: number): boolean {
    if (!this.surface.scrollBy(direction, step)) {
      return false;
    }
    // Filtered view: rows/edge are current right away. Main view: the frame
    // is still being rendered, so this is a no-op until handleSurfaceFrame.
    this.extendToEdge(direction);
    return true;
  }

  private extendToEdge(direction: -1 | 1): void {
    const edge = this.surface.edgeKey(direction);
    if (edge === null || this.focusKey === null) {
      return;
    }
    const extendsFocus = direction > 0 ? edge > this.focusKey : edge < this.focusKey;
    // A stale frame can report an edge behind the current focus; never shrink
    // a selection just because the release happened before the frame landed.
    if (!extendsFocus) {
      return;
    }
    this.focusKey = edge;
    this.commitGestureRange();
  }

  private capturePointer(): void {
    if (this.pointerId === null) {
      return;
    }
    try {
      this.surface.element.setPointerCapture(this.pointerId);
    } catch {
      // Pointer capture is best-effort (e.g. synthetic events in tests).
    }
  }

  private releasePointer(): void {
    if (this.pointerId === null) {
      return;
    }
    try {
      if (this.surface.element.hasPointerCapture(this.pointerId)) {
        this.surface.element.releasePointerCapture(this.pointerId);
      }
    } catch {
      // The browser may already have released it.
    }
  }

  private finish(): void {
    const wasRowDrag = this.rowMode;
    const finishedRanges = this.state.spans;
    this.autoScroll.stop();
    this.phase = 'idle';
    this.releasePointer();
    this.pointerId = null;
    this.dragStartKey = null;
    this.baseKey = null;
    this.focusKey = null;
    this.rowMode = false;
    this.moved = false;
    this.shiftExtension = false;
    this.shiftWasMulti = false;
    this.shiftBaseline = null;
    if (wasRowDrag) {
      this.surface.onRowGestureEnd?.(finishedRanges);
    }
  }

  private setState(next: RowSelectionState, force = false): void {
    const before = this.pinned
      ? { start: this.pinned.start, end: this.pinned.end, startText: this.pinned.startText, endText: this.pinned.endText }
      : null;
    const changed = !sameSpans(this.state.spans, next.spans);
    this.state = next;
    if (next.spans.length === 0) {
      this.pinned = null;
      if (changed || force) {
        this.surface.applySelection([]);
        this.onRangeChange?.([], null);
      }
      return;
    }
    this.pinEndpoints(next.spans);
    const endpointsChanged =
      !before ||
      !this.pinned ||
      before.start !== this.pinned.start ||
      before.end !== this.pinned.end ||
      before.startText !== this.pinned.startText ||
      before.endText !== this.pinned.endText;
    if (!changed && !endpointsChanged) {
      return;
    }
    this.surface.applySelection(next.spans);
    this.onRangeChange?.(next.spans, this.snapshot());
  }

  private pinEndpoints(spans: readonly SelectionSpan[]): void {
    const start = spans[0].start;
    const end = spans[spans.length - 1].end;
    const previous = this.pinned;
    const startText =
      previous?.start === start && previous.startText
        ? previous.startText
        : this.surface.endpointText(start);
    const endText =
      previous?.end === end && previous.endText
        ? previous.endText
        : this.surface.endpointText(end);
    this.pinned = { start, end, startText, endText };
  }
}
