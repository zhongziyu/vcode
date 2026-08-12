import {
  codexAgentFinalTextFromMessage,
  codexAgentMessagePhaseFromMessage,
  codexAgentTextDeltaFromMessage,
  codexReasoningEventFromMessage,
  codexApprovalRequestFromMessage,
  codexTurnErrorFromMessage,
  codexErrorMessageFromMessage,
  codexModelListFromMessage,
  codexThreadActivityFromMessage,
  codexThreadIdFromMessage,
  codexThreadListFromMessage,
  codexThreadReadFromMessage,
  codexThreadRuntimeSettingsFromMessage,
  codexThreadStartSettingsForProfile,
  codexThreadTurnsListFromMessage,
  codexTokenUsageFromMessage,
  codexToolEventsFromMessage,
  codexTurnIdFromMessage,
  isCodexTurnCompletedMessage,
  isCodexTurnFailedMessage,
  isCodexTurnInterruptedMessage,
  parseCodexRpcStream,
  summarizeCodexOutboundMessage,
  type CodexRpcOutboundMessage,
  type CodexRpcParsedMessage,
  type CodexApprovalRequest,
  type CodexAgentMessagePhase,
  type CodexModelSummary,
  type CodexThreadHistoryMessage,
  type CodexThreadRuntimeSettings,
  type CodexThreadStartSettings,
  type CodexThreadSummary,
  type CodexToolEvent,
  type CodexToolFileChange,
  type CodexToolEventKind,
  type CodexTokenUsage,
} from "./codexAppServerProtocol";

export type AgentProvider = "codex";

export type AgentCodexDetection = {
  found: boolean;
  path: string | null;
  source: string | null;
  version: string | null;
  appServerSupported: boolean;
  error: string | null;
};

export type AgentConnectionSnapshot = {
  connectionId: string;
  hostAlias: string;
};

export type AgentDiscoveryStatus =
  | "unknown"
  | "detecting"
  | "ready"
  | "unavailable"
  | "failed";

export type AgentSessionStatus = "ready" | "starting" | "running" | "stopped" | "failed";
export type AgentOutputStream = "stdout" | "stderr";
export type AgentConversationView = "historyList" | "liveThread";

export type AgentBackendPhase = "starting" | "running" | "stopped" | "failed";

export type AgentBackendSnapshot = {
  agentId: string;
  connectionId: string;
  hostAlias: string;
  cwd: string;
  phase: AgentBackendPhase;
  message: string;
};

export type AgentBackendOutput = {
  agentId: string;
  serial: number;
  stream: AgentOutputStream;
  data: string;
};

export type AgentBackendExit = {
  agentId: string;
  code: number | null;
  message: string;
};

export type AgentTranscriptOutput = {
  serial: number;
  stream: AgentOutputStream;
  data: string;
};

export type AgentProtocolStatus =
  | "idle"
  | "initializing"
  | "initialized"
  | "startingThread"
  | "threadReady"
  | "turnRunning"
  | "turnStopping"
  | "failed";

export type AgentProtocolMessage = {
  entryId: string;
  serial: number;
  direction: "inbound" | "outbound";
  kind: CodexRpcParsedMessage["kind"];
  requestId: string;
  method: string;
  summary: string;
  raw: string;
};

export type AgentChatRole = "user" | "assistant" | "system" | "tool";
export type AgentChatMessageStatus = "complete" | "streaming" | "failed";

export type AgentChatTool = {
  itemId: string;
  turnId: string;
  kind: CodexToolEventKind;
  title: string;
  subtitle: string;
  body: string;
  language: string;
  changes: CodexToolFileChange[];
};

export type AgentChatMessage = {
  messageId: string;
  role: AgentChatRole;
  text: string;
  status: AgentChatMessageStatus;
  turnId?: string;
  tool?: AgentChatTool;
};

export type AgentReasoningBlock = {
  itemId: string;
  turnId: string;
  text: string;
  parts?: AgentReasoningPart[];
  status: "running" | "complete" | "failed" | "stopped";
  startedAt?: number | null;
  endedAt?: number | null;
  error?: string;
};

export type AgentReasoningPart = {
  itemId: string;
  text: string;
};

export type AgentThreadActivity = {
  type: string;
  activeFlags: string[];
};

export type AgentPendingResumeTurnStatus = "resuming" | "readyToSend";

export type AgentPendingResumeTurn = {
  status: AgentPendingResumeTurnStatus;
  threadId: string;
  text: string;
  resumeRequestId: number;
};

export type AgentPendingEditStrategy = "fork" | "rollback";
export type AgentPendingEditStatus = "forking" | "rollingBack" | "readyToSend";

export type AgentPendingEdit = {
  strategy: AgentPendingEditStrategy;
  status: AgentPendingEditStatus;
  sourceThreadId: string;
  targetMessageId: string;
  targetTurnId: string;
  text: string;
  requestId: number;
  targetThreadId: string;
};

export type AgentRemoteHistoryStatus = "idle" | "loading" | "ready" | "failed";
export type AgentRemoteHistoryReadMode = "none" | "thread" | "turns";
export type AgentRemoteHistoryTurnSortDirection = "asc" | "desc";

export type AgentRemoteHistorySelectionState = {
  status: AgentRemoteHistoryStatus;
  message: string;
  threadId: string;
  readRequestId: number;
  readMode: AgentRemoteHistoryReadMode;
  turnsSortDirection: AgentRemoteHistoryTurnSortDirection;
  nextCursor: string | null;
  backwardsCursor: string | null;
  thread: CodexThreadSummary | null;
  messages: CodexThreadHistoryMessage[];
};

export type AgentRemoteHistoryState = {
  status: AgentRemoteHistoryStatus;
  message: string;
  listRequestId: number;
  threads: CodexThreadSummary[];
  nextCursor: string | null;
  selected: AgentRemoteHistorySelectionState;
};

export type AgentModelListStatus = "idle" | "loading" | "ready" | "failed";

export type AgentModelListState = {
  status: AgentModelListStatus;
  message: string;
  requestId: number;
  models: CodexModelSummary[];
  nextCursor: string | null;
};

export type AgentProtocolState = {
  status: AgentProtocolStatus;
  message: string;
  threadId: string;
  threadActivity: AgentThreadActivity;
  tokenUsage: CodexTokenUsage | null;
  requestedThreadSettings: CodexThreadStartSettings;
  effectiveThreadSettings: CodexThreadRuntimeSettings | null;
  activeTurnId: string;
  activeTurnRequestId: number;
  turnStartedAt: number | null;
  turnEndedAt: number | null;
  turnError: string;
  interruptRequestId: number;
  completedTurnCount: number;
  initializeRequestId: number;
  threadStartRequestId: number;
  threadResumeRequestId: number;
  pendingEdit: AgentPendingEdit | null;
  nextRequestId: number;
  nextMessageSerial: number;
  nextChatMessageSerial: number;
  stdoutBuffer: string;
  messages: AgentProtocolMessage[];
  chatMessages: AgentChatMessage[];
  reasoningBlocks: AgentReasoningBlock[];
  assistantMessagesByItemId: Record<string, string>;
  agentMessagePhasesByItemId: Record<string, CodexAgentMessagePhase>;
  pendingResumeTurn: AgentPendingResumeTurn | null;
  remoteHistory: AgentRemoteHistoryState;
  modelList: AgentModelListState;
  pendingApprovals: CodexApprovalRequest[];
};

export type AgentDiscoveryState = {
  provider: AgentProvider;
  status: AgentDiscoveryStatus;
  requestId: number;
  connectionId: string;
  hostAlias: string;
  found: boolean;
  path: string | null;
  source: string | null;
  version: string | null;
  appServerSupported: boolean;
  message: string;
};

export type AgentWorkspaceSession = {
  sessionId: string;
  ordinal: number;
  provider: AgentProvider;
  backendAgentId: string;
  label: string;
  connectionId: string;
  hostAlias: string;
  cwd: string;
  status: AgentSessionStatus;
  message: string;
  conversationView: AgentConversationView;
  hasLiveThreadEntry: boolean;
  protocol: AgentProtocolState;
  outputs: AgentTranscriptOutput[];
  lastOutputSerial: number;
};

export type AgentWorkspaceState = {
  visible: boolean;
  activeSessionId: string;
  sessionOrder: string[];
  sessionsById: Record<string, AgentWorkspaceSession>;
  nextOrdinal: number;
  discovery: AgentDiscoveryState;
};

export type AgentDiscoveryRequest = {
  provider: AgentProvider;
  requestId: number;
  connectionId: string;
  hostAlias: string;
};

export type AgentWorkspaceCreateResult = {
  state: AgentWorkspaceState;
  session: AgentWorkspaceSession;
};

const MAX_AGENT_TRANSCRIPT_OUTPUTS = 300;
const MAX_AGENT_PROTOCOL_MESSAGES = 200;
const MAX_AGENT_CHAT_MESSAGES = 80;

export function createAgentWorkspaceState(): AgentWorkspaceState {
  return {
    visible: false,
    activeSessionId: "",
    sessionOrder: [],
    sessionsById: {},
    nextOrdinal: 1,
    discovery: createAgentDiscoveryState(),
  };
}

export function createAgentDiscoveryState(): AgentDiscoveryState {
  return {
    provider: "codex",
    status: "unknown",
    requestId: 0,
    connectionId: "",
    hostAlias: "",
    found: false,
    path: null,
    source: null,
    version: null,
    appServerSupported: false,
    message: "Not checked",
  };
}

export function createAgentProtocolState(
  requestedThreadSettings: CodexThreadStartSettings = codexThreadStartSettingsForProfile(),
): AgentProtocolState {
  return {
    status: "idle",
    message: "Not initialized",
    threadId: "",
    threadActivity: {
      type: "idle",
      activeFlags: [],
    },
    tokenUsage: null,
    requestedThreadSettings,
    effectiveThreadSettings: null,
    activeTurnId: "",
    activeTurnRequestId: 0,
    turnStartedAt: null,
    turnEndedAt: null,
    turnError: "",
    interruptRequestId: 0,
    completedTurnCount: 0,
    initializeRequestId: 0,
    threadStartRequestId: 0,
    threadResumeRequestId: 0,
    pendingEdit: null,
    nextRequestId: 1,
    nextMessageSerial: 1,
    nextChatMessageSerial: 1,
    stdoutBuffer: "",
    messages: [],
    chatMessages: [],
    reasoningBlocks: [],
    assistantMessagesByItemId: {},
    agentMessagePhasesByItemId: {},
    pendingResumeTurn: null,
    remoteHistory: createAgentRemoteHistoryState(),
    modelList: createAgentModelListState(),
    pendingApprovals: [],
  };
}

export function createAgentModelListState(): AgentModelListState {
  return {
    status: "idle",
    message: "Model list not loaded",
    requestId: 0,
    models: [],
    nextCursor: null,
  };
}

export function createAgentRemoteHistoryState(): AgentRemoteHistoryState {
  return {
    status: "idle",
    message: "Remote history not loaded",
    listRequestId: 0,
    threads: [],
    nextCursor: null,
    selected: createAgentRemoteHistorySelectionState(),
  };
}

export function createAgentRemoteHistorySelectionState(): AgentRemoteHistorySelectionState {
  return {
    status: "idle",
    message: "No remote thread selected",
    threadId: "",
    readRequestId: 0,
    readMode: "none",
    turnsSortDirection: "desc",
    nextCursor: null,
    backwardsCursor: null,
    thread: null,
    messages: [],
  };
}

export function showAgentWorkspace(state: AgentWorkspaceState): AgentWorkspaceState {
  if (state.visible) {
    return state;
  }

  return {
    ...state,
    visible: true,
  };
}

export function hideAgentWorkspace(state: AgentWorkspaceState): AgentWorkspaceState {
  if (!state.visible) {
    return state;
  }

  return {
    ...state,
    visible: false,
  };
}

export function resetAgentWorkspace(state: AgentWorkspaceState): AgentWorkspaceState {
  return {
    ...createAgentWorkspaceState(),
    nextOrdinal: state.nextOrdinal,
  };
}

export function agentWorkspaceSessions(state: AgentWorkspaceState): AgentWorkspaceSession[] {
  return state.sessionOrder
    .map((sessionId) => state.sessionsById[sessionId])
    .filter((session): session is AgentWorkspaceSession => Boolean(session));
}

export function activeAgentWorkspaceSession(
  state: AgentWorkspaceState,
): AgentWorkspaceSession | null {
  return state.sessionsById[state.activeSessionId] ?? null;
}

export function createAgentWorkspaceSession(
  state: AgentWorkspaceState,
  connection: AgentConnectionSnapshot,
  cwd: string,
  threadSettings: CodexThreadStartSettings = codexThreadStartSettingsForProfile(),
): AgentWorkspaceCreateResult {
  const ordinal = state.nextOrdinal;
  const sessionId = `agent-${ordinal}`;
  const session: AgentWorkspaceSession = {
    sessionId,
    ordinal,
    provider: "codex",
    backendAgentId: "",
    label: `Codex ${ordinal}`,
    connectionId: connection.connectionId,
    hostAlias: connection.hostAlias,
    cwd: normalizeAgentCwd(cwd),
    status: "ready",
    message: "Ready",
    conversationView: "historyList",
    hasLiveThreadEntry: false,
    protocol: createAgentProtocolState(threadSettings),
    outputs: [],
    lastOutputSerial: 0,
  };

  return {
    state: {
      ...state,
      visible: true,
      activeSessionId: sessionId,
      sessionOrder: [...state.sessionOrder, sessionId],
      sessionsById: {
        ...state.sessionsById,
        [sessionId]: session,
      },
      nextOrdinal: ordinal + 1,
    },
    session,
  };
}

export function activateAgentWorkspaceSession(
  state: AgentWorkspaceState,
  sessionId: string,
): AgentWorkspaceState {
  if (!state.sessionsById[sessionId]) {
    return state;
  }

  return {
    ...state,
    visible: true,
    activeSessionId: sessionId,
  };
}

export function beginAgentSessionStart(
  state: AgentWorkspaceState,
  sessionId: string,
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => ({
    ...session,
    status: "starting",
    message: "Starting Codex app-server",
    protocol: createAgentProtocolState(session.protocol.requestedThreadSettings),
    outputs: [],
    lastOutputSerial: 0,
  }));
}

export function resolveAgentSessionStarted(
  state: AgentWorkspaceState,
  sessionId: string,
  snapshot: AgentBackendSnapshot,
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => ({
    ...session,
    backendAgentId: snapshot.agentId,
    connectionId: snapshot.connectionId,
    hostAlias: snapshot.hostAlias,
    cwd: snapshot.cwd,
    status: agentStatusFromBackendPhase(snapshot.phase),
    message: snapshot.message,
  }));
}

export function resolveAgentSessionStartFailure(
  state: AgentWorkspaceState,
  sessionId: string,
  message: string,
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => ({
    ...session,
    backendAgentId: "",
    status: "failed",
    message,
    protocol: {
      ...session.protocol,
      status: "failed",
      message,
      threadId: "",
    },
  }));
}

export function resolveAgentSessionStopped(
  state: AgentWorkspaceState,
  sessionId: string,
  snapshot: AgentBackendSnapshot | null,
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => ({
    ...session,
    backendAgentId: snapshot?.agentId ?? session.backendAgentId,
    status: snapshot ? agentStatusFromBackendPhase(snapshot.phase) : "stopped",
    message: snapshot?.message ?? "Stopped",
    protocol: {
      ...session.protocol,
      status: "idle",
      message: snapshot?.message ?? "Stopped",
      threadId: "",
      threadResumeRequestId: 0,
      pendingResumeTurn: null,
      pendingApprovals: [],
    },
  }));
}

export function beginAgentProtocolBootstrap(
  state: AgentWorkspaceState,
  sessionId: string,
  initializeRequestId: number,
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => ({
    ...session,
    protocol: {
      ...session.protocol,
      status: "initializing",
      message: "Initializing Codex app-server",
      threadId: "",
      initializeRequestId,
      threadStartRequestId: 0,
      threadResumeRequestId: 0,
      pendingResumeTurn: null,
    },
  }));
}

export function markAgentProtocolThreadStarting(
  state: AgentWorkspaceState,
  sessionId: string,
  threadStartRequestId: number,
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => ({
    ...session,
    protocol: {
      ...session.protocol,
      status: "startingThread",
      message: "Starting Codex thread",
      threadId: "",
      threadStartRequestId,
      threadResumeRequestId: 0,
      pendingResumeTurn: null,
    },
  }));
}

export function resolveAgentProtocolFailure(
  state: AgentWorkspaceState,
  sessionId: string,
  message: string,
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => ({
    ...session,
    protocol: {
      ...session.protocol,
      status: "failed",
      message,
      pendingEdit: null,
      pendingResumeTurn: null,
    },
  }));
}

export function reserveAgentProtocolRequestId(
  state: AgentWorkspaceState,
  sessionId: string,
): { state: AgentWorkspaceState; requestId: number } {
  const session = state.sessionsById[sessionId];
  if (!session) {
    return { state, requestId: 0 };
  }

  const requestId = session.protocol.nextRequestId;
  return {
    requestId,
    state: updateAgentWorkspaceSession(state, sessionId, (session) => ({
      ...session,
      protocol: {
        ...session.protocol,
        nextRequestId: requestId + 1,
      },
    })),
  };
}

export function appendAgentProtocolOutbound(
  state: AgentWorkspaceState,
  sessionId: string,
  message: CodexRpcOutboundMessage,
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => ({
    ...session,
    protocol: appendProtocolMessage(
      session.protocol,
      "outbound",
      summarizeCodexOutboundMessage(message),
    ),
  }));
}

export function beginAgentTurn(
  state: AgentWorkspaceState,
  sessionId: string,
  text: string,
  turnRequestId: number,
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => ({
    ...session,
    conversationView: "liveThread",
    hasLiveThreadEntry: true,
    protocol: appendChatMessage(
      {
        ...session.protocol,
        status: "turnRunning",
        message: "Codex is responding",
        threadActivity: {
          type: "active",
          activeFlags: [],
        },
        activeTurnId: "",
        activeTurnRequestId: turnRequestId,
        turnStartedAt: Date.now(),
        turnEndedAt: null,
        turnError: "",
        interruptRequestId: 0,
        agentMessagePhasesByItemId: {},
      },
      "user",
      text,
      "complete",
    ),
  }));
}

export function beginAgentHistoryThreadResume(
  state: AgentWorkspaceState,
  sessionId: string,
  threadId: string,
  text: string,
  resumeRequestId: number,
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => {
    const protocol = promoteHistoryThreadToLiveProtocol(
      session.protocol,
      threadId,
      text,
    );

    return {
      ...session,
      conversationView: "liveThread",
      hasLiveThreadEntry: true,
      protocol: {
        ...protocol,
        status: "startingThread",
        message: "Resuming Codex thread",
        threadActivity: {
          type: "idle",
          activeFlags: [],
        },
        activeTurnId: "",
        activeTurnRequestId: 0,
        threadResumeRequestId: resumeRequestId,
        pendingResumeTurn: {
          status: "resuming",
          threadId,
          text,
          resumeRequestId,
        },
      },
    };
  });
}

export function beginAgentHistoryThreadTurn(
  state: AgentWorkspaceState,
  sessionId: string,
  threadId: string,
  text: string,
  turnRequestId: number,
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => {
    const protocol = promoteHistoryThreadToLiveProtocol(
      session.protocol,
      threadId,
      text,
    );

    return {
      ...session,
      conversationView: "liveThread",
      hasLiveThreadEntry: true,
      protocol: {
        ...protocol,
        status: "turnRunning",
        message: "Codex is responding",
        threadActivity: {
          type: "active",
          activeFlags: [],
        },
        activeTurnId: "",
        activeTurnRequestId: turnRequestId,
        turnStartedAt: Date.now(),
        turnEndedAt: null,
        turnError: "",
        interruptRequestId: 0,
        agentMessagePhasesByItemId: {},
        threadResumeRequestId: 0,
        pendingResumeTurn: null,
      },
    };
  });
}

export function beginAgentPendingResumeTurn(
  state: AgentWorkspaceState,
  sessionId: string,
  turnRequestId: number,
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => {
    const pending = session.protocol.pendingResumeTurn;
    if (!pending || pending.status !== "readyToSend") {
      return session;
    }

    return {
      ...session,
      conversationView: "liveThread",
      hasLiveThreadEntry: true,
      protocol: {
        ...session.protocol,
        status: "turnRunning",
        message: "Codex is responding",
        threadId: pending.threadId,
        threadActivity: {
          type: "active",
          activeFlags: [],
        },
        activeTurnId: "",
        activeTurnRequestId: turnRequestId,
        turnStartedAt: Date.now(),
        turnEndedAt: null,
        turnError: "",
        interruptRequestId: 0,
        agentMessagePhasesByItemId: {},
        threadResumeRequestId: 0,
        pendingResumeTurn: null,
      },
    };
  });
}

export function beginAgentTurnInterrupt(
  state: AgentWorkspaceState,
  sessionId: string,
  interruptRequestId: number,
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => ({
    ...session,
    protocol: {
      ...session.protocol,
      status: "turnStopping",
      message: "Stopping Codex",
      interruptRequestId,
    },
  }));
}

export function beginAgentEdit(
  state: AgentWorkspaceState,
  sessionId: string,
  sourceThreadId: string,
  targetMessageId: string,
  targetTurnId: string,
  text: string,
  requestId: number,
  strategy: AgentPendingEditStrategy = "fork",
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => {
    const prepared = prepareProtocolForEdit(
      session.protocol,
      sourceThreadId,
      targetMessageId,
      targetTurnId,
    );

    return {
      ...session,
      conversationView: "liveThread",
      hasLiveThreadEntry: true,
      protocol: {
        ...prepared.protocol,
        status: "startingThread",
        message: strategy === "rollback"
          ? "Rolling back last Codex turn"
          : "Forking Codex conversation",
        threadId: sourceThreadId,
        activeTurnId: "",
        activeTurnRequestId: 0,
        threadResumeRequestId: 0,
        reasoningBlocks: [],
        agentMessagePhasesByItemId: {},
        turnError: "",
        turnEndedAt: null,
        pendingEdit: {
          strategy,
          status: strategy === "rollback" ? "rollingBack" : "forking",
          sourceThreadId,
          targetMessageId: prepared.targetMessageId,
          targetTurnId,
          text,
          requestId,
          targetThreadId: "",
        },
      },
    };
  });
}

export function beginAgentPendingEditTurn(
  state: AgentWorkspaceState,
  sessionId: string,
  turnRequestId: number,
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => {
    const pending = session.protocol.pendingEdit;
    if (!pending || pending.status !== "readyToSend") {
      return session;
    }

    return {
      ...session,
      protocol: {
        ...session.protocol,
        status: "turnRunning",
        message: "Codex is responding",
        threadId: pending.targetThreadId,
        activeTurnId: "",
        activeTurnRequestId: turnRequestId,
        turnStartedAt: Date.now(),
        turnEndedAt: null,
        turnError: "",
        interruptRequestId: 0,
        reasoningBlocks: [],
        agentMessagePhasesByItemId: {},
        pendingEdit: null,
      },
    };
  });
}

export function openAgentLiveConversation(
  state: AgentWorkspaceState,
  sessionId: string,
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => ({
    ...session,
    conversationView: "liveThread",
    hasLiveThreadEntry: true,
    protocol: {
      ...session.protocol,
      remoteHistory: {
        ...session.protocol.remoteHistory,
        selected: createAgentRemoteHistorySelectionState(),
      },
    },
  }));
}

export function showAgentHistoryList(
  state: AgentWorkspaceState,
  sessionId: string,
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => ({
    ...session,
    conversationView: "historyList",
    protocol: {
      ...session.protocol,
      remoteHistory: {
        ...session.protocol.remoteHistory,
        selected: createAgentRemoteHistorySelectionState(),
      },
    },
  }));
}

export function beginAgentRemoteHistoryList(
  state: AgentWorkspaceState,
  sessionId: string,
  listRequestId: number,
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => ({
    ...session,
    protocol: {
      ...session.protocol,
      remoteHistory: {
        ...session.protocol.remoteHistory,
        status: "loading",
        message: "Loading remote history",
        listRequestId,
      },
    },
  }));
}

export function beginAgentModelList(
  state: AgentWorkspaceState,
  sessionId: string,
  requestId: number,
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => ({
    ...session,
    protocol: {
      ...session.protocol,
      modelList: {
        ...session.protocol.modelList,
        status: "loading",
        message: "Loading Codex models",
        requestId,
      },
    },
  }));
}

export function beginAgentRemoteHistoryRead(
  state: AgentWorkspaceState,
  sessionId: string,
  threadId: string,
  readRequestId: number,
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => {
    const thread = session.protocol.remoteHistory.threads.find((thread) => thread.id === threadId)
      ?? null;

    return {
      ...session,
      protocol: {
        ...session.protocol,
        remoteHistory: {
          ...session.protocol.remoteHistory,
          selected: {
            status: "loading",
            message: "Loading remote thread",
            threadId,
            readRequestId,
            readMode: "thread",
            turnsSortDirection: "desc",
            nextCursor: null,
            backwardsCursor: null,
            thread,
            messages: [],
          },
        },
      },
    };
  });
}

export function beginAgentRemoteHistoryTurnsList(
  state: AgentWorkspaceState,
  sessionId: string,
  threadId: string,
  readRequestId: number,
  turnsSortDirection: AgentRemoteHistoryTurnSortDirection = "desc",
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => {
    const thread = session.protocol.remoteHistory.threads.find((thread) => thread.id === threadId)
      ?? null;

    return {
      ...session,
      protocol: {
        ...session.protocol,
        remoteHistory: {
          ...session.protocol.remoteHistory,
          selected: {
            status: "loading",
            message: "Loading remote thread",
            threadId,
            readRequestId,
            readMode: "turns",
            turnsSortDirection,
            nextCursor: null,
            backwardsCursor: null,
            thread,
            messages: [],
          },
        },
      },
    };
  });
}

export function clearAgentRemoteHistorySelection(
  state: AgentWorkspaceState,
  sessionId: string,
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => ({
    ...session,
    protocol: {
      ...session.protocol,
      remoteHistory: {
        ...session.protocol.remoteHistory,
        selected: createAgentRemoteHistorySelectionState(),
      },
    },
  }));
}

export function appendAgentSessionOutput(
  state: AgentWorkspaceState,
  output: AgentBackendOutput,
): AgentWorkspaceState {
  const sessionId = agentWorkspaceSessionIdForBackend(state, output.agentId);
  if (!sessionId) {
    return state;
  }

  return updateAgentWorkspaceSession(state, sessionId, (session) => {
    const outputs = trimAgentOutputs([
      ...session.outputs,
      {
        serial: output.serial,
        stream: output.stream,
        data: output.data,
      },
    ]);
    const protocol = output.stream === "stdout"
      ? appendProtocolStdout(session.protocol, output.data)
      : session.protocol;

    return {
      ...session,
      outputs,
      protocol,
      lastOutputSerial: Math.max(session.lastOutputSerial, output.serial),
    };
  });
}

export function resolveAgentSessionExit(
  state: AgentWorkspaceState,
  exit: AgentBackendExit,
): AgentWorkspaceState {
  const sessionId = agentWorkspaceSessionIdForBackend(state, exit.agentId);
  if (!sessionId) {
    return state;
  }

  return updateAgentWorkspaceSession(state, sessionId, (session) => ({
    ...session,
    status: session.status === "stopped"
      ? session.status
      : exit.code === 0 || exit.code === null ? "stopped" : "failed",
    message: session.status === "stopped" ? session.message : exit.message,
    protocol: session.status === "stopped"
      ? session.protocol
      : {
        ...session.protocol,
        status: exit.code === 0 || exit.code === null ? "idle" : "failed",
        message: exit.message,
        threadResumeRequestId: 0,
        pendingResumeTurn: null,
        pendingApprovals: [],
      },
  }));
}

export function agentWorkspaceSessionIdForBackend(
  state: AgentWorkspaceState,
  backendAgentId: string,
): string {
  if (!backendAgentId) {
    return "";
  }

  return (
    agentWorkspaceSessions(state).find(
      (session) => session.backendAgentId === backendAgentId,
    )?.sessionId ?? ""
  );
}

export function resolveAgentApprovalRequest(
  state: AgentWorkspaceState,
  sessionId: string,
  requestId: string,
): AgentWorkspaceState {
  return updateAgentWorkspaceSession(state, sessionId, (session) => ({
    ...session,
    protocol: {
      ...session.protocol,
      pendingApprovals: session.protocol.pendingApprovals.filter(
        (approval) => approval.requestId !== requestId,
      ),
    },
  }));
}

export function beginAgentDiscovery(
  state: AgentWorkspaceState,
  connection: AgentConnectionSnapshot,
): { state: AgentWorkspaceState; request: AgentDiscoveryRequest } {
  const requestId = state.discovery.requestId + 1;
  const request = {
    provider: "codex" as const,
    requestId,
    connectionId: connection.connectionId,
    hostAlias: connection.hostAlias,
  };

  return {
    request,
    state: {
      ...state,
      visible: true,
      discovery: {
        ...createAgentDiscoveryState(),
        requestId,
        connectionId: connection.connectionId,
        hostAlias: connection.hostAlias,
        status: "detecting",
        message: "Detecting Codex",
      },
    },
  };
}

export function resolveAgentDiscoverySuccess(
  state: AgentWorkspaceState,
  request: AgentDiscoveryRequest,
  detection: AgentCodexDetection,
): AgentWorkspaceState {
  if (!isCurrentAgentDiscoveryRequest(state, request)) {
    return state;
  }

  return {
    ...state,
    discovery: {
      provider: "codex",
      requestId: request.requestId,
      connectionId: request.connectionId,
      hostAlias: request.hostAlias,
      found: detection.found,
      path: detection.path,
      source: detection.source,
      version: detection.version,
      appServerSupported: detection.appServerSupported,
      status: detection.found && detection.appServerSupported ? "ready" : "unavailable",
      message: codexDetectionMessage(detection),
    },
  };
}

export function resolveAgentDiscoveryFailure(
  state: AgentWorkspaceState,
  request: AgentDiscoveryRequest,
  message: string,
): AgentWorkspaceState {
  if (!isCurrentAgentDiscoveryRequest(state, request)) {
    return state;
  }

  return {
    ...state,
    discovery: {
      ...state.discovery,
      status: "failed",
      found: false,
      path: null,
      source: null,
      version: null,
      appServerSupported: false,
      message,
    },
  };
}

export function shouldDetectAgentProvider(
  state: AgentWorkspaceState,
  connection: AgentConnectionSnapshot,
): boolean {
  if (!connection.connectionId) {
    return false;
  }

  if (state.discovery.status === "detecting") {
    return false;
  }

  return (
    state.discovery.connectionId !== connection.connectionId
    || state.discovery.status === "unknown"
    || state.discovery.status === "unavailable"
    || state.discovery.status === "failed"
  );
}

export function agentSessionDisplayName(session: AgentWorkspaceSession): string {
  return session.label;
}

function isCurrentAgentDiscoveryRequest(
  state: AgentWorkspaceState,
  request: AgentDiscoveryRequest,
): boolean {
  return (
    state.discovery.requestId === request.requestId
    && state.discovery.connectionId === request.connectionId
  );
}

function updateAgentWorkspaceSession(
  state: AgentWorkspaceState,
  sessionId: string,
  updater: (session: AgentWorkspaceSession) => AgentWorkspaceSession,
): AgentWorkspaceState {
  const session = state.sessionsById[sessionId];
  if (!session) {
    return state;
  }

  return {
    ...state,
    sessionsById: {
      ...state.sessionsById,
      [sessionId]: updater(session),
    },
  };
}

function trimAgentOutputs(outputs: AgentTranscriptOutput[]): AgentTranscriptOutput[] {
  if (outputs.length <= MAX_AGENT_TRANSCRIPT_OUTPUTS) {
    return outputs;
  }

  return outputs.slice(outputs.length - MAX_AGENT_TRANSCRIPT_OUTPUTS);
}

function appendProtocolStdout(
  protocol: AgentProtocolState,
  data: string,
): AgentProtocolState {
  const parsed = parseCodexRpcStream(protocol.stdoutBuffer, data);
  let nextProtocol: AgentProtocolState = {
    ...protocol,
    stdoutBuffer: parsed.pending,
  };

  for (const message of parsed.messages) {
    nextProtocol = applyParsedProtocolMessage(
      appendProtocolMessage(nextProtocol, "inbound", message),
      message,
    );
  }

  return nextProtocol;
}

function appendProtocolMessage(
  protocol: AgentProtocolState,
  direction: AgentProtocolMessage["direction"],
  message: CodexRpcParsedMessage,
): AgentProtocolState {
  const serial = protocol.nextMessageSerial;
  const logMessage: AgentProtocolMessage = {
    entryId: `${direction}-${serial}`,
    serial,
    direction,
    kind: message.kind,
    requestId: message.id === null ? "" : String(message.id),
    method: message.method,
    summary: message.summary,
    raw: message.raw,
  };

  return {
    ...protocol,
    nextMessageSerial: serial + 1,
    messages: trimProtocolMessages([...protocol.messages, logMessage]),
  };
}

function applyParsedProtocolMessage(
  protocol: AgentProtocolState,
  message: CodexRpcParsedMessage,
): AgentProtocolState {
  const errorMessage = codexErrorMessageFromMessage(message);
  if (errorMessage) {
    if (isModelListResponse(protocol, message)) {
      return {
        ...protocol,
        modelList: {
          ...protocol.modelList,
          status: "failed",
          message: errorMessage,
        },
      };
    }

    if (isRemoteHistoryListResponse(protocol, message)) {
      return {
        ...protocol,
        remoteHistory: {
          ...protocol.remoteHistory,
          status: "failed",
          message: errorMessage,
        },
      };
    }

    if (isRemoteHistoryReadResponse(protocol, message)) {
      return {
        ...protocol,
        remoteHistory: {
          ...protocol.remoteHistory,
          selected: {
            ...protocol.remoteHistory.selected,
            status: "failed",
            message: errorMessage,
          },
        },
      };
    }

    if (isRemoteHistoryTurnsListResponse(protocol, message)) {
      return {
        ...protocol,
        remoteHistory: {
          ...protocol.remoteHistory,
          selected: {
            ...protocol.remoteHistory.selected,
            status: "failed",
            message: errorMessage,
          },
        },
      };
    }

    if (isThreadResumeResponse(protocol, message)) {
      return {
        ...protocol,
        status: "failed",
        message: errorMessage,
        threadActivity: {
          type: "idle",
          activeFlags: [],
        },
        activeTurnId: "",
        activeTurnRequestId: 0,
        threadResumeRequestId: 0,
        pendingResumeTurn: null,
      };
    }

    if (isThreadEditErrorResponse(protocol, message)) {
      return {
        ...protocol,
        status: "threadReady",
        message: `Could not edit Codex message: ${errorMessage}`,
        threadId: protocol.pendingEdit?.sourceThreadId ?? protocol.threadId,
        pendingEdit: null,
      };
    }

    if (
      message.kind === "response"
      && protocol.interruptRequestId > 0
      && String(message.id) === String(protocol.interruptRequestId)
    ) {
      return {
        ...protocol,
        status: "turnRunning",
        message: `Could not stop Codex: ${errorMessage}`,
        interruptRequestId: 0,
      };
    }

    return {
      ...protocol,
      status: "failed",
      message: errorMessage,
      turnEndedAt: protocol.activeTurnRequestId > 0 ? Date.now() : protocol.turnEndedAt,
      turnError: protocol.activeTurnRequestId > 0 ? errorMessage : protocol.turnError,
    };
  }

  if (isModelListResponse(protocol, message)) {
    const list = codexModelListFromMessage(message);
    if (!list) {
      return {
        ...protocol,
        modelList: {
          ...protocol.modelList,
          status: "failed",
          message: "Codex model list response was not recognized",
        },
      };
    }

    return {
      ...protocol,
      modelList: {
        ...protocol.modelList,
        status: "ready",
        message: `${list.data.length} model${list.data.length === 1 ? "" : "s"}`,
        models: list.data,
        nextCursor: list.nextCursor,
      },
    };
  }

  if (isRemoteHistoryTurnsListResponse(protocol, message)) {
    const turns = codexThreadTurnsListFromMessage(message, {
      sortDirection: protocol.remoteHistory.selected.turnsSortDirection,
    });
    if (!turns) {
      return {
        ...protocol,
        remoteHistory: {
          ...protocol.remoteHistory,
          selected: {
            ...protocol.remoteHistory.selected,
            status: "failed",
            message: "Remote thread turns response was not recognized",
          },
        },
      };
    }

    return {
      ...protocol,
      remoteHistory: {
        ...protocol.remoteHistory,
        selected: {
          ...protocol.remoteHistory.selected,
          status: "ready",
          message: `${turns.messages.length} recent message${turns.messages.length === 1 ? "" : "s"}`,
          messages: turns.messages,
          nextCursor: turns.nextCursor,
          backwardsCursor: turns.backwardsCursor,
        },
      },
    };
  }

  if (isRemoteHistoryReadResponse(protocol, message)) {
    const read = codexThreadReadFromMessage(message);
    if (!read) {
      return {
        ...protocol,
        remoteHistory: {
          ...protocol.remoteHistory,
          selected: {
            ...protocol.remoteHistory.selected,
            status: "failed",
            message: "Remote thread response was not recognized",
          },
        },
      };
    }

    return {
      ...protocol,
      remoteHistory: {
        ...protocol.remoteHistory,
        selected: {
          ...protocol.remoteHistory.selected,
          status: "ready",
          message: `${read.messages.length} message${read.messages.length === 1 ? "" : "s"}`,
          threadId: read.thread.id,
          thread: read.thread,
          messages: read.messages,
          nextCursor: null,
          backwardsCursor: null,
        },
      },
    };
  }

  if (isRemoteHistoryListResponse(protocol, message)) {
    const list = codexThreadListFromMessage(message);
    if (!list) {
      return {
        ...protocol,
        remoteHistory: {
          ...protocol.remoteHistory,
          status: "failed",
          message: "Remote history response was not recognized",
        },
      };
    }

    return {
      ...protocol,
      remoteHistory: {
        ...protocol.remoteHistory,
        status: "ready",
        message: `${list.data.length} remote thread${list.data.length === 1 ? "" : "s"}`,
        threads: list.data,
        nextCursor: list.nextCursor,
      },
    };
  }

  const approvalRequest = codexApprovalRequestFromMessage(message);
  if (approvalRequest) {
    return {
      ...protocol,
      pendingApprovals: [
        ...protocol.pendingApprovals.filter(
          (approval) => approval.requestId !== approvalRequest.requestId,
        ),
        approvalRequest,
      ],
    };
  }

  const tokenUsage = codexTokenUsageFromMessage(message);
  if (tokenUsage) {
    return {
      ...protocol,
      tokenUsage,
    };
  }

  const toolEvents = codexToolEventsFromMessage(message);
  const nextProtocol = toolEvents.reduce(
    (currentProtocol, toolEvent) => applyToolEvent(currentProtocol, toolEvent),
    protocol,
  );

  const reasoningEvent = codexReasoningEventFromMessage(message);
  const withReasoning = reasoningEvent
    ? applyReasoningEvent(nextProtocol, reasoningEvent)
    : nextProtocol;

  const phaseEvent = codexAgentMessagePhaseFromMessage(message);
  const withAgentPhase = phaseEvent
    ? rememberAgentMessagePhase(withReasoning, phaseEvent.itemId, phaseEvent.phase)
    : withReasoning;

  const agentDelta = codexAgentTextDeltaFromMessage(message);
  if (agentDelta) {
    const phase = resolvedAgentMessagePhase(withAgentPhase, agentDelta.itemId, agentDelta.phase);
    return phase === "commentary"
      ? applyCommentaryText(
        withAgentPhase,
        agentDelta.itemId,
        agentDelta.turnId,
        agentDelta.text,
        "append",
      )
      : appendAssistantText(
        withAgentPhase,
        agentDelta.itemId,
        agentDelta.text,
        "streaming",
        agentDelta.turnId,
      );
  }

  const agentFinalText = codexAgentFinalTextFromMessage(message);
  if (agentFinalText) {
    const phase = resolvedAgentMessagePhase(
      withAgentPhase,
      agentFinalText.itemId,
      agentFinalText.phase,
    );
    if (phase === "commentary") {
      return applyCommentaryText(
        removeAssistantMessageForItem(withAgentPhase, agentFinalText.itemId),
        agentFinalText.itemId,
        agentFinalText.turnId,
        agentFinalText.text,
        "replace",
      );
    }
    return replaceAssistantText(
      withAgentPhase,
      agentFinalText.itemId,
      agentFinalText.text,
      "complete",
      agentFinalText.turnId,
    );
  }

  if (isCodexTurnFailedMessage(message)) {
    return appendAgentTurnError({
      ...completeStreamingAssistantMessages(
        finalizeReasoningBlocks(withAgentPhase, "failed", codexTurnErrorFromMessage(message)),
        "failed",
      ),
      status: "failed",
      message: codexTurnErrorFromMessage(message),
      threadActivity: {
        type: "idle",
        activeFlags: [],
      },
      activeTurnId: "",
      activeTurnRequestId: 0,
      interruptRequestId: 0,
      turnEndedAt: Date.now(),
      turnError: codexTurnErrorFromMessage(message),
    }, codexTurnErrorFromMessage(message));
  }

  if (isCodexTurnCompletedMessage(message)) {
    const interrupted = isCodexTurnInterruptedMessage(message);
    return {
      ...completeStreamingAssistantMessages(
        finalizeReasoningBlocks(withAgentPhase, interrupted ? "stopped" : "complete"),
        "complete",
      ),
      status: "threadReady",
      message: interrupted ? "Codex turn stopped" : "Codex thread ready",
      threadActivity: {
        type: "idle",
        activeFlags: [],
      },
      activeTurnId: "",
      activeTurnRequestId: 0,
      interruptRequestId: 0,
      completedTurnCount: nextProtocol.completedTurnCount + 1,
      turnEndedAt: Date.now(),
      turnError: "",
    };
  }

  const threadId = codexThreadIdFromMessage(message);
  if (threadId && isThreadEditResponse(withAgentPhase, message)) {
    return readyAgentPendingEdit(withAgentPhase, threadId);
  }

  if (threadId && isThreadReadyMessage(nextProtocol, message)) {
    const effectiveThreadSettings = codexThreadRuntimeSettingsFromMessage(message)
      ?? nextProtocol.effectiveThreadSettings;
    const resumedPending = readyPendingResumeTurn(nextProtocol, message, threadId);

    return {
      ...withAgentPhase,
      status: "threadReady",
      message: "Codex thread ready",
      threadId,
      effectiveThreadSettings,
      threadResumeRequestId: isThreadResumeResponse(nextProtocol, message)
        ? 0
        : nextProtocol.threadResumeRequestId,
      pendingResumeTurn: resumedPending ?? nextProtocol.pendingResumeTurn,
    };
  }

  const threadActivity = codexThreadActivityFromMessage(message);
  if (threadActivity) {
    return applyThreadActivity(withAgentPhase, threadActivity);
  }

  const turnId = codexTurnIdFromMessage(message);
  if (turnId && nextProtocol.activeTurnRequestId > 0) {
    const turnTagged = attachActiveTurnId(withAgentPhase, turnId);
    return {
      ...turnTagged,
      status: nextProtocol.status === "turnStopping" ? "turnStopping" : "turnRunning",
      message: nextProtocol.status === "turnStopping" ? "Stopping Codex" : "Codex is responding",
      activeTurnId: turnId,
    };
  }

  if (
    message.kind === "response"
    && nextProtocol.status === "initializing"
    && nextProtocol.initializeRequestId > 0
    && String(message.id) === String(nextProtocol.initializeRequestId)
  ) {
    return {
      ...nextProtocol,
      status: "initialized",
      message: "Codex app-server initialized",
    };
  }

  return nextProtocol;
}

function trimProtocolMessages(messages: AgentProtocolMessage[]): AgentProtocolMessage[] {
  if (messages.length <= MAX_AGENT_PROTOCOL_MESSAGES) {
    return messages;
  }

  return messages.slice(messages.length - MAX_AGENT_PROTOCOL_MESSAGES);
}

function applyThreadActivity(
  protocol: AgentProtocolState,
  threadActivity: AgentThreadActivity,
): AgentProtocolState {
  const nextProtocol = {
    ...protocol,
    threadActivity,
  };
  if (protocol.status === "failed") {
    return nextProtocol;
  }

  if (threadActivity.type === "active") {
    return {
      ...nextProtocol,
      status: protocol.status === "turnStopping" ? "turnStopping" : "turnRunning",
      message: protocol.status === "turnStopping"
        ? "Stopping Codex"
        : protocol.activeTurnRequestId > 0
        ? "Codex is responding"
        : "Codex is active",
    };
  }

  if (threadActivity.type === "idle" && protocol.activeTurnRequestId === 0 && protocol.threadId) {
    return {
      ...nextProtocol,
      status: "threadReady",
      message: "Codex thread ready",
    };
  }

  return nextProtocol;
}

function appendChatMessage(
  protocol: AgentProtocolState,
  role: AgentChatRole,
  text: string,
  status: AgentChatMessageStatus,
  turnId = "",
): AgentProtocolState {
  const serial = protocol.nextChatMessageSerial;
  const message: AgentChatMessage = {
    messageId: `chat-${serial}`,
    role,
    text,
    status,
    ...(turnId ? { turnId } : {}),
  };

  return {
    ...protocol,
    nextChatMessageSerial: serial + 1,
    chatMessages: trimChatMessages([...protocol.chatMessages, message]),
  };
}

function appendToolMessage(
  protocol: AgentProtocolState,
  event: CodexToolEvent,
): AgentProtocolState {
  const serial = protocol.nextChatMessageSerial;
  const message: AgentChatMessage = {
    messageId: `chat-${serial}`,
    role: "tool",
    text: event.title,
    status: chatStatusFromToolStatus(event.status),
    tool: {
      itemId: event.itemId,
      turnId: event.turnId,
      kind: event.kind,
      title: event.title,
      subtitle: event.subtitle,
      body: event.body,
      language: event.language,
      changes: event.changes,
    },
  };

  return {
    ...protocol,
    nextChatMessageSerial: serial + 1,
    chatMessages: trimChatMessages([...protocol.chatMessages, message]),
  };
}

function applyToolEvent(
  protocol: AgentProtocolState,
  event: CodexToolEvent,
): AgentProtocolState {
  const existingMessage = protocol.chatMessages.find(
    (message) => message.tool?.itemId === event.itemId,
  );
  if (!existingMessage) {
    return appendToolMessage(protocol, event);
  }

  return updateChatMessage(protocol, existingMessage.messageId, (message) => {
    const previousTool = message.tool;
    const nextBody = event.mode === "append"
      ? `${previousTool?.body ?? ""}${event.body}`
      : event.body || previousTool?.body || "";
    const nextChanges = event.changes.length > 0
      ? event.changes
      : previousTool?.changes ?? [];

    return {
      ...message,
      role: "tool",
      text: event.title,
      status: chatStatusFromToolStatus(event.status),
      tool: {
        itemId: event.itemId,
        turnId: event.turnId || previousTool?.turnId || "",
        kind: event.kind,
        title: event.title || previousTool?.title || "Tool",
        subtitle: event.subtitle || previousTool?.subtitle || "",
        body: nextBody,
        language: event.language || previousTool?.language || "text",
        changes: nextChanges,
      },
    };
  });
}

function applyReasoningEvent(
  protocol: AgentProtocolState,
  event: {
    itemId: string;
    turnId: string;
    text: string;
    status: "running" | "complete";
    mode: "start" | "append" | "replace";
  },
): AgentProtocolState {
  const itemId = event.itemId || "reasoning-current";
  const turnId = event.turnId || protocol.activeTurnId;
  const existing = protocol.reasoningBlocks.find((block) => block.turnId === turnId)
    ?? protocol.reasoningBlocks.find((block) => block.itemId === itemId);
  if (!existing) {
    const parts = event.text ? [{ itemId, text: event.text }] : [];
    return {
      ...protocol,
      reasoningBlocks: [
        ...protocol.reasoningBlocks,
        {
          itemId,
          turnId,
          text: event.text,
          parts,
          status: event.status,
          startedAt: protocol.turnStartedAt ?? Date.now(),
          endedAt: null,
        },
      ],
    };
  }

  const parts = updateReasoningParts(existing, itemId, event.text, event.mode);

  return {
    ...protocol,
    reasoningBlocks: protocol.reasoningBlocks.map((block) => (
      block.itemId !== existing.itemId
        ? block
        : {
          ...block,
          itemId: block.itemId.startsWith("reasoning:") ? itemId : block.itemId,
          turnId: turnId || block.turnId,
          text: reasoningTextFromParts(parts),
          parts,
          status: event.status,
          startedAt: block.startedAt ?? protocol.turnStartedAt ?? Date.now(),
          endedAt: block.endedAt ?? null,
        }
    )),
  };
}

function applyCommentaryText(
  protocol: AgentProtocolState,
  itemId: string,
  turnId: string,
  text: string,
  mode: "append" | "replace",
): AgentProtocolState {
  return applyReasoningEvent(protocol, {
    itemId: itemId || "commentary-current",
    turnId: turnId || protocol.activeTurnId,
    text,
    status: "running",
    mode,
  });
}

function updateReasoningParts(
  block: AgentReasoningBlock,
  itemId: string,
  text: string,
  mode: "start" | "append" | "replace",
): AgentReasoningPart[] {
  const parts = block.parts
    ? [...block.parts]
    : block.text && !block.itemId.startsWith("reasoning:")
      ? [{ itemId: block.itemId, text: block.text }]
      : [];
  const index = parts.findIndex((part) => part.itemId === itemId);
  if (index < 0) {
    if (text) {
      parts.push({ itemId, text });
    }
    return parts;
  }

  const previous = parts[index];
  parts[index] = {
    ...previous,
    text: mode === "append" ? `${previous.text}${text}` : text || previous.text,
  };
  return parts;
}

function reasoningTextFromParts(parts: AgentReasoningPart[]): string {
  return parts.map((part) => part.text.trim()).filter(Boolean).join("\n\n");
}

function rememberAgentMessagePhase(
  protocol: AgentProtocolState,
  itemId: string,
  phase: CodexAgentMessagePhase,
): AgentProtocolState {
  if (!itemId || phase === "unknown" || protocol.agentMessagePhasesByItemId[itemId] === phase) {
    return protocol;
  }

  return {
    ...protocol,
    agentMessagePhasesByItemId: {
      ...protocol.agentMessagePhasesByItemId,
      [itemId]: phase,
    },
  };
}

function resolvedAgentMessagePhase(
  protocol: AgentProtocolState,
  itemId: string,
  phase: CodexAgentMessagePhase,
): CodexAgentMessagePhase {
  return phase === "unknown"
    ? protocol.agentMessagePhasesByItemId[itemId] ?? "unknown"
    : phase;
}

function removeAssistantMessageForItem(
  protocol: AgentProtocolState,
  itemId: string,
): AgentProtocolState {
  const messageId = itemId ? protocol.assistantMessagesByItemId[itemId] : "";
  if (!messageId) {
    return protocol;
  }

  const assistantMessagesByItemId = { ...protocol.assistantMessagesByItemId };
  delete assistantMessagesByItemId[itemId];
  return {
    ...protocol,
    chatMessages: protocol.chatMessages.filter((message) => message.messageId !== messageId),
    assistantMessagesByItemId,
  };
}

function finalizeReasoningBlocks(
  protocol: AgentProtocolState,
  status: AgentReasoningBlock["status"],
  error = "",
): AgentProtocolState {
  return {
    ...protocol,
    reasoningBlocks: protocol.reasoningBlocks.map((block) => (
      block.turnId === protocol.activeTurnId
        ? {
          ...block,
          status,
          endedAt: Date.now(),
          error: error || block.error || (status === "failed" ? "Codex turn failed" : ""),
        }
        : block
    )),
  };
}

function appendAgentTurnError(
  protocol: AgentProtocolState,
  text: string,
): AgentProtocolState {
  return appendChatMessage(protocol, "system", text, "failed");
}

function chatStatusFromToolStatus(status: CodexToolEvent["status"]): AgentChatMessageStatus {
  switch (status) {
    case "running":
      return "streaming";
    case "failed":
      return "failed";
    case "complete":
      return "complete";
  }
}

function promoteHistoryThreadToLiveProtocol(
  protocol: AgentProtocolState,
  threadId: string,
  text: string,
): AgentProtocolState {
  const selected = protocol.remoteHistory.selected;
  const historyMessages = selected.threadId === threadId
    ? historyChatMessagesFromRemoteMessages(selected.messages)
    : [];
  const historyReasoningBlocks = selected.threadId === threadId
    ? historyReasoningBlocksFromRemoteMessages(selected.messages)
    : [];
  const userMessage: AgentChatMessage = {
    messageId: `chat-${protocol.nextChatMessageSerial}`,
    role: "user",
    text,
    status: "complete",
  };

  return {
    ...protocol,
    threadId,
    activeTurnId: "",
    activeTurnRequestId: 0,
    tokenUsage: null,
    nextChatMessageSerial: protocol.nextChatMessageSerial + 1,
    chatMessages: trimChatMessages([...historyMessages, userMessage]),
    reasoningBlocks: historyReasoningBlocks,
    assistantMessagesByItemId: {},
    remoteHistory: {
      ...protocol.remoteHistory,
      selected: createAgentRemoteHistorySelectionState(),
    },
  };
}

function readyAgentPendingEdit(
  protocol: AgentProtocolState,
  targetThreadId: string,
): AgentProtocolState {
  const pending = protocol.pendingEdit;
  if (!pending) {
    return protocol;
  }

  const targetIndex = protocol.chatMessages.findIndex(
    (message) => message.messageId === pending.targetMessageId,
  );
  const prefix = targetIndex >= 0
    ? protocol.chatMessages.slice(0, targetIndex)
    : protocol.chatMessages;
  const userMessage: AgentChatMessage = {
    messageId: `chat-${protocol.nextChatMessageSerial}`,
    role: "user",
    text: pending.text,
    status: "complete",
  };

  return {
    ...protocol,
    status: "threadReady",
    message: "Codex thread ready",
    threadId: targetThreadId,
    activeTurnId: "",
    activeTurnRequestId: 0,
    interruptRequestId: 0,
    threadResumeRequestId: 0,
    reasoningBlocks: [],
    agentMessagePhasesByItemId: {},
    nextChatMessageSerial: protocol.nextChatMessageSerial + 1,
    chatMessages: trimChatMessages([...prefix, userMessage]),
    assistantMessagesByItemId: {},
    pendingEdit: {
      ...pending,
      status: "readyToSend",
      targetThreadId,
    },
    remoteHistory: {
      ...protocol.remoteHistory,
      selected: createAgentRemoteHistorySelectionState(),
    },
  };
}

function prepareProtocolForEdit(
  protocol: AgentProtocolState,
  sourceThreadId: string,
  targetMessageId: string,
  targetTurnId: string,
): { protocol: AgentProtocolState; targetMessageId: string } {
  const liveTarget = protocol.chatMessages.find(
    (message) => message.messageId === targetMessageId,
  );
  if (liveTarget) {
    return { protocol, targetMessageId };
  }

  const selected = protocol.remoteHistory.selected;
  if (selected.status !== "ready" || selected.threadId !== sourceThreadId) {
    return { protocol, targetMessageId };
  }

  const historyIndex = selected.messages.findIndex(
    (message) => (
      message.messageId === targetMessageId
      && message.role === "user"
      && message.turnId === targetTurnId
    ),
  );
  if (historyIndex < 0) {
    return { protocol, targetMessageId };
  }

  const chatMessages = historyChatMessagesFromRemoteMessages(selected.messages);
  const promotedTargetMessageId = `history:${historyIndex + 1}:${selected.messages[historyIndex].messageId}`;
  return {
    protocol: {
      ...protocol,
      chatMessages,
      reasoningBlocks: historyReasoningBlocksFromRemoteMessages(selected.messages),
      assistantMessagesByItemId: {},
      agentMessagePhasesByItemId: {},
    },
    targetMessageId: chatMessages.find((message) => message.messageId === promotedTargetMessageId)
      ?.messageId ?? targetMessageId,
  };
}

function attachActiveTurnId(
  protocol: AgentProtocolState,
  turnId: string,
): AgentProtocolState {
  let targetIndex = -1;
  for (let index = protocol.chatMessages.length - 1; index >= 0; index -= 1) {
    const message = protocol.chatMessages[index];
    if (message.role === "user" && !message.turnId) {
      targetIndex = index;
      break;
    }
  }

  if (targetIndex < 0) {
    return protocol;
  }

  const chatMessages = protocol.chatMessages.map((message, index) => (
    index === targetIndex ? { ...message, turnId } : message
  ));
  const hasReasoning = protocol.reasoningBlocks.some((block) => block.turnId === turnId);

  return {
    ...protocol,
    chatMessages,
    reasoningBlocks: hasReasoning
      ? protocol.reasoningBlocks
      : [{
        itemId: `reasoning:${turnId}`,
        turnId,
        text: "",
        status: "running",
        startedAt: protocol.turnStartedAt ?? Date.now(),
        endedAt: null,
      }],
  };
}

function historyChatMessagesFromRemoteMessages(
  messages: CodexThreadHistoryMessage[],
): AgentChatMessage[] {
  return messages.flatMap((message, index) => message.phase === "commentary" ? [] : [{
    messageId: `history:${index + 1}:${message.messageId}`,
    role: message.role,
    text: message.text,
    status: "complete",
    ...(message.turnId ? { turnId: message.turnId } : {}),
    tool: message.tool
      ? {
        itemId: message.tool.itemId,
        turnId: message.tool.turnId,
        kind: message.tool.kind,
        title: message.tool.title,
        subtitle: message.tool.subtitle,
        body: message.tool.body,
        language: message.tool.language,
        changes: message.tool.changes,
      }
      : undefined,
  }]);
}

function historyReasoningBlocksFromRemoteMessages(
  messages: CodexThreadHistoryMessage[],
): AgentReasoningBlock[] {
  const blocksByTurnId = new Map<string, AgentReasoningBlock>();
  for (const message of messages) {
    if (message.phase !== "commentary" || !message.turnId) {
      continue;
    }

    const existing = blocksByTurnId.get(message.turnId);
    const parts = [
      ...(existing?.parts ?? []),
      { itemId: message.itemId || message.messageId, text: message.text },
    ];
    blocksByTurnId.set(message.turnId, {
      itemId: existing?.itemId ?? `history-reasoning:${message.turnId}`,
      turnId: message.turnId,
      text: reasoningTextFromParts(parts),
      parts,
      status: "complete",
      startedAt: null,
      endedAt: null,
    });
  }

  return [...blocksByTurnId.values()];
}

function appendAssistantText(
  protocol: AgentProtocolState,
  itemId: string,
  text: string,
  status: AgentChatMessageStatus,
  turnId = "",
): AgentProtocolState {
  const messageId = itemId ? protocol.assistantMessagesByItemId[itemId] : "";
  if (!messageId) {
    const nextProtocol = appendChatMessage(
      protocol,
      "assistant",
      text,
      status,
      turnId || protocol.activeTurnId,
    );
    const createdMessage = nextProtocol.chatMessages[nextProtocol.chatMessages.length - 1];
    return itemId && createdMessage
      ? {
        ...nextProtocol,
        assistantMessagesByItemId: {
          ...nextProtocol.assistantMessagesByItemId,
          [itemId]: createdMessage.messageId,
        },
      }
      : nextProtocol;
  }

  return updateChatMessage(protocol, messageId, (message) => ({
    ...message,
    text: `${message.text}${text}`,
    status,
  }));
}

function replaceAssistantText(
  protocol: AgentProtocolState,
  itemId: string,
  text: string,
  status: AgentChatMessageStatus,
  turnId = "",
): AgentProtocolState {
  const messageId = itemId ? protocol.assistantMessagesByItemId[itemId] : "";
  if (!messageId) {
    return appendAssistantText(protocol, itemId, text, status, turnId);
  }

  return updateChatMessage(protocol, messageId, (message) => ({
    ...message,
    text,
    status,
  }));
}

function updateChatMessage(
  protocol: AgentProtocolState,
  messageId: string,
  updater: (message: AgentChatMessage) => AgentChatMessage,
): AgentProtocolState {
  return {
    ...protocol,
    chatMessages: protocol.chatMessages.map((message) => (
      message.messageId === messageId ? updater(message) : message
    )),
  };
}

function completeStreamingAssistantMessages(
  protocol: AgentProtocolState,
  status: AgentChatMessageStatus,
): AgentProtocolState {
  return {
    ...protocol,
    chatMessages: protocol.chatMessages.map((message) => (
      message.role === "assistant" && message.status === "streaming"
        ? { ...message, status }
        : message
    )),
  };
}

function trimChatMessages(messages: AgentChatMessage[]): AgentChatMessage[] {
  if (messages.length <= MAX_AGENT_CHAT_MESSAGES) {
    return messages;
  }

  return messages.slice(messages.length - MAX_AGENT_CHAT_MESSAGES);
}

function isThreadReadyMessage(
  protocol: AgentProtocolState,
  message: CodexRpcParsedMessage,
): boolean {
  if (message.kind === "notification" && message.method === "thread/started") {
    return true;
  }

  return (
    message.kind === "response"
    && (
      (
        protocol.threadStartRequestId > 0
        && String(message.id) === String(protocol.threadStartRequestId)
      )
      || isThreadResumeResponse(protocol, message)
    )
  );
}

function readyPendingResumeTurn(
  protocol: AgentProtocolState,
  message: CodexRpcParsedMessage,
  threadId: string,
): AgentPendingResumeTurn | null {
  if (!isThreadResumeResponse(protocol, message)) {
    return null;
  }

  const pending = protocol.pendingResumeTurn;
  if (
    !pending
    || pending.threadId !== threadId
    || String(pending.resumeRequestId) !== String(message.id)
  ) {
    return null;
  }

  return {
    ...pending,
    status: "readyToSend",
  };
}

function isThreadResumeResponse(
  protocol: AgentProtocolState,
  message: CodexRpcParsedMessage,
): boolean {
  return (
    message.kind === "response"
    && protocol.threadResumeRequestId > 0
    && String(message.id) === String(protocol.threadResumeRequestId)
  );
}

function isThreadForkResponse(
  protocol: AgentProtocolState,
  message: CodexRpcParsedMessage,
): boolean {
  return (
    message.kind === "response"
    && protocol.pendingEdit?.strategy === "fork"
    && protocol.pendingEdit.status === "forking"
    && protocol.pendingEdit.requestId > 0
    && String(message.id) === String(protocol.pendingEdit.requestId)
  );
}

function isThreadRollbackResponse(
  protocol: AgentProtocolState,
  message: CodexRpcParsedMessage,
): boolean {
  return (
    message.kind === "response"
    && protocol.pendingEdit?.strategy === "rollback"
    && protocol.pendingEdit.status === "rollingBack"
    && protocol.pendingEdit.requestId > 0
    && String(message.id) === String(protocol.pendingEdit.requestId)
  );
}

function isThreadEditResponse(
  protocol: AgentProtocolState,
  message: CodexRpcParsedMessage,
): boolean {
  return isThreadForkResponse(protocol, message) || isThreadRollbackResponse(protocol, message);
}

function isThreadEditErrorResponse(
  protocol: AgentProtocolState,
  message: CodexRpcParsedMessage,
): boolean {
  return (
    message.kind === "response"
    && Boolean(protocol.pendingEdit)
    && (protocol.pendingEdit?.status === "forking" || protocol.pendingEdit?.status === "rollingBack")
    && protocol.pendingEdit.requestId > 0
    && String(message.id) === String(protocol.pendingEdit.requestId)
  );
}

function isRemoteHistoryListResponse(
  protocol: AgentProtocolState,
  message: CodexRpcParsedMessage,
): boolean {
  return (
    message.kind === "response"
    && protocol.remoteHistory.listRequestId > 0
    && String(message.id) === String(protocol.remoteHistory.listRequestId)
  );
}

function isModelListResponse(
  protocol: AgentProtocolState,
  message: CodexRpcParsedMessage,
): boolean {
  return (
    message.kind === "response"
    && protocol.modelList.requestId > 0
    && String(message.id) === String(protocol.modelList.requestId)
  );
}

function isRemoteHistoryReadResponse(
  protocol: AgentProtocolState,
  message: CodexRpcParsedMessage,
): boolean {
  return (
    message.kind === "response"
    && protocol.remoteHistory.selected.readMode === "thread"
    && protocol.remoteHistory.selected.readRequestId > 0
    && String(message.id) === String(protocol.remoteHistory.selected.readRequestId)
  );
}

function isRemoteHistoryTurnsListResponse(
  protocol: AgentProtocolState,
  message: CodexRpcParsedMessage,
): boolean {
  return (
    message.kind === "response"
    && protocol.remoteHistory.selected.readMode === "turns"
    && protocol.remoteHistory.selected.readRequestId > 0
    && String(message.id) === String(protocol.remoteHistory.selected.readRequestId)
  );
}

function agentStatusFromBackendPhase(phase: AgentBackendPhase): AgentSessionStatus {
  switch (phase) {
    case "starting":
      return "starting";
    case "running":
      return "running";
    case "stopped":
      return "stopped";
    case "failed":
      return "failed";
  }
}

function codexDetectionMessage(detection: AgentCodexDetection): string {
  if (!detection.found) {
    return detection.error || "Codex not found";
  }

  if (!detection.appServerSupported) {
    return detection.error || "Codex app-server unavailable";
  }

  return detection.version ? `Ready: ${detection.version}` : "Codex ready";
}

function normalizeAgentCwd(cwd: string) {
  return cwd || ".";
}
