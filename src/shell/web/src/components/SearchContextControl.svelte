<script lang="ts">
  import { createEventDispatcher, onMount, tick } from 'svelte';
  import { t } from '../lib/i18n';
  import {
    MAX_SEARCH_CONTEXT_LINES,
    normalizeContextCount,
    type SearchContextMode,
  } from '../lib/search-context';
  import Icon from '../ui/Icon.svelte';

  export let mode: SearchContextMode = 'none';
  export let count = 0;
  export let disabled = false;

  const dispatch = createEventDispatcher<{
    contextChange: { mode: SearchContextMode; count: number };
  }>();

  const VISIBLE_ROWS = 5;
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
  let modeList: HTMLDivElement;
  let countList: HTMLDivElement;
  let popoverStyle = '';
  // Digits typed on the count list jump to that number.
  let typed = '';
  let typedTimer = 0;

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
      modeIndex = nextModeIndex;
    }
    if (nextCountIndex !== countIndex) {
      countIndex = nextCountIndex;
      void revealSelected('count');
    }
  }

  /** Keeps the selected row of a list in view; the count list is 1000 rows long. */
  async function revealSelected(kind: 'mode' | 'count'): Promise<void> {
    await tick();
    const list = kind === 'mode' ? modeList : countList;
    list
      ?.querySelector<HTMLElement>('.search-context-option.selected')
      ?.scrollIntoView({ block: 'center' });
  }

  function chooseIndex(kind: 'mode' | 'count', index: number): void {
    if (disabled) {
      return;
    }
    const limit = kind === 'mode' ? MODE_ORDER.length - 1 : COUNT_VALUES.length - 1;
    const next = Math.min(limit, Math.max(0, index));
    if (next === currentIndex(kind)) {
      return;
    }
    setLocalIndex(kind, next);
    dispatchContext();
    void revealSelected(kind);
  }

  function onKeyDown(kind: 'mode' | 'count', event: KeyboardEvent): void {
    const current = currentIndex(kind);
    const limit = kind === 'mode' ? MODE_ORDER.length - 1 : COUNT_VALUES.length - 1;
    let next: number | null = null;
    switch (event.key) {
      case 'ArrowUp':
        next = current - 1;
        break;
      case 'ArrowDown':
        next = current + 1;
        break;
      case 'PageUp':
        next = current - VISIBLE_ROWS;
        break;
      case 'PageDown':
        next = current + VISIBLE_ROWS;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = limit;
        break;
      default: {
        const isDigit = /^[0-9]$/.test(event.key);
        if (kind !== 'count' || !isDigit || event.ctrlKey || event.metaKey || event.altKey) {
          return;
        }
        window.clearTimeout(typedTimer);
        typed += event.key;
        typedTimer = window.setTimeout(() => (typed = ''), 800);
        let value = Number.parseInt(typed, 10);
        if (value > MAX_SEARCH_CONTEXT_LINES) {
          // A number past the end starts over with the digit just typed.
          typed = event.key;
          value = Number.parseInt(typed, 10);
        }
        next = value - 1;
        break;
      }
    }
    event.preventDefault();
    event.stopPropagation();
    if (next !== null) {
      chooseIndex(kind, next);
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

  async function togglePopover(): Promise<void> {
    open = !open;
    if (open) {
      placePopover();
      await tick();
      void revealSelected('count');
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

  onMount(() => {
    mounted = true;
    window.addEventListener('pointerdown', onDocumentPointerDown, true);
    window.addEventListener('keydown', onDocumentKeyDown);
    window.addEventListener('resize', onViewportResize);
    return () => {
      window.removeEventListener('pointerdown', onDocumentPointerDown, true);
      window.removeEventListener('keydown', onDocumentKeyDown);
      window.removeEventListener('resize', onViewportResize);
      window.clearTimeout(typedTimer);
    };
  });
</script>

<div class="search-context" bind:this={rootEl}>
  <button
    class="search-context-trigger ui-quiet-trigger"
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
    <Icon name="chevron-down" size={12} class="trigger-chevron" />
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
    {#if open}
      <div class="search-context-columns">
        <div class="search-context-column search-context-mode-column">
          <div
            class="search-context-list"
            role="listbox"
            aria-label={$t('search.contextModeLabel')}
            tabindex="0"
            bind:this={modeList}
            on:keydown={(event) => onKeyDown('mode', event)}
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
            class="search-context-list"
            role="listbox"
            aria-label={$t('search.contextCountTitle')}
            tabindex="0"
            bind:this={countList}
            on:keydown={(event) => onKeyDown('count', event)}
          >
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
          </div>
        </div>
      </div>
    {/if}
  </div>
</div>
