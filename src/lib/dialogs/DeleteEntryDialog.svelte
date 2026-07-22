<script lang="ts">
  import { onMount, tick } from "svelte";
  import type { DeleteEntryPromptState } from "../tree/deleteEntryModel";

  export let prompt: DeleteEntryPromptState;
  export let error = "";
  export let busy = false;
  export let onCancel: () => void = () => {};
  export let onConfirm: () => void | Promise<void> = () => {};

  let deleteButton: HTMLButtonElement | null = null;

  onMount(() => {
    void tick().then(() => deleteButton?.focus());
  });

  function submit(event: SubmitEvent) {
    event.preventDefault();
    void onConfirm();
  }
</script>

<section class="modal-backdrop" aria-label="Delete entry dialog">
  <div class="dirty-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-dialog-title">
    <form onsubmit={submit}>
      <h2 id="delete-dialog-title">{prompt.title}</h2>
      <p>{prompt.question}</p>
      <p class="dialog-detail"><span>{prompt.detail}</span></p>
      {#if prompt.entry.metadata.kind === "directory"}
        <p class="dialog-detail">Only empty folders can be deleted.</p>
      {/if}
      {#if error}
        <p class="dialog-error">{error}</p>
      {/if}
      <div class="dialog-actions">
        <button class="dialog-button" type="button" disabled={busy} onclick={onCancel}>
          Cancel
        </button>
        <button bind:this={deleteButton} class="dialog-button danger" type="submit" disabled={busy}>
          {prompt.confirmLabel}
        </button>
      </div>
    </form>
  </div>
</section>
