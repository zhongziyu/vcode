<script lang="ts">
  import { onMount, tick } from "svelte";
  import type { RemoteEntry } from "../api/api";

  export let target: RemoteEntry;
  export let error = "";
  export let busy = false;
  export let onCancel: () => void = () => {};
  export let onSubmit: (name: string) => void | Promise<void> = () => {};

  let name = "";
  let input: HTMLInputElement | null = null;

  onMount(() => {
    name = target.name;
    void tick().then(() => {
      input?.focus();
      input?.select();
    });
  });

  $: if (target && name === "") {
    name = target.name;
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    void onSubmit(name);
  }
</script>

<section class="modal-backdrop" aria-label="Rename entry dialog">
  <div class="dirty-dialog" role="dialog" aria-modal="true" aria-labelledby="rename-dialog-title">
    <form onsubmit={submit}>
      <h2 id="rename-dialog-title">Rename</h2>
      <p>Rename <span>{target.path}</span></p>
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
          Rename
        </button>
      </div>
    </form>
  </div>
</section>
