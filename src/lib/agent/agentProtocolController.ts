import {
  appendAgentProtocolOutbound,
  beginAgentHistoryThreadResume,
  beginAgentHistoryThreadTurn,
  beginAgentEdit,
  beginAgentPendingEditTurn,
  beginAgentModelList,
  beginAgentPendingResumeTurn,
  beginAgentProtocolBootstrap,
  beginAgentRemoteHistoryList,
  beginAgentRemoteHistoryTurnsList,
  beginAgentTurn,
  beginAgentTurnInterrupt,
  markAgentProtocolThreadStarting,
  openAgentLiveConversation,
  reserveAgentProtocolRequestId,
  resolveAgentApprovalRequest,
  resolveAgentProtocolFailure,
  showAgentHistoryList,
  type AgentWorkspaceState,
} from "./agentWorkspaceModel";
import {
  createCodexApprovalResponse,
  createCodexInitializedNotification,
  createCodexInitializeRequest,
  createCodexModelListRequest,
  createCodexThreadListRequest,
  createCodexThreadForkRequest,
  createCodexThreadRollbackRequest,
  createCodexThreadResumeRequest,
  createCodexThreadStartRequest,
  createCodexTurnInterruptRequest,
  createCodexThreadTurnsListRequest,
  createCodexTurnStartRequest,
  encodeCodexRpcMessage,
  type CodexApprovalDecision,
  type CodexRpcOutboundMessage,
  type CodexThreadStartSettings,
} from "./codexAppServerProtocol";

export type AgentProtocolControllerOptions = {
  getWorkspace: () => AgentWorkspaceState;
  setWorkspace: (workspace: AgentWorkspaceState) => void;
  getAppVersion: () => string;
  getThreadSettings: () => CodexThreadStartSettings;
  writeAgentSession: (backendAgentId: string, data: string) => Promise<boolean>;
  setStatus: (message: string) => void;
  errorMessage: (error: unknown) => string;
};

export function createAgentProtocolController(
  options: AgentProtocolControllerOptions,
) {
  function getWorkspace() {
    return options.getWorkspace();
  }

  function setWorkspace(workspace: AgentWorkspaceState) {
    options.setWorkspace(workspace);
  }

  function reserveRequestId(sessionId: string) {
    const reserved = reserveAgentProtocolRequestId(getWorkspace(), sessionId);
    setWorkspace(reserved.state);
    return reserved.requestId;
  }

  async function bootstrap(sessionId: string, backendAgentId: string) {
    if (!isCurrentBackend(sessionId, backendAgentId)) {
      return false;
    }

    const initializeId = reserveRequestId(sessionId);
    if (!initializeId) {
      return false;
    }
    setWorkspace(beginAgentProtocolBootstrap(getWorkspace(), sessionId, initializeId));
    options.setStatus("Initializing Codex app-server");

    if (!await sendRpc(
      sessionId,
      backendAgentId,
      createCodexInitializeRequest(initializeId, options.getAppVersion()),
    )) {
      return false;
    }

    options.setStatus(
      getWorkspace().sessionsById[sessionId]?.protocol.message
        ?? "Initializing Codex app-server",
    );
    return true;
  }

  async function continueAfterInitialize(sessionId: string) {
    const session = getWorkspace().sessionsById[sessionId];
    if (
      !session
      || session.status !== "running"
      || session.protocol.status !== "initialized"
      || !session.backendAgentId
    ) {
      return false;
    }

    const threadStartId = reserveRequestId(sessionId);
    if (!threadStartId) {
      return false;
    }
    setWorkspace(markAgentProtocolThreadStarting(
      getWorkspace(),
      sessionId,
      threadStartId,
    ));

    if (!await sendRpc(
      sessionId,
      session.backendAgentId,
      createCodexInitializedNotification(),
    )) {
      return false;
    }
    const current = getWorkspace().sessionsById[sessionId];
    if (!current || !isCurrentBackend(sessionId, session.backendAgentId)) {
      return false;
    }
    if (!await sendRpc(
      sessionId,
      session.backendAgentId,
      createCodexThreadStartRequest(
        threadStartId,
        current.cwd,
        current.protocol.requestedThreadSettings,
      ),
    )) {
      return false;
    }

    options.setStatus("Starting Codex thread");
    return true;
  }

  async function sendRpc(
    sessionId: string,
    backendAgentId: string,
    message: CodexRpcOutboundMessage,
  ) {
    if (!isCurrentBackend(sessionId, backendAgentId)) {
      return false;
    }

    try {
      await options.writeAgentSession(backendAgentId, encodeCodexRpcMessage(message));
      if (!isCurrentBackend(sessionId, backendAgentId)) {
        return false;
      }
      setWorkspace(appendAgentProtocolOutbound(getWorkspace(), sessionId, message));
      return true;
    } catch (error) {
      if (!isCurrentBackend(sessionId, backendAgentId)) {
        return false;
      }
      const message = options.errorMessage(error);
      setWorkspace(resolveAgentProtocolFailure(getWorkspace(), sessionId, message));
      options.setStatus(message);
      return false;
    }
  }

  async function sendPrompt(sessionId: string, text: string) {
    const session = getWorkspace().sessionsById[sessionId];
    if (!session || !session.backendAgentId || !session.protocol.threadId) {
      options.setStatus("Codex thread is not ready");
      return false;
    }
    if (session.protocol.status !== "threadReady") {
      options.setStatus(session.protocol.message);
      return false;
    }

    const selectedHistory = session.protocol.remoteHistory.selected;
    const selectedHistoryThreadId = selectedHistory.status === "ready"
      ? selectedHistory.threadId
      : "";
    if (selectedHistory.status !== "idle" && selectedHistory.status !== "ready") {
      options.setStatus(selectedHistory.message || "Remote Codex thread is not ready");
      return false;
    }

    if (selectedHistoryThreadId && selectedHistoryThreadId !== session.protocol.threadId) {
      const resumeRequestId = reserveRequestId(sessionId);
      if (!resumeRequestId) {
        return false;
      }
      setWorkspace(beginAgentHistoryThreadResume(
        getWorkspace(),
        sessionId,
        selectedHistoryThreadId,
        text,
        resumeRequestId,
      ));
      options.setStatus("Resuming Codex thread");
      return sendRpc(
        sessionId,
        session.backendAgentId,
        createCodexThreadResumeRequest(
          resumeRequestId,
          selectedHistoryThreadId,
          options.getThreadSettings(),
        ),
      );
    }

    const turnStartId = reserveRequestId(sessionId);
    if (!turnStartId) {
      return false;
    }
    const targetThreadId = selectedHistoryThreadId || session.protocol.threadId;
    setWorkspace(selectedHistoryThreadId
      ? beginAgentHistoryThreadTurn(
        getWorkspace(),
        sessionId,
        selectedHistoryThreadId,
        text,
        turnStartId,
      )
      : beginAgentTurn(getWorkspace(), sessionId, text, turnStartId));
    options.setStatus("Codex is responding");
    return sendRpc(
      sessionId,
      session.backendAgentId,
      createCodexTurnStartRequest(
        turnStartId,
        targetThreadId,
        text,
        options.getThreadSettings(),
      ),
    );
  }

  async function sendReadyResumePrompt(sessionId: string) {
    const session = getWorkspace().sessionsById[sessionId];
    const pending = session?.protocol.pendingResumeTurn ?? null;
    if (
      !session
      || !session.backendAgentId
      || !pending
      || pending.status !== "readyToSend"
    ) {
      return false;
    }

    const turnStartId = reserveRequestId(sessionId);
    if (!turnStartId) {
      return false;
    }
    setWorkspace(beginAgentPendingResumeTurn(getWorkspace(), sessionId, turnStartId));
    options.setStatus("Codex is responding");
    return sendRpc(
      sessionId,
      session.backendAgentId,
      createCodexTurnStartRequest(
        turnStartId,
        pending.threadId,
        pending.text,
        options.getThreadSettings(),
      ),
    );
  }

  async function editUserMessage(
    sessionId: string,
    messageId: string,
    turnId: string,
    text: string,
  ) {
    const session = getWorkspace().sessionsById[sessionId];
    const editedText = text.trim();
    if (!session || !session.backendAgentId) {
      options.setStatus("Codex app-server is not ready");
      return false;
    }
    if (!session.protocol.threadId || session.protocol.status !== "threadReady") {
      options.setStatus(session.protocol.message || "Codex thread is not ready");
      return false;
    }
    if (!messageId || !turnId || !editedText) {
      options.setStatus("A non-empty Codex message and turn are required");
      return false;
    }
    const liveTargetMessage = session.protocol.chatMessages.find(
      (message) => message.messageId === messageId,
    );
    const selectedHistory = session.protocol.remoteHistory.selected;
    const historyTargetMessage = selectedHistory.status === "ready"
      ? selectedHistory.messages.find((message) => message.messageId === messageId)
      : undefined;
    const targetMessage = liveTargetMessage ?? historyTargetMessage;
    if (
      !targetMessage
      || targetMessage.role !== "user"
      || targetMessage.turnId !== turnId
    ) {
      options.setStatus("The Codex message is no longer available for editing");
      return false;
    }
    if (session.protocol.pendingEdit || session.protocol.pendingResumeTurn) {
      options.setStatus("Codex is already changing this conversation");
      return false;
    }
    const sourceThreadId = liveTargetMessage
      ? session.protocol.threadId
      : selectedHistory.threadId;
    if (!sourceThreadId) {
      options.setStatus("The Codex conversation is no longer available for editing");
      return false;
    }

    const lastUserMessageId = lastUserMessageIdIn(
      liveTargetMessage
        ? session.protocol.chatMessages
        : selectedHistory.messages,
    );
    const strategy = messageId === lastUserMessageId ? "rollback" : "fork";
    const requestId = reserveRequestId(sessionId);
    if (!requestId) {
      return false;
    }
    setWorkspace(beginAgentEdit(
      getWorkspace(),
      sessionId,
      sourceThreadId,
      messageId,
      turnId,
      editedText,
      requestId,
      strategy,
    ));
    options.setStatus(strategy === "rollback"
      ? "Rolling back last Codex turn"
      : "Forking Codex conversation");
    return sendRpc(
      sessionId,
      session.backendAgentId,
      strategy === "rollback"
        ? createCodexThreadRollbackRequest(requestId, sourceThreadId, 1)
        : createCodexThreadForkRequest(
          requestId,
          sourceThreadId,
          options.getThreadSettings(),
          { beforeTurnId: turnId },
        ),
    );
  }

  function lastUserMessageIdIn(
    messages: Array<{ messageId: string; role: string }>,
  ) {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index].role === "user") {
        return messages[index].messageId;
      }
    }

    return "";
  }

  async function sendReadyEditedPrompt(sessionId: string) {
    const session = getWorkspace().sessionsById[sessionId];
    const pending = session?.protocol.pendingEdit ?? null;
    if (
      !session
      || !session.backendAgentId
      || !pending
      || pending.status !== "readyToSend"
      || !pending.targetThreadId
    ) {
      return false;
    }

    const turnStartId = reserveRequestId(sessionId);
    if (!turnStartId) {
      return false;
    }
    setWorkspace(beginAgentPendingEditTurn(getWorkspace(), sessionId, turnStartId));
    options.setStatus("Codex is responding");
    return sendRpc(
      sessionId,
      session.backendAgentId,
      createCodexTurnStartRequest(
        turnStartId,
        pending.targetThreadId,
        pending.text,
        options.getThreadSettings(),
      ),
    );
  }

  async function interruptTurn(sessionId: string) {
    const session = getWorkspace().sessionsById[sessionId];
    if (
      !session
      || !session.backendAgentId
      || !session.protocol.threadId
      || (
        session.protocol.status !== "turnRunning"
        && session.protocol.status !== "turnStopping"
      )
    ) {
      options.setStatus("No active Codex turn to stop");
      return false;
    }

    if (session.protocol.status === "turnStopping") {
      return true;
    }

    if (!session.protocol.activeTurnId) {
      setWorkspace(beginAgentTurnInterrupt(getWorkspace(), sessionId, 0));
      options.setStatus("Waiting for Codex turn to start");
      return true;
    }

    setWorkspace(beginAgentTurnInterrupt(getWorkspace(), sessionId, 0));
    options.setStatus("Stopping Codex");
    return sendInterruptForActiveTurn(sessionId);
  }

  async function sendInterruptForActiveTurn(sessionId: string) {
    const session = getWorkspace().sessionsById[sessionId];
    if (
      !session
      || !session.backendAgentId
      || !session.protocol.threadId
      || !session.protocol.activeTurnId
      || session.protocol.status !== "turnStopping"
      || session.protocol.interruptRequestId > 0
    ) {
      return false;
    }

    const requestId = reserveRequestId(sessionId);
    if (!requestId) {
      return false;
    }

    setWorkspace(beginAgentTurnInterrupt(getWorkspace(), sessionId, requestId));
    options.setStatus("Stopping Codex");
    return sendRpc(
      sessionId,
      session.backendAgentId,
      createCodexTurnInterruptRequest(
        requestId,
        session.protocol.threadId,
        session.protocol.activeTurnId,
      ),
    );
  }

  async function refreshHistory(sessionId: string) {
    const session = getWorkspace().sessionsById[sessionId];
    if (!session || !session.backendAgentId) {
      options.setStatus("Codex app-server is not ready");
      return false;
    }
    if (!session.protocol.threadId) {
      options.setStatus("Codex thread is not ready");
      return false;
    }

    const requestId = reserveRequestId(sessionId);
    if (!requestId) {
      return false;
    }
    setWorkspace(beginAgentRemoteHistoryList(getWorkspace(), sessionId, requestId));
    options.setStatus("Loading remote Codex history");
    return sendRpc(
      sessionId,
      session.backendAgentId,
      createCodexThreadListRequest(requestId),
    );
  }

  function refreshHistoryIfIdle(sessionId: string) {
    const session = getWorkspace().sessionsById[sessionId];
    if (
      !session
      || session.status !== "running"
      || !session.backendAgentId
      || !session.protocol.threadId
      || session.protocol.remoteHistory.status !== "idle"
    ) {
      return false;
    }
    void refreshHistory(sessionId);
    return true;
  }

  async function refreshModels(sessionId: string) {
    const session = getWorkspace().sessionsById[sessionId];
    if (!session || !session.backendAgentId) {
      options.setStatus("Codex app-server is not ready");
      return false;
    }

    const requestId = reserveRequestId(sessionId);
    if (!requestId) {
      return false;
    }
    setWorkspace(beginAgentModelList(getWorkspace(), sessionId, requestId));
    options.setStatus("Loading Codex models");
    return sendRpc(
      sessionId,
      session.backendAgentId,
      createCodexModelListRequest(requestId),
    );
  }

  function refreshModelsIfIdle(sessionId: string) {
    const session = getWorkspace().sessionsById[sessionId];
    if (
      !session
      || session.status !== "running"
      || !session.backendAgentId
      || session.protocol.modelList.status !== "idle"
    ) {
      return false;
    }
    void refreshModels(sessionId);
    return true;
  }

  function refreshSessionDataIfIdle(sessionId: string) {
    refreshHistoryIfIdle(sessionId);
    refreshModelsIfIdle(sessionId);
  }

  async function readHistoryThread(sessionId: string, threadId: string) {
    const session = getWorkspace().sessionsById[sessionId];
    if (!session || !session.backendAgentId) {
      options.setStatus("Codex app-server is not ready");
      return false;
    }
    if (!threadId) {
      options.setStatus("No remote Codex thread selected");
      return false;
    }

    const requestId = reserveRequestId(sessionId);
    if (!requestId) {
      return false;
    }
    const sortDirection = "desc";
    setWorkspace(beginAgentRemoteHistoryTurnsList(
      getWorkspace(),
      sessionId,
      threadId,
      requestId,
      sortDirection,
    ));
    options.setStatus("Loading remote Codex thread");
    return sendRpc(
      sessionId,
      session.backendAgentId,
      createCodexThreadTurnsListRequest(requestId, threadId, {
        sortDirection,
        itemsView: "full",
      }),
    );
  }

  function closeHistoryThread(sessionId: string) {
    setWorkspace(showAgentHistoryList(getWorkspace(), sessionId));
  }

  function openLiveConversation(sessionId: string) {
    setWorkspace(openAgentLiveConversation(getWorkspace(), sessionId));
  }

  async function respondToApproval(
    sessionId: string,
    requestId: string,
    decision: CodexApprovalDecision,
  ) {
    const session = getWorkspace().sessionsById[sessionId];
    if (!session || !session.backendAgentId) {
      options.setStatus("Codex app-server is not ready");
      return false;
    }
    const approval = session.protocol.pendingApprovals.find(
      (approval) => approval.requestId === requestId,
    );
    if (!approval) {
      options.setStatus("Approval request is no longer pending");
      return false;
    }

    if (!await sendRpc(
      sessionId,
      session.backendAgentId,
      createCodexApprovalResponse(approval, decision),
    )) {
      return false;
    }
    if (!isCurrentBackend(sessionId, session.backendAgentId)) {
      return false;
    }
    setWorkspace(resolveAgentApprovalRequest(getWorkspace(), sessionId, requestId));
    options.setStatus(decision === "deny" ? "Codex approval denied" : "Codex approval sent");
    return true;
  }

  function handleOutputApplied(sessionId: string, previousCompletedTurnCount: number) {
    const nextSession = getWorkspace().sessionsById[sessionId];
    if (nextSession?.protocol.pendingEdit?.status === "readyToSend") {
      void sendReadyEditedPrompt(sessionId);
      return;
    }
    if (nextSession?.protocol.pendingResumeTurn?.status === "readyToSend") {
      void sendReadyResumePrompt(sessionId);
    }
    if (
      nextSession?.protocol.status === "turnStopping"
      && nextSession.protocol.activeTurnId
      && nextSession.protocol.interruptRequestId === 0
    ) {
      void sendInterruptForActiveTurn(sessionId);
    }
    if (nextSession?.protocol.status === "threadReady") {
      refreshModelsIfIdle(sessionId);
    }
    if (sessionId !== getWorkspace().activeSessionId) {
      return;
    }

    const session = getWorkspace().sessionsById[sessionId];
    if (session?.protocol.status === "initialized") {
      void continueAfterInitialize(sessionId);
      options.setStatus(session.protocol.message);
      return;
    }
    if (
      session?.protocol.status === "threadReady"
      || session?.protocol.status === "turnRunning"
      || session?.protocol.status === "turnStopping"
      || session?.protocol.status === "failed"
    ) {
      options.setStatus(session.protocol.message);
      if (session.protocol.status === "threadReady") {
        if (
          session.protocol.completedTurnCount > previousCompletedTurnCount
          && session.protocol.remoteHistory.status !== "loading"
        ) {
          void refreshHistory(sessionId);
        } else {
          refreshHistoryIfIdle(sessionId);
        }
      }
    }
  }

  function isCurrentBackend(sessionId: string, backendAgentId: string) {
    const session = getWorkspace().sessionsById[sessionId];
    return (
      Boolean(backendAgentId)
      && session?.backendAgentId === backendAgentId
      && session.status === "running"
    );
  }

  return {
    bootstrap,
    continueAfterInitialize,
    sendRpc,
    sendPrompt,
    sendReadyResumePrompt,
    editUserMessage,
    sendReadyEditedPrompt,
    interruptTurn,
    refreshHistory,
    refreshHistoryIfIdle,
    refreshModels,
    refreshModelsIfIdle,
    refreshSessionDataIfIdle,
    readHistoryThread,
    closeHistoryThread,
    openLiveConversation,
    respondToApproval,
    handleOutputApplied,
  };
}
