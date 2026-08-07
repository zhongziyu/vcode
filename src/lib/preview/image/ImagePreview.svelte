<script lang="ts">
  import { Expand, RefreshCw, ZoomIn, ZoomOut } from "lucide-svelte";
  import type { ImagePreviewRecord } from "../previewTypes";

  export let record: ImagePreviewRecord;
  export let onRetry: () => void | Promise<void> = () => {};

  let fit = true;
  let zoom = 1;
  let naturalWidth = 0;
  let naturalHeight = 0;
  let decodeError = "";
  let previousObjectUrl = "";

  $: if (record.objectUrl !== previousObjectUrl) {
    previousObjectUrl = record.objectUrl;
    fit = true;
    zoom = 1;
    naturalWidth = 0;
    naturalHeight = 0;
    decodeError = "";
  }

  function zoomBy(factor: number) {
    fit = false;
    zoom = Math.min(8, Math.max(0.1, zoom * factor));
  }

  function showActualSize() {
    fit = false;
    zoom = 1;
  }

  function showFitted() {
    fit = true;
  }

  function handleImageLoad(event: Event) {
    const image = event.currentTarget as HTMLImageElement;
    naturalWidth = image.naturalWidth;
    naturalHeight = image.naturalHeight;
    decodeError = "";
  }
</script>

<section class="image-preview" aria-label="Image preview">
  <header class="image-preview-toolbar">
    <div class="image-preview-actions">
      <button type="button" title="Zoom out" disabled={record.phase !== "ready"} onclick={() => zoomBy(0.8)}>
        <ZoomOut size={15} />
      </button>
      <button type="button" title="Actual size" disabled={record.phase !== "ready"} onclick={showActualSize}>
        <span class="actual-size-label">1:1</span>
      </button>
      <button type="button" title="Fit image" disabled={record.phase !== "ready"} onclick={showFitted}>
        <Expand size={15} />
      </button>
      <button type="button" title="Zoom in" disabled={record.phase !== "ready"} onclick={() => zoomBy(1.25)}>
        <ZoomIn size={15} />
      </button>
      <button type="button" title="Reload image" disabled={record.phase === "loading"} onclick={() => void onRetry()}>
        <RefreshCw size={15} />
      </button>
    </div>
    <span class="image-preview-meta">
      {#if naturalWidth > 0 && naturalHeight > 0}
        {naturalWidth} x {naturalHeight} | {fit ? "Fit" : `${Math.round(zoom * 100)}%`}
      {:else if record.phase === "loading"}
        Loading
      {:else}
        Preview
      {/if}
    </span>
  </header>

  <div class="image-preview-viewport">
    {#if record.phase === "loading"}
      <div class="image-preview-state"><span class="image-preview-spinner"></span></div>
    {:else if record.phase === "failed" || decodeError}
      <div class="image-preview-state image-preview-error">
        <p>{decodeError || record.error}</p>
        <button type="button" onclick={() => void onRetry()}>
          <RefreshCw size={15} />
          <span>Retry</span>
        </button>
      </div>
    {:else}
      <div class="image-preview-canvas" class:fit>
        <img
          src={record.objectUrl}
          alt={record.path.split("/").at(-1) ?? record.path}
          style={fit || naturalWidth === 0 ? "" : `width: ${naturalWidth * zoom}px; height: ${naturalHeight * zoom}px;`}
          onload={handleImageLoad}
          onerror={() => decodeError = "The image could not be decoded"}
        />
      </div>
    {/if}
  </div>
</section>

<style>
  .image-preview {
    display: grid;
    grid-template-rows: 34px minmax(0, 1fr);
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    color: #d4d4d4;
    background: #1e1e1e;
  }

  .image-preview-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-width: 0;
    padding: 0 8px;
    border-bottom: 1px solid #333333;
    background: #252526;
  }

  .image-preview-actions {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  .image-preview-actions button,
  .image-preview-error button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 28px;
    height: 26px;
    padding: 0 6px;
    border: 1px solid transparent;
    border-radius: 3px;
    color: #cccccc;
    background: transparent;
  }

  .image-preview-actions button:hover:not(:disabled),
  .image-preview-error button:hover:not(:disabled) {
    border-color: #4c4c4c;
    background: #37373d;
  }

  .image-preview-actions button:disabled {
    color: #666666;
  }

  .actual-size-label {
    font-size: 11px;
  }

  .image-preview-meta {
    min-width: 0;
    overflow: hidden;
    color: #9d9d9d;
    font-size: 12px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .image-preview-viewport {
    min-width: 0;
    min-height: 0;
    overflow: auto;
    background-color: #202020;
    background-image:
      linear-gradient(45deg, #292929 25%, transparent 25%),
      linear-gradient(-45deg, #292929 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #292929 75%),
      linear-gradient(-45deg, transparent 75%, #292929 75%);
    background-position: 0 0, 0 8px, 8px -8px, -8px 0;
    background-size: 16px 16px;
  }

  .image-preview-canvas {
    display: flex;
    align-items: flex-start;
    justify-content: flex-start;
    min-width: 100%;
    min-height: 100%;
    padding: 18px;
    box-sizing: border-box;
  }

  .image-preview-canvas.fit {
    align-items: center;
    justify-content: center;
  }

  .image-preview-canvas img {
    display: block;
    flex: 0 0 auto;
    max-width: none;
    max-height: none;
    object-fit: contain;
  }

  .image-preview-canvas.fit img {
    width: auto;
    height: auto;
    max-width: 100%;
    max-height: 100%;
  }

  .image-preview-state {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    color: #a7a7a7;
  }

  .image-preview-error {
    flex-direction: column;
    gap: 10px;
    padding: 24px;
    box-sizing: border-box;
    text-align: center;
  }

  .image-preview-error p {
    max-width: 640px;
    margin: 0;
    color: #f0a5a5;
  }

  .image-preview-error button {
    gap: 6px;
    border-color: #4c4c4c;
  }

  .image-preview-spinner {
    width: 18px;
    height: 18px;
    border: 2px solid #555555;
    border-top-color: #bcbcbc;
    border-radius: 50%;
    animation: image-preview-spin 0.8s linear infinite;
  }

  @keyframes image-preview-spin {
    to { transform: rotate(360deg); }
  }
</style>
