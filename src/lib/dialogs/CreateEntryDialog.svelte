<script lang="ts">
  import { onMount, tick } from "svelte";
  import type { CreateEntryKind } from "../tree/fileTreeTypes";

  export let kind: CreateEntryKind = "file";
  export let parentPath = "";
  export let error = "";
  export let busy = false;
  export let onCancel: () => void = () => {};
  export let onSubmit: (name: string) => void | Promise<void> = () => {};

  let name = "";
  let input: HTMLInputElement | null = null;

  onMount(() => {
    void tick().then(() => input?.focus());
  });

  function submit(event: SubmitEvent) {
    event.preventDefault();
    void onSubmit(name);
  }
</script>

<section class="modal-backdrop" aria-label="Create entry dialog">
  <div class="dirty-dialog" role="dialog" aria-modal="true" aria-labelledby="create-dialog-title">
    <form onsubmit={submit}>
      <h2 id="create-dialog-title">
        {kind === "file" ? "New file" : "New folder"}
      </h2>
      {#if parentPath}
        <p class="dialog-detail">Create in <span>{parentPath}</span></p>
      {/if}
      <label class="dialog-field">
        <span>Name</span>
        <input bind:this={input} bind:value={name} disabled={busy} autocomplete="off" />
      </label>
      {#if error}
        <p class="dialog-error">{error}</p>
      {/if}
      <div class="dialog-actions">
        <button class="dialog-button" type="button" disabled={busy} onclick={onCancel}>
          Cancel
        </button>
        <button class="dialog-button primary" type="submit" disabled={busy}>
          Create
        </button>
      </div>
    </form>
  </div>
</section>
