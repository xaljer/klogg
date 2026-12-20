<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import { t } from '../lib/i18n';
  import type { StreamStatus } from '../lib/sse';
  import type { TabMeta } from '../lib/types';
  import ConnectionBadge from './ConnectionBadge.svelte';
  import FileTab from './FileTab.svelte';
  import Icon from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';

  export let tabs: TabMeta[] = [];
  export let activeId = '';
  export let connection: StreamStatus = 'connecting';
  /** Polarity and name of the theme in use; the button opens the picker. */
  export let themeDark = false;
  export let themeName = '';
  export let themeMenuOpen = false;
  /** The Electron shell talks to its own local server; there is no connection to show. */
  export let showConnection = true;

  $: pinnedTabs = tabs.filter((tab) => tab.pinned);
  $: unpinnedTabs = tabs.filter((tab) => !tab.pinned);

  const dispatch = createEventDispatcher<{
    select: string;
    close: string;
    newTab: void;
    settings: void;
    themeMenu: { x: number; y: number };
    contextMenu: { tabId: string; x: number; y: number };
    reorder: { id: string; targetId: string; after: boolean };
  }>();

  // The desktop tab bar is movable; dragging a tab over another one reorders
  // them. Pinned and unpinned tabs are separate groups, so a drag that crosses
  // the group boundary is rejected instead of silently repinning.
  let draggedId: string | null = null;
  let dropTarget: { id: string; after: boolean } | null = null;

  function draggedTabElement(event: DragEvent): HTMLElement | null {
    const target = event.target as HTMLElement | null;
    return target?.closest<HTMLElement>('.file-tab') ?? null;
  }

  function handleDragStart(event: DragEvent): void {
    const element = draggedTabElement(event);
    const id = element?.dataset.tabId ?? '';
    if (!id) {
      return;
    }
    draggedId = id;
    dropTarget = null;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', id);
    }
  }

  function handleDragOver(event: DragEvent): void {
    if (!draggedId) {
      return;
    }
    const element = draggedTabElement(event);
    if (!element) {
      dropTarget = null;
      return;
    }
    const source = tabs.find((tab) => tab.id === draggedId);
    const target = tabs.find((tab) => tab.id === element.dataset.tabId);
    if (!source || !target || source.pinned !== target.pinned || source.id === target.id) {
      dropTarget = null;
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
    const rect = element.getBoundingClientRect();
    dropTarget = { id: target.id, after: event.clientX > rect.left + rect.width / 2 };
  }

  function handleDrop(event: DragEvent): void {
    event.preventDefault();
    const target = dropTarget;
    const id = draggedId;
    draggedId = null;
    dropTarget = null;
    if (id && target) {
      dispatch('reorder', { id, targetId: target.id, after: target.after });
    }
  }

  function handleDragEnd(): void {
    draggedId = null;
    dropTarget = null;
  }

  function sideFor(tab: TabMeta): 'before' | 'after' | null {
    if (!dropTarget || dropTarget.id !== tab.id || draggedId === tab.id) {
      return null;
    }
    return dropTarget.after ? 'after' : 'before';
  }
</script>

<div class="tabbar" role="tablist">
  {#if pinnedTabs.length}
    <div
      class="tabbar-pinned"
      role="presentation"
      on:dragstart={handleDragStart}
      on:dragover={handleDragOver}
      on:drop={handleDrop}
      on:dragend={handleDragEnd}
    >
      {#each pinnedTabs as tab (tab.id)}
        <FileTab
          {tab}
          active={tab.id === activeId}
          dropSide={sideFor(tab)}
          on:select={(event) => dispatch('select', event.detail)}
          on:close={(event) => dispatch('close', event.detail)}
          on:contextMenu={(event) => dispatch('contextMenu', event.detail)}
        />
      {/each}
    </div>
    <div class="tabbar-divider" role="presentation"></div>
  {/if}
  <div
    class="tabbar-scroll"
    role="presentation"
    on:dragstart={handleDragStart}
    on:dragover={handleDragOver}
    on:drop={handleDrop}
    on:dragend={handleDragEnd}
  >
    {#each unpinnedTabs as tab (tab.id)}
      <FileTab
        {tab}
        active={tab.id === activeId}
        dropSide={sideFor(tab)}
        on:select={(event) => dispatch('select', event.detail)}
        on:close={(event) => dispatch('close', event.detail)}
        on:contextMenu={(event) => dispatch('contextMenu', event.detail)}
      />
    {/each}
  </div>
  <IconButton
    class="file-tab-new"
    icon="plus"
    size="md"
    label={$t('tab.openFile')}
    on:click={() => dispatch('newTab')}
  />
  <span class="tabbar-spacer"></span>
  {#if showConnection}
    <ConnectionBadge {connection} />
  {/if}
  <button
    class="ui-quiet-trigger theme-toggle"
    aria-haspopup="menu"
    aria-expanded={themeMenuOpen}
    aria-label={$t('tab.themePicker', { name: themeName })}
    title={$t('tab.themePicker', { name: themeName })}
    on:click={(event) => {
      const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
      dispatch('themeMenu', { x: rect.left, y: rect.bottom + 4 });
    }}
  >
    <Icon name={themeDark ? 'moon' : 'sun'} />
  </button>
  <IconButton
    class="settings-button"
    icon="gear"
    size="md"
    label={$t('tab.settings')}
    on:click={() => dispatch('settings')}
  />
</div>
