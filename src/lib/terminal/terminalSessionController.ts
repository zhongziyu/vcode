import type { TerminalConnectionSnapshot } from "./terminalPanelModel";
import {
  applyTerminalSessionDrain,
  beginTerminalSessionStart,
  canDrainTerminalSession,
  closeTerminalSessionPanel,
  completeTerminalSessionStart,
  completeTerminalSessionStop,
  failCurrentTerminalSession,
  failTerminalSession,
  failTerminalSessionStart,
  isTerminalSessionRequestCurrent,
  openTerminalSessionPanel,
  receiveTerminalSessionExit,
  receiveTerminalSessionOutput,
  syncTerminalSessionConnection,
  terminalSessionDrainSerial,
  timeoutTerminalSessionStart,
  type TerminalSessionDrain,
  type TerminalSessionExit,
  type TerminalSessionStarted,
  type TerminalSessionState,
} from "./terminalSessionModel";
import type { TerminalOutputChunk } from "./terminalOutputModel";

export const TERMINAL_START_TIMEOUT_MESSAGE =
  "Terminal start timed out: backend did not return from start_terminal";

export type TerminalSessionTimerId = unknown;

export type TerminalSessionControllerOptions<TOutputChannel> = {
  getSession: () => TerminalSessionState;
  setSession: (state: TerminalSessionState) => void;
  getConnection: () => TerminalConnectionSnapshot;
  setStatus: (message: string) => void;
  resetInput: () => void;
  createOutputChannel: (
    requestId: number,
    onOutput: (payload: TerminalOutputChunk) => void,
  ) => TOutputChannel;
  startTerminal: (
    connectionId: string,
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
  setTimeout: (
    callback: () => void,
    delayMs: number,
  ) => TerminalSessionTimerId;
  clearTimeout: (timerId: TerminalSessionTimerId) => void;
  startTimeoutMs?: number;
  errorMessage?: (error: unknown) => string;
};

export type TerminalSessionController = {
  syncConnection: () => void;
  togglePanel: () => void;
  closePanel: () => Promise<void>;
  startPanelSession: (cols: number, rows: number) => Promise<void>;
  resizeView: (cols: number, rows: number) => Promise<void>;
  handleReady: (cols: number, rows: number) => Promise<void>;
  handleOutput: (payload: TerminalOutputChunk) => void;
  handleExit: (payload: TerminalSessionExit) => void;
  handlePanelError: (message: string) => void;
  handleInputError: (terminalId: string, message: string) => void;
  stopRecoveryDrain: () => void;
};

export function createTerminalSessionController<TOutputChannel>(
  options: TerminalSessionControllerOptions<TOutputChannel>,
): TerminalSessionController {
  let recoveryDrainTimer: TerminalSessionTimerId | null = null;
  const startTimeoutMs = options.startTimeoutMs ?? 5000;
  const errorMessage = options.errorMessage ?? defaultErrorMessage;

  function getSession() {
    return options.getSession();
  }

  function setSession(state: TerminalSessionState) {
    options.setSession(state);
  }

  function syncConnection() {
    const result = syncTerminalSessionConnection(
      getSession(),
      options.getConnection(),
    );
    setSession(result.state);
    if (result.resetRuntime) {
      options.resetInput();
      stopRecoveryDrain();
    }
  }

  function togglePanel() {
    if (getSession().panel.open) {
      void closePanel();
      return;
    }

    const result = openTerminalSessionPanel(
      getSession(),
      options.getConnection(),
    );
    setSession(result.state);
    if (result.resetRuntime) {
      options.resetInput();
      stopRecoveryDrain();
    }
    options.setStatus(result.statusMessage);
  }

  async function closePanel() {
    const result = closeTerminalSessionPanel(getSession());
    setSession(result.state);
    options.resetInput();
    stopRecoveryDrain();
    options.setStatus(result.statusMessage);

    if (!result.terminalId) {
      return;
    }

    try {
      const snapshot = await options.stopTerminal(result.terminalId);
      setSession(
        completeTerminalSessionStop(
          getSession(),
          result.terminalId,
          snapshot.message,
        ).state,
      );
    } catch (error) {
      const message = errorMessage(error);
      setSession(
        failCurrentTerminalSession(
          getSession(),
          result.terminalId,
          message,
        ).state,
      );
      options.setStatus(message);
    }
  }

  async function startPanelSession(cols: number, rows: number) {
    const start = beginTerminalSessionStart(getSession());
    setSession(start.state);
    if (start.kind === "blocked") {
      return;
    }

    options.setStatus(start.statusMessage);
    let startTimedOut = false;
    const timeoutId = options.setTimeout(() => {
      const timeout = timeoutTerminalSessionStart(
        getSession(),
        start.request,
        TERMINAL_START_TIMEOUT_MESSAGE,
      );
      setSession(timeout.state);
      if (timeout.kind !== "timedOut") {
        return;
      }

      startTimedOut = true;
      options.setStatus(timeout.statusMessage);
    }, startTimeoutMs);

    try {
      const size = normalizeTerminalSize(cols, rows);
      const outputChannel = options.createOutputChannel(
        start.request.requestId,
        (payload) => {
          if (!isTerminalSessionRequestCurrent(getSession(), start.request.requestId)) {
            return;
          }

          handleOutput(payload);
        },
      );
      const started = await options.startTerminal(
        start.request.connectionId,
        size.cols,
        size.rows,
        outputChannel,
      );
      options.clearTimeout(timeoutId);

      const completed = completeTerminalSessionStart(
        getSession(),
        start.request,
        started,
        startTimedOut,
      );
      setSession(completed.state);
      if (completed.kind === "stale") {
        await options.stopTerminal(completed.staleTerminalId).catch(() => {});
        return;
      }

      if (completed.resetInput) {
        options.resetInput();
      }
      scheduleRecoveryDrain(completed.scheduleRecoveryTerminalId);
      options.setStatus(completed.statusMessage);
    } catch (error) {
      options.clearTimeout(timeoutId);
      const failed = failTerminalSessionStart(
        getSession(),
        start.request.requestId,
        errorMessage(error),
      );
      setSession(failed.state);
      if (failed.kind === "stale") {
        return;
      }

      options.setStatus(failed.statusMessage);
    }
  }

  async function resizeView(cols: number, rows: number) {
    const session = getSession();
    const terminalId = session.panel.terminalId;
    if (!terminalId || session.panel.status !== "running") {
      return;
    }

    try {
      const size = normalizeTerminalSize(cols, rows);
      await options.resizeTerminal(terminalId, size.cols, size.rows);
    } catch (error) {
      options.setStatus(errorMessage(error));
    }
  }

  async function handleReady(cols: number, rows: number) {
    const session = getSession();
    if (session.panel.status === "ready") {
      await startPanelSession(cols, rows);
      return;
    }

    if (session.panel.status === "running") {
      await resizeView(cols, rows);
    }
  }

  function handleOutput(payload: TerminalOutputChunk) {
    const result = receiveTerminalSessionOutput(getSession(), payload);
    setSession(result.state);
    if (result.scheduleRecoveryTerminalId) {
      scheduleRecoveryDrain(result.scheduleRecoveryTerminalId);
    }
  }

  function handleExit(payload: TerminalSessionExit) {
    const result = receiveTerminalSessionExit(getSession(), payload);
    setSession(result.state);
    if (result.scheduleRecoveryTerminalId) {
      scheduleRecoveryDrain(result.scheduleRecoveryTerminalId);
    }
  }

  function scheduleRecoveryDrain(terminalId: string) {
    if (recoveryDrainTimer !== null) {
      return;
    }

    recoveryDrainTimer = options.setTimeout(() => {
      void runRecoveryDrain(terminalId);
    }, 0);
  }

  async function runRecoveryDrain(terminalId: string) {
    recoveryDrainTimer = null;
    if (!canDrainTerminalSession(getSession(), terminalId)) {
      return;
    }

    try {
      const drain = await options.drainTerminalOutput(
        terminalId,
        terminalSessionDrainSerial(getSession()),
      );
      const result = applyTerminalSessionDrain(getSession(), terminalId, drain);
      setSession(result.state);

      if (result.statusMessage) {
        options.setStatus(result.statusMessage);
      }
    } catch (error) {
      if (getSession().panel.terminalId === terminalId) {
        options.setStatus(errorMessage(error));
      }
    }
  }

  function stopRecoveryDrain() {
    if (recoveryDrainTimer !== null) {
      options.clearTimeout(recoveryDrainTimer);
      recoveryDrainTimer = null;
    }
  }

  function handlePanelError(message: string) {
    setSession(failTerminalSession(getSession(), message).state);
    options.setStatus(message);
  }

  function handleInputError(terminalId: string, message: string) {
    setSession(
      failCurrentTerminalSession(getSession(), terminalId, message).state,
    );
    options.setStatus(message);
  }

  return {
    syncConnection,
    togglePanel,
    closePanel,
    startPanelSession,
    resizeView,
    handleReady,
    handleOutput,
    handleExit,
    handlePanelError,
    handleInputError,
    stopRecoveryDrain,
  };
}

export function normalizeTerminalSize(cols: number, rows: number) {
  return {
    cols: Math.max(20, Math.floor(cols)),
    rows: Math.max(5, Math.floor(rows)),
  };
}

function defaultErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
