<script lang="ts">
  import { RefreshCw, Save, X } from "lucide-svelte";
  import type { EditorToolbarState } from "./editorToolbarModel";

  export let state: EditorToolbarState;
  export let onClose: () => void = () => {};
  export let onSave: () => void = () => {};
  export let onCheckRemoteChange: () => void = () => {};
  export let onRetrySave: () => void = () => {};
</script>

<div class="tabs">
  <div class="tab" class:empty={!state.hasActiveFile} title={state.tabTitle}>
    <span class="tab-label">{state.tabLabel}</span>
    {#if state.hasActiveFile}
      <button
        class="tab-close-button"
        type="button"
        title="Close file"
        aria-label="Close file"
        disabled={state.closeDisabled}
        onclick={onClose}
      >
        <X size={13} />
      </button>
    {/if}
  </div>
  <button
    class="save-button"
    type="button"
    title="Save"
    disabled={state.saveDisabled}
    onclick={onSave}
  >
    <Save size={15} />
    <span>Save</span>
  </button>
  <button
    class="save-button check-remote-button"
    type="button"
    title="Check remote changes"
    disabled={state.checkDisabled}
    onclick={onCheckRemoteChange}
  >
    <span class="check-remote-icon" class:spin={state.checkingRemoteChange}>
      <RefreshCw size={15} />
    </span>
    <span>Check</span>
  </button>
  {#if state.notice}
    <span
      class="remote-change-notice"
      class:changed={state.notice.changed}
      title={state.notice.title}
    >
      {state.notice.text}
    </span>
  {/if}
  {#if state.retry}
    <button
      class="save-button retry-save-button"
      type="button"
      title={state.retry.title}
      disabled={state.retry.disabled}
      onclick={onRetrySave}
    >
      <RefreshCw size={15} />
      <span>Retry</span>
    </button>
  {/if}
</div>
