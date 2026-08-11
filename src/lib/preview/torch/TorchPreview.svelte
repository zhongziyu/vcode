<script lang="ts">
  import { Database, FileArchive, FileCode2, RefreshCw } from "lucide-svelte";
  import { afterUpdate, onDestroy } from "svelte";
  import { formatBytes } from "../../shared/format";
  import type { TorchPreviewRecord } from "../previewTypes";

  export let record: TorchPreviewRecord;
  export let onRetry: () => void | Promise<void> = () => {};

  const ROW_HEIGHT = 28;
  const HEADER_HEIGHT = 28;
  const OVERSCAN_ROWS = 10;
  let viewport: HTMLDivElement | null = null;
  let observedViewport: HTMLDivElement | null = null;
  let viewportObserver: ResizeObserver | null = null;
  let scrollTop = 0;
  let viewportHeight = 0;

  $: listScrollTop = Math.max(0, scrollTop - HEADER_HEIGHT);
  $: visibleStart = Math.max(0, Math.floor(listScrollTop / ROW_HEIGHT) - OVERSCAN_ROWS);
  $: visibleEnd = Math.min(
    record.entries.length,
    Math.ceil((listScrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN_ROWS,
  );
  $: visibleEntries = record.entries.slice(visibleStart, visibleEnd);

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

  function formatLabel(format: TorchPreviewRecord["format"]) {
    switch (format) {
      case "torchZip":
        return "PyTorch ZIP";
      case "legacyPickle":
        return "Legacy pickle";
      case "zip":
        return "ZIP archive";
      default:
        return "Unknown binary";
    }
  }

  function kindLabel(kind: string) {
    switch (kind) {
      case "storage":
        return "Storage";
      case "metadata":
        return "Metadata";
      default:
        return "Other";
    }
  }
</script>

<section class="torch-preview" aria-label="PyTorch checkpoint preview">
  <header class="torch-preview-toolbar">
    <div class="torch-preview-heading">
      <FileArchive size={16} />
      <span class="torch-preview-title">{record.path.split("/").at(-1) ?? record.path}</span>
    </div>
    <span class="torch-preview-meta">
      {formatLabel(record.format)} | {formatBytes(record.metadata.size)}
      {#if record.archiveRoot} | root {record.archiveRoot}{/if}
    </span>
  </header>

  {#if record.phase === "failed"}
    <div class="torch-preview-state torch-preview-error">
      <p>{record.error}</p>
      <button type="button" onclick={() => void onRetry()}>
        <RefreshCw size={15} />
        <span>Retry</span>
      </button>
    </div>
  {:else if record.phase === "loading"}
    <div class="torch-preview-state"><span class="torch-preview-spinner"></span></div>
  {:else}
    <div class="torch-preview-summary">
      <div class="torch-preview-stat">
        <Database size={16} />
        <span>{record.storageCount.toLocaleString()} storages</span>
        <strong>{formatBytes(record.storageBytes)}</strong>
      </div>
      <div class="torch-preview-stat">
        <FileCode2 size={16} />
        <span>data.pkl</span>
        <strong>{record.hasDataPickle ? "Present" : "Not found"}</strong>
      </div>
      <p>{record.message}</p>
    </div>

    {#if record.entries.length > 0}
      <div class="torch-preview-viewport" bind:this={viewport} onscroll={syncViewportMetrics}>
        <div class="torch-preview-list-heading">
          <span>Archive entry</span>
          <span>Type</span>
          <span>Size</span>
          <span>Compressed</span>
        </div>
        <div class="torch-preview-list" style={`height: ${record.entries.length * ROW_HEIGHT}px;`}>
          {#each visibleEntries as entry, index (`${visibleStart + index}:${entry.name}`)}
            <div
              class="torch-preview-row"
              style={`transform: translateY(${(visibleStart + index) * ROW_HEIGHT}px);`}
            >
              <span class="torch-preview-entry" title={entry.name}>{entry.name}</span>
              <span class:storage={entry.kind === "storage"}>{kindLabel(entry.kind)}</span>
              <span>{formatBytes(entry.uncompressedSize)}</span>
              <span>{formatBytes(entry.compressedSize)}</span>
            </div>
          {/each}
        </div>
      </div>
      {#if record.truncated}
        <div class="torch-preview-limit">Entry list reached the 10,000 item safety limit.</div>
      {/if}
    {:else}
      <div class="torch-preview-empty">No archive entries are available for this serialization format.</div>
    {/if}
  {/if}
</section>

<style>
  .torch-preview {
    display: grid;
    grid-template-rows: 34px auto minmax(0, 1fr) auto;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    color: #d4d4d4;
    background: #1e1e1e;
  }

  .torch-preview-toolbar,
  .torch-preview-list-heading,
  .torch-preview-row {
    display: grid;
    grid-template-columns: minmax(240px, 1fr) 100px 100px 100px;
    align-items: center;
  }

  .torch-preview-toolbar {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 0 10px;
    border-bottom: 1px solid #333333;
    background: #252526;
  }

  .torch-preview-heading,
  .torch-preview-stat {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }

  .torch-preview-title,
  .torch-preview-meta,
  .torch-preview-entry {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .torch-preview-meta {
    color: #9d9d9d;
    font-size: 11px;
  }

  .torch-preview-summary {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 20px;
    min-height: 54px;
    padding: 8px 12px;
    border-bottom: 1px solid #333333;
    background: #202020;
    font-size: 12px;
  }

  .torch-preview-stat strong {
    color: #eeeeee;
    font-weight: 500;
  }

  .torch-preview-summary p {
    flex: 1 1 100%;
    margin: 0;
    color: #9d9d9d;
  }

  .torch-preview-list-heading {
    position: sticky;
    top: 0;
    z-index: 1;
    min-width: 560px;
    height: 28px;
    padding: 0 10px;
    border-bottom: 1px solid #3c3c3c;
    color: #b8b8b8;
    background: #252526;
    font-size: 11px;
  }

  .torch-preview-viewport {
    min-width: 0;
    min-height: 0;
    overflow: auto;
  }

  .torch-preview-list {
    position: relative;
    min-width: 560px;
  }

  .torch-preview-row {
    position: absolute;
    top: 0;
    right: 0;
    left: 0;
    height: 28px;
    padding: 0 10px;
    border-bottom: 1px solid #2a2a2a;
    color: #bdbdbd;
    font: 12px/28px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  }

  .torch-preview-row:hover {
    background: #2a2d2e;
  }

  .torch-preview-row .storage {
    color: #7cb7e8;
  }

  .torch-preview-entry {
    padding-right: 12px;
    color: #d4d4d4;
  }

  .torch-preview-state,
  .torch-preview-empty {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 0;
    color: #9d9d9d;
  }

  .torch-preview-state {
    grid-row: 2 / -1;
  }

  .torch-preview-empty {
    grid-row: 3 / -1;
  }

  .torch-preview-error {
    flex-direction: column;
    gap: 12px;
    padding: 24px;
  }

  .torch-preview-error p {
    max-width: 720px;
    margin: 0;
    text-align: center;
  }

  .torch-preview-error button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 10px;
    border: 1px solid #4b4b4b;
    border-radius: 3px;
    color: #d4d4d4;
    background: #333333;
    cursor: pointer;
  }

  .torch-preview-limit {
    padding: 5px 10px;
    border-top: 1px solid #333333;
    color: #cca700;
    background: #252526;
    font-size: 11px;
  }

  .torch-preview-spinner {
    width: 18px;
    height: 18px;
    border: 2px solid #555555;
    border-top-color: #cccccc;
    border-radius: 50%;
    animation: torch-preview-spin 0.8s linear infinite;
  }

  @keyframes torch-preview-spin {
    to { transform: rotate(360deg); }
  }
</style>
