import { describe, expect, it } from "vitest";
import {
  appOperationBusyMessage,
  beginAppOperation,
  createAppOperationState,
  finishAppOperation,
  isAppOperationBusy,
  isAppOperationCurrent,
  replaceAppOperation,
} from "./appOperation";

describe("appOperation", () => {
  it("starts idle", () => {
    const state = createAppOperationState();

    expect(state).toEqual({
      generation: 0,
      current: null,
    });
    expect(isAppOperationBusy(state)).toBe(false);
    expect(appOperationBusyMessage(state)).toBe("");
  });

  it("starts an operation and blocks a second operation", () => {
    const started = beginAppOperation(createAppOperationState(), "creatingEntry", "creating /tmp/app.py");

    expect(started.kind).toBe("started");
    if (started.kind !== "started") {
      throw new Error("expected started operation");
    }

    expect(started.state).toEqual({
      generation: 1,
      current: {
        kind: "creatingEntry",
        label: "creating /tmp/app.py",
      },
    });
    expect(started.token).toEqual({
      kind: "creatingEntry",
      generation: 1,
    });
    expect(isAppOperationBusy(started.state)).toBe(true);
    expect(appOperationBusyMessage(started.state)).toBe("Wait for creating /tmp/app.py");

    expect(beginAppOperation(started.state, "deletingEntry", "deleting /tmp/other.py")).toEqual({
      kind: "busy",
      state: started.state,
      active: {
        kind: "creatingEntry",
        label: "creating /tmp/app.py",
      },
    });
  });

  it("finishes only the matching operation token", () => {
    const started = beginAppOperation(createAppOperationState(), "deletingEntry", "deleting /tmp/app.py");
    if (started.kind !== "started") {
      throw new Error("expected started operation");
    }

    expect(
      finishAppOperation(started.state, { kind: "creatingEntry", generation: started.token.generation }),
    ).toEqual({
      kind: "stale",
      state: started.state,
    });

    const finished = finishAppOperation(started.state, started.token);

    expect(finished.kind).toBe("finished");
    expect(finished.state.current).toBeNull();
    expect(isAppOperationCurrent(finished.state, started.token)).toBe(false);
  });

  it("replaces only the matching active operation", () => {
    const started = beginAppOperation(createAppOperationState(), "connecting", "connecting to dev");
    if (started.kind !== "started") {
      throw new Error("expected started operation");
    }

    expect(
      replaceAppOperation(
        started.state,
        { kind: "creatingEntry", generation: started.token.generation },
        "stoppingConnection",
        "stopping connection to dev",
      ),
    ).toEqual({
      kind: "stale",
      state: started.state,
    });

    const replaced = replaceAppOperation(
      started.state,
      started.token,
      "stoppingConnection",
      "stopping connection to dev",
    );

    expect(replaced.kind).toBe("replaced");
    if (replaced.kind !== "replaced") {
      throw new Error("expected replaced operation");
    }

    expect(replaced.state.current).toEqual({
      kind: "stoppingConnection",
      label: "stopping connection to dev",
    });
    expect(replaced.token).toEqual({
      kind: "stoppingConnection",
      generation: 2,
    });
    expect(finishAppOperation(replaced.state, started.token).kind).toBe("stale");
    expect(finishAppOperation(replaced.state, replaced.token).kind).toBe("finished");
  });
});
