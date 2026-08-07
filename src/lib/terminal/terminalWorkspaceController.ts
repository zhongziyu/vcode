import {
  updateTerminalPanelProcessTitle,
  type TerminalConnectionSnapshot,
} from "./terminalPanelModel";
import { createTerminalInputQueue, type TerminalInputQueue } from "./terminalInputQueue";
import {
  createTerminalSessionController,
  type TerminalSessionController,
  type TerminalSessionTimerId,
} from "./terminalSessionController";
import {
  createTerminalSessionState,
  type TerminalSessionDrain,
  type TerminalSessionExit,
  type TerminalSessionStarted,
  type TerminalSessionState,
} from "./terminalSessionModel";
import type { TerminalOutputChunk } from "./terminalOutputModel";
import {
  activateTerminalWorkspaceSession,
  createTerminalWorkspaceSession,
  hasTerminalWorkspaceSessions,
  hideTerminalWorkspace,
  removeTerminalWorkspaceSession,
  resetTerminalWorkspace,
  terminalWorkspaceSessionIdForTerminal,
  toggleTerminalWorkspaceVisibility,
  updateTerminalWorkspaceSession,
  type TerminalWorkspaceState,
} from "./terminalWorkspaceModel";

export type TerminalWorkspaceControllerOptions<TOutputChannel> = {
  getWorkspace: () => TerminalWorkspaceState;
  setWorkspace: (state: TerminalWorkspaceState) => void;
  getConnection: () => TerminalConnectionSnapshot;
  setStatus: (message: string) => void;
  createOutputChannel: (
    sessionId: string,
    requestId: number,
    onOutput: (payload: TerminalOutputChunk) => void,
  ) => TOutputChannel;
  startTerminal: (
    connectionId: string,
    cwd: string,
    cols: number,
    rows: number,
    outputChannel: TOutputChannel,
  ) => Promise<TerminalSessionStarted>;
  stopTerminal: (terminalId: string) => Promise<{ message: string }>;
  resizeTerminal: (
    terminalId: string,
    cols: number,
    rows: number,
  ) => Promise<unknown>;
  drainTerminalOutput: (
    terminalId: string,
    afterSerial: number,
  ) => Promise<TerminalSessionDrain>;
  writeTerminal: (terminalId: string, data: string) => Promise<void>;
  getDefaultCwd: () => string;
  setTimeout: (
    callback: () => void,
    delayMs: number,
  ) => TerminalSessionTimerId;
  clearTimeout: (timerId: TerminalSessionTimerId) => void;
  errorMessage?: (error: unknown) => string;
};

export type TerminalWorkspaceController = {
  syncConnection: () => void;
  resetWorkspace: () => void;
  toggleVisibilityOrCreate: () => void;
  createTerminal: (cwd?: string) => string;
  hidePanel: () => void;
  activateTerminal: (sessionId: string) => void;
  killTerminal: (sessionId: string) => Promise<void>;
  handleReady: (sessionId: string, cols: number, rows: number) => Promise<void>;
  writeData: (sessionId: string, data: string) => void;
  resizeView: (sessionId: string, cols: number, rows: number) => Promise<void>;
  handleProcessTitle: (sessionId: string, rawTitle: string) => void;
  handleExit: (payload: TerminalSessionExit) => void;
  handlePanelError: (sessionId: string, message: string) => void;
  stopAllRecovery: () => void;
};

type TerminalRuntime = {
  controller: TerminalSessionController;
  inputQueue: TerminalInputQueue;
};

export function createTerminalWorkspaceController<TOutputChannel>(
  options: TerminalWorkspaceControllerOptions<TOutputChannel>,
): TerminalWorkspaceController {
  const runtimes = new Map<string, TerminalRuntime>();

  function getWorkspace() {
    return options.getWorkspace();
  }

  function setWorkspace(state: TerminalWorkspaceState) {
    options.setWorkspace(state);
  }

  function sessionState(sessionId: string) {
    return getWorkspace().sessionsById[sessionId]?.state ?? createTerminalSessionState();
  }

  function setSessionState(sessionId: string, nextState: TerminalSessionState) {
    setWorkspace(
      updateTerminalWorkspaceSession(getWorkspace(), sessionId, (session) => ({
        ...session,
        state: nextState,
      })),
    );
  }

  function ensureRuntime(sessionId: string): TerminalRuntime {
    const existing = runtimes.get(sessionId);
    if (existing) {
      return existing;
    }

    let runtime: TerminalRuntime;
    const inputQueue = createTerminalInputQueue({
      getSnapshot: () => {
        const session = sessionState(sessionId);
        return {
          terminalId: session.panel.terminalId,
          running: session.panel.status === "running",
        };
      },
      write: async (terminalId, data) => {
        await options.writeTerminal(terminalId, data);
      },
      onError: ({ terminalId, message }) => {
        runtime.controller.handleInputError(terminalId, message);
      },
    });
    const controller = createTerminalSessionController<TOutputChannel>({
      getSession: () => sessionState(sessionId),
      setSession: (nextState) => {
        setSessionState(sessionId, nextState);
      },
      getConnection: options.getConnection,
      setStatus: options.setStatus,
      resetInput: () => {
        inputQueue.reset();
      },
      createOutputChannel: (requestId, onOutput) => (
        options.createOutputChannel(sessionId, requestId, onOutput)
      ),
      startTerminal: (connectionId, cols, rows, outputChannel) => (
        options.startTerminal(
          connectionId,
          sessionCwd(sessionId),
          cols,
          rows,
          outputChannel,
        )
      ),
      stopTerminal: options.stopTerminal,
      resizeTerminal: options.resizeTerminal,
      drainTerminalOutput: options.drainTerminalOutput,
      setTimeout: options.setTimeout,
      clearTimeout: options.clearTimeout,
      errorMessage: options.errorMessage,
    });

    runtime = {
      controller,
      inputQueue,
    };
    runtimes.set(sessionId, runtime);
    return runtime;
  }

  function syncConnection() {
    for (const sessionId of getWorkspace().sessionOrder) {
      ensureRuntime(sessionId).controller.syncConnection();
    }
  }

  function resetWorkspace() {
    for (const runtime of runtimes.values()) {
      runtime.controller.stopRecoveryDrain();
      runtime.inputQueue.reset();
    }
    runtimes.clear();
    setWorkspace(resetTerminalWorkspace(getWorkspace()));
  }

  function toggleVisibilityOrCreate() {
    const workspace = getWorkspace();
    if (!hasTerminalWorkspaceSessions(workspace)) {
      createTerminal();
      return;
    }

    const nextWorkspace = toggleTerminalWorkspaceVisibility(workspace);
    setWorkspace(nextWorkspace);
    options.setStatus(nextWorkspace.visible ? "Terminal shown" : "Terminal hidden");
  }

  function createTerminal(cwd: unknown = options.getDefaultCwd()) {
    const result = createTerminalWorkspaceSession(
      getWorkspace(),
      options.getConnection(),
      normalizeTerminalCwd(cwd),
    );
    setWorkspace(result.state);
    ensureRuntime(result.session.sessionId);
    options.setStatus(result.session.state.panel.message);
    return result.session.sessionId;
  }

  function sessionCwd(sessionId: string) {
    return getWorkspace().sessionsById[sessionId]?.cwd || ".";
  }

  function normalizeTerminalCwd(cwd: unknown) {
    if (typeof cwd === "string" && cwd.length > 0) {
      return cwd;
    }

    return options.getDefaultCwd() || ".";
  }

  function hidePanel() {
    const workspace = getWorkspace();
    const nextWorkspace = hideTerminalWorkspace(workspace);
    setWorkspace(nextWorkspace);
    if (nextWorkspace !== workspace) {
      options.setStatus("Terminal hidden");
    }
  }

  function activateTerminal(sessionId: string) {
    const nextWorkspace = activateTerminalWorkspaceSession(getWorkspace(), sessionId);
    setWorkspace(nextWorkspace);
    const session = nextWorkspace.sessionsById[sessionId];
    if (session) {
      options.setStatus(session.state.panel.message);
    }
  }

  async function killTerminal(sessionId: string) {
    const session = getWorkspace().sessionsById[sessionId];
    if (!session) {
      return;
    }

    const runtime = ensureRuntime(sessionId);
    await runtime.controller.closePanel();
    runtime.controller.stopRecoveryDrain();
    runtime.inputQueue.reset();
    runtimes.delete(sessionId);

    const result = removeTerminalWorkspaceSession(getWorkspace(), sessionId);
    setWorkspace(result.state);
    options.setStatus(`Killed ${result.removedSession?.label ?? "terminal"}`);
  }

  async function handleReady(sessionId: string, cols: number, rows: number) {
    if (!getWorkspace().sessionsById[sessionId]) {
      return;
    }

    await ensureRuntime(sessionId).controller.handleReady(cols, rows);
  }

  function writeData(sessionId: string, data: string) {
    if (!getWorkspace().sessionsById[sessionId]) {
      return;
    }

    ensureRuntime(sessionId).inputQueue.write(data);
  }

  async function resizeView(sessionId: string, cols: number, rows: number) {
    if (!getWorkspace().sessionsById[sessionId]) {
      return;
    }

    await ensureRuntime(sessionId).controller.resizeView(cols, rows);
  }

  function handleProcessTitle(sessionId: string, rawTitle: string) {
    const session = getWorkspace().sessionsById[sessionId];
    if (!session) {
      return;
    }

    setSessionState(sessionId, {
      ...session.state,
      panel: updateTerminalPanelProcessTitle(session.state.panel, rawTitle),
    });
  }

  function handleExit(payload: TerminalSessionExit) {
    const sessionId = terminalWorkspaceSessionIdForTerminal(
      getWorkspace(),
      payload.terminalId,
    );
    if (!sessionId) {
      return;
    }

    ensureRuntime(sessionId).controller.handleExit(payload);
  }

  function handlePanelError(sessionId: string, message: string) {
    if (!getWorkspace().sessionsById[sessionId]) {
      return;
    }

    ensureRuntime(sessionId).controller.handlePanelError(message);
  }

  function stopAllRecovery() {
    for (const runtime of runtimes.values()) {
      runtime.controller.stopRecoveryDrain();
    }
  }

  return {
    syncConnection,
    resetWorkspace,
    toggleVisibilityOrCreate,
    createTerminal,
    hidePanel,
    activateTerminal,
    killTerminal,
    handleReady,
    writeData,
    resizeView,
    handleProcessTitle,
    handleExit,
    handlePanelError,
    stopAllRecovery,
  };
}
