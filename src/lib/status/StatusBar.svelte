<script lang="ts">
  import type { StatusBarState } from "./statusBarModel";

  export let state: StatusBarState;
  export let canCancelDownload = false;
  export let onCancelDownload: () => void | Promise<void> = () => {};
</script>

<footer class="statusbar">
  <span>{state.hostText}</span>
  <span>{state.pathText}</span>
  <span>{state.metaText}</span>
  <span>{state.statusText}</span>
  {#if canCancelDownload}
    <button
      class="statusbar-action"
      type="button"
      title="Cancel download"
      onclick={onCancelDownload}
    >
      Cancel
    </button>
  {/if}
</footer>
