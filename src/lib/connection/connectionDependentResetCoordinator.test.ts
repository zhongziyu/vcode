import { describe, expect, it, vi } from "vitest";
import {
  ConnectionDependentResetError,
  createConnectionDependentResetCoordinator,
  type ConnectionDependentResetCoordinatorOptions,
  type ConnectionDependentResetStep,
} from "./connectionDependentResetCoordinator";

const expectedOrder: ConnectionDependentResetStep[] = [
  "entry mutation",
  "delete workspace",
  "Agent panel",
  "file open",
  "file persistence",
  "dirty-file prompt",
  "download workspace",
  "Terminal workspace",
  "Agent process",
  "file view",
];

function createHarness(failingSteps: ConnectionDependentResetStep[] = []) {
  const calls: ConnectionDependentResetStep[] = [];
  const failures = new Set(failingSteps);
  const reset = (step: ConnectionDependentResetStep) => vi.fn(() => {
    calls.push(step);
    if (failures.has(step)) {
      throw new Error(`${step} failed`);
    }
  });
  const actions = {
    resetEntryMutation: reset("entry mutation"),
    resetDeleteWorkspace: reset("delete workspace"),
    resetDownloadWorkspace: reset("download workspace"),
    invalidateAgentPanel: reset("Agent panel"),
    resetFileOpen: reset("file open"),
    resetFilePersistence: reset("file persistence"),
    resetDirtyFile: reset("dirty-file prompt"),
    resetTerminalWorkspace: reset("Terminal workspace"),
    resetAgentProcess: reset("Agent process"),
    clearFileView: reset("file view"),
  } satisfies ConnectionDependentResetCoordinatorOptions;
  const coordinator = createConnectionDependentResetCoordinator(actions);

  return { coordinator, actions, calls };
}

describe("connectionDependentResetCoordinator", () => {
  it("invalidates connection-owned features in the safety order", () => {
    const app = createHarness();

    app.coordinator.reset();

    expect(app.calls).toEqual(expectedOrder);
    expect(app.calls.indexOf("Agent panel")).toBeLessThan(
      app.calls.indexOf("Agent process"),
    );
    expect(app.calls.indexOf("dirty-file prompt")).toBeLessThan(
      app.calls.indexOf("file view"),
    );
  });

  it("runs every reset step before reporting one failure", () => {
    const app = createHarness(["file persistence"]);

    expect(() => app.coordinator.reset()).toThrow(
      "Connection reset incomplete: file persistence",
    );
    expect(app.calls).toEqual(expectedOrder);
    expect(app.actions.clearFileView).toHaveBeenCalledOnce();
  });

  it("preserves every failure and its original error", () => {
    const app = createHarness(["delete workspace", "Agent process"]);

    let caught: unknown;
    try {
      app.coordinator.reset();
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ConnectionDependentResetError);
    const resetError = caught as ConnectionDependentResetError;
    expect(resetError.message).toBe(
      "Connection reset incomplete: delete workspace, Agent process",
    );
    expect(resetError.failures.map(({ step }) => step)).toEqual([
      "delete workspace",
      "Agent process",
    ]);
    expect(resetError.failures.map(({ error }) => (error as Error).message)).toEqual([
      "delete workspace failed",
      "Agent process failed",
    ]);
    expect(app.calls).toEqual(expectedOrder);
  });

  it("can reset a replacement connection workspace again", () => {
    const app = createHarness();

    app.coordinator.reset();
    app.coordinator.reset();

    expect(app.calls).toEqual([...expectedOrder, ...expectedOrder]);
    for (const action of Object.values(app.actions)) {
      expect(action).toHaveBeenCalledTimes(2);
    }
  });
});
