<script lang="ts">
  import { onMount, tick } from "svelte";
  import type { DeleteTaskSnapshot } from "../api/api";
  import type { DeleteEntryPromptState } from "../tree/deleteEntryModel";

  export let prompt: DeleteEntryPromptState;
  export let error = "";
  export let busy = false;
  export let taskSnapshot: DeleteTaskSnapshot | null = null;
  export let progressLabel = "";
  export let taskRunning = false;
  export let taskReady = false;
  export let canConfirmTask = false;
  export let canStopTask = false;
  export let onCancel: () => void | Promise<void> = () => {};
  export let onConfirm: () => void | Promise<void> = () => {};
  export let onCancelTask: () => void | Promise<void> = () => {};
  export let onConfirmTask: () => void | Promise<void> = () => {};

  let deleteButton: HTMLButtonElement | null = null;
  let cancelButton: HTMLButtonElement | null = null;
  let closeButton: HTMLButtonElement | null = null;

  // The task owns the global mutation lock while it waits for confirmation.
  $: taskActionBusy = busy && !taskRunning && !taskReady;

  onMount(() => {
    void tick().then(() => deleteButton?.focus());
  });

  $: if (taskReady) {
    void tick().then(() => cancelButton?.focus());
  }

  $: if (taskSnapshot && !taskRunning && !taskReady) {
    void tick().then(() => closeButton?.focus());
  }
</script>

<section class="modal-backdrop" aria-label="Delete entry dialog">
  <div class="dirty-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-dialog-title">
    <h2 id="delete-dialog-title">{prompt.title}</h2>
    <p>{prompt.question}</p>
    <p class="dialog-detail"><span>{prompt.detail}</span></p>
    {#if prompt.note}
      <p class="dialog-detail">{prompt.note}</p>
    {/if}
    {#if progressLabel}
      <p class="dialog-progress">{progressLabel}</p>
    {/if}
    {#if taskRunning}
      <p class="dialog-detail">Stop is best-effort. Entries already deleted will remain deleted.</p>
    {:else if taskReady}
      <p class="dialog-detail">
        Only direct children were counted. Delete still recurses into nested folders.
      </p>
    {/if}
    {#if error}
      <p class="dialog-error">{error}</p>
    {:else if taskSnapshot?.error}
      <p class="dialog-error">{taskSnapshot.error}</p>
    {/if}
    <div class="dialog-actions">
      {#if taskSnapshot && taskRunning}
        <button
          bind:this={deleteButton}
          class="dialog-button"
          type="button"
          disabled={taskActionBusy || !canStopTask}
          onclick={onCancelTask}
        >
          {taskSnapshot.cancelRequested ? "Stop requested..." : "Request stop"}
        </button>
      {:else if taskSnapshot && taskReady}
        <button
          bind:this={cancelButton}
          class="dialog-button"
          type="button"
          disabled={taskActionBusy}
          onclick={onCancelTask}
        >
          Cancel
        </button>
        <button
          bind:this={deleteButton}
          class="dialog-button danger"
          type="button"
          disabled={taskActionBusy || !canConfirmTask}
          onclick={onConfirmTask}
        >
          Delete folder
        </button>
      {:else if taskSnapshot}
        <button
          bind:this={closeButton}
          class="dialog-button"
          type="button"
          disabled={busy}
          onclick={onCancel}
        >
          Close
        </button>
      {:else}
        <button class="dialog-button" type="button" disabled={busy} onclick={onCancel}>
          Cancel
        </button>
        <button
          bind:this={deleteButton}
          class="dialog-button danger"
          type="button"
          disabled={busy}
          onclick={onConfirm}
        >
          {prompt.confirmLabel}
        </button>
      {/if}
    </div>
  </div>
</section>
