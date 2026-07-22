import { describe, expect, it } from "vitest";
import type { DeleteTaskPhase, DeleteTaskSnapshot } from "../api/api";
import {
  canCancelDeleteTask,
  canConfirmDeleteTask,
  canStopDeleteTask,
  deleteTaskProgressLabel,
  formatDeleteTaskTopLevelCounts,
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
    expect(deleteTaskProgressLabel(snapshot("queued"))).toBe("Starting delete task...");
    expect(deleteTaskProgressLabel(snapshot("scanning"))).toBe(
      "Scanning top level... 9 files, 3 folders",
    );
    expect(
      deleteTaskProgressLabel(snapshot("scanning", {
        progress: {
          scannedEntries: 0,
          plannedFiles: 0,
          plannedDirectories: 0,
          plannedSymlinks: 0,
          deletedFiles: 0,
          deletedDirectories: 0,
          currentPath: null,
        },
      })),
    ).toBe("Scanning top level...");
    expect(deleteTaskProgressLabel(snapshot("readyToDelete"))).toBe(
      "Ready. Top level: 9 files, 3 folders",
    );
    expect(deleteTaskProgressLabel(snapshot("deleting"))).toBe("Deleting... 7 entries removed");
    expect(deleteTaskProgressLabel(snapshot("canceling"))).toBe(
      "Stop requested... 7 entries removed",
    );
    expect(deleteTaskProgressLabel(snapshot("completed"))).toBe(
      "Deleted 7 entries",
    );
    expect(deleteTaskProgressLabel(snapshot("canceled"))).toBe(
      "Stopped after deleting 7 entries",
    );
    expect(deleteTaskProgressLabel(snapshot("failed"))).toBe("Failed");
  });

  it("marks cancelable and terminal phases", () => {
    expect(canCancelDeleteTask(snapshot("queued"))).toBe(true);
    expect(canCancelDeleteTask(snapshot("readyToDelete"))).toBe(true);
    expect(canCancelDeleteTask(snapshot("deleting"))).toBe(true);
    expect(canCancelDeleteTask(snapshot("deleting", { cancelRequested: true }))).toBe(false);
    expect(canCancelDeleteTask(snapshot("canceling"))).toBe(false);
    expect(canCancelDeleteTask(snapshot("completed"))).toBe(false);

    expect(canStopDeleteTask(snapshot("scanning"))).toBe(true);
    expect(canStopDeleteTask(snapshot("readyToDelete"))).toBe(false);
    expect(canConfirmDeleteTask(snapshot("readyToDelete"))).toBe(true);
    expect(canConfirmDeleteTask(snapshot("readyToDelete", { cancelRequested: true }))).toBe(false);

    expect(isDeleteTaskTerminal(snapshot("deleting"))).toBe(false);
    expect(isDeleteTaskTerminal(snapshot("completed"))).toBe(true);
    expect(isDeleteTaskTerminal(snapshot("canceled"))).toBe(true);
    expect(isDeleteTaskTerminal(snapshot("failed"))).toBe(true);
  });

  it("formats top-level counts with symlinks grouped as file-like entries", () => {
    expect(formatDeleteTaskTopLevelCounts(snapshot("readyToDelete"))).toBe("9 files, 3 folders");
  });
});
