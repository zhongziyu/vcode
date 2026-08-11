<script lang="ts">
  import { Bot, Bug, History, RefreshCw, X } from "lucide-svelte";
  import AgentApprovalPrompt from "./AgentApprovalPrompt.svelte";
  import AgentComposer from "./AgentComposer.svelte";
  import AgentDiagnosticsDialog from "./AgentDiagnosticsDialog.svelte";
  import AgentTranscript from "./AgentTranscript.svelte";
  import {
    activeAgentWorkspaceSession,
    type AgentWorkspaceSession,
    type AgentWorkspaceState,
  } from "./agentWorkspaceModel";
  import type {
    CodexApprovalDecision,
    CodexApprovalProfile,
    CodexReasoningEffort,
  } from "./codexAppServerProtocol";

  export let workspace: AgentWorkspaceState;
  export let connected = false;
  export let approvalProfile: CodexApprovalProfile = "approve";
  export let reasoningEffort: CodexReasoningEffort = "high";
  export let model = "gpt-5.5";
  export let onHide: () => void | Promise<void> = () => {};
  export let onDetect: () => void | Promise<void> = () => {};
  export let onSend: (sessionId: string, text: string) => void | Promise<void> = () => {};
  export let onStop: (sessionId: string) => void | Promise<void> = () => {};
  export let onApprovalProfileChange: (profile: CodexApprovalProfile) => void = () => {};
  export let onReasoningEffortChange: (effort: CodexReasoningEffort) => void = () => {};
  export let onModelChange: (model: string) => void = () => {};
  export let onResolveApproval: (
    sessionId: string,
    requestId: string,
    decision: CodexApprovalDecision,
  ) => void | Promise<void> = () => {};
  export let onRefreshHistory: (sessionId: string) => void | Promise<void> = () => {};
  export let onReadHistoryThread: (
    sessionId: string,
    threadId: string,
  ) => void | Promise<void> = () => {};
  export let onOpenLiveConversation: (sessionId: string) => void | Promise<void> = () => {};
  export let onCloseHistoryThread: (sessionId: string) => void | Promise<void> = () => {};
  export let onOpenFileLink: (path: string) => void | Promise<void> = () => {};
  export let onEditUserMessage: (
    sessionId: string,
    messageId: string,
    turnId: string,
    text: string,
  ) => boolean | Promise<boolean> = () => false;

  let activeSession: AgentWorkspaceSession | null = null;
  let composerText = "";
  let canSend = false;
  let canRefreshHistory = false;
  let diagnosticsOpen = false;

  $: activeSession = activeAgentWorkspaceSession(workspace);
  $: canSend = Boolean(
    activeSession
    && activeSession.status === "running"
    && activeSession.protocol.status === "threadReady"
    && activeSession.protocol.threadId
    && !activeSession.protocol.pendingResumeTurn
    && (
      activeSession.protocol.remoteHistory.selected.status === "idle"
      || activeSession.protocol.remoteHistory.selected.status === "ready"
    ),
  );
  $: turnRunning = Boolean(
    activeSession
      && (
        activeSession.protocol.status === "turnRunning"
        || activeSession.protocol.status === "turnStopping"
      ),
  );
  $: canRefreshHistory = Boolean(
    activeSession
    && activeSession.status === "running"
    && activeSession.protocol.threadId
    && activeSession.protocol.remoteHistory.status !== "loading",
  );

  async function submitComposer() {
    if (!activeSession || !canSend || !composerText.trim()) {
      return;
    }

    const text = composerText.trim();
    composerText = "";
    await onSend(activeSession.sessionId, text);
  }
</script>

<aside class="agent-panel" aria-label="Codex">
  <header class="agent-header">
    <div class="agent-title" title={workspace.discovery.message}>
      <Bot size={15} />
      <span>Codex</span>
    </div>
    <span class="agent-state">{workspace.discovery.status}</span>
    <div class="agent-actions">
      <button
        class="agent-icon-button"
        type="button"
        title="Detect Codex"
        disabled={!connected || workspace.discovery.status === "detecting"}
        onclick={onDetect}
      >
        <span class:spin={workspace.discovery.status === "detecting"}>
          <RefreshCw size={14} />
        </span>
      </button>
      <button
        class="agent-icon-button"
        type="button"
        title="Refresh History"
        disabled={!canRefreshHistory}
        onclick={() => {
          if (activeSession) {
            void onRefreshHistory(activeSession.sessionId);
          }
        }}
      >
        <History size={14} />
      </button>
      <button
        class="agent-icon-button"
        type="button"
        title="Diagnostics"
        disabled={!activeSession}
        onclick={() => {
          diagnosticsOpen = true;
        }}
      >
        <Bug size={14} />
      </button>
      <button
        class="agent-icon-button"
        type="button"
        title="Hide Codex"
        onclick={onHide}
      >
        <X size={15} />
      </button>
    </div>
  </header>

  <div class="agent-body">
    <div class="agent-main">
      <AgentTranscript
        session={activeSession}
        onReadHistoryThread={onReadHistoryThread}
        onOpenLiveConversation={onOpenLiveConversation}
        onCloseHistoryThread={onCloseHistoryThread}
        onOpenFileLink={onOpenFileLink}
        onEditUserMessage={onEditUserMessage}
      />
      <AgentApprovalPrompt
        sessionId={activeSession?.sessionId ?? ""}
        approvals={activeSession?.protocol.pendingApprovals ?? []}
        onResolve={onResolveApproval}
      />
      <AgentComposer
        value={composerText}
        disabled={!canSend && !turnRunning}
        running={turnRunning}
        stopping={activeSession?.protocol.status === "turnStopping"}
        approvalProfile={approvalProfile}
        reasoningEffort={reasoningEffort}
        model={model}
        models={activeSession?.protocol.modelList.models ?? []}
        modelListStatus={activeSession?.protocol.modelList.status ?? "idle"}
        modelListMessage={activeSession?.protocol.modelList.message ?? ""}
        requestedSettings={activeSession?.protocol.requestedThreadSettings ?? null}
        effectiveSettings={activeSession?.protocol.effectiveThreadSettings ?? null}
        onApprovalProfileChange={onApprovalProfileChange}
        onReasoningEffortChange={onReasoningEffortChange}
        onModelChange={onModelChange}
        onChange={(value) => {
          composerText = value;
        }}
        onSubmit={submitComposer}
        onStop={() => {
          if (activeSession) {
            void onStop(activeSession.sessionId);
          }
        }}
      />
    </div>
  </div>
  {#if diagnosticsOpen}
    <AgentDiagnosticsDialog
      session={activeSession}
      discovery={workspace.discovery}
      onClose={() => {
        diagnosticsOpen = false;
      }}
    />
  {/if}
</aside>
