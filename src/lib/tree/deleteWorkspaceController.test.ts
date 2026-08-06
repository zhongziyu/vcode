import { describe, expect, it, vi } from "vitest";
import type {
  DeleteTaskPhase,
  DeleteTaskSnapshot,
  RemoteEntry,
} from "../api/api";
import {
  createDeleteWorkspaceController,
  createDeleteWorkspaceState,
  createDeleteWorkspaceViewState,
  type DeleteWorkspaceContext,
  type DeleteWorkspaceState,
} from "./deleteWorkspaceController";

function entry(
  kind: RemoteEntry["metadata"]["kind"] = "file",
  path = kind === "directory" ? "/work/output" : "/work/output.log",
): RemoteEntry {
  return {
    path,
    name: path.split("/").at(-1) ?? path,
    metadata: {
      kind,
      size: 10,
      mtimeMs: 1_000,
      permissions: 0o644,
      uid: null,
      gid: null,
    },
  };
}

function snapshot(
  phase: DeleteTaskPhase = "queued",
  overrides: Partial<DeleteTaskSnapshot> = {},
): DeleteTaskSnapshot {
  return {
    taskId: "delete-1",
    connectionId: "conn-1",
    rootPath: "/work/output",
    phase,
    progress: {
      scannedEntries: phase === "queued" ? 0 : 2,
      plannedFiles: 1,
      plannedDirectories: 1,
      plannedSymlinks: 0,
      deletedFiles: phase === "completed" ? 1 : 0,
      deletedDirectories: phase === "completed" ? 2 : 0,
      currentPath: null,
    },
    cancelRequested: phase === "canceling" || phase === "canceled",
    error: phase === "failed" ? "permission denied" : null,
    ...overrides,
  };
}

function harness() {
  let workspace = createDeleteWorkspaceState();
  let context: DeleteWorkspaceContext = { connectionId: "conn-1", busy: false };
  let nextTimerId = 1;
  const timers = new Map<number, { callback: () => void; delayMs: number }>();
  const statuses: string[] = [];
  const resolveDirtyBeforeDeleting = vi.fn(async () => true);
  const finishOperation = vi.fn(() => true);
  const deleteEntry = vi.fn(async (_connectionId: string, path: string) => entry("file", path));
  const startDeleteEntry = vi.fn(async () => ({
    taskId: "delete-1",
    snapshot: snapshot(),
  }));
  const confirmDeleteTask = vi.fn(async () => snapshot("deleting"));
  const getDeleteTask = vi.fn(async () => snapshot());
  const cancelDeleteTask = vi.fn(async () => snapshot("canceled"));
  const dismissDeleteTask = vi.fn(async () => true);
  const refreshAfterDelete = vi.fn(async () => {});
  const applyDeletedPath = vi.fn();
  const clearTimeout = vi.fn((timerId: number) => {
    timers.delete(timerId);
  });
  const controller = createDeleteWorkspaceController({
    getWorkspace: () => workspace,
    setWorkspace: (next) => {
      workspace = next;
    },
    getContext: () => context,
    resolveDirtyBeforeDeleting,
    startOperation: () => ({ kind: "deletingEntry", generation: 1 }),
    finishOperation,
    deleteEntry,
    startDeleteEntry,
    confirmDeleteTask,
    getDeleteTask,
    cancelDeleteTask,
    dismissDeleteTask,
    refreshAfterDelete,
    applyDeletedPath,
    setStatus: (message) => statuses.push(message),
    errorMessage: (error) => error instanceof Error ? error.message : String(error),
    setTimeout: (callback, delayMs) => {
      const timerId = nextTimerId;
      nextTimerId += 1;
      timers.set(timerId, {
        callback: () => {
          timers.delete(timerId);
          callback();
        },
        delayMs,
      });
      return timerId;
    },
    clearTimeout,
  });

  return {
    controller,
    get workspace(): DeleteWorkspaceState {
      return workspace;
    },
    set workspace(next: DeleteWorkspaceState) {
      workspace = next;
    },
    get context() {
      return context;
    },
    set context(next: DeleteWorkspaceContext) {
      context = next;
    },
    timers,
    statuses,
    resolveDirtyBeforeDeleting,
    finishOperation,
    deleteEntry,
    startDeleteEntry,
    confirmDeleteTask,
    getDeleteTask,
    cancelDeleteTask,
    dismissDeleteTask,
    refreshAfterDelete,
    applyDeletedPath,
    clearTimeout,
  };
}

async function openFolder(app: ReturnType<typeof harness>) {
  expect(await app.controller.openPrompt(entry("directory"))).toBe(true);
  expect(await app.controller.submit()).toBe(true);
}

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("deleteWorkspaceController", () => {
  it("blocks root-like paths before opening a destructive prompt", async () => {
    const app = harness();

    expect(await app.controller.openPrompt(entry("directory", "/"))).toBe(false);

    expect(app.workspace.prompt).toBeNull();
    expect(app.resolveDirtyBeforeDeleting).not.toHaveBeenCalled();
    expect(app.statuses.at(-1)).toBe("Cannot delete this path");
  });

  it("leaves the workspace closed when dirty-session resolution is canceled", async () => {
    const app = harness();
    app.resolveDirtyBeforeDeleting.mockResolvedValueOnce(false);

    expect(await app.controller.openPrompt(entry())).toBe(false);
    expect(app.workspace).toEqual(createDeleteWorkspaceState());
  });

  it("deletes a direct file, refreshes its parent view, and clears the prompt", async () => {
    const app = harness();
    const target = entry();
    await app.controller.openPrompt(target);

    expect(await app.controller.submit()).toBe(true);

    expect(app.deleteEntry).toHaveBeenCalledWith("conn-1", target.path);
    expect(app.startDeleteEntry).not.toHaveBeenCalled();
    expect(app.refreshAfterDelete).toHaveBeenCalledWith(target.path);
    expect(app.applyDeletedPath).toHaveBeenCalledWith(target.path);
    expect(app.workspace).toEqual(createDeleteWorkspaceState());
    expect(app.statuses.at(-1)).toBe("Deleted output.log");
  });

  it("starts a directory preview without confirming recursive deletion", async () => {
    const app = harness();

    await openFolder(app);

    expect(app.startDeleteEntry).toHaveBeenCalledWith("conn-1", "/work/output");
    expect(app.confirmDeleteTask).not.toHaveBeenCalled();
    expect(app.workspace.snapshot?.phase).toBe("queued");
    expect(app.timers.size).toBe(1);
    expect(app.finishOperation).not.toHaveBeenCalled();
  });

  it("stops recovery polling and exposes confirmation only at readyToDelete", async () => {
    const app = harness();
    await openFolder(app);

    expect(await app.controller.handleProgress(snapshot("readyToDelete"))).toBe(true);

    expect(createDeleteWorkspaceViewState(app.workspace)).toEqual({
      progressLabel: "Ready. Top level: 1 files, 1 folders",
      taskRunning: false,
      taskReady: true,
      canConfirmTask: true,
      canStopTask: false,
    });
    expect(app.timers.size).toBe(0);
    expect(app.clearTimeout).toHaveBeenCalled();
  });

  it("confirms only a ready directory task", async () => {
    const app = harness();
    await openFolder(app);

    expect(await app.controller.confirmActiveTask()).toBe(false);
    expect(app.confirmDeleteTask).not.toHaveBeenCalled();

    await app.controller.handleProgress(snapshot("readyToDelete"));
    app.context = { connectionId: "conn-1", busy: true };
    expect(await app.controller.confirmActiveTask()).toBe(true);
    expect(app.confirmDeleteTask).toHaveBeenCalledWith("delete-1");
    expect(app.workspace.snapshot?.phase).toBe("deleting");
    expect(app.finishOperation).not.toHaveBeenCalled();
  });

  it("cancels and dismisses a ready preview without deleting", async () => {
    const app = harness();
    await openFolder(app);
    await app.controller.handleProgress(snapshot("readyToDelete"));

    expect(await app.controller.cancelActiveTask()).toBe(true);

    expect(app.cancelDeleteTask).toHaveBeenCalledWith("delete-1");
    expect(app.dismissDeleteTask).toHaveBeenCalledWith("delete-1");
    expect(app.confirmDeleteTask).not.toHaveBeenCalled();
    expect(app.workspace).toEqual(createDeleteWorkspaceState());
    expect(app.finishOperation).toHaveBeenCalledTimes(1);
  });

  it("keeps a stopped running task visible until the user closes it", async () => {
    const app = harness();
    await openFolder(app);

    expect(await app.controller.cancelActiveTask()).toBe(true);
    expect(app.workspace.snapshot?.phase).toBe("canceled");
    expect(app.refreshAfterDelete).toHaveBeenCalledTimes(1);
    expect(app.dismissDeleteTask).not.toHaveBeenCalled();
    expect(app.finishOperation).toHaveBeenCalledTimes(1);

    expect(await app.controller.closePrompt()).toBe(true);
    expect(app.dismissDeleteTask).toHaveBeenCalledWith("delete-1");
    expect(app.workspace).toEqual(createDeleteWorkspaceState());
  });

  it("applies and dismisses a completed task exactly once", async () => {
    const app = harness();
    await openFolder(app);
    const completed = snapshot("completed");

    expect(await app.controller.handleProgress(completed)).toBe(true);
    expect(await app.controller.handleProgress(completed)).toBe(false);

    expect(app.refreshAfterDelete).toHaveBeenCalledTimes(1);
    expect(app.applyDeletedPath).toHaveBeenCalledTimes(1);
    expect(app.dismissDeleteTask).toHaveBeenCalledTimes(1);
    expect(app.workspace).toEqual(createDeleteWorkspaceState());
    expect(app.finishOperation).toHaveBeenCalledTimes(1);
  });

  it("ignores stale, cross-connection, and regressive progress", async () => {
    const app = harness();
    await openFolder(app);
    await app.controller.handleProgress(snapshot("readyToDelete"));

    expect(await app.controller.handleProgress(snapshot("scanning"))).toBe(false);
    expect(await app.controller.handleProgress(snapshot("readyToDelete", {
      taskId: "delete-old",
    }))).toBe(false);
    expect(await app.controller.handleProgress(snapshot("readyToDelete", {
      connectionId: "conn-old",
    }))).toBe(false);
    expect(await app.controller.handleProgress(snapshot("readyToDelete", {
      rootPath: "/work/another-folder",
    }))).toBe(false);
    expect(app.workspace.snapshot?.phase).toBe("readyToDelete");
  });

  it("backs off and retains recovery polling after a poll failure", async () => {
    const app = harness();
    await openFolder(app);
    app.getDeleteTask.mockRejectedValueOnce(new Error("temporary SFTP failure"));
    const pendingPoll = [...app.timers.values()][0];

    pendingPoll.callback();
    await flushPromises();

    expect(app.workspace.error).toBe("temporary SFTP failure");
    expect([...app.timers.values()][0]?.delayMs).toBe(800);
  });

  it("reset invalidates pending direct deletes and clears the owned timer", async () => {
    const app = harness();
    let resolveDelete: ((result: RemoteEntry) => void) | undefined;
    app.deleteEntry.mockImplementationOnce(async () => new Promise((resolve) => {
      resolveDelete = resolve;
    }));
    const target = entry();
    await app.controller.openPrompt(target);
    const deleting = app.controller.submit();
    await flushPromises();

    app.controller.reset();
    app.context = { connectionId: "conn-2", busy: false };
    resolveDelete?.(target);

    expect(await deleting).toBe(false);
    expect(app.refreshAfterDelete).not.toHaveBeenCalled();
    expect(app.applyDeletedPath).not.toHaveBeenCalled();
    expect(app.workspace).toEqual(createDeleteWorkspaceState());
  });

  it("reset clears an active directory task and its recovery timer", async () => {
    const app = harness();
    await openFolder(app);
    expect(app.timers.size).toBe(1);

    app.controller.reset();

    expect(app.workspace).toEqual(createDeleteWorkspaceState());
    expect(app.timers.size).toBe(0);
    expect(app.clearTimeout).toHaveBeenCalled();
    expect(app.finishOperation).toHaveBeenCalledTimes(1);
  });
});
