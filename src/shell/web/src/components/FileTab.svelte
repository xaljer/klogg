<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import { t } from '../lib/i18n';
  import type { TabMeta } from '../lib/types';
  import Icon from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';

  export let tab: TabMeta;
  export let active = false;
  // Where a tab being dragged would land relative to this one.
  export let dropSide: 'before' | 'after' | null = null;

  const dispatch = createEventDispatcher<{
    select: string;
    close: string;
    contextMenu: { tabId: string; x: number; y: number };
  }>();

  function titleOf(value: TabMeta): string {
    return value.title || value.path.split(/[\\/]/).pop() || value.path;
  }
</script>

<div
  class="file-tab"
  class:active
  class:pinned={tab.pinned}
  class:drop-before={dropSide === 'before'}
  class:drop-after={dropSide === 'after'}
  role="tab"
  aria-selected={active}
  tabindex="0"
  title={tab.segments?.length ? tab.segments.join(' → ') : tab.path}
  data-tab-id={tab.id}
  draggable="true"
  on:click={() => dispatch('select', tab.id)}
  on:keydown={(event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      dispatch('select', tab.id);
    }
  }}
  on:auxclick={(event) => {
    if (event.button === 1) {
      dispatch('close', tab.id);
    }
  }}
  on:contextmenu={(event) => {
    event.preventDefault();
    // A right click does not focus a tab on its own; the menu gives the focus
    // back to whatever was focused when it opened.
    (event.currentTarget as HTMLElement).focus();
    dispatch('contextMenu', { tabId: tab.id, x: event.clientX, y: event.clientY });
  }}
>
  {#if tab.pinned}
    <span class="file-tab-pin" title={$t('app.tab.pinned')} aria-label={$t('app.tab.pinned')}>
      <Icon name="pin" size={13} />
    </span>
  {/if}
  {#if tab.composite}
    <span class="file-tab-layers" aria-hidden="true">
      <Icon name="layers" size={14} />
    </span>
  {/if}
  <span class="file-tab-title">{titleOf(tab)}</span>
  {#if tab.composite && tab.segmentCount}
    <span class="file-tab-badge">{$t('composite.badge', { count: tab.segmentCount })}</span>
  {/if}
  <IconButton
    class="file-tab-close"
    icon="x"
    size="sm"
    iconSize={12}
    label={$t('tab.close')}
    on:click={(event) => {
      event.stopPropagation();
      dispatch('close', tab.id);
    }}
  />
</div>
