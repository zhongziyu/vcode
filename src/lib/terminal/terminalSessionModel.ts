import {
  applyTerminalPanelSnapshot,
  closeTerminalPanel,
  createTerminalPanelState,
  markTerminalPanelFailed,
  markTerminalPanelRunning,
  markTerminalPanelStarting,
  markTerminalPanelStopped,
  openTerminalPanel,
  syncTerminalPanelConnection,
  type TerminalBackendSnapshot,
  type TerminalConnectionSnapshot,
  type TerminalPanelOutput,
  type TerminalPanelState,
} from "./terminalPanelModel";
import {
  applyTerminalOutputChunks,
  createTerminalOutputState,
  type TerminalOutputChunk,
  type TerminalOutputState,
} from "./terminalOutputModel";

export type TerminalSessionState = {
  panel: TerminalPanelState;
  output: TerminalPanelOutput | null;
  outputState: TerminalOutputState;
  startRequest: number;
};

export type TerminalSessionStartRequest = {
  requestId: number;
  connectionId: string;
};

export type TerminalSessionStarted = {
  terminalId: string;
  snapshot: TerminalBackendSnapshot;
};

export type TerminalSessionDrain = {
  terminalId: string;
  outputs: TerminalOutputChunk[];
  snapshot: TerminalBackendSnapshot;
};

export type TerminalSessionExit = {
  terminalId: string;
};

export type TerminalSessionSyncResult = {
  state: TerminalSessionState;
  resetRuntime: boolean;
};

export type TerminalSessionOpenResult = {
  state: TerminalSessionState;
  resetRuntime: boolean;
  statusMessage: string;
};

export type TerminalSessionCloseResult = {
  state: TerminalSessionState;
  terminalId: string;
  statusMessage: string;
};

export type BeginTerminalSessionStartResult =
  | {
      kind: "blocked";
      state: TerminalSessionState;
    }
  | {
      kind: "started";
      state: TerminalSessionState;
      request: TerminalSessionStartRequest;
      statusMessage: string;
    };

export type TimeoutTerminalSessionStartResult =
  | {
      kind: "stale";
      state: TerminalSessionState;
    }
  | {
      kind: "timedOut";
      state: TerminalSessionState;
      statusMessage: string;
    };

export type CompleteTerminalSessionStartResult =
  | {
      kind: "stale";
      state: TerminalSessionState;
      staleTerminalId: string;
    }
  | {
      kind: "applied";
      state: TerminalSessionState;
      resetInput: boolean;
      scheduleRecoveryTerminalId: string;
      statusMessage: string;
    };

export type FailTerminalSessionStartResult =
  | {
      kind: "stale";
      state: TerminalSessionState;
    }
  | {
      kind: "failed";
      state: TerminalSessionState;
      statusMessage: string;
    };

export type TerminalSessionOutputResult = {
  state: TerminalSessionState;
  scheduleRecoveryTerminalId: string;
};

export type TerminalSessionStopResult = {
  state: TerminalSessionState;
  applied: boolean;
};

export type TerminalSessionFailureResult = {
  state: TerminalSessionState;
  applied: boolean;
};

export type TerminalSessionDrainResult = {
  state: TerminalSessionState;
  statusMessage: string;
};

export function createTerminalSessionState(): TerminalSessionState {
  return {
    panel: createTerminalPanelState(),
    output: null,
    outputState: createTerminalOutputState(),
    startRequest: 0,
  };
}

export function syncTerminalSessionConnection(
  state: TerminalSessionState,
  connection: TerminalConnectionSnapshot,
): TerminalSessionSyncResult {
  const nextPanel = syncTerminalPanelConnection(state.panel, connection);
  if (nextPanel.generation === state.panel.generation) {
    return {
      state: {
        ...state,
        panel: nextPanel,
      },
      resetRuntime: false,
    };
  }

  return {
    state: resetTerminalSessionRuntime(state, nextPanel),
    resetRuntime: true,
  };
}

export function openTerminalSessionPanel(
  state: TerminalSessionState,
  connection: TerminalConnectionSnapshot,
): TerminalSessionOpenResult {
  const nextPanel = openTerminalPanel(state.panel, connection);
  const resetRuntime = nextPanel.generation !== state.panel.generation;
  const nextState = resetRuntime
    ? resetTerminalSessionRuntime(state, nextPanel)
    : {
        ...state,
        panel: nextPanel,
      };

  return {
    state: nextState,
    resetRuntime,
    statusMessage: nextPanel.message,
  };
}

export function closeTerminalSessionPanel(
  state: TerminalSessionState,
): TerminalSessionCloseResult {
  return {
    state: {
      ...resetTerminalSessionOutput(state),
      panel: closeTerminalPanel(state.panel),
      startRequest: state.startRequest + 1,
    },
    terminalId: state.panel.terminalId,
    statusMessage: "Terminal closed",
  };
}

export function beginTerminalSessionStart(
  state: TerminalSessionState,
): BeginTerminalSessionStartResult {
  if (
    !state.panel.open ||
    !state.panel.connectionId ||
    state.panel.status === "starting" ||
    state.panel.status === "running"
  ) {
    return {
      kind: "blocked",
      state,
    };
  }

  const requestId = state.startRequest + 1;
  const nextPanel = markTerminalPanelStarting(state.panel);
  return {
    kind: "started",
    state: {
      ...state,
      panel: nextPanel,
      startRequest: requestId,
    },
    request: {
      requestId,
      connectionId: state.panel.connectionId,
    },
    statusMessage: nextPanel.message,
  };
}

export function timeoutTerminalSessionStart(
  state: TerminalSessionState,
  request: TerminalSessionStartRequest,
  message: string,
): TimeoutTerminalSessionStartResult {
  if (
    request.requestId !== state.startRequest ||
    state.panel.status !== "starting" ||
    state.panel.connectionId !== request.connectionId
  ) {
    return {
      kind: "stale",
      state,
    };
  }

  return {
    kind: "timedOut",
    state: {
      ...state,
      panel: markTerminalPanelFailed(state.panel, message),
      startRequest: state.startRequest + 1,
    },
    statusMessage: message,
  };
}

export function completeTerminalSessionStart(
  state: TerminalSessionState,
  request: TerminalSessionStartRequest,
  started: TerminalSessionStarted,
  startTimedOut: boolean,
): CompleteTerminalSessionStartResult {
  if (
    startTimedOut ||
    request.requestId !== state.startRequest ||
    !state.panel.open ||
    state.panel.connectionId !== request.connectionId
  ) {
    return {
      kind: "stale",
      state,
      staleTerminalId: started.terminalId,
    };
  }

  const shouldResetOutputSerial = state.panel.terminalId !== started.terminalId;
  const nextPanel = applyTerminalPanelSnapshot(state.panel, started.snapshot);
  const nextState = shouldResetOutputSerial
    ? {
        ...resetTerminalSessionOutput(state),
        panel: nextPanel,
      }
    : {
        ...state,
        panel: nextPanel,
      };

  return {
    kind: "applied",
    state: nextState,
    resetInput: shouldResetOutputSerial,
    scheduleRecoveryTerminalId: started.terminalId,
    statusMessage: nextPanel.message,
  };
}

export function failTerminalSessionStart(
  state: TerminalSessionState,
  requestId: number,
  message: string,
): FailTerminalSessionStartResult {
  if (requestId !== state.startRequest) {
    return {
      kind: "stale",
      state,
    };
  }

  return {
    kind: "failed",
    state: {
      ...state,
      panel: markTerminalPanelFailed(state.panel, message),
    },
    statusMessage: message,
  };
}

export function isTerminalSessionRequestCurrent(
  state: TerminalSessionState,
  requestId: number,
): boolean {
  return requestId === state.startRequest;
}

export function receiveTerminalSessionOutput(
  state: TerminalSessionState,
  payload: TerminalOutputChunk,
): TerminalSessionOutputResult {
  let nextState = bindStartingTerminalSessionEvent(state, payload.terminalId);
  let scheduleRecoveryTerminalId =
    nextState === state ? "" : payload.terminalId;

  if (payload.terminalId !== nextState.panel.terminalId) {
    return {
      state: nextState,
      scheduleRecoveryTerminalId,
    };
  }

  const outputResult = applyTerminalOutputChunks(nextState.outputState, [payload]);
  nextState = {
    ...nextState,
    outputState: outputResult.state,
    output: outputResult.output ?? nextState.output,
  };

  if (outputResult.gap && nextState.panel.terminalId) {
    scheduleRecoveryTerminalId = nextState.panel.terminalId;
  }

  return {
    state: nextState,
    scheduleRecoveryTerminalId,
  };
}

export function receiveTerminalSessionExit(
  state: TerminalSessionState,
  payload: TerminalSessionExit,
): TerminalSessionOutputResult {
  let nextState = bindStartingTerminalSessionEvent(state, payload.terminalId);
  let scheduleRecoveryTerminalId =
    nextState === state ? "" : payload.terminalId;

  if (payload.terminalId !== nextState.panel.terminalId) {
    return {
      state: nextState,
      scheduleRecoveryTerminalId,
    };
  }

  return {
    state: nextState,
    scheduleRecoveryTerminalId: payload.terminalId,
  };
}

export function canDrainTerminalSession(
  state: TerminalSessionState,
  terminalId: string,
): boolean {
  return (
    state.panel.terminalId === terminalId &&
    state.panel.open &&
    (state.panel.status === "running" || state.panel.status === "starting")
  );
}

export function terminalSessionDrainSerial(state: TerminalSessionState): number {
  return state.outputState.backendSerial;
}

export function applyTerminalSessionDrain(
  state: TerminalSessionState,
  terminalId: string,
  drain: TerminalSessionDrain,
): TerminalSessionDrainResult {
  if (state.panel.terminalId !== terminalId || drain.terminalId !== terminalId) {
    return {
      state,
      statusMessage: "",
    };
  }

  const outputResult = applyTerminalOutputChunks(state.outputState, drain.outputs);
  let nextState: TerminalSessionState = {
    ...state,
    outputState: outputResult.state,
    output: outputResult.output ?? state.output,
  };
  let statusMessage = "";

  if (
    nextState.panel.terminalId === terminalId &&
    drain.snapshot.phase === "stopped"
  ) {
    const nextPanel = markTerminalPanelStopped(nextState.panel, drain.snapshot.message);
    nextState = {
      ...nextState,
      panel: nextPanel,
    };
    statusMessage = drain.snapshot.message;
  }

  return {
    state: nextState,
    statusMessage,
  };
}

export function completeTerminalSessionStop(
  state: TerminalSessionState,
  terminalId: string,
  message: string,
): TerminalSessionStopResult {
  if (state.panel.terminalId !== terminalId) {
    return {
      state,
      applied: false,
    };
  }

  return {
    state: {
      ...state,
      panel: markTerminalPanelStopped(state.panel, message),
    },
    applied: true,
  };
}

export function failCurrentTerminalSession(
  state: TerminalSessionState,
  terminalId: string,
  message: string,
): TerminalSessionFailureResult {
  if (state.panel.terminalId !== terminalId) {
    return {
      state,
      applied: false,
    };
  }

  return failTerminalSession(state, message);
}

export function failTerminalSession(
  state: TerminalSessionState,
  message: string,
): TerminalSessionFailureResult {
  return {
    state: {
      ...state,
      panel: markTerminalPanelFailed(state.panel, message),
    },
    applied: true,
  };
}

function bindStartingTerminalSessionEvent(
  state: TerminalSessionState,
  terminalId: string,
): TerminalSessionState {
  if (!shouldBindStartingTerminalEvent(state.panel, terminalId)) {
    return state;
  }

  return {
    ...state,
    panel: markTerminalPanelRunning(state.panel, terminalId),
  };
}

function shouldBindStartingTerminalEvent(
  panel: TerminalPanelState,
  terminalId: string,
): boolean {
  return (
    Boolean(terminalId) &&
    panel.open &&
    panel.status === "starting" &&
    !panel.terminalId
  );
}

function resetTerminalSessionRuntime(
  state: TerminalSessionState,
  panel: TerminalPanelState,
): TerminalSessionState {
  return {
    ...resetTerminalSessionOutput(state),
    panel,
    startRequest: state.startRequest + 1,
  };
}

function resetTerminalSessionOutput(
  state: TerminalSessionState,
): TerminalSessionState {
  return {
    ...state,
    output: null,
    outputState: createTerminalOutputState(),
  };
}
