<script lang="ts">
  import { RefreshCw } from "lucide-svelte";
  import { afterUpdate, onDestroy } from "svelte";
  import type { ArrayPreviewRecord } from "../previewTypes";

  export let record: ArrayPreviewRecord;
  export let onRetry: () => void | Promise<void> = () => {};
  export let onLoadMore: () => void | Promise<void> = () => {};

  const ROW_HEIGHT = 28;
  const OVERSCAN_ROWS = 8;
  let viewport: HTMLDivElement | null = null;
  let observedViewport: HTMLDivElement | null = null;
  let viewportObserver: ResizeObserver | null = null;
  let scrollTop = 0;
  let viewportHeight = 0;
  let loadingMore = false;

  $: visibleStart = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN_ROWS);
  $: visibleEnd = Math.min(
    record.rows.length,
    Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN_ROWS,
  );
  $: visibleRows = record.rows.slice(visibleStart, visibleEnd);
  $: columnStyle = `grid-template-columns: repeat(${Math.max(record.columns.length, 1)}, minmax(140px, 240px));`;

  function syncViewportMetrics() {
    if (!viewport) {
      return;
    }
    scrollTop = viewport.scrollTop;
    viewportHeight = viewport.clientHeight;
  }

  afterUpdate(() => {
    if (viewport !== observedViewport) {
      viewportObserver?.disconnect();
      observedViewport = viewport;
      viewportObserver = null;
      if (viewport) {
        viewportObserver = new ResizeObserver(syncViewportMetrics);
        viewportObserver.observe(viewport);
      }
    }
    syncViewportMetrics();
  });

  onDestroy(() => viewportObserver?.disconnect());

  async function handleScroll(event: Event) {
    const element = event.currentTarget as HTMLDivElement;
    viewport = element;
    syncViewportMetrics();
    if (
      loadingMore
      || record.phase !== "ready"
      || !record.hasMore
      || element.scrollHeight - element.scrollTop - element.clientHeight > ROW_HEIGHT * 12
    ) {
      return;
    }
    loadingMore = true;
    try {
      await onLoadMore();
    } finally {
      loadingMore = false;
    }
  }

  function cellValue(row: string[], index: number) {
    return row[index] ?? "";
  }
</script>

<section class="array-preview" aria-label="NumPy array preview">
  <header class="array-preview-toolbar">
    <span class="array-preview-title">{record.path.split("/").at(-1) ?? record.path}</span>
    <span class="array-preview-meta">
      dtype {record.dtype || "..."} | shape ({record.shape.join(", ") || "..."}) |
      {record.fortranOrder ? "Fortran" : "C"} order
      {#if record.totalRows > 0} | {record.nextRow}/{record.totalRows} rows{/if}
      {#if record.truncated} | Preview limit reached{/if}
    </span>
  </header>

  {#if record.phase === "failed"}
    <div class="array-preview-state array-preview-error">
      <p>{record.error}</p>
      <button type="button" onclick={() => void onRetry()}>
        <RefreshCw size={15} />
        <span>Retry</span>
      </button>
    </div>
  {:else if record.phase === "loading" && record.rows.length === 0}
    <div class="array-preview-state"><span class="array-preview-spinner"></span></div>
  {:else if record.columns.length === 0 || record.totalRows === 0}
    <div class="array-preview-state">Empty array</div>
  {:else}
    <div class="array-preview-viewport" bind:this={viewport} onscroll={handleScroll}>
      <div class="array-preview-grid" style={columnStyle}>
        <div class="array-preview-header array-preview-row" style={columnStyle}>
          {#each record.columns as column}
            <div class="array-preview-cell" title={column}>{column}</div>
          {/each}
        </div>
        <div
          class="array-preview-body"
          style={`height: ${Math.max(record.rows.length * ROW_HEIGHT, ROW_HEIGHT)}px;`}
        >
          {#each visibleRows as row, rowIndex (visibleStart + rowIndex)}
            <div
              class="array-preview-row array-preview-data-row"
              style={`${columnStyle} transform: translateY(${(visibleStart + rowIndex) * ROW_HEIGHT}px);`}
            >
              {#each record.columns as _, columnIndex}
                <div class="array-preview-cell" title={cellValue(row, columnIndex)}>
                  {cellValue(row, columnIndex)}
                </div>
              {/each}
            </div>
          {/each}
        </div>
      </div>
      {#if record.phase === "loading" || loadingMore}
        <div class="array-preview-loading-more">Loading more rows...</div>
      {:else if !record.hasMore && record.rows.length > 0}
        <div class="array-preview-end">End of preview</div>
      {/if}
    </div>
  {/if}
</section>

<style>
  .array-preview {
    display: grid;
    grid-template-rows: 34px minmax(0, 1fr);
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    color: #d4d4d4;
    background: #1e1e1e;
  }

  .array-preview-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-width: 0;
    padding: 0 10px;
    border-bottom: 1px solid #333333;
    background: #252526;
  }

  .array-preview-title,
  .array-preview-meta {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .array-preview-title {
    flex: 0 1 auto;
    color: #cccccc;
    font-size: 12px;
  }

  .array-preview-meta {
    flex: 0 1 auto;
    color: #858585;
    font-size: 11px;
  }

  .array-preview-viewport {
    position: relative;
    min-width: 0;
    min-height: 0;
    overflow: auto;
    background: #1e1e1e;
  }

  .array-preview-grid,
  .array-preview-row,
  .array-preview-body {
    min-width: max-content;
  }

  .array-preview-row {
    display: grid;
    height: 28px;
    box-sizing: border-box;
  }

  .array-preview-header {
    position: sticky;
    top: 0;
    z-index: 2;
    border-bottom: 1px solid #454545;
    color: #d7d7d7;
    background: #2a2d2e;
  }

  .array-preview-body {
    position: relative;
  }

  .array-preview-data-row {
    position: absolute;
    left: 0;
    border-bottom: 1px solid #2a2a2a;
  }

  .array-preview-data-row:hover {
    background: #2a2d2e;
  }

  .array-preview-cell {
    min-width: 0;
    overflow: hidden;
    padding: 5px 10px;
    border-right: 1px solid #303030;
    box-sizing: border-box;
    color: #cccccc;
    font: 12px/18px var(--vcode-mono-font, monospace);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .array-preview-header .array-preview-cell {
    color: #eeeeee;
    font-family: inherit;
    font-weight: 600;
  }

  .array-preview-state {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    color: #a7a7a7;
  }

  .array-preview-error {
    flex-direction: column;
    gap: 10px;
    padding: 24px;
    box-sizing: border-box;
    text-align: center;
  }

  .array-preview-error p {
    max-width: 640px;
    margin: 0;
    color: #f0a5a5;
  }

  .array-preview-error button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 10px;
    border: 1px solid #555555;
    border-radius: 3px;
    color: #d4d4d4;
    background: #333333;
    cursor: pointer;
  }

  .array-preview-loading-more {
    position: sticky;
    bottom: 0;
    z-index: 3;
    width: fit-content;
    margin: 0 auto;
    padding: 5px 10px;
    color: #9d9d9d;
    background: #252526;
    font-size: 11px;
  }

  .array-preview-end {
    width: fit-content;
    margin: 0 auto;
    padding: 5px 10px;
    color: #9d9d9d;
    background: #252526;
    font-size: 11px;
  }

  .array-preview-spinner {
    width: 18px;
    height: 18px;
    border: 2px solid #4b4b4b;
    border-top-color: #c5c5c5;
    border-radius: 50%;
    animation: array-preview-spin 0.8s linear infinite;
  }

  @keyframes array-preview-spin {
    to { transform: rotate(360deg); }
  }
</style>
