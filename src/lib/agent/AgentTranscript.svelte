<script lang="ts">
  import { tick } from "svelte";
  import { ArrowUp, Pencil, X } from "lucide-svelte";
  import AgentChangeGroup from "./AgentChangeGroup.svelte";
  import AgentMessageContent from "./AgentMessageContent.svelte";
  import AgentReasoningBlock from "./AgentReasoningBlock.svelte";
  import AgentToolMessage from "./AgentToolMessage.svelte";
  import type {
    AgentChatMessageStatus,
    AgentReasoningBlock as ReasoningBlock,
    AgentWorkspaceSession,
  } from "./agentWorkspaceModel";
  import {
    agentTranscriptActivitiesByTurn,
    agentTranscriptConversationBlocks,
    buildAgentTranscriptBlocks,
    type AgentTranscriptActivityBlock,
  } from "./agentTranscriptBlocks";

  export let session: AgentWorkspaceSession | null = null;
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

  type HistoryThread = AgentWorkspaceSession["protocol"]["remoteHistory"]["threads"][number];
  type HistoryMessage =
    AgentWorkspaceSession["protocol"]["remoteHistory"]["selected"]["messages"][number];
  type LiveMessage = AgentWorkspaceSession["protocol"]["chatMessages"][number];
  type ConversationListItem =
    | { kind: "live"; itemId: string }
    | { kind: "history"; itemId: string; thread: HistoryThread };

  const HISTORY_PREVIEW_LIMIT = 3;

  let transcriptElement: HTMLDivElement | null = null;
  let lastAutoScrollKey = "";
  let historyDropdownOpenBySession: Record<string, boolean> = {};
  let historyThreads: HistoryThread[] = [];
  let conversationItems: ConversationListItem[] = [];
  let visibleConversationItems: ConversationListItem[] = [];
  let selectedHistoryBlocks = buildAgentTranscriptBlocks<HistoryMessage>([]);
  let selectedHistoryConversationBlocks = agentTranscriptConversationBlocks(selectedHistoryBlocks);
  let selectedHistoryActivitiesByTurn: Record<string, AgentTranscriptActivityBlock[]> = {};
  let selectedHistoryReasoningByUserMessageId: Record<string, ReasoningBlock[]> = {};
  let liveChatBlocks = buildAgentTranscriptBlocks<LiveMessage>([]);
  let liveConversationBlocks = agentTranscriptConversationBlocks(liveChatBlocks);
  let liveActivitiesByTurn: Record<string, AgentTranscriptActivityBlock[]> = {};
  let historyDropdownOpen = false;
  let detailView = false;
  let editingMessageId = "";
  let editingText = "";
  let editingSubmitting = false;
  let editingTextarea: HTMLTextAreaElement | null = null;
  let lastHistoryUserMessageId = "";

  $: chatScrollKey = session
    ? `${session.sessionId}:${session.protocol.chatMessages.map((message) => `${message.messageId}:${message.text.length}:${message.tool?.body.length ?? 0}:${message.status}`).join("|")}:${session.protocol.reasoningBlocks.map((block) => `${block.itemId}:${block.text.length}:${block.status}`).join("|")}`
    : "";
  $: scheduleChatScroll(chatScrollKey);
  $: historyThreads = session?.protocol.remoteHistory.threads ?? [];
  $: historyDropdownOpen = session
    ? historyDropdownOpenBySession[session.sessionId] === true
    : false;
  $: conversationItems = buildConversationItems(session, historyThreads);
  $: visibleConversationItems = conversationItems.slice(0, HISTORY_PREVIEW_LIMIT);
  $: selectedHistoryBlocks = buildAgentTranscriptBlocks(
    (session?.protocol.remoteHistory.selected.messages ?? [])
      .filter((message) => message.phase !== "commentary"),
    {
      getToolStatus: historyToolStatus,
      getTurnId: (message) => message.turnId,
    },
  );
  $: selectedHistoryConversationBlocks = agentTranscriptConversationBlocks(selectedHistoryBlocks);
  $: selectedHistoryActivitiesByTurn = agentTranscriptActivitiesByTurn(selectedHistoryBlocks);
  $: selectedHistoryReasoningByUserMessageId = buildHistoryReasoningByUserMessageId(
    session?.protocol.remoteHistory.selected.messages ?? [],
  );
  $: lastHistoryUserMessageId = findLastHistoryUserMessageId(
    session?.protocol.remoteHistory.selected.messages ?? [],
  );
  $: liveChatBlocks = buildAgentTranscriptBlocks(session?.protocol.chatMessages ?? []);
  $: liveConversationBlocks = agentTranscriptConversationBlocks(liveChatBlocks);
  $: liveActivitiesByTurn = agentTranscriptActivitiesByTurn(liveChatBlocks);
  $: detailView = Boolean(
    session
      && (
        session.protocol.remoteHistory.selected.status !== "idle"
        || session.conversationView === "liveThread"
      ),
  );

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
    const count = conversationItems.length;
    return session.protocol.remoteHistory.nextCursor ? `${count}+` : String(count);
  }

  function historyMessageAuthor(message: HistoryMessage) {
    return message.role === "user" ? "You" : message.role === "assistant" ? "Codex" : "Tool";
  }

  function historyToolStatus(message: HistoryMessage): AgentChatMessageStatus {
    if (!message.tool) {
      return "complete";
    }

    if (message.tool.status === "running") {
      return "streaming";
    }
    if (message.tool.status === "failed") {
      return "failed";
    }

    return "complete";
  }

  function findLastHistoryUserMessageId(messages: HistoryMessage[]) {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index].role === "user") {
        return messages[index].messageId;
      }
    }

    return "";
  }

  function editAvailable() {
    return Boolean(
      session
      && session.status === "running"
      && session.protocol.status === "threadReady"
      && !session.protocol.pendingEdit
      && !session.protocol.pendingResumeTurn
      && !session.protocol.activeTurnRequestId,
    );
  }

  function canEditMessage(message: HistoryMessage | LiveMessage) {
    if (!editAvailable() || message.role !== "user" || !message.turnId) {
      return false;
    }

    const selected = session?.protocol.remoteHistory.selected;
    if (selected?.status === "ready") {
      return message.messageId === lastHistoryUserMessageId;
    }

    return true;
  }

  async function startEditing(message: HistoryMessage | LiveMessage) {
    if (!canEditMessage(message)) {
      return;
    }

    editingMessageId = message.messageId;
    editingText = message.text;
    editingSubmitting = false;
    await tick();
    editingTextarea?.focus();
    editingTextarea?.setSelectionRange(editingText.length, editingText.length);
  }

  function cancelEditing() {
    if (editingSubmitting) {
      return;
    }

    editingMessageId = "";
    editingText = "";
  }

  async function submitEditing(message: HistoryMessage | LiveMessage) {
    if (
      editingSubmitting
      || !session
      || editingMessageId !== message.messageId
      || !canEditMessage(message)
      || !editingText.trim()
    ) {
      return;
    }

    editingSubmitting = true;
    const submitted = await onEditUserMessage(
      session.sessionId,
      message.messageId,
      message.turnId ?? "",
      editingText.trim(),
    );
    editingSubmitting = false;
    if (submitted) {
      editingMessageId = "";
      editingText = "";
    }
  }

  function handleEditKeydown(event: KeyboardEvent, message: HistoryMessage | LiveMessage) {
    if (event.key === "Escape") {
      event.preventDefault();
      cancelEditing();
      return;
    }

    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void submitEditing(message);
    }
  }

  function isSelectedHistoryThread(thread: HistoryThread) {
    return session?.protocol.remoteHistory.selected.threadId === thread.id;
  }

  function isLoadingSelectedHistoryThread(thread: HistoryThread) {
    return isSelectedHistoryThread(thread)
      && session?.protocol.remoteHistory.selected.status === "loading";
  }

  function buildConversationItems(
    session: AgentWorkspaceSession | null,
    threads: HistoryThread[],
  ): ConversationListItem[] {
    if (!session) {
      return [];
    }

    const liveThreadId = session.protocol.threadId;
    const remoteThreads = threads
      .filter((thread) => !session.hasLiveThreadEntry || thread.id !== liveThreadId)
      .map((thread) => ({
        kind: "history" as const,
        itemId: `history:${thread.id}`,
        thread,
      }));

    if (!session.hasLiveThreadEntry) {
      return remoteThreads;
    }

    return [
      {
        kind: "live",
        itemId: `live:${session.sessionId}`,
      },
      ...remoteThreads,
    ];
  }

  function liveConversationTitle(session: AgentWorkspaceSession) {
    const firstUserMessage = session.protocol.chatMessages.find((message) => message.role === "user");
    return firstUserMessage?.text.trim() || "New Chat";
  }

  function liveConversationSubtitle(session: AgentWorkspaceSession) {
    return session.protocol.message || session.cwd;
  }

  function conversationTitle(item: ConversationListItem) {
    if (item.kind === "live") {
      return session ? liveConversationTitle(session) : "New Chat";
    }

    return threadTitle(item.thread);
  }

  function conversationMeta(item: ConversationListItem) {
    if (item.kind === "live") {
      return session ? liveConversationSubtitle(session) : "";
    }

    return threadMeta(item.thread);
  }

  function conversationAge(item: ConversationListItem) {
    if (item.kind === "live") {
      return "now";
    }

    return threadAge(item.thread);
  }

  function isSelectedConversation(item: ConversationListItem) {
    if (item.kind === "live") {
      return session?.conversationView === "liveThread";
    }

    return isSelectedHistoryThread(item.thread);
  }

  function isLoadingConversation(item: ConversationListItem) {
    return item.kind === "history" && isLoadingSelectedHistoryThread(item.thread);
  }

  async function openConversation(item: ConversationListItem) {
    if (!session) {
      return;
    }

    historyDropdownOpenBySession = {
      ...historyDropdownOpenBySession,
      [session.sessionId]: false,
    };

    if (item.kind === "live") {
      await onOpenLiveConversation(session.sessionId);
      return;
    }

    await onReadHistoryThread(session.sessionId, item.thread.id);
  }

  function handleWindowClick(event: MouseEvent) {
    if (!session || !historyDropdownOpen || !(event.target instanceof Element)) {
      return;
    }

    if (event.target.closest(".agent-history-dropdown-anchor")) {
      return;
    }

    historyDropdownOpenBySession = {
      ...historyDropdownOpenBySession,
      [session.sessionId]: false,
    };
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

  function reasoningAfterMessage(messageId: string, turnId = "") {
    if (!session || !turnId) {
      return [];
    }

    const hasTurnUserMessage = session.protocol.chatMessages.some(
      (message) => message.messageId === messageId && message.role === "user",
    );
    return hasTurnUserMessage
      ? session.protocol.reasoningBlocks.filter((block) => block.turnId === turnId)
      : [];
  }

  function turnWorkBlocks(
    reasoning: ReasoningBlock[],
    activities: AgentTranscriptActivityBlock[],
    turnId: string,
    running: boolean,
  ) {
    if (reasoning.length > 0) {
      return reasoning;
    }
    if (activities.length === 0 || !turnId) {
      return [];
    }

    return [{
      itemId: `turn-work:${turnId}`,
      turnId,
      text: "",
      status: running ? "running" : "complete",
      startedAt: null,
      endedAt: null,
    } satisfies ReasoningBlock];
  }

  function buildHistoryReasoningByUserMessageId(messages: HistoryMessage[]) {
    const result: Record<string, ReasoningBlock[]> = {};
    const commentaryByTurn = new Map<string, HistoryMessage[]>();
    for (const message of messages) {
      if (message.phase !== "commentary" || !message.turnId) {
        continue;
      }
      const items = commentaryByTurn.get(message.turnId) ?? [];
      items.push(message);
      commentaryByTurn.set(message.turnId, items);
    }

    for (let index = 0; index < messages.length; index += 1) {
      const message = messages[index];
      if (message.role !== "user" || !message.turnId) {
        continue;
      }
      const commentary = commentaryByTurn.get(message.turnId) ?? [];
      if (commentary.length === 0) {
        continue;
      }
      result[message.messageId] = [{
        itemId: `history-reasoning:${message.turnId}`,
        turnId: message.turnId,
        text: commentary.map((item) => item.text).filter(Boolean).join("\n\n"),
        status: "complete",
        startedAt: null,
        endedAt: null,
      }];
    }

    return result;
  }
</script>

<svelte:window onclick={handleWindowClick} />

<div class="agent-transcript" class:agent-transcript-detail={detailView} bind:this={transcriptElement}>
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
            {#each selectedHistoryConversationBlocks as block (block.blockId)}
              {#if block.kind === "changeGroup"}
                <AgentChangeGroup
                  tools={block.tools}
                  status={block.status}
                  onOpenFileLink={onOpenFileLink}
                />
              {:else if block.kind === "tool"}
                <AgentToolMessage
                  tool={block.tool}
                  status={block.status}
                  onOpenFileLink={onOpenFileLink}
                />
              {:else}
                <article class="agent-chat-message" class:user={block.message.role === "user"} class:assistant={block.message.role === "assistant"}>
                  {#if editingMessageId === block.message.messageId}
                    <div class="agent-user-edit">
                      <textarea
                        bind:this={editingTextarea}
                        bind:value={editingText}
                        rows="4"
                        aria-label="Edit Codex prompt"
                        disabled={editingSubmitting}
                        onkeydown={(event) => handleEditKeydown(event, block.message)}
                      ></textarea>
                      <div class="agent-user-edit-actions">
                        <button
                          class="agent-user-edit-cancel"
                          type="button"
                          title="Cancel edit"
                          disabled={editingSubmitting}
                          onclick={cancelEditing}
                        >
                          <X size={14} />
                          <span>Cancel</span>
                        </button>
                        <button
                          class="agent-user-edit-submit"
                          type="button"
                          title="Run edited prompt"
                          disabled={editingSubmitting || !editingText.trim()}
                          onclick={() => void submitEditing(block.message)}
                        >
                          <ArrowUp size={14} />
                          <span>{editingSubmitting ? "Running" : "Run"}</span>
                        </button>
                      </div>
                    </div>
                  {:else}
                    {#if block.message.role !== "user" && block.message.role !== "assistant"}
                      <header>
                        <span>{historyMessageAuthor(block.message)}</span>
                      </header>
                    {/if}
                    <AgentMessageContent
                      text={block.message.text}
                      onOpenFileLink={onOpenFileLink}
                    />
                    {#if canEditMessage(block.message)}
                      <div class="agent-user-message-footer">
                        <button
                          class="agent-user-edit-button"
                          type="button"
                          title="Edit message"
                          aria-label="Edit message"
                          onclick={() => void startEditing(block.message)}
                        >
                          <Pencil size={13} />
                        </button>
                      </div>
                    {/if}
                  {/if}
                </article>
                {#if block.message.role === "user"}
                  {#each turnWorkBlocks(
                    selectedHistoryReasoningByUserMessageId[block.message.messageId] ?? [],
                    selectedHistoryActivitiesByTurn[block.message.turnId] ?? [],
                    block.message.turnId,
                    false,
                  ) as reasoning (reasoning.itemId)}
                    <AgentReasoningBlock
                      block={reasoning}
                      turnStartedAt={reasoning.startedAt ?? null}
                      turnEndedAt={reasoning.endedAt ?? null}
                      turnError={reasoning.error ?? ""}
                      turnRunning={session.protocol.activeTurnRequestId > 0 && reasoning.turnId === session.protocol.activeTurnId}
                      onOpenFileLink={onOpenFileLink}
                      activities={selectedHistoryActivitiesByTurn[reasoning.turnId] ?? []}
                    />
                  {/each}
                {/if}
              {/if}
            {/each}
          </div>
        {:else}
          <div class="agent-empty-messages">No messages</div>
        {/if}
      </section>
    {:else if session.conversationView === "liveThread"}
      <section class="agent-history-detail" aria-label="Active Codex conversation">
        <header>
          <button class="agent-history-back-button" type="button" onclick={() => void closeHistoryThread()}>
            &lt;
          </button>
          <div>
            <span>{liveConversationTitle(session)}</span>
            <small>{liveConversationSubtitle(session)}</small>
          </div>
        </header>
        {#if session.protocol.chatMessages.length > 0}
          <div class="agent-history-chat-log">
            {#each liveConversationBlocks as block (block.blockId)}
              {#if block.kind === "changeGroup"}
                <AgentChangeGroup
                  tools={block.tools}
                  status={block.status}
                  onOpenFileLink={onOpenFileLink}
                />
              {:else if block.kind === "tool"}
                <AgentToolMessage
                  tool={block.tool}
                  status={block.status}
                  onOpenFileLink={onOpenFileLink}
                />
              {:else}
                <article class="agent-chat-message" class:user={block.message.role === "user"} class:assistant={block.message.role === "assistant"} class:failed={block.message.status === "failed"}>
                  {#if editingMessageId === block.message.messageId}
                    <div class="agent-user-edit">
                      <textarea
                        bind:this={editingTextarea}
                        bind:value={editingText}
                        rows="4"
                        aria-label="Edit Codex prompt"
                        disabled={editingSubmitting}
                        onkeydown={(event) => handleEditKeydown(event, block.message)}
                      ></textarea>
                      <div class="agent-user-edit-actions">
                        <button
                          class="agent-user-edit-cancel"
                          type="button"
                          title="Cancel edit"
                          disabled={editingSubmitting}
                          onclick={cancelEditing}
                        >
                          <X size={14} />
                          <span>Cancel</span>
                        </button>
                        <button
                          class="agent-user-edit-submit"
                          type="button"
                          title="Run edited prompt"
                          disabled={editingSubmitting || !editingText.trim()}
                          onclick={() => void submitEditing(block.message)}
                        >
                          <ArrowUp size={14} />
                          <span>{editingSubmitting ? "Running" : "Run"}</span>
                        </button>
                      </div>
                    </div>
                  {:else}
                    {#if block.message.role !== "user" && block.message.role !== "assistant"}
                      <header>
                        <span>System</span>
                        {#if block.message.status === "streaming"}
                          <small>running</small>
                        {:else if block.message.status === "failed"}
                          <small>failed</small>
                        {/if}
                      </header>
                    {/if}
                    <AgentMessageContent
                      text={block.message.text}
                      onOpenFileLink={onOpenFileLink}
                    />
                    {#if canEditMessage(block.message)}
                      <div class="agent-user-message-footer">
                        <button
                          class="agent-user-edit-button"
                          type="button"
                          title="Edit message"
                          aria-label="Edit message"
                          onclick={() => void startEditing(block.message)}
                        >
                          <Pencil size={13} />
                        </button>
                      </div>
                    {/if}
                  {/if}
                </article>
                {#if block.message.role === "user"}
                  {#each turnWorkBlocks(
                    reasoningAfterMessage(block.message.messageId, block.message.turnId),
                    liveActivitiesByTurn[block.message.turnId] ?? [],
                    block.message.turnId,
                    session.protocol.activeTurnRequestId > 0 && block.message.turnId === session.protocol.activeTurnId,
                  ) as reasoning (reasoning.itemId)}
                    <AgentReasoningBlock
                      block={reasoning}
                      turnStartedAt={reasoning.startedAt ?? null}
                      turnEndedAt={reasoning.endedAt ?? null}
                      turnError={reasoning.error ?? ""}
                      turnRunning={session.protocol.activeTurnRequestId > 0 && reasoning.turnId === session.protocol.activeTurnId}
                      onOpenFileLink={onOpenFileLink}
                      activities={liveActivitiesByTurn[reasoning.turnId] ?? []}
                    />
                  {/each}
                {/if}
              {/if}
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
        {#if visibleConversationItems.length > 0}
          <div class="agent-history-items">
            {#each visibleConversationItems as item (item.itemId)}
              <button
                class="agent-history-item"
                class:selected={isSelectedConversation(item)}
                type="button"
                title={`${conversationTitle(item)}\n${conversationMeta(item)}`}
                disabled={isLoadingConversation(item)}
                onclick={() => {
                  void openConversation(item);
                }}
              >
                <strong>{conversationTitle(item)}</strong>
                <small>{conversationAge(item)}</small>
              </button>
            {/each}
          </div>
          {#if conversationItems.length > HISTORY_PREVIEW_LIMIT || session.protocol.remoteHistory.nextCursor}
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
                  {#each conversationItems as item (item.itemId)}
                    <button
                      class="agent-history-dropdown-item"
                      class:selected={isSelectedConversation(item)}
                      type="button"
                      role="menuitem"
                      title={`${conversationTitle(item)}\n${conversationMeta(item)}`}
                      disabled={isLoadingConversation(item)}
                      onclick={() => {
                        void openConversation(item);
                      }}
                    >
                      <strong>{conversationTitle(item)}</strong>
                      <small>{conversationAge(item)}</small>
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
    {/if}
  {:else}
    <div class="agent-empty-messages">No Codex session</div>
  {/if}
</div>
