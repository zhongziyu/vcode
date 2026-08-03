import { describe, expect, it, vi } from "vitest";
import type {
  DownloadTaskPhase,
  DownloadTaskSnapshot,
  RemoteEntry,
} from "../api/api";
import {
  createDownloadWorkspaceController,
  createDownloadWorkspaceState,
  createDownloadWorkspaceViewState,
  type DownloadWorkspaceContext,
  type DownloadWorkspaceState,
} from "./downloadWorkspaceController";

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
  phase: DownloadTaskPhase = "queued",
  overrides: Partial<DownloadTaskSnapshot> = {},
): DownloadTaskSnapshot {
  const completed = phase === "completed";
  return {
    taskId: "download-1",
    connectionId: "conn-1",
    rootPath: "/work/output.log",
    localPath: completed ? "/home/me/Downloads/vcode/dev/output.log" : null,
    phase,
    progress: {
      downloadedFiles: completed ? 1 : 0,
      downloadedDirectories: 0,
      skippedSymlinks: 0,
      downloadedBytes: completed ? 10 : 0,
      currentPath: phase === "queued" ? null : "/work/output.log",
    },
    cancelRequested: phase === "canceling" || phase === "canceled",
    error: phase === "failed" ? "permission denied" : null,
    ...overrides,
  };
}

function harness() {
  let workspace = createDownloadWorkspaceState();
  let context: DownloadWorkspaceContext = { connectionId: "conn-1", busy: false };
  let nextTimerId = 1;
  let now = 1_000;
  const timers = new Map<number, { callback: () => void; delayMs: number }>();
  const statuses: string[] = [];
  const startDownloadEntry = vi.fn(async () => ({
    taskId: "download-1",
    snapshot: snapshot(),
  }));
  const getDownloadTask = vi.fn(async () => snapshot());
  const cancelDownloadTask = vi.fn(async () => snapshot("canceled"));
  const dismissDownloadTask = vi.fn(async () => true);
  const openDownloadFolder = vi.fn(async () => true);
  const clearTimeout = vi.fn((timerId: number) => {
    timers.delete(timerId);
  });
  const controller = createDownloadWorkspaceController({
    getWorkspace: () => workspace,
    setWorkspace: (next) => {
      workspace = next;
    },
    getContext: () => context,
    startDownloadEntry,
    getDownloadTask,
    cancelDownloadTask,
    dismissDownloadTask,
    openDownloadFolder,
    setStatus: (message) => statuses.push(message),
    errorMessage: (error) => error instanceof Error ? error.message : String(error),
    now: () => now,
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
    get workspace(): DownloadWorkspaceState {
      return workspace;
    },
    set workspace(next: DownloadWorkspaceState) {
      workspace = next;
    },
    get context() {
      return context;
    },
    set context(next: DownloadWorkspaceContext) {
      context = next;
    },
    set now(value: number) {
      now = value;
    },
    timers,
    statuses,
    startDownloadEntry,
    getDownloadTask,
    cancelDownloadTask,
    dismissDownloadTask,
    openDownloadFolder,
    clearTimeout,
  };
}

async function startFile(app: ReturnType<typeof harness>) {
  expect(await app.controller.start(entry())).toBe(true);
}

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("downloadWorkspaceController", () => {
  it("rejects unsupported roots before starting a task", async () => {
    const app = harness();

    expect(await app.controller.start(entry("symlink"))).toBe(false);
    expect(app.startDownloadEntry).not.toHaveBeenCalled();
    expect(app.statuses.at(-1)).toBe("Only files and folders can be downloaded");
  });

  it("allows only one start request while the backend response is pending", async () => {
    const app = harness();
    let resolveStart: ((value: { taskId: string; snapshot: DownloadTaskSnapshot }) => void)
      | undefined;
    app.startDownloadEntry.mockImplementationOnce(async () => new Promise((resolve) => {
      resolveStart = resolve;
    }));

    const first = app.controller.start(entry());
    await flushPromises();
    expect(app.workspace.starting).toBe(true);
    expect(await app.controller.start(entry("directory"))).toBe(false);
    expect(app.startDownloadEntry).toHaveBeenCalledTimes(1);

    resolveStart?.({ taskId: "download-1", snapshot: snapshot() });
    expect(await first).toBe(true);
    expect(app.workspace.starting).toBe(false);
  });

  it("records a new download, increments unread, and starts recovery polling", async () => {
    const app = harness();

    await startFile(app);

    expect(app.workspace.snapshot?.taskId).toBe("download-1");
    expect(app.workspace.history).toHaveLength(1);
    expect(app.workspace.history[0]).toMatchObject({
      taskId: "download-1",
      phase: "queued",
      updatedAt: 1_000,
    });
    expect(app.workspace.unreadCount).toBe(1);
    expect(app.timers.size).toBe(1);
    expect(createDownloadWorkspaceViewState(app.workspace)).toEqual({
      canCancel: true,
      active: true,
    });
  });

  it("clears unread when opening the panel and does not recount progress", async () => {
    const app = harness();
    await startFile(app);
    expect(app.workspace.unreadCount).toBe(1);

    app.controller.togglePanel();
    expect(app.workspace.panelOpen).toBe(true);
    expect(app.workspace.unreadCount).toBe(0);

    await app.controller.handleProgress(snapshot("downloading", {
      progress: {
        ...snapshot("downloading").progress,
        downloadedBytes: 5,
      },
    }));
    expect(app.workspace.unreadCount).toBe(0);

    app.controller.closePanel();
    expect(app.workspace.panelOpen).toBe(false);
  });

  it("ignores stale, cross-connection, wrong-root, and regressive progress", async () => {
    const app = harness();
    await startFile(app);
    const downloading = snapshot("downloading", {
      progress: {
        ...snapshot("downloading").progress,
        downloadedBytes: 8,
      },
    });
    await app.controller.handleProgress(downloading);

    expect(await app.controller.handleProgress(snapshot())).toBe(false);
    expect(await app.controller.handleProgress({ ...downloading, taskId: "download-old" })).toBe(false);
    expect(await app.controller.handleProgress({ ...downloading, connectionId: "conn-old" })).toBe(false);
    expect(await app.controller.handleProgress({ ...downloading, rootPath: "/work/other" })).toBe(false);
    expect(app.workspace.snapshot?.progress.downloadedBytes).toBe(8);
  });

  it("cancels the active task and records its terminal result", async () => {
    const app = harness();
    await startFile(app);

    expect(await app.controller.cancelActive()).toBe(true);

    expect(app.cancelDownloadTask).toHaveBeenCalledWith("download-1");
    expect(app.dismissDownloadTask).toHaveBeenCalledWith("download-1");
    expect(app.workspace.snapshot).toBeNull();
    expect(app.workspace.history[0].phase).toBe("canceled");
    expect(createDownloadWorkspaceViewState(app.workspace).canCancel).toBe(false);
  });

  it("dismisses a completed task exactly once and retains its local path", async () => {
    const app = harness();
    await startFile(app);
    const completed = snapshot("completed");

    expect(await app.controller.handleProgress(completed)).toBe(true);
    expect(await app.controller.handleProgress(completed)).toBe(false);

    expect(app.dismissDownloadTask).toHaveBeenCalledTimes(1);
    expect(app.workspace.snapshot).toBeNull();
    expect(app.workspace.history[0]).toMatchObject({
      phase: "completed",
      localPath: "/home/me/Downloads/vcode/dev/output.log",
    });
    expect(app.statuses.at(-1)).toContain("Downloaded 10 B");
  });

  it("backs off and retains recovery polling after a poll failure", async () => {
    const app = harness();
    await startFile(app);
    app.getDownloadTask.mockRejectedValueOnce(new Error("temporary SFTP failure"));
    const pendingPoll = [...app.timers.values()][0];

    pendingPoll.callback();
    await flushPromises();

    expect(app.statuses.at(-1)).toBe("temporary SFTP failure");
    expect([...app.timers.values()][0]?.delayMs).toBe(800);
  });

  it("marks an active task canceled on connection reset and preserves history UI", async () => {
    const app = harness();
    await startFile(app);
    app.controller.togglePanel();
    expect(app.workspace.panelOpen).toBe(true);

    app.controller.resetConnection();

    expect(app.workspace.snapshot).toBeNull();
    expect(app.workspace.history[0].phase).toBe("canceled");
    expect(app.workspace.panelOpen).toBe(true);
    expect(app.workspace.unreadCount).toBe(0);
    expect(app.timers.size).toBe(0);
    expect(app.clearTimeout).toHaveBeenCalled();
  });

  it("ignores a late start response after the connection resets", async () => {
    const app = harness();
    let resolveStart: ((value: { taskId: string; snapshot: DownloadTaskSnapshot }) => void)
      | undefined;
    app.startDownloadEntry.mockImplementationOnce(async () => new Promise((resolve) => {
      resolveStart = resolve;
    }));
    const starting = app.controller.start(entry());
    await flushPromises();

    app.controller.resetConnection();
    app.context = { connectionId: "conn-2", busy: false };
    resolveStart?.({ taskId: "download-1", snapshot: snapshot() });

    expect(await starting).toBe(false);
    expect(app.workspace.snapshot).toBeNull();
    expect(app.workspace.history).toEqual([]);
  });

  it("opens the containing folder only for completed local records", async () => {
    const app = harness();
    await startFile(app);
    await app.controller.handleProgress(snapshot("completed"));
    const record = app.workspace.history[0];

    expect(await app.controller.openFolder(record)).toBe(true);
    expect(app.openDownloadFolder).toHaveBeenCalledWith(record.localPath);

    expect(await app.controller.openFolder({ ...record, localPath: null })).toBe(false);
    expect(app.statuses.at(-1)).toBe("Download has no local folder yet");
  });

  it("rejects a malformed start response without attaching its task", async () => {
    const app = harness();
    app.startDownloadEntry.mockResolvedValueOnce({
      taskId: "download-1",
      snapshot: snapshot("queued", { rootPath: "/work/other.log" }),
    });

    expect(await app.controller.start(entry())).toBe(false);
    expect(app.workspace.starting).toBe(false);
    expect(app.workspace.snapshot).toBeNull();
    expect(app.statuses.at(-1)).toBe("Download task did not match the current target");
  });
});
