<script lang="ts">
  import { tick } from "svelte";
  import { RefreshCw } from "lucide-svelte";
  import LargeFileToolbar from "./LargeFileToolbar.svelte";
  import {
    createLargeFileViewerState,
    type LargeFileViewerState,
  } from "./largeFileViewModel";
  import type { LargeFileScrollTarget } from "./largeFileTypes";

  export let state: LargeFileViewerState = createLargeFileViewerState({
    result: null,
    busy: false,
    mode: "page",
    pageIndex: 1,
    metadata: null,
    streamChunks: [],
    streamRunning: false,
    streamFollow: true,
    streamPolling: false,
    streamBufferBytes: 0,
    streamOffset: 0,
    streamDroppedBytes: 0,
    streamSkippedBytes: 0,
    streamEncoding: "utf8",
    scrollTarget: "none",
    scrollRequest: 0,
  });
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

  let content: HTMLPreElement | null = null;
  let appliedScrollRequest = 0;
  let pageDraft = "1";
  let syncedPageIndex = 0;
  let suppressScrollHandler = false;

  $: if (content && state.scrollRequest !== appliedScrollRequest) {
    applyRequestedScroll(state.scrollRequest, state.scrollTarget);
  }

  $: if (state.pageIndex !== syncedPageIndex) {
    syncedPageIndex = state.pageIndex;
    pageDraft = String(state.pageIndex);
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
    if (!state.result || state.busy) {
      return;
    }

    const parsed = Number.parseInt(pageDraft.trim(), 10);
    if (!Number.isFinite(parsed)) {
      pageDraft = String(state.pageIndex);
      return;
    }

    const targetPage = Math.min(state.totalPages, Math.max(1, parsed));
    pageDraft = String(targetPage);
    void onGoPage(targetPage);
  }

  function handleContentScroll() {
    if (state.mode !== "stream" || !content || suppressScrollHandler) {
      return;
    }

    const bottomDistance = content.scrollHeight - content.clientHeight - content.scrollTop;
    const nearBottom = bottomDistance <= 24;
    if (nearBottom !== state.stream.follow) {
      void onSetStreamFollow(nearBottom);
    }
  }
</script>

<section class="large-file-viewer">
  <LargeFileToolbar
    {state}
    bind:pageDraft
    onSubmitPage={submitPage}
    onHead={onHead}
    onPrevious={onPrevious}
    onNext={onNext}
    onTail={onTail}
    onRefresh={onRefresh}
    onEdit={onEdit}
    onStream={onStream}
    onPauseStream={onPauseStream}
    onResumeStream={onResumeStream}
    onSetStreamFollow={onSetStreamFollow}
    onBackToPage={onBackToPage}
  />

  {#if state.mode === "stream"}
    <div class="large-file-meta">
      <span>{state.stream.statusLabel}</span>
      <span
        class="stream-poll-indicator"
        class:active={state.stream.polling}
        title={state.stream.pollingTitle}
        aria-label={state.stream.pollingAriaLabel}
      >
        <RefreshCw size={13} />
      </span>
      <span>offset {state.stream.offsetLabel}</span>
      <span>buffer {state.stream.bufferLabel}</span>
      {#if state.stream.droppedBytes > 0}
        <span>dropped {state.stream.droppedLabel}</span>
      {/if}
      {#if state.stream.skippedBytes > 0}
        <span>skipped {state.stream.skippedLabel}</span>
      {/if}
      <span>{state.stream.encodingLabel}</span>
    </div>
    <pre class="large-file-content" bind:this={content} onscroll={handleContentScroll}>{#each state.stream.chunks as chunk}{chunk.text}{/each}</pre>
  {:else if state.result}
    <div class="large-file-meta">
      <span>Page {state.pageIndex} / {state.totalPages}</span>
      <span>{state.page.windowSizeLabel} loaded</span>
      <span>{state.page.visibleRangeLabel}</span>
      <span>{state.page.totalSizeLabel} total</span>
      <span>{state.page.encodingLabel}</span>
    </div>
    <pre class="large-file-content" bind:this={content}>{state.result.text}</pre>
  {:else}
    <div class="large-file-empty">No window loaded</div>
  {/if}
</section>
