export type TerminalPanelStatus = "notConnected" | "ready" | "starting" | "running" | "stopped" | "failed";

export type TerminalPanelState = {
  open: boolean;
  connectionId: string;
  hostAlias: string;
  terminalId: string;
  status: TerminalPanelStatus;
  message: string;
  focusRequest: number;
  generation: number;
};

export type TerminalConnectionSnapshot = {
  connectionId: string;
  hostAlias: string;
};

export type TerminalShortcutEvent = {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
};

export function createTerminalPanelState(): TerminalPanelState {
  return {
    open: false,
    connectionId: "",
    hostAlias: "",
    terminalId: "",
    status: "notConnected",
    message: "Not connected",
    focusRequest: 0,
    generation: 0,
  };
}

export function toggleTerminalPanel(
  state: TerminalPanelState,
  connection: TerminalConnectionSnapshot,
): TerminalPanelState {
  return state.open
    ? closeTerminalPanel(state)
    : openTerminalPanel(state, connection);
}

export function openTerminalPanel(
  state: TerminalPanelState,
  connection: TerminalConnectionSnapshot,
): TerminalPanelState {
  const synced = syncTerminalPanelConnection(state, connection);

  return {
    ...synced,
    open: true,
    focusRequest: synced.focusRequest + 1,
  };
}

export function closeTerminalPanel(state: TerminalPanelState): TerminalPanelState {
  if (!state.open) {
    return state;
  }

  return {
    ...state,
    open: false,
  };
}

export function syncTerminalPanelConnection(
  state: TerminalPanelState,
  connection: TerminalConnectionSnapshot,
): TerminalPanelState {
  if (state.connectionId === connection.connectionId && state.hostAlias === connection.hostAlias) {
    return state;
  }

  if (!connection.connectionId) {
    return {
      ...state,
      connectionId: "",
      hostAlias: "",
      terminalId: "",
      status: "notConnected",
      message: "Not connected",
      generation: state.generation + 1,
    };
  }

  return {
    ...state,
    connectionId: connection.connectionId,
    hostAlias: connection.hostAlias,
    terminalId: "",
    status: "ready",
    message: `Ready: ${connection.hostAlias}`,
    generation: state.generation + 1,
  };
}

export function markTerminalPanelStarting(
  state: TerminalPanelState,
): TerminalPanelState {
  if (!state.connectionId) {
    return {
      ...state,
      status: "notConnected",
      message: "Not connected",
    };
  }

  return {
    ...state,
    status: "starting",
    message: `Starting: ${state.hostAlias}`,
  };
}

export function markTerminalPanelRunning(
  state: TerminalPanelState,
  terminalId: string,
): TerminalPanelState {
  if (!state.connectionId) {
    return state;
  }

  return {
    ...state,
    terminalId,
    status: "running",
    message: `Connected: ${state.hostAlias}`,
  };
}

export function markTerminalPanelStopped(
  state: TerminalPanelState,
  message = "Terminal stopped",
): TerminalPanelState {
  return {
    ...state,
    terminalId: "",
    status: state.connectionId ? "stopped" : "notConnected",
    message: state.connectionId ? message : "Not connected",
  };
}

export function markTerminalPanelFailed(
  state: TerminalPanelState,
  message: string,
): TerminalPanelState {
  return {
    ...state,
    terminalId: "",
    status: "failed",
    message,
  };
}

export function terminalPanelTitle(state: TerminalPanelState) {
  return state.hostAlias ? `Terminal - ${state.hostAlias}` : "Terminal";
}

export function terminalPanelBodyLine(state: TerminalPanelState) {
  switch (state.status) {
    case "notConnected":
      return "Not connected";
    case "ready":
      return `remote:${state.hostAlias}$`;
    case "starting":
      return "Starting...";
    case "running":
      return "";
    case "stopped":
    case "failed":
      return state.message;
  }
}

export function isTerminalToggleShortcut(event: TerminalShortcutEvent) {
  if (event.altKey || (!event.ctrlKey && !event.metaKey)) {
    return false;
  }

  return event.code === "Backquote" || event.key === "`";
}
