<script lang="ts">
  import { createEventDispatcher, onMount, tick } from 'svelte';
  import { t } from '../lib/i18n';
  import type { ApiClient } from '../lib/api';
  import { RowSelectionController } from '../lib/selection/selection-controller';
  import type { SelectionSurface } from '../lib/selection/selection-surface';
  import {
    spansContain,
    spansToKeys,
    type SelectionSnapshot,
    type SelectionSpan,
  } from '../lib/selection/types';
  import { selectionWord } from '../lib/selection/selection-word';
  import { createLineTextCache } from '../lib/line-text-cache';
import { FONT_SIZE_MAX, FONT_SIZE_MIN } from '../lib/settings';
  import { composeRowMarkup, type StyledRange, type TextRange } from '../lib/filtered-markup';
  import { renderAnsiOption, type AnsiProcessing } from '../lib/ansi';
  import {
    type SelectionContextRequest,
    type SelectionPayload,
  } from '../lib/selection/payload';
  import { sortedIndexAtOrBefore, windowContains } from '../lib/selection/projection-window';
  import { toHtmlColor } from '../lib/highlighters';
  import type { FileSegmentInfo, LineChunk, QuickHighlighterDef } from '../lib/types';
  import { LineFlagEvent, LineFlagMark } from '../lib/types';
  import { segmentOriginLabel } from '../lib/composite';
  import { textCells } from '../lib/viewport-cells';
  import {
    DEFAULT_LINE_HEIGHT,
    cellHeight,
    cellWidth,
    type FontBox,
  } from '../lib/typography';
  import { measureFont } from '../lib/font-metrics';
  import {
    createScrollModel,
    type ScrollModelState,
    type ScrollPlan,
    type WindowPolicy,
  } from '../lib/scroll-model';
  import { keepsWindow, planReload, type ReloadPlanInput } from '../lib/projection-reload';
  import { notify } from '../lib/notice';
  import type { Palette } from '../lib/theme';
  import Button from '../ui/Button.svelte';
  import Minimap from './Minimap.svelte';

  export let api: ApiClient;
  export let fileId: number | null = null;
  export let searchId: number | null = null;
  // Only the visible pane reads windows: a hidden tab keeps its state but stops
  // asking the server for rows nobody can see.
  export let active = true;
  // The search behind this projection is still scanning: an empty projection
  // says so instead of claiming there are no matches.
  export let searching = false;
  export let visibility = 'marks-matches';
  export let pattern = '';
  export let regex = true;
  export let caseSensitive = false;
  // Inclusive file-line bounds of the main search, for the same dimming the
  // main view applies to rows outside the searched range.
  export let searchFromLine: number | null = null;
  export let searchToLine: number | null = null;
  // Line count of the whole file, the fallback end of the search range.
  export let fileTotalLines = 0;
  // Composite documents only: adds a compact segment-local origin per result.
  export let segments: FileSegmentInfo[] | null = null;
  // Bumped when the projection's content or identity changes: reload the window.
  export let projectionRevision = 0;
  // Source line the reloaded projection should open at (-1 keeps the window).
  // The pane owns the cursor (desktop CrawlerWidget::currentLineNumber_).
  export let repositionLine = -1;
  // The reload this revision triggers keeps the loaded window (a mark toggled in
  // the search view, a live refresh); a user-initiated search clears it.
  export let keepWindow = false;
  export let displayLimit: number | null = null;
  export let wrap = false;
  export let follow = false;
  export let palette: Palette;
  export let fontSize = 13;
  export let fontFamily = '"Cascadia Mono", Consolas, monospace';
  export let boldFont = false;
  export let lineHeight = DEFAULT_LINE_HEIGHT;
  export let showLineNumbers = true;
  // The filtered view requests ANSI segments in the render mode, so its colours
  // come from the same parser as the main view.
  export let ansiProcessing: AnsiProcessing = 'renderColors';
  export let highlightWord = '';
  // Colour labels are composed by the engine with the session's slot palette;
  // only the words of each slot travel from here. The slot colours also tag the
  // composed runs, so the row keeps the DOM class the label styling expects.
  export let quickWords: string[][] = [];
  export let quickDefs: QuickHighlighterDef[] = [];

  const dispatch = createEventDispatcher<{
    selectLine: number;
    selection: { lines: string[]; lineCount: number };
    wordHighlight: string;
    fontSizeChange: number;
    contextMenu: SelectionContextRequest;
    requestVisibility: string;
  }>();

  // The row height comes from the same font settings the log view uses, with
  // xterm's own formula, so the two panes cannot drift apart.
  let fontBox: FontBox = measureFont(fontSize, fontFamily);
  let dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio;
  $: fontBox = measureFont(fontSize, fontFamily);
  $: rowHeight = cellHeight(fontBox, lineHeight, dpr);

  // Rows read around the first visible row. The engine composes every row of the
  // window (highlight rules, search pattern, labels, ANSI, chunks), so the window
  // is sized to what the pane paints plus a scroll margin instead of a large
  // prefetch: 48 rows cost ~3.5 ms / 25 KB, a 200-row window costs ~12 ms / 105 KB
  // for the same ~22 painted rows. Wrapped rows keep a larger window because the
  // row heights are estimated from its text.
  const PLAIN_POLICY: WindowPolicy = { lead: 10, overscan: 14, cap: 2000, floor: 48 };
  const WRAP_POLICY: WindowPolicy = { lead: 12, overscan: 24, cap: 2000, floor: 96 };
  const model = createScrollModel(PLAIN_POLICY);
  $: model.setPolicy(wrap ? WRAP_POLICY : PLAIN_POLICY);
  let scroll: ScrollModelState = model.state;

  let total = 0;
  let loadedFrom = 0;
  // Rows as the engine composed them: the same text, chunks and gutter flags the
  // main viewport paints, so both views show one highlight implementation.
  let rows: { num: number; text: string; chunks: LineChunk[]; flags: number }[] = [];
  let allMarks: number[] = [];
  let loading = false;
  // The row this view paints as current. Unlike the pane's shared cursor it is
  // this view's own selection, the way AbstractLogView::selection_ is: reloads
  // reset it, and the pane tells it where to reopen via repositionLine.
  let selectedLine = -1;
  // Absolute indices in the filtered result, not positions in the loaded window:
  // scrolling reloads the window and the selection has to survive that.
  let selection: RowSelectionController | null = null;
  let selectionSpans: readonly SelectionSpan[] = [];
  let scrollEl: HTMLDivElement;
  let viewportHeight = 0;
  let resizeObserver: ResizeObserver | null = null;
  // Window reads in flight; the loading state must not outlive the last one,
  // not even when a read is dropped because nobody waits for it any more.
  let readsInFlight = 0;

  // Gutter flags now arrive with the composed rows, so there is no flag cache.
  let countSeq = 0;
  let columns = 80;
  let zoomAccumulator = 0;
  // Wheel notches are summed into one move per frame.
  let wheelRows = 0;
  let wheelFrame = 0;
  // The gesture is over once no notch has arrived for this long.
  const WHEEL_IDLE_MS = 120;
  let wheelIdle = 0;

  function onWheel(event: WheelEvent): void {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      event.stopPropagation();
      const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      if (delta === 0) {
        return;
      }
      zoomAccumulator += delta;
      if (Math.abs(zoomAccumulator) < 40) {
        return;
      }
      // Wheel up grows the text, like the desktop view's changeFontSize.
      const zoomIn = zoomAccumulator < 0;
      zoomAccumulator = 0;
      dispatch(
        'fontSizeChange',
        Math.max(
          FONT_SIZE_MIN,
          Math.min(FONT_SIZE_MAX, fontSize + (zoomIn ? 1 : -1)),
        ),
      );
      return;
    }
    zoomAccumulator = 0;
    if (event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      const direction: -1 | 1 = Math.sign(event.deltaY) >= 0 ? 1 : -1;
      if (event.deltaY !== 0) {
        stepScroll(direction, Math.max(1, Math.round(scrollEl.clientHeight / averageRowHeight) - 1));
      }
      return;
    }
    if (event.shiftKey || event.deltaY === 0) {
      // Shift turns the wheel into the pane's horizontal scroll, which the
      // browser still owns.
      return;
    }
    // The list has no native vertical scrolling, so the wheel moves the
    // model. Notches are summed into one move per frame, which also keeps a
    // gesture that keeps coming back for the same rows from multiplying reads.
    if (event.deltaX === 0) {
      event.preventDefault();
    }
    wheelRows +=
      event.deltaMode === 1
        ? event.deltaY
        : event.deltaMode === 2
          ? event.deltaY * visibleRows()
          : event.deltaY / Math.max(1, averageRowHeight);
    if (!wheelFrame) {
      wheelFrame = window.requestAnimationFrame(flushWheel);
    }
    if (wheelIdle) {
      window.clearTimeout(wheelIdle);
    }
    wheelIdle = window.setTimeout(flushWheelRemainder, WHEEL_IDLE_MS);
  }

  function flushWheel(): void {
    wheelFrame = 0;
    const step = Math.trunc(wheelRows);
    if (step === 0) {
      // A gesture smaller than a row keeps its remainder for the next frame.
      return;
    }
    wheelRows -= step;
    if (!stepScroll(step > 0 ? 1 : -1, Math.abs(step))) {
      wheelRows = 0;
    }
  }

  /** The gesture is over: what is left of it moves once, rounded to a row. */
  function flushWheelRemainder(): void {
    wheelIdle = 0;
    const step = Math.round(wheelRows);
    wheelRows = 0;
    if (step !== 0) {
      stepScroll(step > 0 ? 1 : -1, Math.abs(step));
    }
  }

  /**
   * The list owns its position, so the keys move rows instead of the browser
   * scrolling a spacer.
   */
  function onKeyDown(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const page = Math.max(1, visibleRows() - 1);
    let target: number | null = null;
    switch (event.key) {
      case 'ArrowDown':
        target = scroll.target + 1;
        break;
      case 'ArrowUp':
        target = scroll.target - 1;
        break;
      case 'PageDown':
        target = scroll.target + page;
        break;
      case 'PageUp':
        target = scroll.target - page;
        break;
      case 'Home':
        target = 0;
        break;
      case 'End':
        target = total;
        break;
      default:
        return;
    }
    event.preventDefault();
    void seekTo(target);
  }

  // The compact origin tag occupies its own grid column in composite rows.
  // Reserve enough width for the longest label when estimating wrap height.
  $: compositeOriginCells =
    segments?.length
      ? Math.min(
          48,
          Math.max(
            ...segments.map((segment) =>
              textCells(segmentOriginLabel(segments, segment.firstLine)),
            ),
          ) + 3,
        )
      : 0;
  $: effectiveColumns = Math.max(20, columns - compositeOriginCells);

  function rowHeightFor(row: { text: string }, cols = effectiveColumns): number {
    if (!wrap) {
      return rowHeight;
    }
    return Math.max(rowHeight, Math.ceil((textCells(row.text) + 2) / Math.max(20, cols)) * rowHeight);
  }

  $: averageRowHeight =
    wrap && rows.length > 0
      ? rows.reduce((sum, row) => sum + rowHeightFor(row, effectiveColumns), 0) / rows.length
      : rowHeight;
  /**
   * Rows that fit in the pane. A partly visible row does not count: the range
   * is total - visible + 1, so the last row scrolls one row up and leaves a
   * whole blank row below it, like the desktop scroll bar.
   */
  function visibleRows(): number {
    return Math.max(1, Math.floor(viewportHeight / Math.max(1, averageRowHeight)));
  }

  /** Mirrors the model into the reactive state the markup reads. */
  function sync(): void {
    scroll = model.state;
    total = scroll.total;
  }

  // The DOM holds the loaded window from the landed first row down, so a read
  // that is still in flight leaves the previous rows on screen. Rows above the
  // first one are not rendered at all: the position is the model's, not the
  // browser's.
  $: renderStart = Math.min(
    Math.max(0, scroll.first - loadedFrom),
    Math.max(0, rows.length - 1),
  );
  $: renderCount = Math.max(1, Math.ceil(viewportHeight / Math.max(1, rowHeight)) + 2);
  $: rendered = rows.slice(renderStart, renderStart + renderCount);

  function chunkStyle(span: { start: number; end: number; fore: string; back: string }): string {
    const parts: string[] = [];
    if (span.fore) {
      parts.push(`color:${span.fore}`);
    }
    if (span.back) {
      parts.push(`background:${span.back}`);
    }
    return parts.join(';');
  }

  // Svelte only re-renders the rows when a value used in the markup changes, so
  // the word highlight is passed in explicitly instead of being read from the
  // component scope: it must show up as soon as it changes.
  function highlight(
    text: string,
    chunks: LineChunk[],
    word: string,
    mode: AnsiProcessing,
    colors: Palette,
    slots: QuickHighlighterDef[],
  ): string {
    // The engine already composed the highlight rules, ANSI colours, the search
    // pattern and the colour labels into `chunks`; only the client-owned word
    // hit is added here. Chunks that carry the palette's neutral colours (the
    // plain text and background of a row) carry no style, so the row background
    // (selection, mark, current line) still shows through.
    const ruleRanges: StyledRange[] = [];
    const defaultFore = toHtmlColor(colors.text);
    const defaultBack = toHtmlColor(colors.base);
    // A run painted with a slot's exact colours is that slot's label: the engine
    // takes label colours from this palette only, so the pair identifies it.
    const labelClasses = new Map<string, string>();
    slots.forEach((def) => {
      labelClasses.set(`${toHtmlColor(def.color)}|${toHtmlColor(def.backColor)}`, 'color-label');
    });
    for (const chunk of chunks ?? []) {
      const fore = toHtmlColor(chunk.foreColor);
      const back = toHtmlColor(chunk.backColor);
      const span = {
        start: chunk.start,
        end: chunk.start + chunk.length,
        fore: fore === defaultFore ? '' : fore,
        back: back === defaultBack ? '' : back,
      };
      if (span.fore || span.back) {
        ruleRanges.push({
          ...span,
          style: chunkStyle(span),
          className: labelClasses.get(`${fore}|${back}`),
        });
      }
    }

    const wordRanges: TextRange[] = [];
    const needle = word.trim();
    if (needle) {
      let from = 0;
      while (from <= text.length - needle.length) {
        const index = text.indexOf(needle, from);
        if (index < 0) {
          break;
        }
        wordRanges.push({ start: index, end: index + needle.length });
        from = index + needle.length;
      }
    }

    return composeRowMarkup({
      text,
      segments: [],
      wordRanges,
      searchRanges: [],
      ruleRanges,
      labelRanges: [],
      ansiColors: false,
      rawControls: mode === 'none',
    });
  }

  function updateColumns(): void {
    if (!scrollEl) {
      return;
    }
    const textWidth = Math.max(120, scrollEl.clientWidth - 100);
    columns = Math.max(20, Math.floor(textWidth / cellWidth(fontBox, dpr)));
  }

  let lastFontKey = '';
  $: if (scrollEl) {
    const fontKey = `${fontSize}|${fontFamily}|${boldFont}|${dpr}`;
    if (lastFontKey !== fontKey) {
      lastFontKey = fontKey;
      updateColumns();
    }
  }


  export function followToEnd(): void {
    if (total <= 0) {
      return;
    }
    void seekTo(total);
  }

  /** Takes keyboard focus so the single-letter shortcuts and the arrow keys work. */
  export function focusList(): void {
    scrollEl?.focus({ preventScroll: true });
  }

  /** Whether the list owns the keyboard focus (per-view actions, native copy). */
  export function hasFocus(): boolean {
    return !!scrollEl?.contains(document.activeElement);
  }

  export function hasRowSelection(): boolean {
    return selectionSpans.length > 0;
  }

  /** Desktop Ctrl+A in the search view: every row of the result set. */
  export function selectAll(): void {
    if (total <= 0) {
      return;
    }
    scrollEl?.focus({ preventScroll: true });
    selection?.selectRange(0, total - 1);
  }

  /**
   * Text the colour-label shortcuts key on, like the desktop UI which labels the
   * focused view's selection: the native portion/word selection, else the first
   * selected row, else the current row.
   */
  export function selectionTextForLabel(): string {
    const native = window.getSelection();
    if (native && native.rangeCount > 0 && scrollEl?.contains(native.getRangeAt(0).startContainer)) {
      const text = native.toString();
      if (text.trim()) {
        return text;
      }
    }
    if (selectionSpans.length > 0) {
      const selectedIndex = rows.findIndex((_row, index) =>
        spansContain(selectionSpans, absoluteIndex(index)),
      );
      const selected = rows[selectedIndex];
      if (selected) {
        return selected.text;
      }
    }
    if (selectedLine >= 0) {
      return rows.find((row) => row.num === selectedLine)?.text ?? '';
    }
    return '';
  }

  /**
   * Source lines the desktop "copy with color" would write for this view: the
   * selected rows of the loaded window, else the current row.
   */
  export function copyTargetLines(): number[] {
    if (selectionSpans.length > 0) {
      const selected = rows
        .filter((_row, index) => spansContain(selectionSpans, loadedFrom + index))
        .map((row) => row.num);
      if (selected.length > 0) {
        return selected;
      }
    }
    if (selectedLine >= 0) {
      return [selectedLine];
    }
    return rows.length > 0 ? [rows[0].num] : [];
  }

  /**
   * File lines of the whole row selection, including rows outside the loaded
   * window. The desktop view copies/marks every selected row, so a full-range
   * selection (Ctrl+A) must map through the result set instead of the window.
   */
  export async function selectionTargetLines(): Promise<number[]> {
    if (selectionSpans.length === 0) {
      return copyTargetLines();
    }
    const loadedEnd = loadedFrom + rows.length - 1;
    if (
      selectionSpans.every((span) => span.start >= loadedFrom && span.end <= loadedEnd)
    ) {
      return spansToKeys(selectionSpans).map((index) => rows[index - loadedFrom].num);
    }
    if (searchId === null) {
      // Marks-only projection: the full mark list is already loaded.
      return selectionSpans.flatMap((span) => allMarks.slice(span.start, span.end + 1));
    }
    const lines: number[] = [];
    const pageSize = Math.max(1, api.lineChunkSize);
    for (const span of selectionSpans) {
      for (let from = span.start; from <= span.end; from += pageSize) {
        const count = Math.min(pageSize, span.end - from + 1);
        const id = searchId;
        // Row indices address the visibility projection (marks and matches),
        // not the pure match array: map through the projection itself.
        const result = await api.getFilteredLineNumbers(id, from, count);
        lines.push(...result.lines);
        if (result.lines.length < count) {
          break;
        }
      }
    }
    return lines;
  }

  /**
   * Moves the view to a row. A row the loaded window already holds is painted
   * at once; anything else leaves the current rows on screen until the new
   * window lands, so the list never blanks while a read is in flight.
   */
  async function seekTo(target: number, attempt = 0): Promise<void> {
    const plan = model.seek(target);
    sync();
    if (!plan) {
      return;
    }
    if (!(await loadPlan(plan))) {
      // The model no longer waits for this window: a newer seek owns the read.
      return;
    }
    if (model.state.phase === 'seeking' && attempt < 2) {
      // The answer landed but the target moved past it while it was in flight.
      await seekTo(model.state.target, attempt + 1);
    }
  }

  /**
   * Whether this read answers a position nobody waits for any more: the model
   * has issued a newer plan, or the result set was replaced under it.
   */
  function isStale(plan: ScrollPlan, requestSearchId: number | null): boolean {
    return plan.seq !== model.state.seq || searchId !== requestSearchId;
  }

  /**
   * Everything the composed chunks depend on besides the row set itself: the
   * engine applies the highlight rules, ANSI processing, search pattern and
   * colour labels, so changing any of them changes the rows and is reloaded in
   * place (the loaded window and its position stay).
   */
  let renderState = '';
  $: renderState = [
    pattern,
    regex,
    caseSensitive,
    ansiProcessing,
    searchFromLine,
    searchToLine,
    fileTotalLines,
    JSON.stringify(quickWords),
    palette.text,
    palette.base,
    palette.dimmed,
    palette.matchFore,
    palette.matchBack,
  ].join('\u0000');
  let requestedRenderState = '';
  $: if (renderState !== requestedRenderState) {
    requestedRenderState = renderState;
    void reloadChunkWindow();
  }

  // A settings change has to repaint the rows already on screen: re-read the
  // loaded window in the new composition instead of waiting for the next scroll.
  // The invalidate also drops a read that would land with the old state.
  async function reloadChunkWindow(): Promise<void> {
    if (fileId === null || total <= 0) {
      return;
    }
    const target = model.state.target;
    model.invalidate();
    sync();
    await seekTo(target);
  }

  /**
   * Everything the composed rows depend on. The engine owns the highlight rules,
   * ANSI processing, search-pattern colours and colour labels, so changing any
   * of them changes the chunks and has to reload the window (the session pushes
   * the rule state; `projectionRevision` covers it).
   */
  function renderOptions(): Record<string, unknown> {
    const options: Record<string, unknown> = {
      // The rows are laid out here (CSS wrap, own column window), so the engine
      // returns whole-line chunks.
      wrapColumns: 0,
      firstColumn: 0,
      visibleColumns: 1_000_000_000,
      searchStartIndex: searchFromLine ?? 0,
      searchEndIndex:
        searchToLine !== null ? searchToLine + 1 : Math.max(1, fileTotalLines),
      firstDisplayLineNumber: 1,
      ansiProcessing: renderAnsiOption(ansiProcessing),
      palette: {
        text: palette.text,
        base: palette.base,
        dimmedText: palette.dimmed,
        selectionText: palette.selectionText,
        selectionBack: palette.selectionBack,
      },
      quickHighlighterWords: quickWords,
    };
    if (pattern) {
      options.patternHighlight = {
        pattern,
        caseSensitive,
        useRegex: regex,
        variateColors: false,
        foreColor: palette.matchFore,
        backColor: palette.matchBack,
      };
    }
    return options;
  }

  /** Reads one planned window and hands it to the model; false when it is stale. */
  async function loadPlan(plan: ScrollPlan): Promise<boolean> {
    const { from, count } = plan.window;
    if (fileId === null || count <= 0) {
      model.fail(plan.seq);
      sync();
      return false;
    }
    const requestSearchId = searchId;
    const options = renderOptions();
    readsInFlight += 1;
    loading = true;
    try {
      // One call composes the window: the server maps result indices to source
      // lines, fetches the text and flags and runs the same highlight
      // composition as the main viewport.
      const frame =
        searchId === null
          ? await api.renderLines(fileId, null, allMarks.slice(from, from + count), options)
          : await api.renderFilteredLines(searchId, from, count, options);
      if (isStale(plan, requestSearchId)) {
        return false;
      }
      const lines = frame.lines;
      loadedFrom = from;
      rows = lines.map((line) => ({
        num: line.lineNumber,
        text: line.text,
        chunks: line.chunks ?? [],
        flags: line.flags,
      }));
      rowTextCache.setWindow(from, rows.map((row) => row.text));
      if (rows.length === 0) {
        model.fail(plan.seq);
        sync();
        return false;
      }
      model.settle(plan.seq, { from, count: rows.length });
      sync();
      return true;
    } catch (loadError) {
      model.fail(plan.seq);
      sync();
      if (!isStale(plan, requestSearchId)) {
        notify.internal(loadError, 'filtered.lines');
      }
      return false;
    } finally {
      readsInFlight -= 1;
      if (readsInFlight === 0) {
        loading = false;
      }
    }
  }

  /** Whether this reload still owns the view; a newer one has replaced it. */
  function loadIsCurrent(load: { seq: number; searchId: number | null }): boolean {
    return load.seq === countSeq && searchId === load.searchId;
  }

  /**
   * Publishes a new result size and reopens the view. The rows already on
   * screen stay until the window that matches the new size lands.
   */
  async function reopen(
    nextTotal: number,
    input: Omit<ReloadPlanInput, 'nextTotal'>,
    load: { seq: number; searchId: number | null },
  ): Promise<void> {
    model.setTotal(nextTotal);
    model.setVisible(visibleRows());
    // The result set moved under the window, so its rows cannot answer it.
    model.invalidate();
    sync();
    if (nextTotal <= 0) {
      rows = [];
      loadedFrom = 0;
      return;
    }
    const plan = planReload({ ...input, nextTotal });
    let target = plan.target;
    let revealIndex: number | null = null;
    if (plan.revealLine !== null) {
      // Desktop parity: a replaced search keeps the position of the result the
      // user was on.
      const index = await projectionIndexForLine(plan.revealLine);
      if (!loadIsCurrent(load)) {
        // A newer reload owns the view: seeking here would undo its position.
        return;
      }
      if (index !== null) {
        revealIndex = index;
        target = index;
      }
    }
    await seekTo(target);
    if (!loadIsCurrent(load)) {
      return;
    }
    // The model clamps where the view may sit, which is not the row to reveal:
    // the anchor can be the last row of the result set, below the last position.
    const revealed =
      revealIndex !== null && windowContains(loadedFrom, rows.length, revealIndex)
        ? rows[revealIndex - loadedFrom]
        : rows[model.state.target - loadedFrom];
    if (plan.revealLine !== null && revealed) {
      selectedLine = revealed.num;
    } else if (selectedLine < 0 && rows.length > 0) {
      selectedLine = rows[0].num;
    }
  }

  /**
   * Loading the count and the window is a pair of round trips, and a search that
   * replaced the previous one invalidates both: a stale answer must not publish
   * its rows, and its failure must not be reported on top of a newer result.
   */
  async function loadCount(): Promise<void> {
    const seq = ++countSeq;
    // The search this load belongs to: a cancelled search's answer must not
    // overwrite the result of the search that replaced it.
    const requestSearchId = searchId;
    // Where the user was before this load: the filtered view opens a new result
    // set at that source line instead of jumping back to the top.
    const previousLine = repositionLine >= 0 ? repositionLine : null;
    if (fileId === null) {
      rows = [];
      loadedFrom = 0;
      selectedLine = -1;
      clearRowSelection();
      model.setTotal(0);
      sync();
      loading = false;
      return;
    }

    loading = true;
    // A mark toggled or a live refresh keeps the result set: only the row flags
    // and the marks/matches union move, so the rows and the scroll position
    // stay, the way the desktop `AbstractLogView::updateData()` keeps its top
    // line. Only a replaced result set drops them.
    const keepLoadedWindow = keepsWindow(keepWindow, rows.length);
    const previousFirst = scroll.first;
    const previousRowsLength = rows.length;
    if (!keepLoadedWindow) {
      loadedFrom = 0;
      rows = [];
      selectedLine = -1;
      clearRowSelection();
      // Absolute indices of the previous result set mean nothing here. The
      // selection dispatch itself is driven by the cleared range, which reports
      // an empty selection.
      rowTextCache.clear();
      allMarks = [];
    }

    try {
      if (searchId === null) {
        if (visibility.includes('marks')) {
          const result = await api.call<{ marks: number[] }>('marks.list', { fileId });
          if (seq !== countSeq) {
            return;
          }
          allMarks = result.marks;
          // The marks-only projection never reopens at a source line: the mark
          // list is the whole result set, so the view only has to stay put.
          await reopen(
            allMarks.length,
            {
              keepWindow,
              follow,
              previousLine: null,
              previousFirst,
              rowsLength: previousRowsLength,
            },
            { seq, searchId: requestSearchId },
          );
        } else {
          await reopen(
            0,
            {
              keepWindow: false,
              follow: false,
              previousLine: null,
              previousFirst: 0,
              rowsLength: 0,
            },
            { seq, searchId: requestSearchId },
          );
        }
        return;
      }

      const result = await api.call<{ lineCount: number }>('search.filteredLineCount', {
        searchId,
      });
      if (seq !== countSeq || searchId !== requestSearchId) {
        return;
      }
      const nextTotal =
        displayLimit !== null && displayLimit > 0
          ? Math.min(result.lineCount, displayLimit)
          : result.lineCount;
      await reopen(
        nextTotal,
        {
          keepWindow,
          follow,
          previousLine,
          previousFirst,
          rowsLength: previousRowsLength,
        },
        { seq, searchId: requestSearchId },
      );
      if (seq !== countSeq || searchId !== requestSearchId) {
        return;
      }
    } catch (loadError) {
      if (seq !== countSeq || searchId !== requestSearchId) {
        return;
      }
      notify.internal(loadError, 'filtered.count');
      rows = [];
      loadedFrom = 0;
      model.setTotal(0);
      sync();
    } finally {
      // A window read this reload started may still be in flight.
      if (seq === countSeq && readsInFlight === 0) {
        loading = false;
      }
    }
  }

  /**
   * Index of the projection row at or before a source line. A search projection
   * is a union of matches, marks and events, so the session answers it; a
   * marks-only projection is the sorted mark list.
   */
  async function projectionIndexForLine(line: number): Promise<number | null> {
    if (searchId !== null) {
      try {
        const result = await api.filteredLineIndexAtOrBefore(searchId, line);
        return result.index;
      } catch {
        return null;
      }
    }
    return sortedIndexAtOrBefore(allMarks, line);
  }

  // Makes the row at an absolute projection index current and scrolls it in.
  // A load that replaced the window in between gets one retry.
  function revealRow(index: number): void {
    if (!windowContains(loadedFrom, rows.length, index)) {
      void seekTo(index).then(() => {
        const landed = model.state.target;
        const retried = rows[landed - loadedFrom];
        if (retried) {
          selectRow(retried.num, landed);
        }
      });
      return;
    }
    selectRow(rows[index - loadedFrom].num, index);
  }

  function selectRow(line: number, index: number): void {
    selectedLine = line;
    void seekTo(index);
  }

  /**
   * Brings a source line into the filtered projection's view, so mark
   * navigation moves the search pane along with the main view.
   */
  export async function revealSourceLine(line: number): Promise<void> {
    if (total <= 0 || line < 0) {
      return;
    }
    const index = await projectionIndexForLine(line);
    if (index === null) {
      return;
    }
    await seekTo(index);
    revealRow(index);
  }

  const emptyRowSelection = { lines: [] as string[], lineCount: 0 };
  let lastSelectionKey = '';
  // Endpoint texts of rows that are not loaded right now: the interval needs
  // their timestamps even after the window moved away from them.
  const rowTextCache = createLineTextCache(4000);

  function absoluteIndex(localIndex: number): number {
    return loadedFrom + localIndex;
  }

  function reportSelection(snapshot: SelectionSnapshot | null): void {
    const key = snapshot
      ? `${JSON.stringify(snapshot.spans)}:${snapshot.startText}:${snapshot.endText}`
      : '';
    if (key === lastSelectionKey) {
      return;
    }
    lastSelectionKey = key;
    if (!snapshot) {
      dispatch('selection', emptyRowSelection);
      return;
    }
    dispatch('selection', {
      lines: [snapshot.startText, snapshot.endText],
      lineCount: snapshot.count,
    });
  }

  function clearRowSelection(): void {
    if (selection) {
      selection.reset();
    } else {
      selectionSpans = [];
    }
  }

  function rowIsSelected(spans: readonly SelectionSpan[], index: number): boolean {
    const absolute = absoluteIndex(index);
    return spansContain(spans, absolute);
  }

  function rowIndexAtPoint(clientX: number, clientY: number): number | null {
    const element = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('.filtered-row');
    const raw = element?.dataset.index;
    if (raw === undefined) {
      return null;
    }
    const index = Number.parseInt(raw, 10);
    return Number.isInteger(index) && index >= 0 && index < rows.length ? index : null;
  }

  /** Row at the top or the bottom of what the pane shows right now. */
  function edgeIndex(direction: -1 | 1): number | null {
    if (rows.length === 0 || total <= 0) {
      return null;
    }
    // The painted position, not the one being read: a row the user cannot see
    // yet is not an edge they can extend a selection to.
    const first = scroll.first;
    const last = Math.min(total - 1, first + visibleRows() - 1);
    return direction > 0 ? last : first;
  }

  /** Moves the view by rows; false when the range does not let it move. */
  function stepScroll(direction: -1 | 1, step: number): boolean {
    if (total <= 0) {
      return false;
    }
    const before = model.state.target;
    // The model clamps the position, so it is the one that knows whether the
    // view can still move.
    void seekTo(before + direction * step);
    return model.state.target !== before;
  }

  function createSelection(): RowSelectionController | null {
    if (!scrollEl) {
      return null;
    }
    return new RowSelectionController({
      surface: {
        // A drag that stays inside one row is the browser's native within-line
        // selection, like the desktop view; only a drag to another row becomes
        // a row range.
        mode: 'rows-or-native',
        element: scrollEl,
        keyAt: (clientX, clientY) => {
          const index = rowIndexAtPoint(clientX, clientY);
          return index === null ? null : absoluteIndex(index);
        },
        viewportRect: () => scrollEl.getBoundingClientRect(),
        scrollBy: (direction, step) => stepScroll(direction, step),
        edgeKey: (direction) => edgeIndex(direction),
        endpointText: (key) => rowTextCache.get(key),
        applySelection: (spans) => {
          selectionSpans = spans;
        },
        clearNativeSelection: () => window.getSelection()?.removeAllRanges(),
        onCurrentKeyChange: (absolute) => {
          const row = rows[absolute - loadedFrom];
          if (row) {
            selectedLine = row.num;
          }
        },
        onClick: (absolute) => {
          const row = rows[absolute - loadedFrom];
          if (!row) {
            return;
          }
          selectedLine = row.num;
          dispatch('selectLine', row.num);
        },
        onDoubleClick: (absolute, event) => {
          const row = rows[absolute - loadedFrom];
          if (row) {
            void selectWordAt(event, row);
          }
        },
        onRowGestureEnd: () => {
          // A row drag must not leave a stale native text selection behind.
          window.getSelection()?.removeAllRanges();
        },
        onGestureEnd: (moved) => {
          if (moved) {
            void applyTextSelectionWord();
          }
        },
      },
      onRangeChange: (spans, snapshot) => {
        selectionSpans = spans;
        reportSelection(snapshot);
      },
    });
  }

  $: if (selection) {
    void rows;
    void loadedFrom;
    selection.handleSurfaceFrame();
  }

  function openContextMenu(
    event: MouseEvent,
    index: number,
    row: { num: number; text: string },
  ): void {
    event.preventDefault();
    selectedLine = row.num;
    const clicked = absoluteIndex(index);
    if (!rowIsSelected(selectionSpans, index)) {
      // A press inside the native portion keeps it (the menu then acts on the
      // selected characters); anywhere else the desktop replaces the portion
      // with the whole line, so the stale native selection is dropped too.
      if (!pointerInsideTextSelection(event)) {
        window.getSelection()?.removeAllRanges();
        selection?.selectKey(clicked);
      }
    }
    const snapshot = selection?.snapshot() ?? null;
    const activeSpans = selection?.currentRanges ?? [];
    const covered = rows
      .map((item, offset) => ({ item, absolute: absoluteIndex(offset) }))
      .filter(({ absolute }) => spansContain(activeSpans, absolute));
    const selectionRows =
      covered.length > 0
        ? covered.map(({ item }) => ({ line: item.num, text: item.text }))
        : [{ line: row.num, text: row.text }];
    const sourceSpans: { start: number; end: number }[] = [];
    for (const selected of selectionRows) {
      const previous = sourceSpans[sourceSpans.length - 1];
      if (previous && selected.line === previous.end + 1) {
        previous.end = selected.line;
      } else if (!previous || selected.line !== previous.end) {
        sourceSpans.push({ start: selected.line, end: selected.line });
      }
    }
    const payload: SelectionPayload = {
      focusLine: row.num,
      focusText: row.text,
      spans: sourceSpans,
      lineCount: snapshot?.count ?? selectionRows.length,
      rows: selectionRows,
      // A portion only counts while it stays inside the row that was clicked;
      // the press handler already dropped one that landed outside it.
      portion: currentPortion(row),
    };
    dispatch('contextMenu', {
      x: event.clientX,
      y: event.clientY,
      total,
      ...payload,
    });
  }

  /** Within-row selection of the clicked row, if the native selection is one. */
  function currentPortion(row: { num: number; text: string }): SelectionPayload['portion'] {
    const picked = inlineTextSelection();
    if (!picked || picked.line !== row.num) {
      return null;
    }
    const text = row.text.slice(picked.start, picked.end);
    return text.trim() && text !== row.text ? { line: row.num, text } : null;
  }

  function caretRangeAt(x: number, y: number): Range | null {    const documentWithCaret = document as Document & {
      caretRangeFromPoint?: (clientX: number, clientY: number) => Range | null;
      caretPositionFromPoint?: (
        clientX: number,
        clientY: number,
      ) => { offsetNode: Node; offset: number } | null;
    };
    const caretRange = documentWithCaret.caretRangeFromPoint?.(x, y);
    if (caretRange) {
      return caretRange;
    }
    const caretPosition = documentWithCaret.caretPositionFromPoint?.(x, y);
    if (!caretPosition) {
      return null;
    }
    const range = document.createRange();
    const node = caretPosition.offsetNode;
    const offset =
      node.nodeType === Node.TEXT_NODE
        ? Math.min(caretPosition.offset, node.nodeValue?.length ?? 0)
        : caretPosition.offset;
    range.setStart(node, offset);
    range.collapse(true);
    return range;
  }

  function rangeForOffsets(textElement: HTMLElement, start: number, end: number): Range | null {
    const walker = document.createTreeWalker(textElement, NodeFilter.SHOW_TEXT);
    let offset = 0;
    let startNode: Text | null = null;
    let startOffset = 0;
    let endNode: Text | null = null;
    let endOffset = 0;

    let node = walker.nextNode();
    while (node) {
      const textNode = node as Text;
      const length = textNode.nodeValue?.length ?? 0;
      const nextOffset = offset + length;
      if (!startNode && start <= nextOffset) {
        startNode = textNode;
        startOffset = Math.max(0, start - offset);
      }
      if (!endNode && end <= nextOffset) {
        endNode = textNode;
        endOffset = Math.max(0, end - offset);
        break;
      }
      offset = nextOffset;
      node = walker.nextNode();
    }

    if (!startNode || !endNode) {
      return null;
    }
    const range = document.createRange();
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    return range;
  }

  // Re-rendering the word highlight replaces the row's text nodes, so the
  // native selection is restored from character offsets afterwards.
  async function restoreTextSelection(line: number, start: number, end: number): Promise<void> {
    await tick();
    const textElement = scrollEl?.querySelector<HTMLElement>(
      `.filtered-row[data-line="${line}"] .filtered-text`,
    );
    const range = textElement ? rangeForOffsets(textElement, start, end) : null;
    const domSelection = window.getSelection();
    if (!range || !domSelection) {
      return;
    }
    domSelection.removeAllRanges();
    domSelection.addRange(range);
  }

  // Character offsets of the native selection inside one row's text, or null
  // when it is collapsed or spans rows (that is a row range, not a word).
  function inlineTextSelection(): { line: number; start: number; end: number } | null {
    const domSelection = window.getSelection();
    if (!domSelection || domSelection.rangeCount === 0 || domSelection.isCollapsed) {
      return null;
    }
    const range = domSelection.getRangeAt(0);
    const textElement = filteredTextElement(range.startContainer);
    if (!textElement || textElement !== filteredTextElement(range.endContainer)) {
      return null;
    }
    const line = Number(textElement.closest<HTMLElement>('.filtered-row')?.dataset.line);
    if (!Number.isFinite(line)) {
      return null;
    }
    const start = textOffsetAt(textElement, range.startContainer, range.startOffset);
    const end = textOffsetAt(textElement, range.endContainer, range.endOffset);
    return end > start ? { line, start, end } : null;
  }

  function filteredTextElement(node: Node): HTMLElement | null {
    const element =
      node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
    return element?.closest<HTMLElement>('.filtered-text') ?? null;
  }

  /**
   * True when the press landed inside this view's native text selection. The
   * desktop keeps a portion selection on such a right press and replaces it
   * with the whole line otherwise.
   */
  function pointerInsideTextSelection(event: MouseEvent): boolean {
    const domSelection = window.getSelection();
    if (!domSelection || domSelection.rangeCount === 0 || domSelection.isCollapsed) {
      return false;
    }
    const caret = caretRangeAt(event.clientX, event.clientY);
    if (!caret) {
      return false;
    }
    try {
      const range = domSelection.getRangeAt(0);
      return range.comparePoint(caret.startContainer, caret.startOffset) === 0;
    } catch {
      return false;
    }
  }

  function textOffsetAt(textElement: HTMLElement, container: Node, offset: number): number {
    const before = document.createRange();
    before.selectNodeContents(textElement);
    before.setEnd(container, offset);
    return before.toString().length;
  }

  // A within-row drag selection highlights its matches on release, like a
  // double click on a word does.
  async function applyTextSelectionWord(): Promise<void> {
    if ((selection?.currentRanges.length ?? 0) > 0) {
      return;
    }
    const picked = inlineTextSelection();
    if (!picked) {
      return;
    }
    const row = rows.find((item) => item.num === picked.line);
    const word = row ? selectionWord(row.text.slice(picked.start, picked.end)) : '';
    if (!word) {
      return;
    }
    if (word !== highlightWord) {
      dispatch('wordHighlight', word);
    }
    await restoreTextSelection(picked.line, picked.start, picked.end);
  }

  async function selectWordAt(event: MouseEvent, row: { num: number; text: string }): Promise<void> {
    if (event.button !== 0) {
      return;
    }
    // Pointer capture retargets mouse events to the scroll container, so the
    // event target is not necessarily the text span; hit-test the coordinates.
    const target = event.target as HTMLElement | null;
    const textElement =
      (document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null)?.closest<HTMLElement>(
        '.filtered-text',
      ) ?? target?.closest<HTMLElement>('.filtered-text');
    if (!textElement) {
      return;
    }
    const caretRange = caretRangeAt(event.clientX, event.clientY);
    if (!caretRange || !textElement.contains(caretRange.startContainer)) {
      return;
    }

    const beforeCaret = document.createRange();
    beforeCaret.selectNodeContents(textElement);
    beforeCaret.setEnd(caretRange.startContainer, caretRange.startOffset);
    const clickIndex = beforeCaret.toString().length;
    const clickChar = row.text.slice(clickIndex).match(/^./u)?.[0] ?? '';
    if (!clickChar || !/[\p{L}\p{N}\p{Pc}]/u.test(clickChar)) {
      dispatch('wordHighlight', '');
      return;
    }

    const startMatch = row.text.slice(0, clickIndex).match(/[\p{L}\p{N}\p{Pc}]+$/u);
    const endMatch = row.text.slice(clickIndex).match(/^[\p{L}\p{N}\p{Pc}]+/u);
    const start = startMatch ? clickIndex - startMatch[0].length : clickIndex;
    const end = clickIndex + (endMatch?.[0].length ?? 0);
    if (end <= start) {
      dispatch('wordHighlight', '');
      return;
    }

    event.preventDefault();
    dispatch('wordHighlight', row.text.slice(start, end));
    await restoreTextSelection(row.num, start, end);
  }

  // A press inside an existing text selection starts a browser drag of it
  // instead of a new selection, which would make the row gesture below dead
  // until the next press. A log view has nothing to drag to.
  function preventTextDrag(event: DragEvent): void {
    event.preventDefault();
  }

  onMount(() => {
    resizeObserver = new ResizeObserver(() => {
      // Hidden panes measure 0: the reactive activation block re-measures when
      // the tab becomes visible again.
      if (!scrollEl || !active) {
        return;
      }
      viewportHeight = scrollEl.clientHeight;
      updateColumns();
      // A taller or shorter pane changes how many rows the window has to cover.
      model.setVisible(visibleRows());
      sync();
      void seekTo(scroll.target);
    });
    if (scrollEl) {
      resizeObserver.observe(scrollEl);
      scrollEl.addEventListener('wheel', onWheel, { passive: false });
      scrollEl.addEventListener('dragstart', preventTextDrag);
      viewportHeight = scrollEl.clientHeight;
      updateColumns();
      model.setVisible(visibleRows());
      sync();
    }

    // xterm re-measures when the device pixel ratio changes, and the row
    // height here follows the same formula, so a window moved to a display
    // with another scale has to re-derive it too.
    let dprQuery: MediaQueryList | null = null;
    function onDprChange(): void {
      dpr = window.devicePixelRatio;
      watchDpr();
    }
    function watchDpr(): void {
      dprQuery?.removeEventListener('change', onDprChange);
      dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      dprQuery.addEventListener('change', onDprChange);
    }
    watchDpr();

    // A webfont that resolves after the first paint changes the em box, and
    // with it the row height.
    void document.fonts?.ready.then(() => {
      fontBox = measureFont(fontSize, fontFamily);
      updateColumns();
    });

    selection = createSelection();
    selection?.attach();
    const handle = {
      get state() {
        return model.state;
      },
      get loadedRows() {
        return rows.length;
      },
      seek: (index: number) => seekTo(index),
    };
    (window as any).__kloggFiltered = handle;
    return () => {
      // A closed pane must not leave its state behind for a test to read.
      if ((window as any).__kloggFiltered === handle) {
        delete (window as any).__kloggFiltered;
      }
      resizeObserver?.disconnect();
      resizeObserver = null;
      selection?.detach();
      selection = null;
      scrollEl?.removeEventListener('wheel', onWheel);
      scrollEl?.removeEventListener('dragstart', preventTextDrag);
      dprQuery?.removeEventListener('change', onDprChange);
      if (wheelFrame) {
        window.cancelAnimationFrame(wheelFrame);
      }
      if (wheelIdle) {
        window.clearTimeout(wheelIdle);
      }
    };
  });

  $: {
    void fileId;
    void searchId;
    void visibility;
    void projectionRevision;
    void displayLimit;
    if (active) {
      // A hidden pane keeps the rows it has; becoming visible re-reads the
      // window with the current size, colours and highlight state.
      if (scrollEl) {
        viewportHeight = scrollEl.clientHeight;
        updateColumns();
        model.setVisible(visibleRows());
        sync();
      }
      void loadCount();
    }
  }
</script>

<div class="filtered-view">
  <div class="filtered-body">
    <div
      class="filtered-scroll"
      bind:this={scrollEl}
      role="listbox"
      aria-label={$t('filter.results')}
      tabindex="-1"
      style={`font-size:${fontSize}px; font-family:${fontFamily}; font-weight:${boldFont ? 700 : 400}`}
      on:keydown={onKeyDown}
    >
      {#if loading && rows.length === 0}
        <div class="filtered-empty">{$t('common.loading')}</div>
      {:else if total === 0 && searching}
        <div class="filtered-empty">{$t('filter.searching')}</div>
      {:else if total === 0}
        <div class="filtered-empty">
          <p>
            {searchId === null
              ? visibility === 'marks'
                ? $t('filter.noMarks')
                : $t('filter.noSearch')
              : $t('filter.noMatches')}
          </p>
          {#if searchId === null && visibility === 'marks'}
            <p class="filtered-empty-hint">{$t('filter.noMarksHint')}</p>
            <Button variant="solid" size="sm" on:click={() => dispatch('requestVisibility', 'matches')}>
              {$t('filter.showMatches')}
            </Button>
          {:else if searchId === null}
            <p class="filtered-empty-hint">{$t('filter.noSearchHint')}</p>
          {:else if visibility === 'matches'}
            <p class="filtered-empty-hint">{$t('filter.noMatchesHint')}</p>
            <Button variant="solid" size="sm" on:click={() => dispatch('requestVisibility', 'marks')}>
              {$t('filter.showMarks')}
            </Button>
          {/if}
        </div>
      {:else}
        {#each rendered as row, offset (row.num)}
          <div
            class="filtered-row"
            class:composite={(segments?.length ?? 0) > 0}
            class:no-num={!showLineNumbers}
            role="option"
            aria-selected={rowIsSelected(selectionSpans, renderStart + offset)}
            aria-setsize={total}
            aria-posinset={loadedFrom + renderStart + offset + 1}
            tabindex="-1"
            data-line={row.num}
            data-index={renderStart + offset}
            class:wrapped={wrap}
            class:marked={(row.flags & LineFlagMark) !== 0}
            class:selected={rowIsSelected(selectionSpans, renderStart + offset)}
            class:current={selectedLine === row.num}
            style={wrap
              ? `height:${rowHeightFor(row, effectiveColumns)}px;line-height:${rowHeight}px`
              : `height:${rowHeight}px;line-height:${rowHeight}px`}
            on:contextmenu={(event) => openContextMenu(event, renderStart + offset, row)}
            title={$t('filter.lineTitle', { line: row.num + 1 })}
          >
            <span class="filtered-flags">
              {#if row.flags & LineFlagMark}<span class="flag mark">●</span>{/if}
              {#if row.flags & LineFlagEvent}<span class="flag event">▮</span>{/if}
            </span>
            {#if showLineNumbers}
              <span class="filtered-num">{row.num + 1}</span>
            {/if}
            {#if segments?.length}
              <span class="filtered-origin" title={segmentOriginLabel(segments, row.num)}>
                {segmentOriginLabel(segments, row.num)}
              </span>
            {/if}
            <span class="filtered-text">{@html highlight(
                row.text,
                row.chunks,
                highlightWord,
                ansiProcessing,
                palette,
                quickDefs,
              )}</span>
          </div>
        {/each}
      {/if}
    </div>
    <Minimap
      {api}
      {active}
      {fileId}
      searchId={searchId}
      total={total}
      first={scroll.target}
      visible={visibleRows()}
      frameRevision={projectionRevision}
      {palette}
      space="projection"
      projectionLines={searchId === null ? allMarks : null}
      on:seek={(event) => seekTo(event.detail)}
    />
  </div>
</div>
