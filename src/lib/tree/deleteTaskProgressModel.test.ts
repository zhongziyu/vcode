import { describe, expect, it } from "vitest";
import type { DeleteTaskPhase, DeleteTaskSnapshot } from "../api/api";
import {
  canCancelDeleteTask,
  deleteTaskProgressLabel,
  isDeleteTaskTerminal,
} from "./deleteTaskProgressModel";

function snapshot(phase: DeleteTaskPhase, overrides: Partial<DeleteTaskSnapshot> = {}): DeleteTaskSnapshot {
  return {
    taskId: "task-1",
    connectionId: "connection-1",
    rootPath: "/work/output",
    phase,
    progress: {
      scannedEntries: 12,
      plannedFiles: 8,
      plannedDirectories: 3,
      plannedSymlinks: 1,
      deletedFiles: 5,
      deletedDirectories: 2,
      currentPath: null,
    },
    cancelRequested: false,
    error: null,
    ...overrides,
  };
}

describe("deleteTaskProgressModel", () => {
  it("formats task progress labels", () => {
    expect(deleteTaskProgressLabel(null)).toBe("");
    expect(deleteTaskProgressLabel(snapshot("queued"))).toBe("Queued");
    expect(deleteTaskProgressLabel(snapshot("scanning"))).toBe("Scanning... 12 entries");
    expect(deleteTaskProgressLabel(snapshot("readyToDelete"))).toBe("Ready to delete 12 entries");
    expect(deleteTaskProgressLabel(snapshot("deleting"))).toBe("Deleting... 7 / 12");
    expect(deleteTaskProgressLabel(snapshot("canceling"))).toBe("Canceling... 7 / 12");
    expect(deleteTaskProgressLabel(snapshot("completed"))).toBe("Deleted 12 entries");
    expect(deleteTaskProgressLabel(snapshot("canceled"))).toBe("Canceled at 7 / 12");
    expect(deleteTaskProgressLabel(snapshot("failed"))).toBe("Failed");
  });

  it("marks cancelable and terminal phases", () => {
    expect(canCancelDeleteTask(snapshot("queued"))).toBe(true);
    expect(canCancelDeleteTask(snapshot("deleting"))).toBe(true);
    expect(canCancelDeleteTask(snapshot("deleting", { cancelRequested: true }))).toBe(false);
    expect(canCancelDeleteTask(snapshot("canceling"))).toBe(false);
    expect(canCancelDeleteTask(snapshot("completed"))).toBe(false);

    expect(isDeleteTaskTerminal(snapshot("deleting"))).toBe(false);
    expect(isDeleteTaskTerminal(snapshot("completed"))).toBe(true);
    expect(isDeleteTaskTerminal(snapshot("canceled"))).toBe(true);
    expect(isDeleteTaskTerminal(snapshot("failed"))).toBe(true);
  });
});
