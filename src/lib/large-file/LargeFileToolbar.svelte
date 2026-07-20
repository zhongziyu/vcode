<script lang="ts">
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
  import type { LargeFileViewerState } from "./largeFileViewModel";

  export let state: LargeFileViewerState;
  export let pageDraft = "1";
  export let onSubmitPage: (event: SubmitEvent) => void = () => {};
  export let onHead: () => void | Promise<void> = () => {};
  export let onPrevious: () => void | Promise<void> = () => {};
  export let onNext: () => void | Promise<void> = () => {};
  export let onTail: () => void | Promise<void> = () => {};
  export let onRefresh: () => void | Promise<void> = () => {};
  export let onEdit: () => void | Promise<void> = () => {};
  export let onStream: () => void | Promise<void> = () => {};
  export let onPauseStream: () => void | Promise<void> = () => {};
  export let onResumeStream: () => void | Promise<void> = () => {};
  export let onSetStreamFollow: (follow: boolean) => void | Promise<void> = () => {};
  export let onBackToPage: () => void | Promise<void> = () => {};
</script>

<div class="large-file-toolbar">
  {#if state.mode === "page"}
    <button type="button" title="Head" disabled={!state.page.canHead} onclick={onHead}>
      <ChevronsLeft size={15} />
      <span>Head</span>
    </button>
    <button type="button" title="Previous page" disabled={!state.page.canPrevious} onclick={onPrevious}>
      <ChevronLeft size={15} />
      <span>Prev</span>
    </button>

    <form class="large-file-page-control" onsubmit={onSubmitPage}>
      <span>Page</span>
      <input
        type="text"
        inputmode="numeric"
        aria-label="Page number"
        disabled={!state.result || state.busy}
        bind:value={pageDraft}
      />
      <span>/ {state.totalPages}</span>
      <button type="submit" title="Go to page" disabled={!state.result || state.busy}>Go</button>
    </form>

    <button type="button" title="Next page" disabled={!state.page.canNext} onclick={onNext}>
      <span>Next</span>
      <ChevronRight size={15} />
    </button>
    <button type="button" title="Tail" disabled={!state.page.canTail} onclick={onTail}>
      <span>Tail</span>
      <ChevronsRight size={15} />
    </button>
    <button type="button" title="Stream" disabled={!state.page.canStream} onclick={onStream}>
      <Radio size={15} />
      <span>Stream</span>
    </button>
    <button type="button" title="Refresh" disabled={!state.page.canRefresh} onclick={onRefresh}>
      <RefreshCw size={15} />
      <span>Refresh</span>
    </button>
  {:else}
    {#if state.stream.running}
      <button type="button" title="Pause stream" disabled={state.busy} onclick={onPauseStream}>
        <Pause size={15} />
        <span>Pause</span>
      </button>
    {:else}
      <button type="button" title="Resume stream" disabled={state.busy} onclick={onResumeStream}>
        <Play size={15} />
        <span>Resume</span>
      </button>
    {/if}
    <button
      type="button"
      class:active={state.stream.follow}
      title="Follow stream output"
      disabled={state.busy}
      onclick={() => onSetStreamFollow(!state.stream.follow)}
    >
      <Radio size={15} />
      <span>Follow</span>
    </button>
    <button type="button" title="Back to paged view" disabled={state.busy} onclick={onBackToPage}>
      <RotateCcw size={15} />
      <span>Page</span>
    </button>
  {/if}
  <button type="button" title="Open in editor" disabled={!state.page.canEdit} onclick={onEdit}>
    <Edit3 size={15} />
    <span>Edit</span>
  </button>
</div>
