import { describe, expect, it } from "vitest";
import type { ConnectAttemptFinished } from "../api/api";
import {
  applyConnectAttemptStarted,
  beginConnectAttempt,
  beginConnectionTransition,
  beginDisconnect,
  beginStopConnect,
  canStopConnecting,
  createConnectionWorkflowState,
  isConnectionAttemptInProgress,
  resolveConnectAttemptFailure,
  resolveConnectAttemptFinished,
  resolveStopConnect,
  resolveStopConnectFailure,
} from "./connectionWorkflow";

function connectedPayload(
  attemptId = "attempt-1",
  hostAlias = "dev",
): ConnectAttemptFinished {
  return {
    attemptId,
    hostAlias,
    status: "connected",
    connectionId: "conn-1",
    rootPath: "/home/zzy",
    error: null,
  };
}

describe("connectionWorkflow", () => {
  it("starts idle with no attempt", () => {
    expect(createConnectionWorkflowState()).toEqual({
      phase: "idle",
      generation: 0,
      connectAttemptId: "",
      connectingHost: "",
    });
  });

  it("refuses connect attempts without a host", () => {
    const state = createConnectionWorkflowState();

    expect(beginConnectAttempt(state, "")).toEqual({
      kind: "missingHost",
      state,
    });
  });

  it("captures a connect start request and then a run request", () => {
    const start = beginConnectAttempt(createConnectionWorkflowState(), "dev");
    if (start.kind !== "ready") {
      throw new Error("expected ready start");
    }

    expect(start.state).toMatchObject({
      phase: "starting",
      generation: 1,
      connectAttemptId: "",
      connectingHost: "dev",
    });
    expect(start.request).toEqual({ hostAlias: "dev", generation: 1 });

    const run = applyConnectAttemptStarted(start.state, start.request, "attempt-1");
    expect(run.kind).toBe("started");
    if (run.kind === "started") {
      expect(run.state).toMatchObject({
        phase: "connecting",
        connectAttemptId: "attempt-1",
        connectingHost: "dev",
      });
      expect(run.request).toEqual({
        hostAlias: "dev",
        generation: 1,
        attemptId: "attempt-1",
      });
      expect(canStopConnecting(run.state)).toBe(true);
      expect(isConnectionAttemptInProgress(run.state)).toBe(true);
    }
  });

  it("plans a direct connection when no host is currently connected", () => {
    const result = beginConnectionTransition(
      createConnectionWorkflowState(),
      "",
      "",
      "dev",
    );

    expect(result).toMatchObject({
      kind: "ready",
      state: { phase: "starting", connectingHost: "dev" },
      request: {
        connect: { hostAlias: "dev", generation: 1 },
        disconnect: null,
      },
    });
  });

  it("plans disconnect before reconnecting or switching hosts", () => {
    const result = beginConnectionTransition(
      createConnectionWorkflowState(),
      "conn-1",
      "dev",
      "prod",
    );

    expect(result).toMatchObject({
      kind: "ready",
      state: { phase: "starting", connectingHost: "prod" },
      request: {
        connect: { hostAlias: "prod", generation: 1 },
        disconnect: { connectionId: "conn-1", hostAlias: "dev" },
      },
    });
  });

  it("does not start a transition without a target host", () => {
    const state = createConnectionWorkflowState();

    expect(beginConnectionTransition(state, "conn-1", "dev", "")).toEqual({
      kind: "missingHost",
      state,
    });
  });

  it("ignores start success after a newer attempt begins", () => {
    const first = beginConnectAttempt(createConnectionWorkflowState(), "dev");
    if (first.kind !== "ready") {
      throw new Error("expected first attempt");
    }

    const second = beginConnectAttempt(first.state, "prod");
    if (second.kind !== "ready") {
      throw new Error("expected second attempt");
    }

    expect(applyConnectAttemptStarted(second.state, first.request, "attempt-1")).toEqual({
      kind: "stale",
      state: second.state,
    });
  });

  it("resolves connected attempts and clears attempt state", () => {
    const start = beginConnectAttempt(createConnectionWorkflowState(), "dev");
    if (start.kind !== "ready") {
      throw new Error("expected ready start");
    }
    const run = applyConnectAttemptStarted(start.state, start.request, "attempt-1");
    if (run.kind !== "started") {
      throw new Error("expected started run");
    }

    const outcome = resolveConnectAttemptFinished(
      run.state,
      run.request,
      connectedPayload(),
    );

    expect(outcome).toMatchObject({
      kind: "connected",
      connectionId: "conn-1",
      rootPath: "/home/zzy",
      hostAlias: "dev",
      state: {
        phase: "idle",
        connectAttemptId: "",
        connectingHost: "",
      },
    });
  });

  it("resolves canceled and failed attempt results", () => {
    const start = beginConnectAttempt(createConnectionWorkflowState(), "dev");
    if (start.kind !== "ready") {
      throw new Error("expected ready start");
    }
    const run = applyConnectAttemptStarted(start.state, start.request, "attempt-1");
    if (run.kind !== "started") {
      throw new Error("expected started run");
    }

    expect(
      resolveConnectAttemptFinished(run.state, run.request, {
        attemptId: "attempt-1",
        hostAlias: "dev",
        status: "canceled",
        connectionId: null,
        rootPath: null,
        error: null,
      }),
    ).toMatchObject({
      kind: "canceled",
      hostAlias: "dev",
      state: { phase: "idle" },
    });

    expect(
      resolveConnectAttemptFinished(run.state, run.request, {
        attemptId: "attempt-1",
        hostAlias: "dev",
        status: "failed",
        connectionId: null,
        rootPath: null,
        error: "auth failed",
      }),
    ).toMatchObject({
      kind: "failed",
      message: "Connection failed: auth failed",
      state: { phase: "idle" },
    });
  });

  it("treats late connect finish and failure results as stale after stop succeeds", () => {
    const start = beginConnectAttempt(createConnectionWorkflowState(), "dev");
    if (start.kind !== "ready") {
      throw new Error("expected ready start");
    }
    const run = applyConnectAttemptStarted(start.state, start.request, "attempt-1");
    if (run.kind !== "started") {
      throw new Error("expected started run");
    }
    const stop = beginStopConnect(run.state);
    if (stop.kind !== "ready") {
      throw new Error("expected stop request");
    }
    const stopped = resolveStopConnect(stop.state, stop.request, true);
    expect(stopped.kind).toBe("stopped");

    expect(
      resolveConnectAttemptFinished(stopped.state, run.request, connectedPayload()),
    ).toEqual({
      kind: "stale",
      state: stopped.state,
    });
    expect(resolveConnectAttemptFailure(stopped.state, run.request)).toEqual({
      kind: "stale",
      state: stopped.state,
    });
  });

  it("keeps the attempt current when cancellation reports already finished", () => {
    const start = beginConnectAttempt(createConnectionWorkflowState(), "dev");
    if (start.kind !== "ready") {
      throw new Error("expected ready start");
    }
    const run = applyConnectAttemptStarted(start.state, start.request, "attempt-1");
    if (run.kind !== "started") {
      throw new Error("expected started run");
    }
    const stop = beginStopConnect(run.state);
    if (stop.kind !== "ready") {
      throw new Error("expected stop request");
    }

    const finishing = resolveStopConnect(stop.state, stop.request, false);

    expect(finishing.kind).toBe("alreadyFinished");
    expect(finishing.state).toMatchObject({
      phase: "finishing",
      connectAttemptId: "attempt-1",
      connectingHost: "dev",
    });
    expect(canStopConnecting(finishing.state)).toBe(false);

    expect(
      resolveConnectAttemptFinished(finishing.state, run.request, connectedPayload()),
    ).toMatchObject({
      kind: "connected",
      connectionId: "conn-1",
      state: { phase: "idle" },
    });
  });

  it("prevents duplicate stop requests while stopping or finishing", () => {
    const start = beginConnectAttempt(createConnectionWorkflowState(), "dev");
    if (start.kind !== "ready") {
      throw new Error("expected ready start");
    }
    const run = applyConnectAttemptStarted(start.state, start.request, "attempt-1");
    if (run.kind !== "started") {
      throw new Error("expected started run");
    }
    const stop = beginStopConnect(run.state);
    if (stop.kind !== "ready") {
      throw new Error("expected stop request");
    }

    expect(beginStopConnect(stop.state)).toEqual({
      kind: "alreadyStopping",
      state: stop.state,
    });

    const finishing = resolveStopConnect(stop.state, stop.request, false);
    expect(beginStopConnect(finishing.state)).toEqual({
      kind: "alreadyStopping",
      state: finishing.state,
    });
  });

  it("returns to connecting when a stop request fails", () => {
    const start = beginConnectAttempt(createConnectionWorkflowState(), "dev");
    if (start.kind !== "ready") {
      throw new Error("expected ready start");
    }
    const run = applyConnectAttemptStarted(start.state, start.request, "attempt-1");
    if (run.kind !== "started") {
      throw new Error("expected started run");
    }
    const stop = beginStopConnect(run.state);
    if (stop.kind !== "ready") {
      throw new Error("expected stop request");
    }

    const failed = resolveStopConnectFailure(stop.state, stop.request);

    expect(failed).toEqual({
      kind: "failed",
      state: {
        ...stop.state,
        phase: "connecting",
      },
    });
    if (failed.kind === "failed") {
      expect(canStopConnecting(failed.state)).toBe(true);
    }
  });

  it("captures disconnect requests with a host label", () => {
    expect(beginDisconnect("", "dev")).toEqual({ kind: "notConnected" });
    expect(beginDisconnect("conn-1", "")).toEqual({
      kind: "ready",
      request: {
        connectionId: "conn-1",
        hostAlias: "host",
      },
    });
    expect(beginDisconnect("conn-1", "dev")).toEqual({
      kind: "ready",
      request: {
        connectionId: "conn-1",
        hostAlias: "dev",
      },
    });
  });
});
