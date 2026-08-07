<script lang="ts">
  import { Plus, Terminal as TerminalIcon, Trash2, X } from "lucide-svelte";
  import TerminalView from "./TerminalView.svelte";
  import {
    activeTerminalWorkspaceSession,
    terminalWorkspaceSessionDisplayName,
    terminalWorkspaceSessionTitle,
    terminalWorkspaceSessions,
    type TerminalWorkspaceSession,
    type TerminalWorkspaceState,
  } from "./terminalWorkspaceModel";

  export let workspace: TerminalWorkspaceState;
  export let height = 220;
  export let minHeight = 120;
  export let maxHeight = 560;
  export let resizing = false;
  export let onHide: () => void | Promise<void> = () => {};
  export let onNew: () => void | Promise<void> = () => {};
  export let onKill: (sessionId: string) => void | Promise<void> = () => {};
  export let onActivate: (sessionId: string) => void | Promise<void> = () => {};
  export let onReady: (sessionId: string, cols: number, rows: number) => void | Promise<void> = () => {};
  export let onInput: (sessionId: string, data: string) => void | Promise<void> = () => {};
  export let onResize: (sessionId: string, cols: number, rows: number) => void | Promise<void> = () => {};
  export let onResizeStart: (event: PointerEvent) => void = () => {};
  export let onResizeKeydown: (event: KeyboardEvent) => void = () => {};
  export let onProcessTitle: (sessionId: string, title: string) => void | Promise<void> = () => {};
  export let onError: (sessionId: string, message: string) => void | Promise<void> = () => {};

  let sessions: TerminalWorkspaceSession[] = [];
  let activeSession: TerminalWorkspaceSession | null = null;
  let activeTitle = "Terminal";
  let activeMessage = "";

  $: sessions = terminalWorkspaceSessions(workspace);
  $: activeSession = activeTerminalWorkspaceSession(workspace);
  $: activeTitle = activeSession ? terminalWorkspaceSessionTitle(activeSession) : "Terminal";
  $: activeMessage = activeSession?.state.panel.message ?? "";
</script>

{#if sessions.length > 0}
  <section
    class="terminal-panel"
    class:terminal-panel-hidden={!workspace.visible}
    class:terminal-panel-resizing={resizing}
    style={`--terminal-panel-height: ${height}px;`}
    aria-label="Terminal"
  >
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class="terminal-resizer"
      role="separator"
      aria-label="Resize terminal"
      aria-orientation="horizontal"
      aria-valuemin={minHeight}
      aria-valuemax={maxHeight}
      aria-valuenow={height}
      tabindex="0"
      onpointerdown={onResizeStart}
      onkeydown={onResizeKeydown}
    ></div>
    <header class="terminal-header">
      <div class="terminal-title" title={activeTitle}>
        <TerminalIcon size={15} />
        <span>{activeTitle}</span>
      </div>
      <span class="terminal-state">{activeMessage}</span>
      <div class="terminal-actions">
        <button
          class="terminal-action-button"
          type="button"
          title="New Terminal"
          onclick={() => void onNew()}
        >
          <Plus size={14} />
          <span>New Terminal</span>
        </button>
        {#if sessions.length === 1}
          <button
            class="terminal-action-button terminal-action-danger"
            type="button"
            title="Kill Terminal"
            onclick={() => {
              if (activeSession) {
                void onKill(activeSession.sessionId);
              }
            }}
          >
            <Trash2 size={14} />
            <span>Kill Terminal</span>
          </button>
        {/if}
        <button
          class="terminal-close-button"
          type="button"
          title="Hide terminal"
          onclick={onHide}
        >
          <X size={15} />
        </button>
      </div>
    </header>
    <div
      class="terminal-body"
      class:terminal-body-with-sidebar={sessions.length > 1}
    >
      <div class="terminal-view-stack">
        {#each sessions as session (session.sessionId)}
          <TerminalView
            state={session.state.panel}
            output={session.state.output}
            active={workspace.visible && session.sessionId === workspace.activeSessionId}
            onReady={(cols, rows) => onReady(session.sessionId, cols, rows)}
            onInput={(data) => onInput(session.sessionId, data)}
            onResize={(cols, rows) => onResize(session.sessionId, cols, rows)}
            onProcessTitle={(title) => onProcessTitle(session.sessionId, title)}
            onError={(message) => onError(session.sessionId, message)}
          />
        {/each}
      </div>
      {#if sessions.length > 1}
        <aside class="terminal-sidebar" aria-label="Terminal sessions">
          {#each sessions as session (session.sessionId)}
            <div
              class="terminal-sidebar-item"
              class:terminal-sidebar-item-active={session.sessionId === workspace.activeSessionId}
            >
              <button
                class="terminal-sidebar-select"
                type="button"
                title={`${terminalWorkspaceSessionDisplayName(session)}: ${session.state.panel.message}`}
                onclick={() => onActivate(session.sessionId)}
              >
                <span class="terminal-sidebar-name">{terminalWorkspaceSessionDisplayName(session)}</span>
                <span class="terminal-sidebar-status">{session.state.panel.status}</span>
              </button>
              <button
                class="terminal-sidebar-kill"
                type="button"
                title={`Kill ${session.label}`}
                onclick={(event) => {
                  event.stopPropagation();
                  void onKill(session.sessionId);
                }}
              >
                <Trash2 size={13} />
              </button>
            </div>
          {/each}
        </aside>
      {/if}
    </div>
  </section>
{/if}
