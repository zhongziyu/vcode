import { describe, expect, it } from "vitest";
import {
  createAppOperationState,
  type AppOperationState,
} from "./appOperation";
import { createAppOperationController } from "./appOperationController";

function createHarness() {
  let state = createAppOperationState();
  const statuses: string[] = [];
  const controller = createAppOperationController({
    getState: () => state,
    setState: (nextState) => {
      state = nextState;
    },
    setStatus: (message) => {
      statuses.push(message);
    },
  });

  return {
    controller,
    statuses,
    get state(): AppOperationState {
      return state;
    },
  };
}

describe("appOperationController", () => {
  it("reports idle state without publishing a status", () => {
    const app = createHarness();

    expect(app.controller.isBusy()).toBe(false);
    expect(app.controller.busyMessage()).toBe("");
    expect(app.statuses).toEqual([]);
  });

  it("starts an operation and exposes its busy state", () => {
    const app = createHarness();

    const token = app.controller.start(
      "creatingEntry",
      "creating /work/main.py",
    );

    expect(token).toEqual({ kind: "creatingEntry", generation: 1 });
    expect(app.state.current).toEqual({
      kind: "creatingEntry",
      label: "creating /work/main.py",
    });
    expect(app.controller.isBusy()).toBe(true);
    expect(app.controller.busyMessage()).toBe("Wait for creating /work/main.py");
    expect(app.statuses).toEqual([]);
  });

  it("rejects a second operation with the active operation message", () => {
    const app = createHarness();
    const first = app.controller.start(
      "creatingEntry",
      "creating /work/logs",
    );
    const stateAfterFirst = app.state;

    expect(app.controller.start("deletingEntry", "deleting app.py")).toBeNull();
    expect(app.state).toBe(stateAfterFirst);
    expect(app.statuses).toEqual(["Wait for creating /work/logs"]);
    expect(first).not.toBeNull();
  });

  it("uses the generic busy message when the active label is empty", () => {
    const app = createHarness();

    app.controller.start("connecting");
    app.controller.start("deletingEntry", "deleting /work");

    expect(app.statuses).toEqual(["Wait for the current operation"]);
  });

  it("replaces only the current token", () => {
    const app = createHarness();
    const started = app.controller.start("connecting", "connecting to dev");
    if (!started) {
      throw new Error("expected operation token");
    }

    expect(
      app.controller.replace(
        { kind: "connecting", generation: started.generation + 1 },
        "stoppingConnection",
      ),
    ).toBeNull();
    expect(app.state.current?.kind).toBe("connecting");

    const replaced = app.controller.replace(
      started,
      "stoppingConnection",
      "stopping connection to dev",
    );

    expect(replaced).toEqual({
      kind: "stoppingConnection",
      generation: 2,
    });
    expect(app.state.current).toEqual({
      kind: "stoppingConnection",
      label: "stopping connection to dev",
    });
  });

  it("ignores stale finish calls and finishes the current operation", () => {
    const app = createHarness();
    const started = app.controller.start("connecting");
    if (!started) {
      throw new Error("expected operation token");
    }
    const replaced = app.controller.replace(started, "disconnecting");
    if (!replaced) {
      throw new Error("expected replacement token");
    }

    expect(app.controller.finish(started)).toBe(false);
    expect(app.controller.isBusy()).toBe(true);
    expect(app.controller.finish(replaced)).toBe(true);
    expect(app.controller.isBusy()).toBe(false);
    expect(app.state.current).toBeNull();
  });

  it("ignores null replacement and finish tokens", () => {
    const app = createHarness();
    const state = app.state;

    expect(app.controller.replace(null, "disconnecting")).toBeNull();
    expect(app.controller.finish(null)).toBe(false);
    expect(app.state).toBe(state);
    expect(app.statuses).toEqual([]);
  });
});
