export type TerminalPanelStatus = "notConnected" | "ready" | "starting" | "running" | "stopped" | "failed";

export type TerminalPanelState = {
  open: boolean;
  connectionId: string;
  hostAlias: string;
  terminalId: string;
  processTitle: string;
  status: TerminalPanelStatus;
  message: string;
  focusRequest: number;
  generation: number;
};

export type TerminalConnectionSnapshot = {
  connectionId: string;
  hostAlias: string;
};

export type TerminalPanelOutput = {
  terminalId: string;
  data: string;
  serial: number;
};

export type TerminalBackendSnapshot = {
  terminalId: string;
  connectionId: string;
  hostAlias: string;
  phase: "starting" | "running" | "stopped" | "failed";
  message: string;
};

export type TerminalShortcutEvent = {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey?: boolean;
};

export function createTerminalPanelState(): TerminalPanelState {
  return {
    open: false,
    connectionId: "",
    hostAlias: "",
    terminalId: "",
    processTitle: "",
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
  const ready =
    synced.connectionId &&
    !synced.terminalId &&
    (synced.status === "stopped" || synced.status === "failed")
      ? {
          ...synced,
          status: "ready" as const,
          message: `Ready: ${synced.hostAlias}`,
          generation: synced.generation + 1,
        }
      : synced;

  return {
    ...ready,
    open: true,
    focusRequest: ready.focusRequest + 1,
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
      processTitle: "",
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
    processTitle: "",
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
  message = `Connected: ${state.hostAlias}`,
): TerminalPanelState {
  if (!state.connectionId) {
    return state;
  }

  return {
    ...state,
    terminalId,
    status: "running",
    message,
  };
}

export function markTerminalPanelStopped(
  state: TerminalPanelState,
  message = "Terminal stopped",
): TerminalPanelState {
  return {
    ...state,
    terminalId: "",
    processTitle: "",
    status: state.connectionId ? "stopped" : "notConnected",
    message: state.connectionId ? message : "Not connected",
    generation: state.generation + 1,
  };
}

export function markTerminalPanelFailed(
  state: TerminalPanelState,
  message: string,
): TerminalPanelState {
  return {
    ...state,
    terminalId: "",
    processTitle: "",
    status: "failed",
    message,
    generation: state.generation + 1,
  };
}

export function updateTerminalPanelProcessTitle(
  state: TerminalPanelState,
  rawTitle: string,
): TerminalPanelState {
  const processTitle = terminalProcessTitle(rawTitle);
  if (!processTitle || processTitle === state.processTitle) {
    return state;
  }

  return {
    ...state,
    processTitle,
  };
}

export function applyTerminalPanelSnapshot(
  state: TerminalPanelState,
  snapshot: TerminalBackendSnapshot,
): TerminalPanelState {
  if (state.connectionId && state.connectionId !== snapshot.connectionId) {
    return state;
  }

  switch (snapshot.phase) {
    case "starting":
      return {
        ...state,
        terminalId: snapshot.terminalId,
        status: "starting",
        message: snapshot.message,
      };
    case "running":
      return markTerminalPanelRunning(state, snapshot.terminalId, snapshot.message);
    case "stopped":
      return markTerminalPanelStopped(state, snapshot.message);
    case "failed":
      return markTerminalPanelFailed(state, snapshot.message);
  }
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

export function isTerminalCopyShortcut(event: TerminalShortcutEvent) {
  return (
    Boolean(event.shiftKey) &&
    !event.altKey &&
    (event.ctrlKey || event.metaKey) &&
    (event.code === "KeyC" || event.key.toLowerCase() === "c")
  );
}

const KNOWN_TERMINAL_PROCESS_TITLES = [
  "tmux",
  "zsh",
  "bash",
  "fish",
  "pwsh",
  "powershell",
  "sh",
] as const;

function terminalProcessTitle(rawTitle: string) {
  const normalizedTitle = rawTitle
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim()
    .toLowerCase();
  if (!normalizedTitle) {
    return "";
  }

  const tokens: readonly string[] = normalizedTitle.match(/[a-z0-9_.+-]+/g) ?? [];
  for (const processTitle of KNOWN_TERMINAL_PROCESS_TITLES) {
    if (tokens.includes(processTitle)) {
      return processTitle;
    }
  }

  return "";
}
