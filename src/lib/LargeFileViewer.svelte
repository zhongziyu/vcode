<script lang="ts">
  import { tick } from "svelte";
  import {
    ChevronLeft,
    ChevronRight,
    ChevronsLeft,
    ChevronsRight,
    Edit3,
    Pause,
    Play,
    Radio,
    RefreshCw,
    RotateCcw,
  } from "lucide-svelte";
  import type { FileWindowResult } from "./api";
  import type { LargeFileScrollTarget, LargeViewMode, StreamBufferChunk } from "./largeFileTypes";

  export let result: FileWindowResult | null = null;
  export let busy = false;
  export let mode: LargeViewMode = "page";
  export let pageIndex = 1;
  export let totalPages = 1;
  export let streamChunks: StreamBufferChunk[] = [];
  export let streamRunning = false;
  export let streamFollow = true;
  export let streamPolling = false;
  export let streamBufferBytes = 0;
  export let streamOffset = 0;
  export let streamDroppedBytes = 0;
  export let streamSkippedBytes = 0;
  export let streamEncoding: "utf8" | "utf8Lossy" = "utf8";
  export let onHead: () => void | Promise<void> = () => {};
  export let onPrevious: () => void | Promise<void> = () => {};
  export let onNext: () => void | Promise<void> = () => {};
  export let onTail: () => void | Promise<void> = () => {};
  export let onRefresh: () => void | Promise<void> = () => {};
  export let onEdit: () => void | Promise<void> = () => {};
  export let onGoPage: (pageIndex: number) => void | Promise<void> = () => {};
  export let onStream: () => void | Promise<void> = () => {};
  export let onPauseStream: () => void | Promise<void> = () => {};
  export let onResumeStream: () => void | Promise<void> = () => {};
  export let onSetStreamFollow: (follow: boolean) => void | Promise<void> = () => {};
  export let onBackToPage: () => void | Promise<void> = () => {};
  export let scrollTarget: LargeFileScrollTarget = "none";
  export let scrollRequest = 0;

  let content: HTMLPreElement | null = null;
  let appliedScrollRequest = 0;
  let pageDraft = "1";
  let syncedPageIndex = 0;
  let suppressScrollHandler = false;

  $: if (content && scrollRequest !== appliedScrollRequest) {
    applyRequestedScroll(scrollRequest, scrollTarget);
  }

  $: if (pageIndex !== syncedPageIndex) {
    syncedPageIndex = pageIndex;
    pageDraft = String(pageIndex);
  }

  function formatBytes(bytes: number) {
    if (bytes < 1024) {
      return `${bytes} B`;
    }

    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(1)} KiB`;
    }

    return `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
  }

  function visibleRangeLabel() {
    if (!result) {
      return "-";
    }

    return `${formatBytes(result.startOffset)} - ${formatBytes(result.endOffset)}`;
  }

  function windowSizeLabel() {
    if (!result) {
      return "-";
    }

    return formatBytes(Math.max(0, result.endOffset - result.startOffset));
  }

  function applyRequestedScroll(request: number, target: LargeFileScrollTarget) {
    appliedScrollRequest = request;
    if (target === "none") {
      return;
    }

    const previousHeight = content?.scrollHeight ?? 0;
    const previousTop = content?.scrollTop ?? 0;

    void tick().then(() => {
      if (!content || request !== appliedScrollRequest) {
        return;
      }

      suppressScrollHandler = true;
      if (target === "bottom") {
        content.scrollTop = content.scrollHeight;
        releaseScrollSuppression();
        return;
      }

      if (target === "top") {
        content.scrollTop = 0;
        releaseScrollSuppression();
        return;
      }

      if (previousHeight <= 0) {
        releaseScrollSuppression();
        return;
      }

      content.scrollTop = previousTop + content.scrollHeight - previousHeight;
      releaseScrollSuppression();
    });
  }

  function releaseScrollSuppression() {
    window.setTimeout(() => {
      suppressScrollHandler = false;
    }, 0);
  }

  function submitPage(event: SubmitEvent) {
    event.preventDefault();
    if (!result || busy) {
      return;
    }

    const parsed = Number.parseInt(pageDraft.trim(), 10);
    if (!Number.isFinite(parsed)) {
      pageDraft = String(pageIndex);
      return;
    }

    const targetPage = Math.min(totalPages, Math.max(1, parsed));
    pageDraft = String(targetPage);
    void onGoPage(targetPage);
  }

  function handleContentScroll() {
    if (mode !== "stream" || !content || suppressScrollHandler) {
      return;
    }

    const bottomDistance = content.scrollHeight - content.clientHeight - content.scrollTop;
    const nearBottom = bottomDistance <= 24;
    if (nearBottom !== streamFollow) {
      void onSetStreamFollow(nearBottom);
    }
  }
</script>

<section class="large-file-viewer">
  <div class="large-file-toolbar">
    {#if mode === "page"}
      <button type="button" title="Head" disabled={!result || busy || pageIndex <= 1} onclick={onHead}>
        <ChevronsLeft size={15} />
        <span>Head</span>
      </button>
      <button type="button" title="Previous page" disabled={!result || busy || pageIndex <= 1} onclick={onPrevious}>
        <ChevronLeft size={15} />
        <span>Prev</span>
      </button>

      <form class="large-file-page-control" onsubmit={submitPage}>
        <span>Page</span>
        <input
          type="text"
          inputmode="numeric"
          aria-label="Page number"
          disabled={!result || busy}
          bind:value={pageDraft}
        />
        <span>/ {totalPages}</span>
        <button type="submit" title="Go to page" disabled={!result || busy}>Go</button>
      </form>

      <button type="button" title="Next page" disabled={!result || busy || pageIndex >= totalPages} onclick={onNext}>
        <span>Next</span>
        <ChevronRight size={15} />
      </button>
      <button type="button" title="Tail" disabled={!result || busy || pageIndex >= totalPages} onclick={onTail}>
        <span>Tail</span>
        <ChevronsRight size={15} />
      </button>
      <button type="button" title="Stream" disabled={!result || busy} onclick={onStream}>
        <Radio size={15} />
        <span>Stream</span>
      </button>
      <button type="button" title="Refresh" disabled={!result || busy} onclick={onRefresh}>
        <RefreshCw size={15} />
        <span>Refresh</span>
      </button>
    {:else}
      {#if streamRunning}
        <button type="button" title="Pause stream" disabled={busy} onclick={onPauseStream}>
          <Pause size={15} />
          <span>Pause</span>
        </button>
      {:else}
        <button type="button" title="Resume stream" disabled={busy} onclick={onResumeStream}>
          <Play size={15} />
          <span>Resume</span>
        </button>
      {/if}
      <button
        type="button"
        class:active={streamFollow}
        title="Follow stream output"
        disabled={busy}
        onclick={() => onSetStreamFollow(!streamFollow)}
      >
        <Radio size={15} />
        <span>Follow</span>
      </button>
      <button type="button" title="Back to paged view" disabled={busy} onclick={onBackToPage}>
        <RotateCcw size={15} />
        <span>Page</span>
      </button>
    {/if}
    <button type="button" title="Open in editor" disabled={!result || busy} onclick={onEdit}>
      <Edit3 size={15} />
      <span>Edit</span>
    </button>
  </div>

  {#if mode === "stream"}
    <div class="large-file-meta">
      <span>{streamRunning ? "Stream running" : "Stream paused"}</span>
      <span
        class="stream-poll-indicator"
        class:active={streamPolling}
        title={streamPolling ? "Polling" : "Waiting"}
        aria-label={streamPolling ? "Polling remote file" : "Waiting for next poll"}
      >
        <RefreshCw size={13} />
      </span>
      <span>offset {formatBytes(streamOffset)}</span>
      <span>buffer {formatBytes(streamBufferBytes)}</span>
      {#if streamDroppedBytes > 0}
        <span>dropped {formatBytes(streamDroppedBytes)}</span>
      {/if}
      {#if streamSkippedBytes > 0}
        <span>skipped {formatBytes(streamSkippedBytes)}</span>
      {/if}
      <span>{streamEncoding === "utf8Lossy" ? "UTF-8 lossy" : "UTF-8"}</span>
    </div>
    <pre class="large-file-content" bind:this={content} onscroll={handleContentScroll}>{#each streamChunks as chunk}{chunk.text}{/each}</pre>
  {:else if result}
    <div class="large-file-meta">
      <span>Page {pageIndex} / {totalPages}</span>
      <span>{windowSizeLabel()} loaded</span>
      <span>{visibleRangeLabel()}</span>
      <span>{formatBytes(result.metadata.size)} total</span>
      <span>{result.encoding === "utf8Lossy" ? "UTF-8 lossy" : "UTF-8"}</span>
    </div>
    <pre class="large-file-content" bind:this={content}>{result.text}</pre>
  {:else}
    <div class="large-file-empty">No window loaded</div>
  {/if}
</section>
