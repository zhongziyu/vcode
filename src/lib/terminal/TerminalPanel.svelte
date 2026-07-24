<script lang="ts">
  import { tick } from "svelte";
  import { Terminal, X } from "lucide-svelte";
  import {
    terminalPanelBodyLine,
    terminalPanelTitle,
    type TerminalPanelState,
  } from "./terminalPanelModel";

  export let state: TerminalPanelState;
  export let onClose: () => void | Promise<void> = () => {};

  let viewportElement: HTMLDivElement | null = null;
  let previousFocusRequest = 0;

  $: if (state.open && state.focusRequest !== previousFocusRequest) {
    previousFocusRequest = state.focusRequest;
    void tick().then(() => {
      viewportElement?.focus({ preventScroll: true });
    });
  }
</script>

{#if state.open}
  <section class="terminal-panel" aria-label="Terminal">
    <header class="terminal-header">
      <div class="terminal-title" title={terminalPanelTitle(state)}>
        <Terminal size={15} />
        <span>{terminalPanelTitle(state)}</span>
      </div>
      <span class="terminal-state">{state.message}</span>
      <button
        class="terminal-close-button"
        type="button"
        title="Close terminal"
        onclick={onClose}
      >
        <X size={15} />
      </button>
    </header>
    <div
      bind:this={viewportElement}
      class="terminal-viewport"
      role="textbox"
      aria-multiline="true"
      aria-readonly="true"
      tabindex="0"
    >
      {#if terminalPanelBodyLine(state)}
        <pre>{terminalPanelBodyLine(state)}</pre>
      {/if}
    </div>
  </section>
{/if}
