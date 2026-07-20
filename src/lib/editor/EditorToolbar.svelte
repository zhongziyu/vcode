<script lang="ts">
  import { RefreshCw, Save, X } from "lucide-svelte";
  import type { EditorToolbarState } from "./editorToolbarModel";

  export let state: EditorToolbarState;
  export let onClose: (sessionId?: string) => void = () => {};
  export let onActivateTab: (sessionId: string) => void = () => {};
  export let onSave: () => void = () => {};
  export let onCheckRemoteChange: () => void = () => {};
  export let onRetrySave: () => void = () => {};

  function closeTab(event: MouseEvent, sessionId: string) {
    event.stopPropagation();
    onClose(sessionId);
  }
</script>

<div class="tabs">
  <div class="tab-strip" role="tablist" aria-label="Open files">
    {#if state.tabs.length > 0}
      {#each state.tabs as tab (tab.id)}
        <div
          class="tab"
          class:active={tab.active}
          class:dirty={tab.dirty}
          role="tab"
          tabindex="0"
          aria-selected={tab.active}
          title={tab.title}
          onclick={() => onActivateTab(tab.id)}
          onkeydown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onActivateTab(tab.id);
            }
          }}
        >
          <span class="tab-label">{tab.label}</span>
          {#if tab.dirty}
            <span class="tab-dirty-dot" aria-label="Unsaved changes"></span>
          {/if}
          <button
            class="tab-close-button"
            type="button"
            title="Close file"
            aria-label="Close file"
            disabled={tab.closeDisabled}
            onclick={(event) => closeTab(event, tab.id)}
          >
            <X size={13} />
          </button>
        </div>
      {/each}
    {:else}
      <div class="tab empty" title={state.tabTitle}>
        <span class="tab-label">{state.tabLabel}</span>
      </div>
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
