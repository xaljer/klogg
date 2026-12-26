<script lang="ts">
  import { createEventDispatcher, onMount } from 'svelte';
  import type { ApiClient } from '../lib/api';
  import {
    inferSegmentOrder,
    normalizeCompositeSelection,
    pathBaseName,
    type SegmentConfidence,
    type SegmentFile,
    type SegmentOrder,
  } from '../lib/composite';
  import { locale, t } from '../lib/i18n';
  import Icon from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';

  export let api: ApiClient;
  export let paths: string[] = [];

  const dispatch = createEventDispatcher<{
    close: void;
    confirm: { mode: 'merge' | 'tabs'; paths: string[] };
  }>();

  const initialPaths = normalizeCompositeSelection(paths).paths;
  let files: SegmentFile[] = initialPaths.map((path) => ({ path }));
  let order = [...initialPaths];
  let mode: 'merge' | 'tabs' = 'tabs';
  let reasonKey = 'composite.reason.name';
  let confidence: SegmentConfidence = 'low';
  let manual = false;
  let loading = true;
  let modeTouched = false;
  let draggedIndex = -1;
  let dragOverIndex = -1;

  $: byPath = new Map(files.map((file) => [file.path, file]));
  $: duplicateNames = new Set(
    files
      .map((file) => pathBaseName(file.path))
      .filter((name, index, all) => all.indexOf(name) !== index),
  );

  onMount(() => {
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        dispatch('close');
      }
    };
    window.addEventListener('keydown', onKeydown);
    void loadMetadata();
    return () => window.removeEventListener('keydown', onKeydown);
  });

  async function loadMetadata(): Promise<void> {
    const enriched = await Promise.all(
      initialPaths.map(async (path) => {
        try {
          const stat = await api.statPath(path);
          return {
            path,
            sizeBytes: stat.sizeBytes,
            modifiedMs: stat.modifiedMs,
          };
        } catch {
          return { path };
        }
      }),
    );
    files = enriched;
    const suggestion: SegmentOrder = inferSegmentOrder(enriched);
    order = suggestion.paths;
    reasonKey = suggestion.reasonKey;
    confidence = suggestion.confidence;
    manual = false;
    if (!modeTouched) {
      mode = suggestion.confidence === 'high' ? 'merge' : 'tabs';
    }
    loading = false;
  }

  function chooseMode(next: 'merge' | 'tabs'): void {
    mode = next;
    modeTouched = true;
  }

  function markManual(): void {
    manual = true;
    reasonKey = 'composite.reason.manual';
  }

  function move(index: number, delta: number): void {
    const target = index + delta;
    if (target < 0 || target >= order.length) {
      return;
    }
    const next = [...order];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    order = next;
    markManual();
  }

  function reverse(): void {
    order = [...order].reverse();
    markManual();
  }

  function dragStart(event: DragEvent, index: number): void {
    draggedIndex = index;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      // Firefox requires some data for a drag to start.
      event.dataTransfer.setData('text/plain', order[index]);
    }
  }

  function dragOver(event: DragEvent, index: number): void {
    event.preventDefault();
    dragOverIndex = index;
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
  }

  function drop(event: DragEvent, index: number): void {
    event.preventDefault();
    if (draggedIndex >= 0 && draggedIndex !== index) {
      const next = [...order];
      const [item] = next.splice(draggedIndex, 1);
      next.splice(index, 0, item);
      order = next;
      markManual();
    }
    draggedIndex = -1;
    dragOverIndex = -1;
  }

  function dragEnd(): void {
    draggedIndex = -1;
    dragOverIndex = -1;
  }

  function confirm(): void {
    if (loading) {
      return;
    }
    dispatch('confirm', { mode, paths: order });
  }

  function parentOf(path: string): string {
    const normalized = path.replace(/[\\/]+$/, '');
    const index = Math.max(normalized.lastIndexOf('\\'), normalized.lastIndexOf('/'));
    return index > 0 ? normalized.slice(0, index) : '';
  }

  function formatSize(bytes?: number): string {
    if (!bytes) {
      return '—';
    }
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GiB`;
  }

  function formatDate(ms?: number): string {
    if (!ms) {
      return '—';
    }
    try {
      return new Date(ms).toLocaleString($locale, {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '—';
    }
  }
</script>

<div class="modal-backdrop" role="presentation" on:click|self={() => dispatch('close')}>
  <div
    class="modal merge-dialog"
    role="dialog"
    aria-modal="true"
    aria-label={$t('composite.openTitle')}
  >
    <div class="merge-title-row">
      <span class="modal-title">{$t('composite.openTitle')}</span>
      <span class="merge-file-count">{initialPaths.length}</span>
    </div>

    <div class="merge-modes" role="group" aria-label={$t('composite.openTitle')}>
      <button
        class="merge-mode"
        class:active={mode === 'merge'}
        aria-pressed={mode === 'merge'}
        on:click={() => chooseMode('merge')}
      >
        <Icon name="layers" size={15} />
        <span>{$t('composite.modeMerge')}</span>
      </button>
      <button
        class="merge-mode"
        class:active={mode === 'tabs'}
        aria-pressed={mode === 'tabs'}
        on:click={() => chooseMode('tabs')}
      >
        <Icon name="file" size={15} />
        <span>{$t('composite.modeTabs')}</span>
      </button>
    </div>

    {#if mode === 'tabs'}
      <p class="modal-hint merge-tabs-hint">{$t('composite.tabsHint')}</p>
    {:else}
      <div class="merge-order-heading">
        <span class="merge-order-title">{$t('composite.orderTitle')}</span>
        <button class="ghost merge-reverse" on:click={reverse} disabled={loading}>
          {$t('composite.reverse')}
        </button>
      </div>
      <div class="merge-reason" class:uncertain={!manual && confidence === 'low'}>
        {#if loading}
          <span>{$t('common.loading')}</span>
        {:else}
          {#if !manual && confidence === 'low'}
            <span class="merge-uncertain">{$t('composite.uncertain')}</span>
          {/if}
          <span>{$t(reasonKey)}</span>
        {/if}
      </div>
      <ol class="merge-order">
        {#each order as path, index (path)}
          <li
            class="merge-row"
            class:dragging={draggedIndex === index}
            class:drag-over={dragOverIndex === index && draggedIndex !== index}
            draggable={!loading}
            on:dragstart={(event) => dragStart(event, index)}
            on:dragover={(event) => dragOver(event, index)}
            on:drop={(event) => drop(event, index)}
            on:dragend={dragEnd}
          >
            <span class="merge-grip" aria-hidden="true">≡</span>
            <span class="merge-rank">{index + 1}</span>
            <span class="merge-file-meta">
              <span class="merge-file-name" title={path}>{pathBaseName(path)}</span>
              {#if duplicateNames.has(pathBaseName(path))}
                <span class="merge-file-parent" title={parentOf(path)}>{parentOf(path)}</span>
              {/if}
            </span>
            <span class="merge-size">{formatSize(byPath.get(path)?.sizeBytes)}</span>
            <span class="merge-time">{formatDate(byPath.get(path)?.modifiedMs)}</span>
            <span class="merge-move-buttons">
              <IconButton
                icon="chevron-up"
                size="sm"
                iconSize={13}
                label={$t('composite.up')}
                disabled={loading || index === 0}
                on:click={() => move(index, -1)}
              />
              <IconButton
                icon="chevron-down"
                size="sm"
                iconSize={13}
                label={$t('composite.down')}
                disabled={loading || index === order.length - 1}
                on:click={() => move(index, 1)}
              />
            </span>
          </li>
        {/each}
      </ol>
      <p class="merge-order-hint">{$t('composite.orderHint')}</p>
    {/if}

    <div class="modal-actions merge-actions">
      <span class="modal-spacer"></span>
      <button class="ghost" on:click={() => dispatch('close')}>{$t('common.cancel')}</button>
      <button class="primary" on:click={confirm} disabled={loading}>
        {mode === 'merge' ? $t('composite.confirmMerge') : $t('composite.confirmTabs')}
      </button>
    </div>
  </div>
</div>
