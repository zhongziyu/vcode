import type { TerminalConnectionSnapshot } from "./terminalPanelModel";
import {
  createTerminalSessionState,
  openTerminalSessionPanel,
  type TerminalSessionState,
} from "./terminalSessionModel";

export type TerminalWorkspaceSession = {
  sessionId: string;
  ordinal: number;
  label: string;
  cwd: string;
  state: TerminalSessionState;
};

export type TerminalWorkspaceState = {
  visible: boolean;
  activeSessionId: string;
  sessionOrder: string[];
  sessionsById: Record<string, TerminalWorkspaceSession>;
  nextOrdinal: number;
};

export type TerminalWorkspaceCreateResult = {
  state: TerminalWorkspaceState;
  session: TerminalWorkspaceSession;
};

export type TerminalWorkspaceRemoveResult = {
  state: TerminalWorkspaceState;
  removedSession: TerminalWorkspaceSession | null;
};

export function createTerminalWorkspaceState(): TerminalWorkspaceState {
  return {
    visible: false,
    activeSessionId: "",
    sessionOrder: [],
    sessionsById: {},
    nextOrdinal: 1,
  };
}

export function resetTerminalWorkspace(
  state: TerminalWorkspaceState,
): TerminalWorkspaceState {
  return {
    ...createTerminalWorkspaceState(),
    nextOrdinal: state.nextOrdinal,
  };
}

export function terminalWorkspaceSessions(
  state: TerminalWorkspaceState,
): TerminalWorkspaceSession[] {
  return state.sessionOrder
    .map((sessionId) => state.sessionsById[sessionId])
    .filter((session): session is TerminalWorkspaceSession => Boolean(session));
}

export function activeTerminalWorkspaceSession(
  state: TerminalWorkspaceState,
): TerminalWorkspaceSession | null {
  return state.sessionsById[state.activeSessionId] ?? null;
}

export function terminalWorkspaceSessionDisplayName(
  session: TerminalWorkspaceSession,
): string {
  return session.state.panel.processTitle || session.label;
}

export function terminalWorkspaceSessionTitle(
  session: TerminalWorkspaceSession,
): string {
  const name = terminalWorkspaceSessionDisplayName(session);
  const hostAlias = session.state.panel.hostAlias;
  return hostAlias ? `${name} - ${hostAlias}` : name;
}

export function hasTerminalWorkspaceSessions(state: TerminalWorkspaceState): boolean {
  return state.sessionOrder.length > 0;
}

export function createTerminalWorkspaceSession(
  state: TerminalWorkspaceState,
  connection: TerminalConnectionSnapshot,
  cwd = ".",
): TerminalWorkspaceCreateResult {
  const ordinal = state.nextOrdinal;
  const sessionId = `terminal-${ordinal}`;
  const opened = openTerminalSessionPanel(createTerminalSessionState(), connection);
  const session = {
    sessionId,
    ordinal,
    label: `Terminal ${ordinal}`,
    cwd,
    state: opened.state,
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

export function toggleTerminalWorkspaceVisibility(
  state: TerminalWorkspaceState,
): TerminalWorkspaceState {
  if (!hasTerminalWorkspaceSessions(state)) {
    return state;
  }

  return {
    ...state,
    visible: !state.visible,
  };
}

export function showTerminalWorkspace(
  state: TerminalWorkspaceState,
): TerminalWorkspaceState {
  if (!hasTerminalWorkspaceSessions(state) || state.visible) {
    return state;
  }

  return {
    ...state,
    visible: true,
  };
}

export function hideTerminalWorkspace(
  state: TerminalWorkspaceState,
): TerminalWorkspaceState {
  if (!state.visible) {
    return state;
  }

  return {
    ...state,
    visible: false,
  };
}

export function activateTerminalWorkspaceSession(
  state: TerminalWorkspaceState,
  sessionId: string,
): TerminalWorkspaceState {
  if (!state.sessionsById[sessionId]) {
    return state;
  }

  return {
    ...state,
    visible: true,
    activeSessionId: sessionId,
  };
}

export function updateTerminalWorkspaceSession(
  state: TerminalWorkspaceState,
  sessionId: string,
  updater: (session: TerminalWorkspaceSession) => TerminalWorkspaceSession,
): TerminalWorkspaceState {
  const session = state.sessionsById[sessionId];
  if (!session) {
    return state;
  }

  const nextSession = updater(session);
  return {
    ...state,
    sessionsById: {
      ...state.sessionsById,
      [sessionId]: nextSession,
    },
  };
}

export function removeTerminalWorkspaceSession(
  state: TerminalWorkspaceState,
  sessionId: string,
): TerminalWorkspaceRemoveResult {
  const removedSession = state.sessionsById[sessionId] ?? null;
  if (!removedSession) {
    return {
      state,
      removedSession: null,
    };
  }

  const removedIndex = state.sessionOrder.indexOf(sessionId);
  const sessionOrder = state.sessionOrder.filter((candidate) => candidate !== sessionId);
  const { [sessionId]: _removed, ...sessionsById } = state.sessionsById;
  const activeSessionId =
    state.activeSessionId === sessionId
      ? nextActiveSessionId(sessionOrder, removedIndex)
      : state.activeSessionId;

  return {
    state: {
      ...state,
      visible: sessionOrder.length > 0 ? state.visible : false,
      activeSessionId,
      sessionOrder,
      sessionsById,
    },
    removedSession,
  };
}

export function terminalWorkspaceSessionIdForTerminal(
  state: TerminalWorkspaceState,
  terminalId: string,
): string {
  if (!terminalId) {
    return "";
  }

  return (
    terminalWorkspaceSessions(state).find(
      (session) => session.state.panel.terminalId === terminalId,
    )?.sessionId ?? ""
  );
}

function nextActiveSessionId(sessionOrder: string[], removedIndex: number) {
  if (sessionOrder.length === 0) {
    return "";
  }

  return sessionOrder[Math.min(Math.max(removedIndex, 0), sessionOrder.length - 1)] ?? "";
}
