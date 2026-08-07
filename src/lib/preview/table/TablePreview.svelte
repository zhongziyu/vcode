<script lang="ts">
  import { RefreshCw } from "lucide-svelte";
  import { afterUpdate, onDestroy } from "svelte";
  import type { TablePreviewRecord } from "../previewTypes";

  export let record: TablePreviewRecord;
  export let onRetry: () => void | Promise<void> = () => {};
  export let onLoadMore: () => void | Promise<void> = () => {};
  export let onSelectSheet: (sheetIndex: number) => void | Promise<void> = () => {};

  const ROW_HEIGHT = 28;
  const OVERSCAN_ROWS = 8;
  let viewport: HTMLDivElement | null = null;
  let scrollTop = 0;
  let viewportHeight = 0;
  let loadingMore = false;
  let viewportObserver: ResizeObserver | null = null;
  let observedViewport: HTMLDivElement | null = null;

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

    const nextScrollTop = viewport.scrollTop;
    const nextHeight = viewport.clientHeight;
    if (scrollTop !== nextScrollTop) {
      scrollTop = nextScrollTop;
    }
    if (viewportHeight !== nextHeight) {
      viewportHeight = nextHeight;
    }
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

  onDestroy(() => {
    viewportObserver?.disconnect();
  });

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

  function handleSheetChange(event: Event) {
    const sheetIndex = Number((event.currentTarget as HTMLSelectElement).value);
    if (!Number.isInteger(sheetIndex) || sheetIndex === record.sheetIndex) {
      return;
    }
    if (viewport) {
      viewport.scrollTop = 0;
      viewport.scrollLeft = 0;
    }
    void onSelectSheet(sheetIndex);
  }
</script>

<section class="table-preview" aria-label="Table preview">
  <header class="table-preview-toolbar">
    <div class="table-preview-heading">
      <span class="table-preview-title">{record.path.split("/").at(-1) ?? record.path}</span>
      {#if record.source === "workbook" && record.sheetNames.length > 0}
        <select
          class="table-preview-sheet"
          title="Worksheet"
          value={record.sheetIndex ?? 0}
          disabled={record.phase === "loading"}
          onchange={handleSheetChange}
        >
          {#each record.sheetNames as sheet, index}
            <option value={index}>{sheet}</option>
          {/each}
        </select>
      {/if}
    </div>
    <span class="table-preview-meta">
      {#if record.source === "workbook"}
        {record.rows.length}/{record.totalRows ?? 0} rows | {record.columns.length}/{record.totalColumns ?? 0} columns
      {:else}
        {record.rows.length} rows | {record.columns.length} columns | {Math.round(record.loadedBytes / 1024)} KiB
      {/if}
      {#if record.truncated} | Preview limit reached{/if}
    </span>
  </header>

  {#if record.phase === "failed"}
    <div class="table-preview-state table-preview-error">
      <p>{record.error}</p>
      <button type="button" onclick={() => void onRetry()}>
        <RefreshCw size={15} />
        <span>Retry</span>
      </button>
    </div>
  {:else if record.phase === "loading" && record.rows.length === 0}
    <div class="table-preview-state"><span class="table-preview-spinner"></span></div>
  {:else if record.columns.length === 0}
    <div class="table-preview-state">No rows</div>
  {:else}
    <div
      class="table-preview-viewport"
      bind:this={viewport}
      onscroll={handleScroll}
    >
      <div class="table-preview-grid" style={columnStyle}>
        <div class="table-preview-header table-preview-row" style={columnStyle}>
          {#each record.columns as column, index}
            <div class="table-preview-cell" title={column}>{column}</div>
          {/each}
        </div>
        <div class="table-preview-body" style={`height: ${Math.max(record.rows.length * ROW_HEIGHT, ROW_HEIGHT)}px;`}>
          {#each visibleRows as row, rowIndex (visibleStart + rowIndex)}
            <div
              class="table-preview-row table-preview-data-row"
              style={`${columnStyle} transform: translateY(${(visibleStart + rowIndex) * ROW_HEIGHT}px);`}
            >
              {#each record.columns as _, columnIndex}
                <div class="table-preview-cell" title={cellValue(row, columnIndex)}>
                  {cellValue(row, columnIndex)}
                </div>
              {/each}
            </div>
          {/each}
        </div>
      </div>
      {#if record.phase === "loading" || loadingMore}
        <div class="table-preview-loading-more">Loading more rows...</div>
      {:else if !record.hasMore && record.rows.length > 0}
        <div class="table-preview-end">End of preview</div>
      {/if}
    </div>
  {/if}
</section>

<style>
  .table-preview {
    display: grid;
    grid-template-rows: 34px minmax(0, 1fr);
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    color: #d4d4d4;
    background: #1e1e1e;
  }

  .table-preview-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-width: 0;
    padding: 0 10px;
    border-bottom: 1px solid #333333;
    background: #252526;
  }

  .table-preview-title,
  .table-preview-meta {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .table-preview-heading {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .table-preview-title {
    color: #cccccc;
    font-size: 12px;
  }

  .table-preview-sheet {
    width: min(180px, 30vw);
    height: 24px;
    border: 1px solid #454545;
    border-radius: 3px;
    color: #cccccc;
    background: #1f1f1f;
    font-size: 12px;
  }

  .table-preview-meta {
    flex: 0 1 auto;
    color: #858585;
    font-size: 11px;
  }

  .table-preview-viewport {
    position: relative;
    min-width: 0;
    min-height: 0;
    overflow: auto;
    background: #1e1e1e;
  }

  .table-preview-grid {
    min-width: max-content;
  }

  .table-preview-row {
    display: grid;
    min-width: max-content;
    height: 28px;
    box-sizing: border-box;
  }

  .table-preview-header {
    position: sticky;
    top: 0;
    z-index: 2;
    border-bottom: 1px solid #454545;
    color: #d7d7d7;
    background: #2a2d2e;
  }

  .table-preview-body {
    position: relative;
    min-width: max-content;
  }

  .table-preview-data-row {
    position: absolute;
    left: 0;
    border-bottom: 1px solid #2a2a2a;
  }

  .table-preview-data-row:hover {
    background: #2a2d2e;
  }

  .table-preview-cell {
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

  .table-preview-header .table-preview-cell {
    color: #eeeeee;
    font-family: inherit;
    font-weight: 600;
  }

  .table-preview-state {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    color: #a7a7a7;
  }

  .table-preview-error {
    flex-direction: column;
    gap: 10px;
    padding: 24px;
    box-sizing: border-box;
    text-align: center;
  }

  .table-preview-error p {
    max-width: 640px;
    margin: 0;
    color: #f0a5a5;
  }

  .table-preview-error button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 26px;
    padding: 0 8px;
    border: 1px solid #4c4c4c;
    border-radius: 3px;
    color: #cccccc;
    background: transparent;
  }

  .table-preview-error button:hover {
    background: #37373d;
  }

  .table-preview-loading-more {
    position: sticky;
    bottom: 0;
    width: fit-content;
    margin: 0 auto;
    padding: 5px 10px;
    color: #858585;
    background: #252526;
    font-size: 11px;
  }

  .table-preview-end {
    width: fit-content;
    margin: 0 auto;
    padding: 5px 10px;
    color: #858585;
    background: #252526;
    font-size: 11px;
  }

  .table-preview-spinner {
    width: 18px;
    height: 18px;
    border: 2px solid #555555;
    border-top-color: #bcbcbc;
    border-radius: 50%;
    animation: table-preview-spin 0.8s linear infinite;
  }

  @keyframes table-preview-spin {
    to { transform: rotate(360deg); }
  }
</style>
