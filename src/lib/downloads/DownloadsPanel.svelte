<script lang="ts">
  import { Check, CircleAlert, Clock3, FolderOpen, Loader2, X } from "lucide-svelte";
  import type { DownloadRecord } from "./downloadHistoryModel";
  import {
    downloadRecordCanOpenFolder,
    downloadRecordDetail,
    downloadRecordMeta,
    downloadRecordStatus,
    downloadRecordTime,
    downloadRecordTitle,
    isDownloadRecordActive,
  } from "./downloadHistoryModel";

  export let records: DownloadRecord[] = [];
  export let canCancel = false;
  export let onCancel: () => void | Promise<void> = () => {};
  export let onClose: () => void | Promise<void> = () => {};
  export let onOpenFolder: (record: DownloadRecord) => void | Promise<void> = () => {};

  function iconKind(record: DownloadRecord) {
    if (record.phase === "completed") {
      return "done";
    }
    if (record.phase === "failed") {
      return "failed";
    }
    if (record.phase === "canceled") {
      return "canceled";
    }
    return "active";
  }
</script>

<section class="downloads-panel" aria-label="Downloads">
  <header class="downloads-panel-header">
    <strong>Downloads</strong>
    <button class="downloads-panel-close" type="button" title="Close Downloads" onclick={onClose}>
      <X size={14} />
    </button>
  </header>

  {#if records.length === 0}
    <div class="downloads-empty">No downloads yet</div>
  {:else}
    <div class="downloads-list">
      {#each records as record (record.taskId)}
        <article class="downloads-item" class:active={isDownloadRecordActive(record)}>
          <div class={`downloads-item-icon ${iconKind(record)}`} aria-hidden="true">
            {#if iconKind(record) === "done"}
              <Check size={14} />
            {:else if iconKind(record) === "failed"}
              <CircleAlert size={14} />
            {:else if iconKind(record) === "canceled"}
              <Clock3 size={14} />
            {:else}
              <Loader2 size={14} class="spin" />
            {/if}
          </div>
          <div class="downloads-item-body">
            <div class="downloads-item-title-row">
              <strong>{downloadRecordTitle(record)}</strong>
              <small>{downloadRecordTime(record)}</small>
            </div>
            <div class="downloads-item-status">
              <span>{downloadRecordStatus(record)}</span>
              <span>{downloadRecordMeta(record)}</span>
            </div>
            <div class="downloads-item-path" title={downloadRecordDetail(record)}>
              {downloadRecordDetail(record)}
            </div>
          </div>
          {#if downloadRecordCanOpenFolder(record) || (canCancel && isDownloadRecordActive(record))}
            <div class="downloads-item-actions">
              {#if downloadRecordCanOpenFolder(record)}
                <button
                  class="downloads-item-folder-action"
                  type="button"
                  title="Open containing folder"
                  aria-label={`Open containing folder for ${downloadRecordTitle(record)}`}
                  onclick={() => onOpenFolder(record)}
                >
                  <FolderOpen size={14} />
                </button>
              {/if}
              {#if canCancel && isDownloadRecordActive(record)}
                <button class="downloads-item-action" type="button" onclick={onCancel}>
                  Cancel
                </button>
              {/if}
            </div>
          {/if}
        </article>
      {/each}
    </div>
  {/if}
</section>
