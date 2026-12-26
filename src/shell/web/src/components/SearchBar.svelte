<script lang="ts">
  import { createEventDispatcher, onMount, tick } from 'svelte';
  import { t } from '../lib/i18n';
  import type { SearchChip } from '../lib/types';
  import { normalizeContextCount, type SearchContextMode } from '../lib/search-context';
  import SearchContextControl from './SearchContextControl.svelte';
  import Icon from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import MenuSelect from '../ui/MenuSelect.svelte';
  import Toggle from '../ui/Toggle.svelte';
  import SearchHistoryPanel from './SearchHistoryPanel.svelte';

  export let visibility = 'marks-matches';
  export let pattern = '';
  export let regex = true;
  export let caseSensitive = false;
  export let invert = false;
  export let running = false;
  // A live refresh must not flash the progress indicator while the previous
  // result set is still on screen.
  export let quiet = false;
  export let progress = 0;
  export let totalMatches = 0;
  export let disabled = false;
  export let history: string[] = [];
  export let chipMode = false;
  export let chips: SearchChip[] = [];
  export let liveSearch = true;
  /** Static snapshots can search normally, but cannot refresh on growth. */
  export let liveDisabled = false;
  export let contextMode: SearchContextMode = 'none';
  export let contextCount = 0;

  const dispatch = createEventDispatcher<{
    run: void;
    stop: void;
    clear: void;
    visibilityChange: string;
    historyClear: void;
    historyRemove: string;
    historyPick: string;
    historyRefresh: void;
    liveSearchChange: boolean;
    chipAdd: { text: string; negate: boolean };
    chipRemove: number;
    chipEdit: { index: number; text: string };
    contextChange: { mode: SearchContextMode; count: number };
    prevMatch: void;
    nextMatch: void;
  }>();

  let historyOpen = false;
  let historyStyle = '';
  let chipInput = '';
  let chipNegate = false;
  let editingIndex = -1;
  let editingValue = '';
  let editInputEl: HTMLInputElement | null = null;
  let comboEl: HTMLDivElement;
  let searchbarEl: HTMLDivElement;

  function onDocumentPointerDown(event: PointerEvent): void {
    if (comboEl && !comboEl.contains(event.target as Node)) {
      historyOpen = false;
    }
  }

  function placeHistory(): void {
    const combo = comboEl?.getBoundingClientRect();
    const bar = searchbarEl?.getBoundingClientRect() ?? combo;
    if (!combo || !bar) {
      return;
    }
    const width = Math.max(260, combo.width);
    const left = Math.max(8, Math.round(combo.left - (width - combo.width) / 2));
    const top = bar.bottom + 4;
    const maxHeight = Math.max(120, window.innerHeight - top - 8);
    historyStyle = `left:${left}px;width:${width}px;top:${top}px;max-height:${maxHeight}px;`;
  }

  function toggleHistory(): void {
    if (historyOpen) {
      historyOpen = false;
      return;
    }
    // The pane re-reads the global history here, so the searches other panes
    // ran since the last look are in the list this panel opens with.
    dispatch('historyRefresh');
    historyOpen = true;
    placeHistory();
  }

  function onViewportResize(): void {
    if (historyOpen) {
      placeHistory();
    }
  }

  onMount(() => {
    window.addEventListener('pointerdown', onDocumentPointerDown, true);
    window.addEventListener('resize', onViewportResize);
    return () => {
      window.removeEventListener('pointerdown', onDocumentPointerDown, true);
      window.removeEventListener('resize', onViewportResize);
    };
  });

  $: infoText = running && !quiet
    ? $t('search.searching', { percent: Math.round(progress * 100) })
    : totalMatches > 0
      ? $t('search.matches', { count: totalMatches.toLocaleString() })
      : '';

  $: canRun = chipMode ? chips.length > 0 : !!pattern.trim();

  // The dots repeat the gutter flag colours, so a combination says what it is
  // made of without reading the label.
  $: visibilityOptions = [
    { value: 'marks-matches', label: $t('search.marksMatches'), dots: ['var(--mark)', 'var(--mauve)'] },
    {
      value: 'marks-matches-events',
      label: $t('search.marksMatchesEvents'),
      dots: ['var(--mark)', 'var(--mauve)', 'var(--yellow-ink)'],
    },
    { value: 'marks', label: $t('search.marks'), dots: ['var(--mark)'] },
    { value: 'matches', label: $t('search.matchesOnly'), dots: ['var(--mauve)'] },
    { value: 'events', label: $t('search.events'), dots: ['var(--yellow-ink)'] },
  ];

  function changeVisibility(): void {
    dispatch('visibilityChange', visibility);
  }

  function pickHistory(value: string): void {
    historyOpen = false;
    dispatch('historyPick', value);
  }

  function chipText(chip: SearchChip): string {
    if (chip.type === 'raw') {
      return chip.terms.join('');
    }
    if (chip.type === 'not') {
      return `NOT ${chip.terms[0] ?? ''}`;
    }
    if (chip.type === 'notAnd') {
      return `NOT (${chip.terms.join(' & ')})`;
    }
    return chip.terms.join(' & ');
  }

  /**
   * Text the inline editor is seeded with: the terms only. The NOT prefix is
   * part of the chip type, so editing it would turn the prefix into a term.
   */
  function chipEditText(chip: SearchChip): string {
    return chip.terms.join(' & ');
  }

  async function beginChipEdit(index: number, chip: SearchChip): Promise<void> {
    if (disabled) {
      return;
    }
    editingIndex = index;
    editingValue = chipEditText(chip);
    await tick();
    editInputEl?.focus();
    editInputEl?.select();
  }

  function commitChipEdit(): void {
    if (editingIndex < 0) {
      return;
    }
    const index = editingIndex;
    editingIndex = -1;
    dispatch('chipEdit', { index, text: editingValue });
  }

  function cancelChipEdit(): void {
    editingIndex = -1;
  }

  function submitChip(): void {
    const text = chipInput.trim();
    if (!text) {
      return;
    }
    dispatch('chipAdd', { text, negate: chipNegate });
    chipInput = '';
    chipNegate = false;
  }

  function contextChanged(
    event: CustomEvent<{ mode: SearchContextMode; count: number }>,
  ): void {
    contextMode = event.detail.mode;
    contextCount = normalizeContextCount(event.detail.count);
    dispatch('contextChange', { mode: contextMode, count: contextCount });
  }
</script>

<div class="searchbar" bind:this={searchbarEl}>
  <MenuSelect
    class="visibility"
    label={$t('search.visibilityTitle')}
    value={visibility}
    options={visibilityOptions}
    {disabled}
    on:change={(event) => {
      visibility = event.detail;
      changeVisibility();
    }}
  />

  <div class="search-options" role="group" aria-label={$t('search.optionsLabel')}>
    <Toggle
      class="toggle"
      label={$t('search.case')}
      pressed={caseSensitive}
      {disabled}
      on:change={(event) => (caseSensitive = event.detail)}>Aa</Toggle
    >
    <Toggle
      class="toggle"
      label={$t('search.regex')}
      pressed={regex}
      {disabled}
      on:change={(event) => (regex = event.detail)}>.*</Toggle
    >
    <Toggle
      class="toggle"
      label={$t('search.invert')}
      pressed={invert}
      {disabled}
      on:change={(event) => (invert = event.detail)}>!</Toggle
    >
    <Toggle
      class="toggle live-toggle"
      label={$t(liveDisabled ? 'search.liveUnavailable' : 'search.liveTitle')}
      pressed={liveSearch}
      disabled={disabled || liveDisabled}
      on:change={(event) => dispatch('liveSearchChange', event.detail)}
    >
      <Icon name="refresh" size={13} />
    </Toggle>
  </div>

  <SearchContextControl
    mode={contextMode}
    count={contextCount}
    {disabled}
    on:contextChange={contextChanged}
  />

  <div class="search-combo" bind:this={comboEl}>
    {#if chipMode}
      <div class="chip-entry" class:has-chips={chips.length > 0}>
        {#if chips.length}
          <IconButton
            class="chip-clear"
            icon="x"
            size="sm"
            iconSize={12}
            label={$t('search.clearChips')}
            on:click={() => dispatch('clear')}
          />
          <div class="chip-list">
            {#each chips as chip, index (chip.id)}
              <span class="search-chip {chip.type}" title={chipText(chip)}>
                {#if editingIndex === index}
                  <input
                    class="search-chip-edit"
                    type="text"
                    spellcheck="false"
                    bind:value={editingValue}
                    bind:this={editInputEl}
                    on:keydown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        commitChipEdit();
                      } else if (event.key === 'Escape') {
                        event.preventDefault();
                        cancelChipEdit();
                      }
                    }}
                    on:blur={cancelChipEdit}
                  />
                {:else}
                  <button
                    type="button"
                    class="search-chip-label"
                    title={$t('search.chipEdit')}
                    on:click={() => void beginChipEdit(index, chip)}
                  >{chipText(chip)}</button>
                {/if}
                <button
                  class="search-chip-remove"
                  title={$t('search.chipRemove')}
                  aria-label={$t('search.chipRemove')}
                  disabled={disabled}
                  on:click={() => dispatch('chipRemove', index)}
                >
                  <Icon name="x" size={11} />
                </button>
              </span>
            {/each}
          </div>
        {/if}
        <div class="chip-new">
          <button
            class="chip-not"
            class:active={chipNegate}
            title={$t('search.chipNotTitle')}
            disabled={disabled}
            on:click={() => (chipNegate = !chipNegate)}
          >NOT</button>
          <input
            class="chip-input"
            type="text"
            spellcheck="false"
            placeholder={$t('search.chipPlaceholder')}
            bind:value={chipInput}
            disabled={disabled}
            on:keydown={(event) => event.key === 'Enter' && submitChip()}
          />
        </div>
      </div>
    {:else}
      <div class="search-entry">
        <input
          class="search-input"
          type="text"
          spellcheck="false"
          placeholder={$t('search.placeholder')}
          bind:value={pattern}
          disabled={disabled}
          on:keydown={(event) => event.key === 'Enter' && dispatch('run')}
          on:focus={() => dispatch('historyRefresh')}
        />
        {#if pattern}
          <IconButton
            class="search-clear"
            icon="x"
            size="sm"
            iconSize={12}
            label={$t('search.clear')}
            on:click={() => dispatch('clear')}
          />
        {/if}
      </div>
    {/if}

    <button
      class="ui-icon-btn ui-icon-btn--sm search-history-toggle"
      class:active={historyOpen}
      title={$t('search.history')}
      aria-label={$t('search.history')}
      disabled={disabled || history.length === 0}
      aria-expanded={historyOpen}
      on:click={toggleHistory}
    >
      <Icon name="chevron-down" size={13} />
    </button>

    {#if historyOpen}
      <SearchHistoryPanel
        {history}
        panelStyle={historyStyle}
        on:pick={(event) => pickHistory(event.detail)}
        on:remove={(event) => dispatch('historyRemove', event.detail)}
        on:clear={() => {
          historyOpen = false;
          dispatch('historyClear');
        }}
        on:close={() => (historyOpen = false)}
      />
    {/if}
  </div>

  {#if running && !quiet}
    <IconButton
      class="search-action"
      icon="stop"
      label={$t('search.stop')}
      on:click={() => dispatch('stop')}
    />
  {:else}
    <IconButton
      class="search-action"
      icon="search"
      label={$t('search.run')}
      disabled={disabled || !canRun}
      on:click={() => dispatch('run')}
    />
  {/if}

  {#if running && !quiet}
    <div class="progress" title={`${Math.round(progress * 100)}%`}>
      <span style={`width:${Math.round(progress * 100)}%`}></span>
    </div>
  {/if}
  <div class="search-match-nav">
    <IconButton
      icon="chevron-up"
      size="sm"
      label={$t('filter.prevMatch')}
      disabled={disabled || totalMatches === 0}
      on:click={() => dispatch('prevMatch')}
    />
    <IconButton
      icon="chevron-down"
      size="sm"
      label={$t('filter.nextMatch')}
      disabled={disabled || totalMatches === 0}
      on:click={() => dispatch('nextMatch')}
    />
    <span class="search-info">{infoText}</span>
  </div>
</div>
