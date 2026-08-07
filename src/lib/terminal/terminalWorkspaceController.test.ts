import { describe, expect, it, vi } from "vitest";
import {
  createTerminalWorkspaceController,
  type TerminalWorkspaceController,
} from "./terminalWorkspaceController";
import {
  createTerminalWorkspaceState,
  type TerminalWorkspaceState,
} from "./terminalWorkspaceModel";
import type { TerminalSessionDrain, TerminalSessionStarted } from "./terminalSessionModel";
import type { TerminalOutputChunk } from "./terminalOutputModel";

type TestOutputChannel = {
  sessionId: string;
  requestId: number;
  emit: (payload: TerminalOutputChunk) => void;
};

function startedSnapshot(terminalId: string) {
  return {
    terminalId,
    connectionId: "conn-1",
    hostAlias: "dev",
    phase: "running" as const,
    message: "Connected: dev",
  };
}

function createHarness() {
  let workspace: TerminalWorkspaceState = createTerminalWorkspaceState();
  const statuses: string[] = [];
  const channels: TestOutputChannel[] = [];
  const timers: Array<{
    id: number;
    callback: () => void;
    delayMs: number;
    cleared: boolean;
  }> = [];
  let nextTimerId = 1;
  let nextBackendTerminal = 1;

  const startTerminal = vi.fn<
    (
      connectionId: string,
      cwd: string,
      cols: number,
      rows: number,
      outputChannel: TestOutputChannel,
    ) => Promise<TerminalSessionStarted>
  >(async () => {
    const terminalId = `backend-${nextBackendTerminal}`;
    nextBackendTerminal += 1;
    return {
      terminalId,
      snapshot: startedSnapshot(terminalId),
    };
  });
  const stopTerminal = vi.fn(async () => ({ message: "Stopped" }));
  const resizeTerminal = vi.fn(async () => ({}));
  const writeTerminal = vi.fn(async () => {});
  const drainTerminalOutput = vi.fn(async (terminalId: string): Promise<TerminalSessionDrain> => ({
    terminalId,
    outputs: [],
    snapshot: {
      ...startedSnapshot(terminalId),
      phase: "running",
    },
  }));

  const controller: TerminalWorkspaceController =
    createTerminalWorkspaceController<TestOutputChannel>({
      getWorkspace: () => workspace,
      setWorkspace: (nextWorkspace) => {
        workspace = nextWorkspace;
      },
      getConnection: () => ({
        connectionId: "conn-1",
        hostAlias: "dev",
      }),
      setStatus: (message) => {
        statuses.push(message);
      },
      createOutputChannel: (sessionId, requestId, onOutput) => {
        const channel = {
          sessionId,
          requestId,
          emit: onOutput,
        };
        channels.push(channel);
        return channel;
      },
      startTerminal,
      stopTerminal,
      resizeTerminal,
      drainTerminalOutput,
      writeTerminal,
      getDefaultCwd: () => "/work/project",
      setTimeout: (callback, delayMs) => {
        const id = nextTimerId;
        nextTimerId += 1;
        timers.push({
          id,
          callback,
          delayMs,
          cleared: false,
        });
        return id;
      },
      clearTimeout: (timerId) => {
        const timer = timers.find((candidate) => candidate.id === timerId);
        if (timer) {
          timer.cleared = true;
        }
      },
    });

  function runTimer(index: number) {
    const timer = timers[index];
    if (!timer || timer.cleared) {
      return;
    }

    timer.callback();
  }

  return {
    get workspace() {
      return workspace;
    },
    statuses,
    channels,
    timers,
    runTimer,
    startTerminal,
    stopTerminal,
    resizeTerminal,
    writeTerminal,
    drainTerminalOutput,
    controller,
  };
}

describe("terminalWorkspaceController", () => {
  it("creates a first terminal when toggled with no existing sessions", () => {
    const harness = createHarness();

    harness.controller.toggleVisibilityOrCreate();

    expect(harness.workspace).toMatchObject({
      visible: true,
      activeSessionId: "terminal-1",
      sessionOrder: ["terminal-1"],
    });
    expect(harness.workspace.sessionsById["terminal-1"].state.panel).toMatchObject({
      open: true,
      status: "ready",
    });
    expect(harness.statuses).toEqual(["Ready: dev"]);
    expect(harness.stopTerminal).not.toHaveBeenCalled();
  });

  it("toggles visibility for existing terminals without stopping them", () => {
    const harness = createHarness();
    harness.controller.createTerminal();

    harness.controller.toggleVisibilityOrCreate();
    harness.controller.toggleVisibilityOrCreate();

    expect(harness.workspace.visible).toBe(true);
    expect(harness.workspace.sessionOrder).toEqual(["terminal-1"]);
    expect(harness.stopTerminal).not.toHaveBeenCalled();
    expect(harness.statuses.at(-2)).toBe("Terminal hidden");
    expect(harness.statuses.at(-1)).toBe("Terminal shown");
  });

  it("creates multiple sessions and starts each backend terminal from its ready event", async () => {
    const harness = createHarness();
    const firstSessionId = harness.controller.createTerminal();
    const secondSessionId = harness.controller.createTerminal();

    await harness.controller.handleReady(firstSessionId, 80, 24);
    await harness.controller.handleReady(secondSessionId, 100, 30);

    expect(harness.workspace.activeSessionId).toBe(secondSessionId);
    expect(harness.startTerminal).toHaveBeenNthCalledWith(
      1,
      "conn-1",
      "/work/project",
      80,
      24,
      harness.channels[0],
    );
    expect(harness.startTerminal).toHaveBeenNthCalledWith(
      2,
      "conn-1",
      "/work/project",
      100,
      30,
      harness.channels[1],
    );
    expect(harness.workspace.sessionsById[firstSessionId].state.panel.terminalId).toBe("backend-1");
    expect(harness.workspace.sessionsById[secondSessionId].state.panel.terminalId).toBe("backend-2");
  });

  it("starts terminals with an explicit cwd when requested", async () => {
    const harness = createHarness();
    const sessionId = harness.controller.createTerminal("/work/output");

    await harness.controller.handleReady(sessionId, 80, 24);

    expect(harness.workspace.sessionsById[sessionId].cwd).toBe("/work/output");
    expect(harness.startTerminal).toHaveBeenCalledWith(
      "conn-1",
      "/work/output",
      80,
      24,
      harness.channels[0],
    );
  });

  it("falls back to the default cwd when a UI event is passed accidentally", async () => {
    const harness = createHarness();
    const sessionId = harness.controller.createTerminal({} as unknown as string);

    await harness.controller.handleReady(sessionId, 80, 24);

    expect(harness.workspace.sessionsById[sessionId].cwd).toBe("/work/project");
    expect(harness.startTerminal).toHaveBeenCalledWith(
      "conn-1",
      "/work/project",
      80,
      24,
      harness.channels[0],
    );
  });

  it("routes channel output to the matching workspace session", async () => {
    const harness = createHarness();
    const firstSessionId = harness.controller.createTerminal();
    const secondSessionId = harness.controller.createTerminal();
    await harness.controller.handleReady(firstSessionId, 80, 24);
    await harness.controller.handleReady(secondSessionId, 80, 24);

    harness.channels[1].emit({
      terminalId: "backend-2",
      serial: 1,
      data: "second",
    });

    expect(harness.workspace.sessionsById[firstSessionId].state.output).toBeNull();
    expect(harness.workspace.sessionsById[secondSessionId].state.output?.data).toBe("second");
  });

  it("routes input through the selected session queue", async () => {
    const harness = createHarness();
    const firstSessionId = harness.controller.createTerminal();
    await harness.controller.handleReady(firstSessionId, 80, 24);

    harness.controller.writeData(firstSessionId, "pwd\r");
    await Promise.resolve();
    await Promise.resolve();

    expect(harness.writeTerminal).toHaveBeenCalledWith("backend-1", "pwd\r");
  });

  it("updates process titles for the matching workspace session", async () => {
    const harness = createHarness();
    const firstSessionId = harness.controller.createTerminal();
    const secondSessionId = harness.controller.createTerminal();
    await harness.controller.handleReady(firstSessionId, 80, 24);
    await harness.controller.handleReady(secondSessionId, 80, 24);

    harness.controller.handleProcessTitle(secondSessionId, "zsh");
    harness.controller.handleProcessTitle(firstSessionId, "zzy@dev: ~/project");

    expect(harness.workspace.sessionsById[firstSessionId].state.panel.processTitle).toBe("");
    expect(harness.workspace.sessionsById[secondSessionId].state.panel.processTitle).toBe("zsh");
  });

  it("kills only the requested terminal and keeps remaining sessions available", async () => {
    const harness = createHarness();
    const firstSessionId = harness.controller.createTerminal();
    const secondSessionId = harness.controller.createTerminal();
    await harness.controller.handleReady(firstSessionId, 80, 24);
    await harness.controller.handleReady(secondSessionId, 80, 24);

    await harness.controller.killTerminal(secondSessionId);

    expect(harness.stopTerminal).toHaveBeenCalledWith("backend-2");
    expect(harness.workspace.sessionOrder).toEqual([firstSessionId]);
    expect(harness.workspace.activeSessionId).toBe(firstSessionId);
    expect(harness.workspace.visible).toBe(true);
    expect(harness.statuses.at(-1)).toBe("Killed Terminal 2");
  });

  it("routes terminal exit events by backend terminal id", async () => {
    const harness = createHarness();
    const firstSessionId = harness.controller.createTerminal();
    const secondSessionId = harness.controller.createTerminal();
    await harness.controller.handleReady(firstSessionId, 80, 24);
    await harness.controller.handleReady(secondSessionId, 80, 24);
    harness.runTimer(1);
    harness.runTimer(3);
    await Promise.resolve();
    harness.drainTerminalOutput.mockClear();
    harness.drainTerminalOutput.mockResolvedValueOnce({
      terminalId: "backend-1",
      outputs: [{ terminalId: "backend-1", serial: 1, data: "bye" }],
      snapshot: {
        ...startedSnapshot("backend-1"),
        phase: "stopped",
        message: "Exited",
      },
    });

    harness.controller.handleExit({
      terminalId: "backend-1",
    });
    harness.runTimer(4);
    await Promise.resolve();

    expect(harness.drainTerminalOutput).toHaveBeenCalledWith("backend-1", 0);
    expect(harness.workspace.sessionsById[firstSessionId].state.output?.data).toBe("bye");
    expect(harness.workspace.sessionsById[firstSessionId].state.panel.status).toBe("stopped");
    expect(harness.workspace.sessionsById[secondSessionId].state.panel.status).toBe("running");
  });

  it("ignores operations for missing sessions", async () => {
    const harness = createHarness();

    await harness.controller.handleReady("missing", 80, 24);
    harness.controller.writeData("missing", "pwd\r");
    await harness.controller.resizeView("missing", 80, 24);
    await harness.controller.killTerminal("missing");

    expect(harness.startTerminal).not.toHaveBeenCalled();
    expect(harness.writeTerminal).not.toHaveBeenCalled();
    expect(harness.resizeTerminal).not.toHaveBeenCalled();
    expect(harness.stopTerminal).not.toHaveBeenCalled();
  });
});
