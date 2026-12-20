<script lang="ts">
  import { createEventDispatcher, onDestroy } from 'svelte';
  import { t } from '../lib/i18n';
  import type { Palette } from '../lib/theme';
  import type { ApiClient } from '../lib/api';
  import { notify } from '../lib/notice';
  import { flagColor, sampleLines } from '../lib/minimap-buckets';
  import { toHtmlColor } from '../lib/highlighters';

  export let api: ApiClient;
  export let fileId: number | null = null;
  export let searchId: number | null = null;
  // A hidden pane does not sample the projection: the density is recomputed when
  // the tab becomes visible again.
  export let active = true;
  /** Rows in this space: file lines, or result indices for a projection. */
  export let total = 0;
  /** First row the pane shows, or is heading to. */
  export let first = 0;
  /** Rows the pane shows. */
  export let visible = 1;
  // Bumped when the marks, matches or events behind the samples may have moved.
  export let frameRevision = 0;
  export let palette: Palette;
  export let space: 'file' | 'projection' = 'file';
  /** Marks-only projection: its whole result set, already in memory. */
  export let projectionLines: number[] | null = null;

  const dispatch = createEventDispatcher<{ seek: number }>();

  // A projection's rows cannot be indexed on the client, so every sampled row
  // costs one lookup. A bounded number of evenly spread rows keeps the density
  // map honest without a server-side bucket query.
  const PROJECTION_SAMPLES = 60;
  // A live file reloads its projection often; the density does not have to
  // follow every one of those, and it must not be starved by them either.
  const LOAD_DELAY_MS = 150;
  const LOAD_MAX_WAIT_MS = 1000;

  let canvas: HTMLCanvasElement | undefined;
  let samples: { row: number; flag: number }[] = [];
  let requestSeq = 0;
  let dragging = false;
  let loadTimer = 0;
  // When the scope started changing: the load waits for it to settle, but
  // only for so long.
  let pendingSince = 0;
  let observed: HTMLCanvasElement | null = null;
  const resizeObserver =
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => draw());

  /** Nothing to scroll: the minimap would only repeat what the pane shows. */
  $: scrollable = total > visible;
  $: scope = `${fileId}:${searchId}:${frameRevision}:${space}:${total}`;

  function scheduleLoad(): void {
    if (loadTimer) {
      window.clearTimeout(loadTimer);
      loadTimer = 0;
    }
    if (!api || fileId === null || total <= 0 || !active) {
      samples = [];
      pendingSince = 0;
      return;
    }
    // A scope that keeps changing must not push the load out for ever.
    pendingSince = pendingSince || Date.now();
    const wait = Math.max(
      0,
      Math.min(LOAD_DELAY_MS, LOAD_MAX_WAIT_MS - (Date.now() - pendingSince)),
    );
    loadTimer = window.setTimeout(() => {
      loadTimer = 0;
      pendingSince = 0;
      void load();
    }, wait);
  }

  async function load(): Promise<void> {
    if (fileId === null || total <= 0) {
      return;
    }
    const seq = ++requestSeq;
    const requestScope = scope;
    try {
      if (space === 'projection' && !projectionLines && searchId !== null) {
        // One request for the whole density strip: the projection rows are
        // indices the client cannot resolve itself (this used to be a lookup
        // per sampled row).
        const result = await api.filteredSamples(
          searchId,
          sampleLines(total, PROJECTION_SAMPLES),
        );
        if (seq !== requestSeq || requestScope !== scope) {
          return;
        }
        samples = result.samples.map((sample) => ({ row: sample.index, flag: sample.flags }));
        return;
      }
      const rows = await sampleRows();
      if (seq !== requestSeq || requestScope !== scope) {
        return;
      }
      if (rows.length === 0) {
        samples = [];
        return;
      }
      const result = await api.call<{ flags: number[] }>('flags.getBatch', {
        fileId,
        searchId,
        lines: rows.map((sample) => sample.line),
      });
      if (seq !== requestSeq || requestScope !== scope) {
        return;
      }
      samples = rows.map((sample, index) => ({
        row: sample.row,
        flag: result.flags[index] ?? 0,
      }));
    } catch (loadError) {
      if (seq === requestSeq) {
        notify.internal(loadError, 'minimap.flags');
        samples = [];
      }
    }
  }

  /** One sample per drawn row, with the source line behind it. */
  async function sampleRows(): Promise<{ row: number; line: number }[]> {
    if (space === 'file') {
      return sampleLines(total).map((line) => ({ row: line, line }));
    }
    if (projectionLines) {
      const rows: { row: number; line: number }[] = [];
      for (const row of sampleLines(total)) {
        const line = projectionLines[row];
        if (line !== undefined) {
          rows.push({ row, line });
        }
      }
      return rows;
    }
    // A search projection is sampled through filteredSamples in load().
    return [];
  }

  function draw(): void {
    if (!canvas) {
      return;
    }
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth || 18;
    const height = canvas.clientHeight || 100;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    // The palette is #aarrggbb; a canvas fillStyle reads eight digits as #rrggbbaa.
    ctx.fillStyle = toHtmlColor(palette.base);
    ctx.fillRect(0, 0, width, height);
    if (total <= 0) {
      return;
    }
    // A sample stands for the rows around it, so it is drawn as the band it
    // covers: a sparse sample (a projection) then reads as density, not as dots.
    const band = Math.max(1, Math.round(height / Math.max(1, samples.length)));
    for (const sample of samples) {
      const color = flagColor(sample.flag, palette);
      if (!color) {
        continue;
      }
      ctx.fillStyle = color;
      const top = Math.min(height - band, Math.floor((sample.row / total) * height));
      ctx.fillRect(2, Math.max(0, top), width - 4, band);
    }

    const top = (first / total) * height;
    // The viewport thumb has to stay visible on a 24px strip, so it keeps a
    // minimum height and a solid outline.
    const viewHeight = Math.max(8, (visible / total) * height);
    ctx.globalAlpha = 0.3;
    ctx.fillStyle = toHtmlColor(palette.selectionBack);
    ctx.fillRect(0, top, width, viewHeight);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = toHtmlColor(palette.selectionBack);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(0.75, top + 0.75, width - 1.5, Math.max(2, viewHeight - 1.5));
  }

  function seek(event: { clientY: number }): void {
    if (!canvas || total <= 0) {
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    dispatch('seek', Math.min(total - 1, Math.floor(ratio * total)));
  }

  function onPointerDown(event: PointerEvent): void {
    dragging = true;
    try {
      canvas?.setPointerCapture(event.pointerId);
    } catch {
      // synthetic pointers in tests have no active capture
    }
    seek(event);
  }

  function onPointerMove(event: PointerEvent): void {
    if (dragging) {
      seek(event);
    }
  }

  function onPointerUp(event: PointerEvent): void {
    dragging = false;
    if (canvas?.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const page = Math.max(1, visible - 1);
    let target: number | null = null;
    switch (event.key) {
      case 'ArrowUp':
        target = first - 1;
        break;
      case 'ArrowDown':
        target = first + 1;
        break;
      case 'PageUp':
        target = first - page;
        break;
      case 'PageDown':
        target = first + page;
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
    event.stopPropagation();
    dispatch('seek', Math.min(Math.max(0, target), Math.max(0, total - 1)));
  }

  $: if (canvas !== observed) {
    resizeObserver?.disconnect();
    observed = canvas ?? null;
    if (observed) {
      resizeObserver?.observe(observed);
    }
  }

  $: {
    void scope;
    void active;
    scheduleLoad();
  }

  $: {
    void first;
    void visible;
    void total;
    void palette;
    void samples;
    draw();
  }

  onDestroy(() => {
    resizeObserver?.disconnect();
    if (loadTimer) {
      window.clearTimeout(loadTimer);
    }
  });
</script>

{#if scrollable}
  <canvas
    class="minimap"
    bind:this={canvas}
    role="slider"
    tabindex="0"
    aria-orientation="vertical"
    aria-label={$t('minimap.label')}
    aria-valuemin={0}
    aria-valuemax={Math.max(0, total - 1)}
    aria-valuenow={Math.min(Math.max(0, first), Math.max(0, total - 1))}
    title={$t('minimap.seek')}
    on:pointerdown={onPointerDown}
    on:pointermove={onPointerMove}
    on:pointerup={onPointerUp}
    on:pointercancel={onPointerUp}
    on:keydown={onKeyDown}
  ></canvas>
{/if}
