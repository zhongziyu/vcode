import type { ConnectAttemptFinished } from "../api/api";

export type ConnectionPhase = "idle" | "starting" | "connecting" | "stopping" | "finishing";

export type ConnectionWorkflowState = {
  phase: ConnectionPhase;
  generation: number;
  connectAttemptId: string;
  connectingHost: string;
};

export type ConnectStartRequest = {
  hostAlias: string;
  generation: number;
};

export type ConnectRunRequest = {
  hostAlias: string;
  attemptId: string;
  generation: number;
};

export type StopConnectRequest = ConnectRunRequest;

export type DisconnectRequest = {
  connectionId: string;
  hostAlias: string;
};

export type ConnectionTransitionRequest = {
  connect: ConnectStartRequest;
  disconnect: DisconnectRequest | null;
};

export type BeginConnectionTransitionResult =
  | { kind: "missingHost"; state: ConnectionWorkflowState }
  | { kind: "ready"; state: ConnectionWorkflowState; request: ConnectionTransitionRequest };

export type BeginConnectAttemptResult =
  | { kind: "missingHost"; state: ConnectionWorkflowState }
  | { kind: "ready"; state: ConnectionWorkflowState; request: ConnectStartRequest };

export type ApplyConnectAttemptStartedResult =
  | { kind: "started"; state: ConnectionWorkflowState; request: ConnectRunRequest }
  | { kind: "stale"; state: ConnectionWorkflowState };

export type ConnectAttemptFailureResult =
  | { kind: "failed"; state: ConnectionWorkflowState }
  | { kind: "stale"; state: ConnectionWorkflowState };

export type ConnectAttemptFinishedResult =
  | { kind: "connected"; state: ConnectionWorkflowState; connectionId: string; rootPath: string; hostAlias: string }
  | { kind: "canceled"; state: ConnectionWorkflowState; hostAlias: string }
  | { kind: "failed"; state: ConnectionWorkflowState; message: string }
  | { kind: "stale"; state: ConnectionWorkflowState };

export type BeginStopConnectResult =
  | { kind: "notConnecting"; state: ConnectionWorkflowState }
  | { kind: "alreadyStopping"; state: ConnectionWorkflowState }
  | { kind: "ready"; state: ConnectionWorkflowState; request: StopConnectRequest };

export type StopConnectResult =
  | { kind: "stopped"; state: ConnectionWorkflowState; hostAlias: string }
  | { kind: "alreadyFinished"; state: ConnectionWorkflowState; hostAlias: string }
  | { kind: "stale"; state: ConnectionWorkflowState };

export type StopConnectFailureResult =
  | { kind: "failed"; state: ConnectionWorkflowState }
  | { kind: "stale"; state: ConnectionWorkflowState };

export type BeginDisconnectResult =
  | { kind: "notConnected" }
  | { kind: "ready"; request: DisconnectRequest };

export function createConnectionWorkflowState(): ConnectionWorkflowState {
  return {
    phase: "idle",
    generation: 0,
    connectAttemptId: "",
    connectingHost: "",
  };
}

export function beginConnectAttempt(
  state: ConnectionWorkflowState,
  hostAlias: string,
): BeginConnectAttemptResult {
  if (!hostAlias) {
    return { kind: "missingHost", state };
  }

  const generation = state.generation + 1;
  const nextState = {
    ...state,
    phase: "starting" as const,
    generation,
    connectAttemptId: "",
    connectingHost: hostAlias,
  };

  return {
    kind: "ready",
    state: nextState,
    request: {
      hostAlias,
      generation,
    },
  };
}

export function beginConnectionTransition(
  state: ConnectionWorkflowState,
  connectionId: string,
  connectedHostAlias: string,
  targetHostAlias: string,
): BeginConnectionTransitionResult {
  const connect = beginConnectAttempt(state, targetHostAlias);
  if (connect.kind === "missingHost") {
    return connect;
  }

  return {
    kind: "ready",
    state: connect.state,
    request: {
      connect: connect.request,
      disconnect: connectionId
        ? {
            connectionId,
            hostAlias: connectedHostAlias || "host",
          }
        : null,
    },
  };
}

export function applyConnectAttemptStarted(
  state: ConnectionWorkflowState,
  request: ConnectStartRequest,
  attemptId: string,
): ApplyConnectAttemptStartedResult {
  if (!isCurrentConnectStartRequest(state, request)) {
    return { kind: "stale", state };
  }

  const nextState = {
    ...state,
    phase: "connecting" as const,
    connectAttemptId: attemptId,
    connectingHost: request.hostAlias,
  };

  return {
    kind: "started",
    state: nextState,
    request: {
      ...request,
      attemptId,
    },
  };
}

export function resolveConnectAttemptFailure(
  state: ConnectionWorkflowState,
  request: ConnectStartRequest | ConnectRunRequest,
): ConnectAttemptFailureResult {
  if (!isCurrentConnectRequest(state, request)) {
    return { kind: "stale", state };
  }

  return {
    kind: "failed",
    state: resetConnectionWorkflowAfterAttempt(state),
  };
}

export function resolveConnectAttemptFinished(
  state: ConnectionWorkflowState,
  request: ConnectRunRequest,
  payload: ConnectAttemptFinished,
): ConnectAttemptFinishedResult {
  if (!isCurrentConnectRunRequest(state, request) || payload.attemptId !== request.attemptId) {
    return { kind: "stale", state };
  }

  const nextState = resetConnectionWorkflowAfterAttempt(state);

  if (payload.status === "connected" && payload.connectionId && payload.rootPath) {
    return {
      kind: "connected",
      state: nextState,
      connectionId: payload.connectionId,
      rootPath: payload.rootPath,
      hostAlias: payload.hostAlias || request.hostAlias,
    };
  }

  if (payload.status === "canceled") {
    return {
      kind: "canceled",
      state: nextState,
      hostAlias: payload.hostAlias || request.hostAlias,
    };
  }

  return {
    kind: "failed",
    state: nextState,
    message: payload.error ? `Connection failed: ${payload.error}` : "Connection failed",
  };
}

export function beginStopConnect(
  state: ConnectionWorkflowState,
): BeginStopConnectResult {
  if (!state.connectAttemptId) {
    return { kind: "notConnecting", state };
  }

  if (state.phase === "stopping" || state.phase === "finishing") {
    return { kind: "alreadyStopping", state };
  }

  const request = {
    hostAlias: state.connectingHost,
    attemptId: state.connectAttemptId,
    generation: state.generation,
  };

  return {
    kind: "ready",
    state: {
      ...state,
      phase: "stopping",
    },
    request,
  };
}

export function resolveStopConnect(
  state: ConnectionWorkflowState,
  request: StopConnectRequest,
  canceled: boolean,
): StopConnectResult {
  if (!isCurrentConnectRunRequest(state, request)) {
    return { kind: "stale", state };
  }

  if (canceled) {
    return {
      kind: "stopped",
      state: resetConnectionWorkflowAfterAttempt(state),
      hostAlias: request.hostAlias,
    };
  }

  return {
    kind: "alreadyFinished",
    state: {
      ...state,
      phase: "finishing",
    },
    hostAlias: request.hostAlias,
  };
}

export function resolveStopConnectFailure(
  state: ConnectionWorkflowState,
  request: StopConnectRequest,
): StopConnectFailureResult {
  if (!isCurrentConnectRunRequest(state, request)) {
    return { kind: "stale", state };
  }

  return {
    kind: "failed",
    state: {
      ...state,
      phase: "connecting",
    },
  };
}

export function beginDisconnect(
  connectionId: string,
  selectedHost: string,
): BeginDisconnectResult {
  if (!connectionId) {
    return { kind: "notConnected" };
  }

  return {
    kind: "ready",
    request: {
      connectionId,
      hostAlias: selectedHost || "host",
    },
  };
}

export function canStopConnecting(state: ConnectionWorkflowState) {
  return state.phase === "connecting" && Boolean(state.connectAttemptId);
}

export function isConnectionAttemptInProgress(state: ConnectionWorkflowState) {
  return state.phase !== "idle";
}

function resetConnectionWorkflowAfterAttempt(
  state: ConnectionWorkflowState,
): ConnectionWorkflowState {
  return {
    ...state,
    phase: "idle",
    connectAttemptId: "",
    connectingHost: "",
  };
}

function isCurrentConnectStartRequest(
  state: ConnectionWorkflowState,
  request: ConnectStartRequest,
) {
  return (
    state.phase === "starting"
    && state.generation === request.generation
    && state.connectingHost === request.hostAlias
  );
}

function isCurrentConnectRunRequest(
  state: ConnectionWorkflowState,
  request: ConnectRunRequest,
) {
  return (
    (state.phase === "connecting" || state.phase === "stopping" || state.phase === "finishing")
    && state.generation === request.generation
    && state.connectAttemptId === request.attemptId
    && state.connectingHost === request.hostAlias
  );
}

function isCurrentConnectRequest(
  state: ConnectionWorkflowState,
  request: ConnectStartRequest | ConnectRunRequest,
) {
  return "attemptId" in request
    ? isCurrentConnectRunRequest(state, request)
    : isCurrentConnectStartRequest(state, request);
}
