<script lang="ts">
  import { createEventDispatcher, onMount } from 'svelte';
  import { t } from '../lib/i18n';
  import {
    MAX_SEARCH_CONTEXT_LINES,
    normalizeContextCount,
    type SearchContextMode,
  } from '../lib/search-context';

  export let mode: SearchContextMode = 'none';
  export let count = 0;
  export let disabled = false;

  const dispatch = createEventDispatcher<{
    contextChange: { mode: SearchContextMode; count: number };
  }>();

  const ROW = 28;
  const NONE_INDEX = 3;
  const MODE_ORDER: SearchContextMode[] = ['before', 'after', 'around', 'none'];
  const COUNT_VALUES = Array.from(
    { length: MAX_SEARCH_CONTEXT_LINES },
    (_, index) => index + 1,
  );
  const MODE_LABEL_KEYS: Record<SearchContextMode, string> = {
    before: 'search.contextBefore',
    after: 'search.contextAfter',
    around: 'search.contextAround',
    none: 'search.contextNone',
  };
  const SHORT_LABEL_KEYS: Record<SearchContextMode, string> = {
    before: 'search.contextShortBefore',
    after: 'search.contextShortAfter',
    around: 'search.contextShortAround',
    none: 'search.contextNone',
  };

  function modeIndexOf(value: SearchContextMode): number {
    const index = MODE_ORDER.indexOf(value);
    return index >= 0 ? index : NONE_INDEX;
  }

  function countIndexOf(value: unknown): number {
    const normalized = normalizeContextCount(value);
    return normalized > 0 ? normalized - 1 : 0;
  }

  let open = false;
  let mounted = false;
  let modeIndex = modeIndexOf(mode);
  let countIndex = countIndexOf(count);
  let rootEl: HTMLDivElement;
  let triggerEl: HTMLButtonElement;
  let modeScroller: HTMLDivElement;
  let countScroller: HTMLDivElement;
  let popoverStyle = '';

  const frame = { mode: 0, count: 0 };
  const targetIndex = { mode: modeIndex, count: countIndex };
  const wheelAccumulator = { mode: 0, count: 0 };

  $: activeMode = MODE_ORDER[modeIndex] ?? 'none';
  $: active = activeMode !== 'none';
  $: triggerText = active
    ? `${$t(SHORT_LABEL_KEYS[activeMode])}${countIndex + 1}`
    : $t('search.contextButton');
  $: if (disabled) {
    open = false;
  }
  $: if (mounted) {
    syncFromProps(mode, count);
  }

  function currentIndex(kind: 'mode' | 'count'): number {
    return kind === 'mode' ? modeIndex : countIndex;
  }

  function scrollerFor(kind: 'mode' | 'count'): HTMLDivElement {
    return kind === 'mode' ? modeScroller : countScroller;
  }

  function setLocalIndex(kind: 'mode' | 'count', index: number): void {
    if (kind === 'mode') {
      modeIndex = index;
    } else {
      countIndex = index;
    }
  }

  function dispatchContext(): void {
    dispatch('contextChange', {
      mode: MODE_ORDER[modeIndex] ?? 'none',
      count: countIndex + 1,
    });
  }

  function syncFromProps(nextMode: SearchContextMode, nextCount: number): void {
    const nextModeIndex = modeIndexOf(nextMode);
    const nextCountIndex = countIndexOf(nextCount);
    if (nextModeIndex !== modeIndex) {
      stopAnimation('mode');
      targetIndex.mode = nextModeIndex;
      modeIndex = nextModeIndex;
      if (modeScroller) {
        modeScroller.scrollTop = 0;
      }
    }
    if (nextCountIndex !== countIndex) {
      stopAnimation('count');
      targetIndex.count = nextCountIndex;
      countIndex = nextCountIndex;
      if (countScroller) {
        countScroller.scrollTop = nextCountIndex * ROW;
      }
    }
  }

  function stopAnimation(kind: 'mode' | 'count'): void {
    if (frame[kind]) {
      cancelAnimationFrame(frame[kind]);
      frame[kind] = 0;
    }
    const scroller = scrollerFor(kind);
    if (scroller) {
      scroller.style.scrollSnapType = '';
    }
    wheelAccumulator[kind] = 0;
  }

  function animateTo(kind: 'mode' | 'count', index: number): void {
    const scroller = scrollerFor(kind);
    targetIndex[kind] = index;
    // The four mode choices are always fully visible; only the count wheel
    // scrolls to bring its selected number to the center.
    if (kind === 'mode') {
      return;
    }
    if (!mounted || !scroller) {
      return;
    }
    if (frame[kind]) {
      cancelAnimationFrame(frame[kind]);
      frame[kind] = 0;
    }
    const end = index * ROW;
    const start = scroller.scrollTop;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (Math.abs(end - start) < 0.5 || reduceMotion) {
      scroller.style.scrollSnapType = '';
      scroller.scrollTop = end;
      return;
    }
    // Disable native snapping while the frame animation owns scrollTop;
    // otherwise Chromium can snap between two animation frames.
    scroller.style.scrollSnapType = 'none';
    const distance = Math.abs(end - start) / ROW;
    const duration = Math.min(220, Math.max(70, 70 + distance * 30));
    const startedAt = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      scroller.scrollTop = start + (end - start) * eased;
      if (progress < 1) {
        frame[kind] = requestAnimationFrame(tick);
      } else {
        frame[kind] = 0;
        scroller.scrollTop = end;
        scroller.style.scrollSnapType = '';
      }
    };
    frame[kind] = requestAnimationFrame(tick);
  }

  function chooseIndex(kind: 'mode' | 'count', index: number): void {
    if (disabled) {
      return;
    }
    const limit = kind === 'mode' ? MODE_ORDER.length - 1 : COUNT_VALUES.length - 1;
    const next = Math.min(limit, Math.max(0, index));
    const changed = next !== currentIndex(kind);
    if (changed) {
      setLocalIndex(kind, next);
    }
    animateTo(kind, next);
    if (changed) {
      dispatchContext();
    }
  }

  function stepIndex(kind: 'mode' | 'count', delta: number): void {
    if (disabled) {
      return;
    }
    const limit = kind === 'mode' ? MODE_ORDER.length - 1 : COUNT_VALUES.length - 1;
    const next = Math.min(limit, Math.max(0, currentIndex(kind) + delta));
    if (next !== currentIndex(kind)) {
      chooseIndex(kind, next);
    }
  }

  function onWheel(kind: 'mode' | 'count', event: WheelEvent): void {
    if (disabled) {
      return;
    }
    event.preventDefault();
    let delta = event.deltaY;
    if (event.deltaMode === 1) {
      delta *= 32;
    } else if (event.deltaMode === 2) {
      delta *= ROW * 3;
    }
    if (delta === 0) {
      return;
    }
    // Mouse-wheel notches move one row each. Smaller trackpad deltas are
    // accumulated so a single gesture still advances at a controlled pace.
    if (Math.abs(delta) >= 48) {
      wheelAccumulator[kind] = 0;
      stepIndex(kind, Math.sign(delta));
      return;
    }
    wheelAccumulator[kind] += delta;
    const steps = Math.trunc(wheelAccumulator[kind] / 18);
    if (steps !== 0) {
      wheelAccumulator[kind] -= steps * 18;
      stepIndex(kind, Math.max(-3, Math.min(3, steps)));
    }
  }

  function onScroll(kind: 'mode' | 'count'): void {
    // Programmatic animation scrolls fire this event too. Their target was
    // already selected and dispatched, so do not feed intermediate frames back.
    if (frame[kind]) {
      return;
    }
    if (kind === 'mode') {
      return;
    }
    const scroller = scrollerFor(kind);
    if (!scroller) {
      return;
    }
    const limit = COUNT_VALUES.length - 1;
    const candidate = Math.min(limit, Math.max(0, Math.round(scroller.scrollTop / ROW)));
    if (candidate === currentIndex(kind)) {
      return;
    }
    setLocalIndex(kind, candidate);
    targetIndex[kind] = candidate;
    dispatchContext();
  }

  function onKeyDown(kind: 'mode' | 'count', event: KeyboardEvent): void {
    let delta = 0;
    let absolute: number | null = null;
    let pageStep: number | null = null;
    if (event.key === 'ArrowUp') {
      delta = -1;
    } else if (event.key === 'ArrowDown') {
      delta = 1;
    } else if (event.key === 'PageUp') {
      pageStep = -5;
    } else if (event.key === 'PageDown') {
      pageStep = 5;
    } else if (event.key === 'Home') {
      absolute = 0;
    } else if (event.key === 'End') {
      absolute = kind === 'mode' ? MODE_ORDER.length - 1 : COUNT_VALUES.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const current = currentIndex(kind);
    if (absolute !== null) {
      chooseIndex(kind, absolute);
    } else {
      chooseIndex(kind, current + (pageStep ?? delta));
    }
  }

  function onWheelPointerDown(kind: 'mode' | 'count', event: PointerEvent): void {
    // Let touch scrolling take ownership from an in-flight wheel animation.
    if (event.pointerType !== 'mouse') {
      stopAnimation(kind);
    }
  }

  function onDocumentPointerDown(event: PointerEvent): void {
    if (open && rootEl && !rootEl.contains(event.target as Node)) {
      open = false;
    }
  }

  function onDocumentKeyDown(event: KeyboardEvent): void {
    if (open && event.key === 'Escape') {
      event.preventDefault();
      open = false;
      triggerEl?.focus();
    }
  }

  function placePopover(): void {
    const rect = triggerEl?.getBoundingClientRect();
    if (!rect) {
      return;
    }
    const width = 176;
    const center = rect.left + rect.width / 2;
    const left = Math.min(
      Math.max(8, center - width / 2),
      Math.max(8, window.innerWidth - width - 8),
    );
    const bottom = Math.max(8, window.innerHeight - rect.top + 6);
    popoverStyle = `left:${Math.round(left)}px;bottom:${Math.round(bottom)}px;`;
  }

  function onViewportResize(): void {
    if (open) {
      placePopover();
    }
  }

  function togglePopover(): void {
    open = !open;
    if (open) {
      placePopover();
    }
  }

  onMount(() => {
    const onModeWheel = (event: WheelEvent) => onWheel('mode', event);
    const onCountWheel = (event: WheelEvent) => onWheel('count', event);
    const onModeScroll = () => onScroll('mode');
    const onCountScroll = () => onScroll('count');
    modeScroller.addEventListener('wheel', onModeWheel, { passive: false });
    countScroller.addEventListener('wheel', onCountWheel, { passive: false });
    modeScroller.addEventListener('scroll', onModeScroll, { passive: true });
    countScroller.addEventListener('scroll', onCountScroll, { passive: true });
    targetIndex.mode = modeIndex;
    targetIndex.count = countIndex;
    modeScroller.scrollTop = 0;
    countScroller.scrollTop = countIndex * ROW;
    mounted = true;
    window.addEventListener('pointerdown', onDocumentPointerDown, true);
    window.addEventListener('keydown', onDocumentKeyDown);
    window.addEventListener('resize', onViewportResize);
    return () => {
      window.removeEventListener('pointerdown', onDocumentPointerDown, true);
      window.removeEventListener('keydown', onDocumentKeyDown);
      window.removeEventListener('resize', onViewportResize);
      modeScroller.removeEventListener('wheel', onModeWheel);
      countScroller.removeEventListener('wheel', onCountWheel);
      modeScroller.removeEventListener('scroll', onModeScroll);
      countScroller.removeEventListener('scroll', onCountScroll);
      stopAnimation('mode');
      stopAnimation('count');
    };
  });
</script>

<div class="search-context" bind:this={rootEl}>
  <button
    class="ghost compact search-context-trigger"
    class:active
    class:is-open={open}
    type="button"
    title={$t('search.contextTitle')}
    aria-label={$t('search.contextTitle')}
    aria-haspopup="dialog"
    aria-expanded={open}
    bind:this={triggerEl}
    {disabled}
    on:click={togglePopover}
  >
    {triggerText}
  </button>

  <div
    class="search-context-popover"
    class:open
    class:is-none={!active}
    role="dialog"
    aria-label={$t('search.contextTitle')}
    aria-hidden={!open}
    style={popoverStyle}
  >
    <div class="search-context-hint">{$t('search.contextHint')}</div>
    <div class="search-context-wheels">
      <div class="search-context-column search-context-mode-column">
        <div
          class="search-context-wheel"
          role="listbox"
          aria-label={$t('search.contextModeLabel')}
          aria-activedescendant={`context-mode-${modeIndex}`}
          tabindex="0"
          bind:this={modeScroller}
          on:keydown={(event) => onKeyDown('mode', event)}
          on:pointerdown={(event) => onWheelPointerDown('mode', event)}
        >
          {#each MODE_ORDER as contextMode, index (contextMode)}
            <button
              class="search-context-option"
              class:selected={modeIndex === index}
              id={`context-mode-${index}`}
              type="button"
              role="option"
              aria-selected={modeIndex === index}
              tabindex="-1"
              data-mode={contextMode}
              {disabled}
              on:click={() => chooseIndex('mode', index)}
            >{$t(MODE_LABEL_KEYS[contextMode])}</button>
          {/each}
        </div>
      </div>
      <div class="search-context-column search-context-count-column">
        <div
          class="search-context-wheel"
          role="listbox"
          aria-label={$t('search.contextCountTitle')}
          aria-activedescendant={`context-count-${countIndex}`}
          tabindex="0"
          bind:this={countScroller}
          on:keydown={(event) => onKeyDown('count', event)}
          on:pointerdown={(event) => onWheelPointerDown('count', event)}
        >
          <div class="search-context-spacer" aria-hidden="true"></div>
          {#each COUNT_VALUES as value, index (value)}
            <button
              class="search-context-option"
              class:selected={countIndex === index}
              id={`context-count-${index}`}
              type="button"
              role="option"
              aria-selected={countIndex === index}
              tabindex="-1"
              data-count={value}
              {disabled}
              on:click={() => chooseIndex('count', index)}
            >{value}</button>
          {/each}
          <div class="search-context-spacer" aria-hidden="true"></div>
        </div>
      </div>
    </div>
  </div>
</div>
