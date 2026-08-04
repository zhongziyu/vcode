import { describe, expect, it, vi } from "vitest";
import type {
  AgentOutput,
  AgentOutputDrain,
  AgentSnapshot,
  RemoteCodexDetection,
} from "../api/api";
import {
  createAgentWorkspaceSession,
  createAgentWorkspaceState,
  type AgentConnectionSnapshot,
  type AgentWorkspaceState,
} from "./agentWorkspaceModel";
import { createAgentProcessController } from "./agentProcessController";

function detection(overrides: Partial<RemoteCodexDetection> = {}): RemoteCodexDetection {
  return {
    found: true,
    path: "/usr/bin/codex",
    source: "PATH",
    version: "codex-cli 0.144.5",
    appServerSupported: true,
    error: null,
    ...overrides,
  };
}

function backendSnapshot(overrides: Partial<AgentSnapshot> = {}): AgentSnapshot {
  return {
    agentId: "backend-1",
    connectionId: "conn-1",
    hostAlias: "dev",
    cwd: "/work",
    phase: "running",
    message: "Codex app-server running",
    ...overrides,
  };
}

function output(serial: number, data = `log ${serial}\n`): AgentOutput {
  return {
    agentId: "backend-1",
    serial,
    stream: "stderr",
    data,
  };
}

function drain(
  outputs: AgentOutput[] = [],
  overrides: Partial<AgentOutputDrain> = {},
): AgentOutputDrain {
  return {
    agentId: "backend-1",
    outputs,
    snapshot: backendSnapshot(),
    ...overrides,
  };
}

function harness({ withSession = true }: { withSession?: boolean } = {}) {
  let workspace = createAgentWorkspaceState();
  let connection: AgentConnectionSnapshot = {
    connectionId: "conn-1",
    hostAlias: "dev",
  };
  if (withSession) {
    workspace = createAgentWorkspaceSession(workspace, connection, "/work").state;
  }
  const statuses: string[] = [];
  let channelOutput: ((payload: AgentOutput) => void) | null = null;
  const detectRemoteCodex = vi.fn(async () => detection());
  const startAgentSession = vi.fn(async (
    _connectionId: string,
    _cwd: string,
    onOutput: (payload: AgentOutput) => void,
  ) => {
    channelOutput = onOutput;
    return {
      agentId: "backend-1",
      snapshot: backendSnapshot(),
    };
  });
  const drainAgentOutput = vi.fn(async () => drain());
  const onSessionStarted = vi.fn(async () => true);
  const onOutputApplied = vi.fn();
  const controller = createAgentProcessController({
    getWorkspace: () => workspace,
    setWorkspace: (next) => {
      workspace = next;
    },
    getConnection: () => connection,
    detectRemoteCodex,
    startAgentSession,
    drainAgentOutput,
    onSessionStarted,
    onOutputApplied,
    setStatus: (message) => statuses.push(message),
    errorMessage: (error) => error instanceof Error ? error.message : String(error),
  });

  return {
    controller,
    get workspace(): AgentWorkspaceState {
      return workspace;
    },
    set workspace(next: AgentWorkspaceState) {
      workspace = next;
    },
    get connection() {
      return connection;
    },
    set connection(next: AgentConnectionSnapshot) {
      connection = next;
    },
    get channelOutput() {
      return channelOutput;
    },
    statuses,
    detectRemoteCodex,
    startAgentSession,
    drainAgentOutput,
    onSessionStarted,
    onOutputApplied,
  };
}

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("agentProcessController", () => {
  it("detects remote Codex once and reuses a ready discovery", async () => {
    const app = harness({ withSession: false });

    expect(await app.controller.detectIfNeeded()).toBe(true);
    expect(await app.controller.detectIfNeeded()).toBe(true);

    expect(app.detectRemoteCodex).toHaveBeenCalledTimes(1);
    expect(app.workspace.discovery).toMatchObject({
      status: "ready",
      connectionId: "conn-1",
      path: "/usr/bin/codex",
    });
  });

  it("records discovery failures without starting a process", async () => {
    const app = harness();
    app.detectRemoteCodex.mockRejectedValueOnce(new Error("probe failed"));

    expect(await app.controller.ensureSessionStarted("agent-1")).toBe(false);

    expect(app.workspace.discovery.status).toBe("failed");
    expect(app.workspace.discovery.message).toBe("probe failed");
    expect(app.startAgentSession).not.toHaveBeenCalled();
  });

  it("ignores a late discovery response after workspace reset", async () => {
    const app = harness({ withSession: false });
    let resolveDetection: ((value: RemoteCodexDetection) => void) | undefined;
    app.detectRemoteCodex.mockImplementationOnce(async () => new Promise((resolve) => {
      resolveDetection = resolve;
    }));
    const detecting = app.controller.detectIfNeeded();
    await flushPromises();

    app.controller.resetWorkspace();
    app.connection = { connectionId: "conn-2", hostAlias: "prod" };
    resolveDetection?.(detection());

    expect(await detecting).toBe(false);
    expect(app.workspace.discovery.status).toBe("unknown");
  });

  it("detects, starts, drains, and bootstraps one session", async () => {
    const app = harness();

    expect(await app.controller.ensureSessionStarted("agent-1")).toBe(true);

    expect(app.startAgentSession).toHaveBeenCalledWith(
      "conn-1",
      "/work",
      expect.any(Function),
    );
    expect(app.drainAgentOutput).toHaveBeenCalledWith("backend-1", 0);
    expect(app.onSessionStarted).toHaveBeenCalledWith("agent-1", "backend-1");
    expect(app.workspace.sessionsById["agent-1"]).toMatchObject({
      backendAgentId: "backend-1",
      status: "running",
    });
  });

  it("recovers output emitted before the backend id is attached", async () => {
    const app = harness();
    app.startAgentSession.mockImplementationOnce(async (
      _connectionId,
      _cwd,
      onOutput,
    ) => {
      onOutput(output(1, "early\n"));
      return { agentId: "backend-1", snapshot: backendSnapshot() };
    });
    app.drainAgentOutput.mockResolvedValueOnce(drain([output(1, "early\n")]));

    expect(await app.controller.startSession("agent-1")).toBe(true);

    expect(app.workspace.sessionsById["agent-1"].outputs).toEqual([
      { serial: 1, stream: "stderr", data: "early\n" },
    ]);
    expect(app.onOutputApplied).toHaveBeenCalledTimes(1);
  });

  it("merges channel output with startup drain in serial order", async () => {
    const app = harness();
    let resolveDrain: ((value: AgentOutputDrain) => void) | undefined;
    app.drainAgentOutput.mockImplementationOnce(async () => new Promise((resolve) => {
      resolveDrain = resolve;
    }));
    const starting = app.controller.startSession("agent-1");
    await flushPromises();
    const channelOutput = app.channelOutput;
    if (!channelOutput) throw new Error("expected output channel");

    channelOutput(output(2, "second\n"));
    expect(app.workspace.sessionsById["agent-1"].outputs).toEqual([]);
    resolveDrain?.(drain([
      output(1, "first\n"),
      output(2, "second\n"),
    ]));
    expect(await starting).toBe(true);

    expect(app.workspace.sessionsById["agent-1"].outputs).toEqual([
      { serial: 1, stream: "stderr", data: "first\n" },
      { serial: 2, stream: "stderr", data: "second\n" },
    ]);
    expect(app.onOutputApplied).toHaveBeenCalledTimes(2);
  });

  it("applies channel output once and rejects duplicate serials", async () => {
    const app = harness();
    await app.controller.startSession("agent-1");
    const channelOutput = app.channelOutput;
    if (!channelOutput) throw new Error("expected output channel");

    channelOutput(output(1));
    channelOutput(output(1));

    expect(app.workspace.sessionsById["agent-1"].lastOutputSerial).toBe(1);
    expect(app.workspace.sessionsById["agent-1"].outputs).toHaveLength(1);
    expect(app.onOutputApplied).toHaveBeenCalledTimes(1);
  });

  it("rejects a malformed process response", async () => {
    const app = harness();
    app.startAgentSession.mockResolvedValueOnce({
      agentId: "backend-1",
      snapshot: backendSnapshot({ connectionId: "conn-old" }),
    });

    expect(await app.controller.startSession("agent-1")).toBe(false);
    expect(app.workspace.sessionsById["agent-1"]).toMatchObject({
      backendAgentId: "",
      status: "failed",
      message: "Codex process did not match the current session",
    });
  });

  it("does not start a session owned by another connection", async () => {
    const app = harness();
    app.connection = { connectionId: "conn-2", hostAlias: "prod" };

    expect(await app.controller.startSession("agent-1")).toBe(false);
    expect(app.startAgentSession).not.toHaveBeenCalled();
    expect(app.statuses.at(-1)).toBe("Codex session belongs to another connection");
  });

  it("ignores a late process response after connection reset", async () => {
    const app = harness();
    let resolveStart: ((value: {
      agentId: string;
      snapshot: AgentSnapshot;
    }) => void) | undefined;
    app.startAgentSession.mockImplementationOnce(async () => new Promise((resolve) => {
      resolveStart = resolve;
    }));
    const starting = app.controller.startSession("agent-1");
    await flushPromises();

    app.controller.resetWorkspace();
    app.connection = { connectionId: "conn-2", hostAlias: "prod" };
    resolveStart?.({ agentId: "backend-1", snapshot: backendSnapshot() });

    expect(await starting).toBe(false);
    expect(app.workspace.sessionOrder).toEqual([]);
    expect(app.onSessionStarted).not.toHaveBeenCalled();
  });

  it("drains final output before applying process exit", async () => {
    const app = harness();
    await app.controller.startSession("agent-1");
    app.drainAgentOutput.mockResolvedValueOnce(drain([output(2, "final\n")]));

    expect(await app.controller.handleExit({
      agentId: "backend-1",
      code: 1,
      message: "Codex exited with code 1",
    })).toBe(true);

    expect(app.drainAgentOutput).toHaveBeenLastCalledWith("backend-1", 0);
    expect(app.workspace.sessionsById["agent-1"]).toMatchObject({
      status: "failed",
      message: "Codex exited with code 1",
      lastOutputSerial: 2,
    });
    expect(app.statuses.at(-1)).toBe("Codex exited with code 1");

    app.channelOutput?.(output(3, "late\n"));
    expect(app.workspace.sessionsById["agent-1"].lastOutputSerial).toBe(2);
  });

  it("does not bootstrap when the process exits during startup drain", async () => {
    const app = harness();
    let resolveDrain: ((value: AgentOutputDrain) => void) | undefined;
    app.drainAgentOutput.mockImplementationOnce(async () => new Promise((resolve) => {
      resolveDrain = resolve;
    }));
    const starting = app.controller.startSession("agent-1");
    await flushPromises();
    const exiting = app.controller.handleExit({
      agentId: "backend-1",
      code: 1,
      message: "Codex exited during startup",
    });

    resolveDrain?.(drain());
    expect(await starting).toBe(false);
    expect(await exiting).toBe(true);

    expect(app.onSessionStarted).not.toHaveBeenCalled();
    expect(app.workspace.sessionsById["agent-1"].status).toBe("failed");
  });

  it("ignores output and exits for unknown backend processes", async () => {
    const app = harness();

    expect(app.controller.handleOutput({ ...output(1), agentId: "unknown" })).toBe(false);
    expect(await app.controller.handleExit({
      agentId: "unknown",
      code: 0,
      message: "done",
    })).toBe(false);

    expect(app.onOutputApplied).not.toHaveBeenCalled();
    expect(app.drainAgentOutput).not.toHaveBeenCalled();
  });
});
