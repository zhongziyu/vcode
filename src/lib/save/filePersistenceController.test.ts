import { describe, expect, it, vi } from "vitest";
import type {
  OpenFileResult,
  RemoteMetadata,
  SaveRequest,
} from "../api/api";
import { markFileSessionDirty } from "../active-file/fileSession";
import {
  createFileWorkspaceController,
  createFileWorkspaceState,
  fileWorkspaceActiveSession,
  type FileWorkspaceState,
} from "../active-file/fileWorkspaceController";
import {
  createFilePersistenceController,
  createFilePersistenceState,
  filePersistenceBusy,
  type FilePersistenceState,
} from "./filePersistenceController";

function metadata(size = 6, mtimeMs = 1000): RemoteMetadata {
  return {
    kind: "file",
    size,
    mtimeMs,
    permissions: 0o644,
    uid: null,
    gid: null,
  };
}

function openResult(path = "/work/a.py", text = "a = 1\n"): OpenFileResult {
  return {
    path,
    text,
    metadata: metadata(text.length),
    encoding: "utf8",
    lineEnding: "lf",
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function harness() {
  let workspace = createFileWorkspaceState();
  let persistence = createFilePersistenceState();
  let connectionId = "conn-1";
  let busy = false;
  let activeEditorText = "a = 2\n";
  const statuses: string[] = [];
  const fileController = createFileWorkspaceController({
    getWorkspace: () => workspace,
    setWorkspace: (next) => {
      workspace = next;
    },
  });
  const opened = fileController.openEditorResult(openResult());
  fileController.updateSession(opened.sessionId, markFileSessionDirty);
  fileController.setLiveText(opened.sessionId, activeEditorText);

  const saveFile = vi.fn(async (_connectionId: string, request: SaveRequest) => ({
    metadata: metadata(request.text.length, 2000),
  }));
  const statPath = vi.fn(async () => metadata(6, 1000));
  const reloadEditorFile = vi.fn(async () => ({
    kind: "reloaded" as const,
    size: 12,
  }));
  const reloadLargeFile = vi.fn(async () => true);
  const activateSession = vi.fn(async (sessionId: string) => {
    return fileController.activateSession(sessionId).kind === "activated";
  });
  const controller = createFilePersistenceController({
    getState: () => persistence,
    setState: (next) => {
      persistence = next;
    },
    getWorkspace: () => workspace,
    fileController,
    getConnection: () => ({ connectionId, busy }),
    getActiveEditorText: () => activeEditorText,
    syncActiveEditorLiveText: () => {
      const sessionId = workspace.registry.activeSessionId;
      if (sessionId) fileController.setLiveText(sessionId, activeEditorText);
    },
    saveFile,
    statPath,
    activateSession,
    reloadEditorFile,
    reloadLargeFile,
    setStatus: (message) => statuses.push(message),
    errorMessage: (error) => error instanceof Error ? error.message : String(error),
  });

  return {
    controller,
    fileController,
    opened,
    get workspace(): FileWorkspaceState {
      return workspace;
    },
    set workspace(next: FileWorkspaceState) {
      workspace = next;
    },
    get persistence(): FilePersistenceState {
      return persistence;
    },
    set connectionId(next: string) {
      connectionId = next;
    },
    set busy(next: boolean) {
      busy = next;
    },
    set activeEditorText(next: string) {
      activeEditorText = next;
    },
    statuses,
    saveFile,
    statPath,
    reloadEditorFile,
    reloadLargeFile,
    activateSession,
  };
}

describe("filePersistenceController", () => {
  it("saves the active editor and atomically clears dirty live state", async () => {
    const app = harness();

    expect(await app.controller.saveActiveFile()).toBe(true);

    const session = fileWorkspaceActiveSession(app.workspace);
    expect(app.saveFile).toHaveBeenCalledWith(
      "conn-1",
      expect.objectContaining({ text: "a = 2\n", conflictPolicy: "stop" }),
    );
    expect(session).toMatchObject({ dirty: false, editorText: "a = 2\n" });
    expect(app.workspace.liveText.textBySessionId).toEqual({});
    expect(app.statuses.at(-1)).toBe("Saved 6 B");
  });

  it("preserves edits made while the save request is in flight", async () => {
    const app = harness();
    const pending = deferred<{ metadata: RemoteMetadata }>();
    app.saveFile.mockImplementationOnce(() => pending.promise);
    const saving = app.controller.saveActiveFile();
    await Promise.resolve();
    expect(filePersistenceBusy(app.persistence)).toBe(true);
    expect(app.persistence.operation).toMatchObject({
      kind: "saving",
      sessionId: app.opened.sessionId,
      path: "/work/a.py",
    });

    app.activeEditorText = "a = 3\n";
    app.fileController.updateSession(app.opened.sessionId, markFileSessionDirty);
    pending.resolve({ metadata: metadata(6, 2000) });

    expect(await saving).toBe(true);
    expect(filePersistenceBusy(app.persistence)).toBe(false);
    expect(fileWorkspaceActiveSession(app.workspace).dirty).toBe(true);
    expect(app.workspace.liveText.textBySessionId[app.opened.sessionId]).toBe("a = 3\n");
    expect(app.statuses.at(-1)).toContain("local edits remain");
  });

  it("prompts before saving when a known remote change exists", async () => {
    const app = harness();
    app.fileController.updateFeedback(app.opened.sessionId, (feedback) => ({
      ...feedback,
      remoteChangeNotice: {
        kind: "changed",
        path: "/work/a.py",
        details: {
          expectedMetadata: metadata(6, 1000),
          currentMetadata: metadata(7, 2000),
        },
      },
    }));

    const saving = app.controller.saveActiveFile();
    await Promise.resolve();
    expect(app.persistence.saveConflictPrompt).toMatchObject({ filePath: "/work/a.py" });
    expect(app.controller.answerSaveConflictPrompt("cancel")).toBe(true);

    expect(await saving).toBe(false);
    expect(app.persistence.saveConflictPrompt).toBeNull();
    expect(app.saveFile).not.toHaveBeenCalled();
    expect(app.statuses.at(-1)).toBe("Local changes kept");
  });

  it("blocks duplicate saves while a conflict decision is pending", async () => {
    const app = harness();
    app.fileController.updateFeedback(app.opened.sessionId, (feedback) => ({
      ...feedback,
      remoteChangeNotice: {
        kind: "changed",
        path: "/work/a.py",
        details: {
          expectedMetadata: metadata(6, 1000),
          currentMetadata: metadata(7, 2000),
        },
      },
    }));

    const firstSave = app.controller.saveActiveFile();
    await Promise.resolve();
    expect(app.persistence.resolvingSaveConflict).toBe(true);
    expect(await app.controller.saveActiveFile()).toBe(false);

    app.controller.answerSaveConflictPrompt("cancel");
    expect(await firstSave).toBe(false);
    expect(app.persistence.resolvingSaveConflict).toBe(false);
    expect(app.statuses).toContain("Resolve the save conflict first");
  });

  it("cancels a pending conflict decision on connection reset", async () => {
    const app = harness();
    app.fileController.updateFeedback(app.opened.sessionId, (feedback) => ({
      ...feedback,
      remoteChangeNotice: {
        kind: "changed",
        path: "/work/a.py",
        details: {
          expectedMetadata: metadata(6, 1000),
          currentMetadata: metadata(7, 2000),
        },
      },
    }));
    const saving = app.controller.saveActiveFile();
    await Promise.resolve();
    expect(app.persistence.saveConflictPrompt?.filePath).toBe("/work/a.py");

    app.controller.reset();
    app.connectionId = "conn-2";

    expect(await saving).toBe(false);
    expect(app.persistence.saveConflictPrompt).toBeNull();
    expect(app.persistence.resolvingSaveConflict).toBe(false);
    expect(app.controller.answerSaveConflictPrompt("overwrite")).toBe(false);
    expect(app.saveFile).not.toHaveBeenCalled();
    expect(app.reloadEditorFile).not.toHaveBeenCalled();
  });

  it("retries a server conflict with overwrite after confirmation", async () => {
    const app = harness();
    app.saveFile
      .mockRejectedValueOnce({
        kind: "conflict",
        message: "changed",
        details: {
          expectedMetadata: metadata(6, 1000),
          currentMetadata: metadata(8, 2000),
        },
      })
      .mockResolvedValueOnce({ metadata: metadata(6, 3000) });

    const saving = app.controller.saveActiveFile();
    await Promise.resolve();
    await Promise.resolve();
    expect(app.persistence.saveConflictPrompt).not.toBeNull();
    app.controller.answerSaveConflictPrompt("overwrite");

    expect(await saving).toBe(true);

    expect(app.saveFile).toHaveBeenCalledTimes(2);
    expect(app.saveFile.mock.calls[1][1]).toMatchObject({ conflictPolicy: "overwrite" });
    expect(app.statuses.at(-1)).toBe("Overwrote remote file (6 B)");
  });

  it("records a retry only while the failed document version remains current", async () => {
    const app = harness();
    app.saveFile.mockRejectedValueOnce(new Error("disk full"));

    expect(await app.controller.saveActiveFile()).toBe(false);
    expect(app.workspace.feedback.feedbackBySessionId[app.opened.sessionId].lastSaveFailure)
      .toMatchObject({ path: "/work/a.py", message: "disk full" });

    expect(app.controller.retryLastSaveFailure()).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(app.saveFile).toHaveBeenCalledTimes(2);
  });

  it("rejects a late save result after connection reset", async () => {
    const app = harness();
    const pending = deferred<{ metadata: RemoteMetadata }>();
    app.saveFile.mockImplementationOnce(() => pending.promise);
    const saving = app.controller.saveActiveFile();
    await Promise.resolve();

    app.controller.reset();
    app.connectionId = "conn-2";
    app.fileController.clear();
    pending.resolve({ metadata: metadata(6, 2000) });

    expect(await saving).toBe(false);
    expect(app.workspace.registry.sessionOrder).toEqual([]);
    expect(app.statuses).not.toContain("Saved 6 B");
    expect(app.persistence.saveConflictPrompt).toBeNull();
    expect(app.controller.answerSaveConflictPrompt("overwrite")).toBe(false);
  });

  it("checks and records unchanged remote metadata", async () => {
    const app = harness();

    expect(await app.controller.checkActiveRemoteChange()).toBe(true);

    expect(app.statPath).toHaveBeenCalledWith("conn-1", "/work/a.py");
    expect(app.workspace.feedback.feedbackBySessionId[app.opened.sessionId].remoteChangeNotice)
      .toMatchObject({ kind: "unchanged", path: "/work/a.py" });
    expect(app.persistence.checkingRemoteChange).toBe(false);
    expect(app.statuses.at(-1)).toBe("Remote unchanged");
  });

  it("does not let a late metadata check block or update a new connection", async () => {
    const app = harness();
    const pending = deferred<RemoteMetadata>();
    app.statPath.mockImplementationOnce(() => pending.promise);
    const checking = app.controller.checkActiveRemoteChange();
    await Promise.resolve();

    app.controller.reset();
    app.connectionId = "conn-2";
    app.fileController.clear();
    pending.resolve(metadata(9, 3000));

    expect(await checking).toBe(false);
    expect(app.persistence.checkingRemoteChange).toBe(false);
    expect(app.workspace.feedback.feedbackBySessionId).toEqual({});
  });

  it("reloads editor files through a freshness-checked operation", async () => {
    const app = harness();

    expect(await app.controller.reloadActiveFile("/work/a.py")).toBe(true);

    expect(app.reloadEditorFile).toHaveBeenCalledWith("/work/a.py");
    expect(filePersistenceBusy(app.persistence)).toBe(false);
    expect(app.statuses.at(-1)).toBe("Reloaded 12 B");
  });

  it("keeps a pending reload local to the active file", async () => {
    const app = harness();
    const pending = deferred<{ kind: "reloaded"; size: number }>();
    app.reloadEditorFile.mockImplementationOnce(() => pending.promise);

    const reloading = app.controller.reloadActiveFile("/work/a.py");
    await Promise.resolve();

    expect(filePersistenceBusy(app.persistence)).toBe(true);
    expect(app.persistence.operation).toMatchObject({
      kind: "reloading",
      path: "/work/a.py",
    });
    expect(await app.controller.saveActiveFile()).toBe(false);

    pending.resolve({ kind: "reloaded", size: 12 });
    expect(await reloading).toBe(true);
    expect(filePersistenceBusy(app.persistence)).toBe(false);
  });

  it("delegates large viewer reloads without entering the editor path", async () => {
    const app = harness();
    app.fileController.openLargeFileResult({
      path: "/work/a.py",
      text: "tail",
      metadata: metadata(100),
      startOffset: 96,
      endOffset: 100,
      encoding: "utf8",
      hasPrevious: true,
      hasNext: false,
    });

    expect(await app.controller.reloadActiveFile()).toBe(true);

    expect(app.reloadLargeFile).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "largeView", path: "/work/a.py" }),
    );
    expect(app.reloadEditorFile).not.toHaveBeenCalled();
  });

  it("reloads from the conflict prompt and keeps the save unresolved", async () => {
    const app = harness();
    app.fileController.updateFeedback(app.opened.sessionId, (feedback) => ({
      ...feedback,
      remoteChangeNotice: {
        kind: "changed",
        path: "/work/a.py",
        details: {
          expectedMetadata: metadata(6, 1000),
          currentMetadata: metadata(7, 2000),
        },
      },
    }));

    const saving = app.controller.saveActiveFile();
    await Promise.resolve();
    app.controller.answerSaveConflictPrompt("reload");

    expect(await saving).toBe(false);
    expect(app.reloadEditorFile).toHaveBeenCalledWith("/work/a.py");
    expect(app.saveFile).not.toHaveBeenCalled();
  });

  it("guards missing, busy, and path-mismatched requests", async () => {
    const app = harness();
    app.busy = true;
    expect(await app.controller.saveActiveFile()).toBe(false);
    expect(await app.controller.checkActiveRemoteChange()).toBe(false);
    app.busy = false;

    expect(await app.controller.reloadActiveFile("/work/other.py")).toBe(false);
    expect(app.statuses).toContain("Wait for the current operation");
    expect(app.statuses.at(-1)).toBe(
      "Reload canceled; /work/other.py is no longer active",
    );
  });
});
