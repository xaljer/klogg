<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import { resolveOrigin } from '../lib/composite';
  import { locale, t } from '../lib/i18n';
  import type { FileInfo } from '../lib/types';
  import Icon from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import MenuSelect from '../ui/MenuSelect.svelte';

  export let fileInfo: FileInfo | null = null;
  export let busy = false;
  export let follow = false;
  export let wrap = false;
  export let marksCount = 0;
  export let firstLine = 0;
  export let currentLine: number | null = null;
  export let selectionRange = '';
  export let message = '';
  export let encodings: string[] = [];
  export let indexing = false;
  export let favorite = false;
  export let recorderBound = false;
  export let recorderRunning = false;
  export let recorderBusy = false;
  $: composite = fileInfo?.composite === true;
  $: segmentList = fileInfo?.segments ?? [];
  $: currentOrigin = composite
    ? resolveOrigin(segmentList, currentLine ?? firstLine)
    : null;
  $: currentSegment = composite ? (currentOrigin?.segment ?? segmentList[0] ?? null) : null;
  $: currentSegmentIndex = composite ? (currentOrigin?.index ?? 0) + 1 : 0;
  $: recorderTargetDisabled = !fileInfo || fileInfo.path.includes('://') || composite;
  $: recorderTitle = recorderRunning
    ? $t('toolbar.recorderStop')
    : recorderBound
      ? $t('toolbar.recorderStart')
      : $t('toolbar.recorderBind');

  const dispatch = createEventDispatcher<{
    reload: void;
    followChange: boolean;
    wrapChange: boolean;
    goToLine: number;
    segmentSelect: number;
    nextMark: void;
    prevMark: void;
    closeFile: void;
    top: void;
    fileContextMenu: { x: number; y: number };
    encodingChange: string;
    stopLoading: void;
    favoriteToggle: void;
    recorderAction: { x: number; y: number; menu: boolean };
  }>();

  let goLine = '';
  let detailsEl: HTMLDetailsElement;

  $: encodingName = (composite ? currentSegment?.encoding?.name : fileInfo?.encoding?.name) ?? '';
  // The current encoding stays selectable when the list does not carry it.
  $: encodingOptions = [
    ...(encodingName && !encodings.includes(encodingName)
      ? [{ value: encodingName, label: encodingName }]
      : []),
    ...encodings.map((encoding) => ({ value: encoding, label: encoding })),
  ];

  $: sizeText = composite
    ? currentSegment
      ? formatBytes(currentSegment.sizeBytes)
      : ''
    : fileInfo
      ? formatBytes(fileInfo.sizeBytes)
      : '';
  $: dateText = composite
    ? currentSegment?.lastModifiedMs
      ? formatDate(currentSegment.lastModifiedMs, $locale)
      : ''
    : fileInfo?.lastModifiedMs
      ? formatDate(fileInfo.lastModifiedMs, $locale)
      : '';
  function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GiB`;
  }

  function formatDate(ms: number, localeName: string): string {
    try {
      return new Date(ms).toLocaleString(localeName, {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  }

  function submitGo(): void {
    const line = Number.parseInt(goLine, 10);
    if (Number.isFinite(line)) {
      dispatch('goToLine', Math.max(0, line - 1));
      goLine = '';
    }
  }

  function selectSegment(firstLine: number): void {
    if (detailsEl) {
      detailsEl.open = false;
    }
    dispatch('segmentSelect', firstLine);
  }
</script>

<div class="toolbar">
  <div class="toolbar-group">
    <IconButton
      class="favorite-toggle"
      icon={favorite ? 'star-filled' : 'star'}
      label={favorite ? $t('favorites.remove') : $t('favorites.add')}
      active={favorite}
      disabled={!fileInfo || composite}
      on:click={() => dispatch('favoriteToggle')}
    />
    <IconButton
      icon="refresh"
      label={$t('toolbar.reload')}
      disabled={!fileInfo || busy}
      on:click={() => dispatch('reload')}
    />
    {#if busy || indexing}
      <IconButton
        class="stop-loading"
        icon="stop"
        label={$t('toolbar.stopIndexing')}
        on:click={() => dispatch('stopLoading')}
      />
    {/if}
  </div>

  <div class="toolbar-group">
    <IconButton
      class="follow-toggle"
      icon="follow"
      label={$t('toolbar.follow')}
      active={follow}
      disabled={!fileInfo || composite}
      on:click={() => dispatch('followChange', !follow)}
    />
    <IconButton
      icon="top"
      label={$t('toolbar.top')}
      disabled={!fileInfo}
      on:click={() => dispatch('top')}
    />
    <IconButton
      icon="wrap"
      label={$t('toolbar.wrap')}
      active={wrap}
      disabled={!fileInfo}
      on:click={() => dispatch('wrapChange', !wrap)}
    />
  </div>

  {#if fileInfo && !composite}
    <div class="toolbar-group recorder-group">
      <button
        class="ui-icon-btn recorder-action"
        class:recording={recorderRunning}
        class:bound={recorderBound && !recorderRunning}
        title={recorderTitle}
        aria-label={recorderTitle}
        on:click={(event) => {
          const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
          dispatch('recorderAction', { x: rect.left, y: rect.bottom + 4, menu: false });
        }}
        on:contextmenu={(event) => {
          event.preventDefault();
          const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
          dispatch('recorderAction', { x: rect.left, y: rect.bottom + 4, menu: true });
        }}
        disabled={recorderBusy || recorderTargetDisabled}
      >
        <Icon name={recorderRunning ? 'stop' : recorderBound ? 'play' : 'link'} />
      </button>
    </div>
  {/if}

  <div class="toolbar-file">
    {#if fileInfo}
      {#if composite}
        <span class="composite-chip-wrap">
          <details class="composite-details" bind:this={detailsEl}>
            <summary
              class="file-chip composite-chip"
              title={segmentList.map((segment) => segment.path).join(' → ')}
            >
              <span class="composite-segment-position" title={$t('composite.currentSegment')}>
                {currentSegmentIndex}/{segmentList.length}
              </span>
              <span class="file-chip-name">{currentSegment?.path ?? fileInfo.path}</span>
            </summary>
            <div class="composite-panel">
              <div class="composite-panel-title">{$t('composite.summaryTitle')}</div>
              {#each segmentList as segment, index (segment.path)}
                <button
                  type="button"
                  class="composite-panel-row"
                  class:current={index === (currentOrigin?.index ?? 0)}
                  title={$t('composite.goToSegment', {
                    name: segment.path.split(/[\\/]/).pop() || segment.path,
                  })}
                  on:click={() => selectSegment(segment.firstLine)}
                >
                  <span class="composite-panel-index">{index + 1}</span>
                  <span class="composite-panel-name">
                    {segment.path.split(/[\\/]/).pop() || segment.path}
                  </span>
                  <span class="composite-panel-lines">
                    {segment.totalLines.toLocaleString($locale)}
                    {$t('toolbar.linesLabel', {})}
                  </span>
                </button>
              {/each}
            </div>
          </details>
          <IconButton
            class="chip-close"
            icon="x"
            size="sm"
            iconSize={12}
            label={$t('toolbar.closeFile')}
            on:click={() => dispatch('closeFile')}
          />
        </span>
      {:else}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <span
          class="file-chip"
          title={fileInfo.path}
          on:contextmenu={(event) => {
            event.preventDefault();
            dispatch('fileContextMenu', { x: event.clientX, y: event.clientY });
          }}
        >
          <span class="file-chip-name">{fileInfo.path}</span>
          <IconButton
            class="chip-close"
            icon="x"
            size="sm"
            iconSize={12}
            label={$t('toolbar.closeFile')}
            on:click={() => dispatch('closeFile')}
          />
        </span>
      {/if}
      <span class="toolbar-info size-info">{sizeText}</span>
      {#if dateText}
        <span class="toolbar-info date-info" title={$t('toolbar.modifiedAt', { date: dateText })}>
          {$t('toolbar.modifiedAt', { date: dateText })}
        </span>
      {/if}
      {#if composite}
        <span
          class="toolbar-info encoding-info composite-encoding"
          title={$t('composite.perSegmentEncoding')}
        >
          {encodingName}
        </span>
      {:else if encodings.length}
        <MenuSelect
          class="encoding-select"
          label={$t('toolbar.encoding')}
          value={encodingName}
          options={encodingOptions}
          disabled={busy}
          on:change={(event) => dispatch('encodingChange', event.detail)}
        />
      {:else}
        <span class="toolbar-info encoding-info">{fileInfo.encoding.name}</span>
      {/if}
    {:else}
      <span class="toolbar-info muted">{$t('toolbar.noFile')}</span>
    {/if}
  </div>

  <div class="toolbar-right">
    {#if fileInfo}
      <span class="toolbar-position">
        <span class="toolbar-info">
          {$t(currentLine !== null ? 'toolbar.line' : 'toolbar.firstLine', {
            line: currentLine !== null ? currentLine + 1 : firstLine + 1,
            total: fileInfo.totalLines.toLocaleString($locale),
          })}
        </span>
        <span class="toolbar-info">{$t('toolbar.marks', { count: marksCount })}</span>
      </span>
      <IconButton
        icon="chevron-up"
        size="sm"
        label={$t('toolbar.prevMark')}
        on:click={() => dispatch('prevMark')}
      />
      <IconButton
        icon="chevron-down"
        size="sm"
        label={$t('toolbar.nextMark')}
        on:click={() => dispatch('nextMark')}
      />
      <input
        class="go-line"
        type="text"
        inputmode="numeric"
        placeholder={$t('toolbar.goLine')}
        bind:value={goLine}
        on:keydown={(event) => event.key === 'Enter' && submitGo()}
      />
    {/if}
    {#if selectionRange}
      <span class="toolbar-info selection">{selectionRange}</span>
    {/if}
    {#if message}
      <span class="toolbar-message" title={message}>{message}</span>
    {/if}
  </div>
</div>
