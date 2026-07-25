import { describe, expect, it, vi } from "vitest";
import {
  createTerminalSessionController,
  normalizeTerminalSize,
  TERMINAL_START_TIMEOUT_MESSAGE,
  type TerminalSessionTimerId,
} from "./terminalSessionController";
import {
  createTerminalSessionState,
  type TerminalSessionDrain,
  type TerminalSessionStarted,
  type TerminalSessionState,
} from "./terminalSessionModel";
import type { TerminalOutputChunk } from "./terminalOutputModel";

type TestOutputChannel = {
  requestId: number;
  emit: (payload: TerminalOutputChunk) => void;
};

function startedSnapshot(terminalId = "term-1") {
  return {
    terminalId,
    connectionId: "conn-1",
    hostAlias: "dev",
    phase: "running" as const,
    message: "Connected: dev",
  };
}

function stoppedDrain(terminalId = "term-1"): TerminalSessionDrain {
  return {
    terminalId,
    outputs: [],
    snapshot: {
      ...startedSnapshot(terminalId),
      phase: "stopped",
      message: "Exited",
    },
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((innerResolve, innerReject) => {
    resolve = innerResolve;
    reject = innerReject;
  });

  return {
    promise,
    resolve,
    reject,
  };
}

function createHarness() {
  let session: TerminalSessionState = createTerminalSessionState();
  const statuses: string[] = [];
  const resetInput = vi.fn();
  const startTerminal = vi.fn<
    (
      connectionId: string,
      cols: number,
      rows: number,
      outputChannel: TestOutputChannel,
    ) => Promise<TerminalSessionStarted>
  >(async () => ({
    terminalId: "term-1",
    snapshot: startedSnapshot(),
  }));
  const stopTerminal = vi.fn(async () => ({ message: "Stopped" }));
  const resizeTerminal = vi.fn(async () => ({}));
  const drainTerminalOutput = vi.fn(async () => stoppedDrain());
  const channels: TestOutputChannel[] = [];
  const timers: Array<{
    id: number;
    callback: () => void;
    delayMs: number;
    cleared: boolean;
  }> = [];
  let nextTimerId = 1;

  const controller = createTerminalSessionController<TestOutputChannel>({
    getSession: () => session,
    setSession: (nextSession) => {
      session = nextSession;
    },
    getConnection: () => ({
      connectionId: "conn-1",
      hostAlias: "dev",
    }),
    setStatus: (message) => {
      statuses.push(message);
    },
    resetInput,
    createOutputChannel: (requestId, onOutput) => {
      const channel = {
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
    clearTimeout: (timerId: TerminalSessionTimerId) => {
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
    get session() {
      return session;
    },
    statuses,
    resetInput,
    startTerminal,
    stopTerminal,
    resizeTerminal,
    drainTerminalOutput,
    channels,
    timers,
    runTimer,
    controller,
  };
}

describe("terminalSessionController", () => {
  it("normalizes terminal sizes before backend calls", () => {
    expect(normalizeTerminalSize(10.7, 2.1)).toEqual({
      cols: 20,
      rows: 5,
    });
    expect(normalizeTerminalSize(120.9, 33.9)).toEqual({
      cols: 120,
      rows: 33,
    });
  });

  it("opens a connected panel and resets runtime when the session generation changes", () => {
    const harness = createHarness();

    harness.controller.togglePanel();

    expect(harness.session.panel).toMatchObject({
      open: true,
      connectionId: "conn-1",
      status: "ready",
    });
    expect(harness.resetInput).toHaveBeenCalledTimes(1);
    expect(harness.statuses).toEqual(["Ready: dev"]);
  });

  it("starts a terminal, clears the timeout, resets input, and schedules recovery", async () => {
    const harness = createHarness();
    harness.controller.togglePanel();

    await harness.controller.startPanelSession(10.8, 4.4);

    expect(harness.startTerminal).toHaveBeenCalledWith(
      "conn-1",
      20,
      5,
      harness.channels[0],
    );
    expect(harness.timers[0]).toMatchObject({
      delayMs: 5000,
      cleared: true,
    });
    expect(harness.session.panel).toMatchObject({
      terminalId: "term-1",
      status: "running",
      message: "Connected: dev",
    });
    expect(harness.resetInput).toHaveBeenCalledTimes(2);
    expect(harness.statuses).toEqual([
      "Ready: dev",
      "Starting: dev",
      "Connected: dev",
    ]);
    expect(harness.timers[1]).toMatchObject({
      delayMs: 0,
      cleared: false,
    });
  });

  it("marks start timeout stale responses and stops orphan backend terminals", async () => {
    const harness = createHarness();
    const deferred = createDeferred<TerminalSessionStarted>();
    harness.startTerminal.mockReturnValueOnce(deferred.promise);
    harness.controller.togglePanel();

    const startPromise = harness.controller.startPanelSession(80, 24);
    harness.runTimer(0);

    expect(harness.session.panel).toMatchObject({
      status: "failed",
      message: TERMINAL_START_TIMEOUT_MESSAGE,
    });
    expect(harness.statuses.at(-1)).toBe(TERMINAL_START_TIMEOUT_MESSAGE);

    deferred.resolve({
      terminalId: "term-1",
      snapshot: startedSnapshot(),
    });
    await startPromise;

    expect(harness.stopTerminal).toHaveBeenCalledWith("term-1");
    expect(harness.session.panel.status).toBe("failed");
  });

  it("keeps channel output guarded by the active start request", async () => {
    const harness = createHarness();
    harness.controller.togglePanel();
    await harness.controller.startPanelSession(80, 24);

    harness.channels[0].emit({
      terminalId: "term-1",
      serial: 1,
      data: "hello",
    });
    expect(harness.session.output?.data).toBe("hello");

    await harness.controller.closePanel();
    harness.channels[0].emit({
      terminalId: "term-1",
      serial: 2,
      data: "ignored",
    });

    expect(harness.session.output).toBeNull();
  });

  it("runs one recovery drain and applies stopped snapshots", async () => {
    const harness = createHarness();
    harness.controller.togglePanel();
    await harness.controller.startPanelSession(80, 24);
    harness.drainTerminalOutput.mockResolvedValueOnce({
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

    harness.runTimer(1);
    await Promise.resolve();

    expect(harness.drainTerminalOutput).toHaveBeenCalledWith("term-1", 0);
    expect(harness.session.output?.data).toBe("ab");
    expect(harness.session.panel).toMatchObject({
      terminalId: "",
      status: "stopped",
      message: "Exited",
    });
    expect(harness.statuses.at(-1)).toBe("Exited");
  });

  it("closes the panel and stops the active backend terminal", async () => {
    const harness = createHarness();
    harness.controller.togglePanel();
    await harness.controller.startPanelSession(80, 24);

    await harness.controller.closePanel();

    expect(harness.stopTerminal).toHaveBeenCalledWith("term-1");
    expect(harness.session.panel.open).toBe(false);
    expect(harness.session.output).toBeNull();
    expect(harness.resetInput).toHaveBeenCalledTimes(3);
    expect(harness.statuses.at(-1)).toBe("Terminal closed");
  });

  it("resizes only running terminals", async () => {
    const harness = createHarness();
    await harness.controller.resizeView(100, 40);
    expect(harness.resizeTerminal).not.toHaveBeenCalled();

    harness.controller.togglePanel();
    await harness.controller.startPanelSession(80, 24);
    await harness.controller.resizeView(100.9, 40.9);

    expect(harness.resizeTerminal).toHaveBeenCalledWith("term-1", 100, 40);
  });

  it("marks current terminal failed on input errors", async () => {
    const harness = createHarness();
    harness.controller.togglePanel();
    await harness.controller.startPanelSession(80, 24);

    harness.controller.handleInputError("term-1", "write failed");

    expect(harness.session.panel).toMatchObject({
      terminalId: "",
      status: "failed",
      message: "write failed",
    });
    expect(harness.statuses.at(-1)).toBe("write failed");
  });
});
