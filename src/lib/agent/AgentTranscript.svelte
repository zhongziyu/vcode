<script lang="ts">
  import { tick } from "svelte";
  import { AlertCircle, CheckCircle2, LoaderCircle, MessageSquare } from "lucide-svelte";
  import type { AgentDiscoveryState, AgentWorkspaceSession } from "./agentWorkspaceModel";

  export let discovery: AgentDiscoveryState;
  export let session: AgentWorkspaceSession | null = null;
  export let onReadHistoryThread: (
    sessionId: string,
    threadId: string,
  ) => void | Promise<void> = () => {};

  type HistoryThread = AgentWorkspaceSession["protocol"]["remoteHistory"]["threads"][number];
  type HistoryMessage =
    AgentWorkspaceSession["protocol"]["remoteHistory"]["selected"]["messages"][number];

  let transcriptElement: HTMLDivElement | null = null;
  let lastAutoScrollKey = "";
  let diagnosticsOpenBySession: Record<string, boolean> = {};

  $: statusIcon = discovery.status;
  $: chatScrollKey = session
    ? `${session.sessionId}:${session.protocol.chatMessages.map((message) => `${message.messageId}:${message.text.length}:${message.status}`).join("|")}`
    : "";
  $: scheduleChatScroll(chatScrollKey);

  function scheduleChatScroll(key: string) {
    if (!key || key === lastAutoScrollKey) {
      return;
    }

    lastAutoScrollKey = key;
    void tick().then(() => {
      if (!transcriptElement) {
        return;
      }

      transcriptElement.scrollTop = transcriptElement.scrollHeight;
    });
  }

  function diagnosticsOpen(session: AgentWorkspaceSession) {
    return session.protocol.status === "failed"
      || diagnosticsOpenBySession[session.sessionId] === true;
  }

  function handleDiagnosticsToggle(session: AgentWorkspaceSession, event: Event) {
    diagnosticsOpenBySession = {
      ...diagnosticsOpenBySession,
      [session.sessionId]: event.currentTarget instanceof HTMLDetailsElement
        ? event.currentTarget.open
        : false,
    };
  }

  function formatThreadActivity(session: AgentWorkspaceSession) {
    const activity = session.protocol.threadActivity;
    if (!activity.activeFlags.length) {
      return activity.type;
    }

    return `${activity.type} (${activity.activeFlags.join(", ")})`;
  }

  function formatTokenUsage(session: AgentWorkspaceSession) {
    const usage = session.protocol.tokenUsage;
    if (!usage) {
      return "No usage";
    }

    const total = usage.totalTokens.toLocaleString();
    const output = usage.outputTokens.toLocaleString();
    const reasoning = usage.reasoningOutputTokens > 0
      ? ` - ${usage.reasoningOutputTokens.toLocaleString()} reasoning`
      : "";
    return `${total} total - ${output} out${reasoning}`;
  }

  function formatThreadTime(seconds: number | null) {
    if (!seconds) {
      return "";
    }

    return new Date(seconds * 1000).toLocaleString();
  }

  function threadTitle(thread: HistoryThread | null, fallback = "") {
    if (!thread) {
      return fallback;
    }

    return thread.name || thread.preview || thread.id;
  }

  function threadMeta(thread: HistoryThread | null) {
    if (!thread) {
      return "";
    }

    return [
      formatThreadTime(thread.recencyAt ?? thread.updatedAt ?? thread.createdAt),
      thread.cwd,
      thread.statusType,
    ].filter(Boolean).join(" - ");
  }

  function historyMessageAuthor(message: HistoryMessage) {
    return message.role === "user" ? "You" : "Codex";
  }

  function isSelectedHistoryThread(thread: HistoryThread) {
    return session?.protocol.remoteHistory.selected.threadId === thread.id;
  }

  function isLoadingSelectedHistoryThread(thread: HistoryThread) {
    return isSelectedHistoryThread(thread)
      && session?.protocol.remoteHistory.selected.status === "loading";
  }

  async function readHistoryThread(thread: HistoryThread) {
    if (!session) {
      return;
    }

    await onReadHistoryThread(session.sessionId, thread.id);
  }
</script>

<div class="agent-transcript" bind:this={transcriptElement}>
  <div class="agent-discovery-row" class:ready={discovery.status === "ready"} class:warning={discovery.status === "unavailable" || discovery.status === "failed"}>
    {#if statusIcon === "detecting"}
      <LoaderCircle class="spin" size={15} />
    {:else if statusIcon === "ready"}
      <CheckCircle2 size={15} />
    {:else if statusIcon === "unavailable" || statusIcon === "failed"}
      <AlertCircle size={15} />
    {:else}
      <MessageSquare size={15} />
    {/if}
    <div>
      <strong>Codex</strong>
      <span>{discovery.message}</span>
    </div>
  </div>

  {#if session}
    <section class="agent-session-summary" aria-label="Active Codex session">
      <div>
        <span>Host</span>
        <strong>{session.hostAlias}</strong>
      </div>
      <div>
        <span>CWD</span>
        <strong title={session.cwd}>{session.cwd}</strong>
      </div>
      <div>
        <span>Status</span>
        <strong>{session.message}</strong>
      </div>
      <div>
        <span>Protocol</span>
        <strong>{session.protocol.message}</strong>
      </div>
      <div>
        <span>Thread</span>
        <strong>{formatThreadActivity(session)}</strong>
      </div>
      <div>
        <span>Tokens</span>
        <strong>{formatTokenUsage(session)}</strong>
      </div>
    </section>
    {#if session.protocol.chatMessages.length > 0}
      <section class="agent-chat-log" aria-label="Codex conversation">
        {#each session.protocol.chatMessages as message (message.messageId)}
          <article class="agent-chat-message" class:user={message.role === "user"} class:assistant={message.role === "assistant"} class:failed={message.status === "failed"}>
            <header>
              <span>{message.role === "user" ? "You" : message.role === "assistant" ? "Codex" : "System"}</span>
              {#if message.status === "streaming"}
                <small>running</small>
              {:else if message.status === "failed"}
                <small>failed</small>
              {/if}
            </header>
            <p>{message.text}</p>
          </article>
        {/each}
      </section>
    {/if}
    {#if session.protocol.chatMessages.length === 0}
      <div class="agent-empty-messages">No messages</div>
    {/if}
    {#if session.protocol.remoteHistory.status !== "idle"}
      <section class="agent-history-list" aria-label="Remote Codex history">
        <header>
          <span>Remote History</span>
          <small>{session.protocol.remoteHistory.message}</small>
        </header>
        {#if session.protocol.remoteHistory.threads.length > 0}
          <div class="agent-history-items">
            {#each session.protocol.remoteHistory.threads as thread (thread.id)}
              <button
                class="agent-history-item"
                class:selected={isSelectedHistoryThread(thread)}
                type="button"
                title={thread.id}
                disabled={isLoadingSelectedHistoryThread(thread)}
                onclick={() => {
                  void readHistoryThread(thread);
                }}
              >
                <strong>{threadTitle(thread)}</strong>
                <small>{threadMeta(thread)}</small>
              </button>
            {/each}
          </div>
        {:else if session.protocol.remoteHistory.status === "ready"}
          <div class="agent-empty-messages">No remote history</div>
        {/if}
        {#if session.protocol.remoteHistory.selected.status !== "idle"}
          <section class="agent-history-detail" aria-label="Remote Codex history detail">
            <header>
              <span>{threadTitle(session.protocol.remoteHistory.selected.thread, session.protocol.remoteHistory.selected.threadId)}</span>
              <small>{session.protocol.remoteHistory.selected.message}</small>
            </header>
            {#if session.protocol.remoteHistory.selected.status === "loading"}
              <div class="agent-empty-messages">Loading remote thread</div>
            {:else if session.protocol.remoteHistory.selected.status === "failed"}
              <div class="agent-empty-messages">{session.protocol.remoteHistory.selected.message}</div>
            {:else if session.protocol.remoteHistory.selected.messages.length > 0}
              <div class="agent-history-chat-log">
                {#each session.protocol.remoteHistory.selected.messages as message (message.messageId)}
                  <article class="agent-chat-message" class:user={message.role === "user"} class:assistant={message.role === "assistant"}>
                    <header>
                      <span>{historyMessageAuthor(message)}</span>
                    </header>
                    <p>{message.text}</p>
                  </article>
                {/each}
              </div>
            {:else}
              <div class="agent-empty-messages">No messages</div>
            {/if}
          </section>
        {/if}
      </section>
    {/if}
    {#if session.protocol.messages.length > 0 || session.outputs.length > 0}
      <details
        class="agent-diagnostics"
        open={diagnosticsOpen(session)}
        ontoggle={(event) => handleDiagnosticsToggle(session, event)}
      >
        <summary>Diagnostics</summary>
        {#if session.protocol.messages.length > 0}
          <section class="agent-protocol-log" aria-label="Codex protocol messages">
            {#each session.protocol.messages as message (message.entryId)}
              <div class="agent-protocol-row" class:outbound={message.direction === "outbound"} class:invalid={message.kind === "invalid"}>
                <span>{message.direction === "outbound" ? ">" : "<"}</span>
                <strong>{message.summary}</strong>
              </div>
            {/each}
          </section>
        {/if}
        {#if session.outputs.length > 0}
          <pre class="agent-raw-output" aria-label="Codex app-server output">{#each session.outputs as output (output.serial)}
<span class:error={output.stream === "stderr"}>{output.data}</span>{/each}</pre>
        {/if}
      </details>
    {/if}
  {:else}
    <div class="agent-empty-messages">No Codex session</div>
  {/if}
</div>
