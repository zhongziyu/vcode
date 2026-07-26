export type AgentProvider = "codex";

export type AgentCodexDetection = {
  found: boolean;
  path: string | null;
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

export type AgentSessionStatus = "ready" | "running" | "stopped" | "failed";

export type AgentDiscoveryState = {
  provider: AgentProvider;
  status: AgentDiscoveryStatus;
  requestId: number;
  connectionId: string;
  hostAlias: string;
  found: boolean;
  path: string | null;
  version: string | null;
  appServerSupported: boolean;
  message: string;
};

export type AgentWorkspaceSession = {
  sessionId: string;
  ordinal: number;
  provider: AgentProvider;
  label: string;
  connectionId: string;
  hostAlias: string;
  cwd: string;
  status: AgentSessionStatus;
  message: string;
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
    version: null,
    appServerSupported: false,
    message: "Not checked",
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
): AgentWorkspaceCreateResult {
  const ordinal = state.nextOrdinal;
  const sessionId = `agent-${ordinal}`;
  const session: AgentWorkspaceSession = {
    sessionId,
    ordinal,
    provider: "codex",
    label: `Codex ${ordinal}`,
    connectionId: connection.connectionId,
    hostAlias: connection.hostAlias,
    cwd: normalizeAgentCwd(cwd),
    status: "ready",
    message: "Ready",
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
