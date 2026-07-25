import { describe, expect, it } from "vitest";
import {
  applyTerminalSessionDrain,
  beginTerminalSessionStart,
  canDrainTerminalSession,
  closeTerminalSessionPanel,
  completeTerminalSessionStart,
  createTerminalSessionState,
  failCurrentTerminalSession,
  failTerminalSessionStart,
  openTerminalSessionPanel,
  receiveTerminalSessionExit,
  receiveTerminalSessionOutput,
  syncTerminalSessionConnection,
  terminalSessionDrainSerial,
  timeoutTerminalSessionStart,
  type TerminalSessionStartRequest,
} from "./terminalSessionModel";

const connected = {
  connectionId: "conn-1",
  hostAlias: "dev",
};

function openReadySession() {
  return openTerminalSessionPanel(createTerminalSessionState(), connected).state;
}

function startedSnapshot(terminalId = "term-1") {
  return {
    terminalId,
    connectionId: "conn-1",
    hostAlias: "dev",
    phase: "running" as const,
    message: "Connected: dev",
  };
}

function startRequest(state = openReadySession()) {
  const result = beginTerminalSessionStart(state);
  if (result.kind !== "started") {
    throw new Error("Expected terminal start request");
  }

  return result;
}

function runningSession(terminalId = "term-1") {
  const started = startRequest();
  const completed = completeTerminalSessionStart(
    started.state,
    started.request,
    {
      terminalId,
      snapshot: startedSnapshot(terminalId),
    },
    false,
  );

  if (completed.kind !== "applied") {
    throw new Error("Expected terminal start to apply");
  }

  return completed.state;
}

describe("terminalSessionModel", () => {
  it("opens a panel and syncs connection changes with runtime reset", () => {
    const opened = openTerminalSessionPanel(createTerminalSessionState(), connected);
    const changed = syncTerminalSessionConnection(opened.state, {
      connectionId: "conn-2",
      hostAlias: "prod",
    });

    expect(opened.state.panel).toMatchObject({
      open: true,
      connectionId: "conn-1",
      status: "ready",
      message: "Ready: dev",
    });
    expect(opened.statusMessage).toBe("Ready: dev");
    expect(changed.resetRuntime).toBe(true);
    expect(changed.state).toMatchObject({
      output: null,
      startRequest: opened.state.startRequest + 1,
    });
    expect(changed.state.panel).toMatchObject({
      connectionId: "conn-2",
      terminalId: "",
      status: "ready",
      message: "Ready: prod",
    });
    expect(changed.state.outputState.backendSerial).toBe(0);
  });

  it("begins a start request and ignores duplicate starts while starting", () => {
    const ready = openReadySession();
    const started = startRequest(ready);
    const duplicate = beginTerminalSessionStart(started.state);

    expect(started.request).toEqual({
      requestId: ready.startRequest + 1,
      connectionId: "conn-1",
    });
    expect(started.state.panel).toMatchObject({
      status: "starting",
      message: "Starting: dev",
    });
    expect(started.statusMessage).toBe("Starting: dev");
    expect(duplicate.kind).toBe("blocked");
  });

  it("times out only the active start request", () => {
    const started = startRequest();
    const staleRequest: TerminalSessionStartRequest = {
      ...started.request,
      requestId: started.request.requestId - 1,
    };
    const stale = timeoutTerminalSessionStart(started.state, staleRequest, "Timed out");
    const timedOut = timeoutTerminalSessionStart(started.state, started.request, "Timed out");

    expect(stale.kind).toBe("stale");
    expect(timedOut.kind).toBe("timedOut");
    if (timedOut.kind === "timedOut") {
      expect(timedOut.state.panel).toMatchObject({
        status: "failed",
        message: "Timed out",
      });
      expect(timedOut.state.startRequest).toBe(started.state.startRequest + 1);
    }
  });

  it("applies the matching start response and asks runtime to reset for a new terminal id", () => {
    const started = startRequest();
    const completed = completeTerminalSessionStart(
      started.state,
      started.request,
      {
        terminalId: "term-1",
        snapshot: startedSnapshot(),
      },
      false,
    );

    expect(completed.kind).toBe("applied");
    if (completed.kind === "applied") {
      expect(completed.resetInput).toBe(true);
      expect(completed.scheduleRecoveryTerminalId).toBe("term-1");
      expect(completed.statusMessage).toBe("Connected: dev");
      expect(completed.state.panel).toMatchObject({
        terminalId: "term-1",
        status: "running",
      });
    }
  });

  it("returns stale starts so callers can stop orphan backend terminals", () => {
    const started = startRequest();
    const timedOut = timeoutTerminalSessionStart(started.state, started.request, "Timed out");
    if (timedOut.kind !== "timedOut") {
      throw new Error("Expected timeout");
    }

    const completed = completeTerminalSessionStart(
      timedOut.state,
      started.request,
      {
        terminalId: "term-1",
        snapshot: startedSnapshot(),
      },
      true,
    );

    expect(completed).toMatchObject({
      kind: "stale",
      staleTerminalId: "term-1",
    });
  });

  it("applies start failures only for the active request", () => {
    const started = startRequest();
    const stale = failTerminalSessionStart(started.state, started.request.requestId - 1, "No pty");
    const failed = failTerminalSessionStart(started.state, started.request.requestId, "No pty");

    expect(stale.kind).toBe("stale");
    expect(failed.kind).toBe("failed");
    if (failed.kind === "failed") {
      expect(failed.state.panel).toMatchObject({
        status: "failed",
        message: "No pty",
      });
    }
  });

  it("binds first output to a starting terminal and emits display output", () => {
    const started = startRequest();
    const result = receiveTerminalSessionOutput(started.state, {
      terminalId: "term-1",
      serial: 1,
      data: "hello",
    });

    expect(result.scheduleRecoveryTerminalId).toBe("term-1");
    expect(result.state.panel).toMatchObject({
      terminalId: "term-1",
      status: "running",
    });
    expect(result.state.output).toEqual({
      terminalId: "term-1",
      serial: 1,
      data: "hello",
    });
    expect(result.state.outputState.backendSerial).toBe(1);
  });

  it("ignores output for another terminal", () => {
    const session = runningSession();
    const result = receiveTerminalSessionOutput(session, {
      terminalId: "other",
      serial: 1,
      data: "noise",
    });

    expect(result.state).toBe(session);
    expect(result.scheduleRecoveryTerminalId).toBe("");
  });

  it("requests recovery when output serials have a gap", () => {
    const session = runningSession();
    const result = receiveTerminalSessionOutput(session, {
      terminalId: "term-1",
      serial: 2,
      data: "late",
    });

    expect(result.state.output).toBeNull();
    expect(result.state.outputState.backendSerial).toBe(0);
    expect(result.scheduleRecoveryTerminalId).toBe("term-1");
  });

  it("uses drains to fill output and stop terminal sessions", () => {
    const session = runningSession();
    const drained = applyTerminalSessionDrain(session, "term-1", {
      terminalId: "term-1",
      outputs: [
        { terminalId: "term-1", serial: 1, data: "a" },
        { terminalId: "term-1", serial: 2, data: "b" },
      ],
      snapshot: {
        ...startedSnapshot(),
        phase: "stopped",
        message: "Exited",
      },
    });

    expect(drained.state.output?.data).toBe("ab");
    expect(drained.state.outputState.backendSerial).toBe(2);
    expect(drained.state.panel).toMatchObject({
      terminalId: "",
      status: "stopped",
      message: "Exited",
    });
    expect(drained.statusMessage).toBe("Exited");
  });

  it("decides when a recovery drain can run", () => {
    const session = runningSession();
    const closed = closeTerminalSessionPanel(session).state;

    expect(canDrainTerminalSession(session, "term-1")).toBe(true);
    expect(canDrainTerminalSession(session, "other")).toBe(false);
    expect(canDrainTerminalSession(closed, "term-1")).toBe(false);
    expect(terminalSessionDrainSerial(session)).toBe(0);
  });

  it("schedules an exit drain only for the active terminal", () => {
    const session = runningSession();
    const active = receiveTerminalSessionExit(session, { terminalId: "term-1" });
    const inactive = receiveTerminalSessionExit(session, { terminalId: "other" });

    expect(active.scheduleRecoveryTerminalId).toBe("term-1");
    expect(inactive.scheduleRecoveryTerminalId).toBe("");
  });

  it("fails only the matching current terminal", () => {
    const session = runningSession();
    const ignored = failCurrentTerminalSession(session, "other", "write failed");
    const failed = failCurrentTerminalSession(session, "term-1", "write failed");

    expect(ignored.applied).toBe(false);
    expect(ignored.state).toBe(session);
    expect(failed.applied).toBe(true);
    expect(failed.state.panel).toMatchObject({
      terminalId: "",
      status: "failed",
      message: "write failed",
    });
  });
});
