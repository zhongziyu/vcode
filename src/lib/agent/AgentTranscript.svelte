<script lang="ts">
  import { tick } from "svelte";
  import type { AgentWorkspaceSession } from "./agentWorkspaceModel";

  export let session: AgentWorkspaceSession | null = null;
  export let onReadHistoryThread: (
    sessionId: string,
    threadId: string,
  ) => void | Promise<void> = () => {};
  export let onCloseHistoryThread: (sessionId: string) => void | Promise<void> = () => {};

  type HistoryThread = AgentWorkspaceSession["protocol"]["remoteHistory"]["threads"][number];
  type HistoryMessage =
    AgentWorkspaceSession["protocol"]["remoteHistory"]["selected"]["messages"][number];

  const HISTORY_PREVIEW_LIMIT = 3;

  let transcriptElement: HTMLDivElement | null = null;
  let lastAutoScrollKey = "";
  let historyDropdownOpenBySession: Record<string, boolean> = {};
  let historyThreads: HistoryThread[] = [];
  let visibleHistoryThreads: HistoryThread[] = [];
  let historyDropdownOpen = false;

  $: chatScrollKey = session
    ? `${session.sessionId}:${session.protocol.chatMessages.map((message) => `${message.messageId}:${message.text.length}:${message.status}`).join("|")}`
    : "";
  $: scheduleChatScroll(chatScrollKey);
  $: historyThreads = session?.protocol.remoteHistory.threads ?? [];
  $: historyDropdownOpen = session
    ? historyDropdownOpenBySession[session.sessionId] === true
    : false;
  $: visibleHistoryThreads = historyThreads.slice(0, HISTORY_PREVIEW_LIMIT);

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

  function formatThreadTime(seconds: number | null) {
    if (!seconds) {
      return "";
    }

    return new Date(seconds * 1000).toLocaleString();
  }

  function formatThreadAge(seconds: number | null) {
    if (!seconds) {
      return "";
    }

    const elapsedMs = Math.max(0, Date.now() - seconds * 1000);
    const minuteMs = 60 * 1000;
    const hourMs = 60 * minuteMs;
    const dayMs = 24 * hourMs;
    const weekMs = 7 * dayMs;

    if (elapsedMs < hourMs) {
      return `${Math.max(1, Math.floor(elapsedMs / minuteMs))}m`;
    }
    if (elapsedMs < dayMs) {
      return `${Math.floor(elapsedMs / hourMs)}h`;
    }
    if (elapsedMs < weekMs) {
      return `${Math.floor(elapsedMs / dayMs)}d`;
    }

    return `${Math.floor(elapsedMs / weekMs)}w`;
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

  function threadAge(thread: HistoryThread) {
    return formatThreadAge(thread.recencyAt ?? thread.updatedAt ?? thread.createdAt);
  }

  function historyCountLabel(session: AgentWorkspaceSession) {
    const count = session.protocol.remoteHistory.threads.length;
    return session.protocol.remoteHistory.nextCursor ? `${count}+` : String(count);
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

    historyDropdownOpenBySession = {
      ...historyDropdownOpenBySession,
      [session.sessionId]: false,
    };
    await onReadHistoryThread(session.sessionId, thread.id);
  }

  function toggleHistoryDropdown() {
    if (!session) {
      return;
    }

    historyDropdownOpenBySession = {
      ...historyDropdownOpenBySession,
      [session.sessionId]: !historyDropdownOpen,
    };
  }

  async function closeHistoryThread() {
    if (!session) {
      return;
    }

    await onCloseHistoryThread(session.sessionId);
  }
</script>

<div class="agent-transcript" bind:this={transcriptElement}>
  {#if session}
    {#if session.protocol.remoteHistory.selected.status !== "idle"}
      <section class="agent-history-detail" aria-label="Remote Codex history detail">
        <header>
          <button class="agent-history-back-button" type="button" onclick={() => void closeHistoryThread()}>
            &lt;
          </button>
          <div>
            <span>{threadTitle(session.protocol.remoteHistory.selected.thread, session.protocol.remoteHistory.selected.threadId)}</span>
            <small>{threadMeta(session.protocol.remoteHistory.selected.thread) || session.protocol.remoteHistory.selected.message}</small>
          </div>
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
    {:else}
      <section class="agent-history-list" aria-label="Remote Codex history">
        <header>
          <span>Chats</span>
          {#if session.protocol.remoteHistory.status === "loading"}
            <small>Loading</small>
          {:else if session.protocol.remoteHistory.status === "failed"}
            <small>{session.protocol.remoteHistory.message}</small>
          {/if}
        </header>
        {#if visibleHistoryThreads.length > 0}
          <div class="agent-history-items">
            {#each visibleHistoryThreads as thread (thread.id)}
              <button
                class="agent-history-item"
                class:selected={isSelectedHistoryThread(thread)}
                type="button"
                title={`${threadTitle(thread)}\n${threadMeta(thread)}`}
                disabled={isLoadingSelectedHistoryThread(thread)}
                onclick={() => {
                  void readHistoryThread(thread);
                }}
              >
                <strong>{threadTitle(thread)}</strong>
                <small>{threadAge(thread)}</small>
              </button>
            {/each}
          </div>
          {#if historyThreads.length > HISTORY_PREVIEW_LIMIT || session.protocol.remoteHistory.nextCursor}
            <div class="agent-history-dropdown-anchor">
              <button
                class="agent-history-view-button"
                type="button"
                aria-expanded={historyDropdownOpen}
                onclick={toggleHistoryDropdown}
              >
                View all ({historyCountLabel(session)})
              </button>
              {#if historyDropdownOpen}
                <div class="agent-history-dropdown" role="menu" aria-label="All loaded Codex chats">
                  {#each historyThreads as thread (thread.id)}
                    <button
                      class="agent-history-dropdown-item"
                      class:selected={isSelectedHistoryThread(thread)}
                      type="button"
                      role="menuitem"
                      title={`${threadTitle(thread)}\n${threadMeta(thread)}`}
                      disabled={isLoadingSelectedHistoryThread(thread)}
                      onclick={() => {
                        void readHistoryThread(thread);
                      }}
                    >
                      <strong>{threadTitle(thread)}</strong>
                      <small>{threadAge(thread)}</small>
                    </button>
                  {/each}
                </div>
              {/if}
            </div>
          {/if}
        {:else if session.protocol.remoteHistory.status === "ready"}
          <div class="agent-empty-messages">No remote history</div>
        {:else if session.protocol.remoteHistory.status === "idle"}
          <div class="agent-empty-messages">History loads after Codex is ready</div>
        {/if}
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
    {/if}
  {:else}
    <div class="agent-empty-messages">No Codex session</div>
  {/if}
</div>
