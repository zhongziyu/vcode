import { describe, expect, it, vi } from "vitest";
import type {
  OpenFileResult,
  RemoteEntry,
  RemoteMetadata,
} from "../api/api";
import {
  createFileWorkspaceController,
  createFileWorkspaceState,
  fileWorkspaceActiveSession,
  type FileWorkspaceState,
} from "../active-file/fileWorkspaceController";
import {
  createFileOpenController,
  createFileOpenState,
  type FileOpenState,
} from "./fileOpenController";

function metadata(size = 6, kind: RemoteMetadata["kind"] = "file"): RemoteMetadata {
  return {
    kind,
    size,
    mtimeMs: 1000,
    permissions: 0o644,
    uid: null,
    gid: null,
  };
}

function entry(path: string, size = 6, kind: RemoteMetadata["kind"] = "file"): RemoteEntry {
  return {
    path,
    name: path.split("/").at(-1) ?? path,
    metadata: metadata(size, kind),
  };
}

function openResult(path: string, text = `${path}\n`): OpenFileResult {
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
  let openState = createFileOpenState();
  let connectionId = "conn-1";
  let busy = false;
  const statuses: string[] = [];
  const fileController = createFileWorkspaceController({
    getWorkspace: () => workspace,
    setWorkspace: (next) => {
      workspace = next;
    },
  });
  const openFile = vi.fn(async (_connectionId: string, path: string) => openResult(path));
  const statPath = vi.fn(async () => metadata());
  const openLargeFile = vi.fn(async () => true);
  const openPreview = vi.fn(async () => true);
  const resetLargeFile = vi.fn();
  const resolveDirtyBefore = vi.fn(async () => true);
  const syncActiveEditorLiveText = vi.fn();
  const controller = createFileOpenController({
    getState: () => openState,
    setState: (next) => {
      openState = next;
    },
    getWorkspace: () => workspace,
    fileController,
    getConnection: () => ({ connectionId, busy }),
    syncActiveEditorLiveText,
    openFile,
    statPath,
    openLargeFile,
    openPreview,
    resetLargeFile,
    resolveDirtyBefore,
    setStatus: (message) => statuses.push(message),
    errorMessage: (error) => error instanceof Error
      ? error.message
      : typeof error === "object" && error && "message" in error
        ? String(error.message)
        : String(error),
  });

  return {
    controller,
    fileController,
    get workspace(): FileWorkspaceState {
      return workspace;
    },
    get openState(): FileOpenState {
      return openState;
    },
    set connectionId(next: string) {
      connectionId = next;
    },
    set busy(next: boolean) {
      busy = next;
    },
    statuses,
    openFile,
    statPath,
    openLargeFile,
    openPreview,
    resetLargeFile,
    resolveDirtyBefore,
    syncActiveEditorLiveText,
  };
}

describe("fileOpenController", () => {
  it("opens a regular file into the canonical workspace", async () => {
    const app = harness();

    expect(await app.controller.selectFile(entry("/work/a.py"))).toBe(true);

    expect(app.openFile).toHaveBeenCalledWith("conn-1", "/work/a.py");
    expect(fileWorkspaceActiveSession(app.workspace)).toMatchObject({
      path: "/work/a.py",
      mode: "editor",
    });
    expect(app.statuses.at(-1)).toContain("Opened");
  });

  it("does not reopen the active file or a non-regular entry", async () => {
    const app = harness();
    await app.controller.selectFile(entry("/work/a.py"));

    expect(await app.controller.selectFile(entry("/work/a.py"))).toBe(false);
    expect(await app.controller.selectFile(entry("/work/dir", 0, "directory"))).toBe(false);

    expect(app.openFile).toHaveBeenCalledOnce();
    expect(app.statuses).toContain("File already open");
    expect(app.statuses.at(-1)).toBe("/work/dir is not a regular file");
  });

  it("prompts for a large selection and delegates the confirmed viewer", async () => {
    const app = harness();
    const large = entry("/work/app.log", 6 * 1024 * 1024);

    const opening = app.controller.selectFile(large);
    await Promise.resolve();
    expect(app.openState.largeFilePrompt).toEqual({
      filePath: "/work/app.log",
      size: 6 * 1024 * 1024,
    });
    expect(app.controller.answerLargeFilePrompt("view")).toBe(true);

    expect(await opening).toBe(true);
    expect(app.openState.largeFilePrompt).toBeNull();
    expect(app.openLargeFile).toHaveBeenCalledWith(large);
    expect(app.openFile).not.toHaveBeenCalled();
  });

  it("opens with Viewer without showing the size prompt", async () => {
    const app = harness();
    const file = entry("/work/a.log", 6);

    expect(await app.controller.openWithViewer(file)).toBe(true);

    expect(app.openLargeFile).toHaveBeenCalledWith(file);
    expect(app.openState.largeFilePrompt).toBeNull();
  });

  it("blocks another large-file decision while the prompt is pending", async () => {
    const app = harness();
    const firstEntry = entry("/work/a.log", 6 * 1024 * 1024);
    const secondEntry = entry("/work/b.log", 7 * 1024 * 1024);
    const openingFirst = app.controller.selectFile(firstEntry);
    await Promise.resolve();

    expect(await app.controller.selectFile(secondEntry)).toBe(false);
    expect(app.openState.largeFilePrompt?.filePath).toBe("/work/a.log");
    expect(app.statuses.at(-1)).toBe("Resolve the large file prompt first");

    app.controller.answerLargeFilePrompt("view");
    expect(await openingFirst).toBe(true);
    expect(app.openLargeFile).toHaveBeenCalledOnce();
    expect(app.openLargeFile).toHaveBeenCalledWith(firstEntry);
  });

  it.each(["older-first", "newer-first"] as const)(
    "retains concurrent tabs and keeps the newest request active when completing %s",
    async (order) => {
      const app = harness();
      const first = deferred<OpenFileResult>();
      const second = deferred<OpenFileResult>();
      app.openFile
        .mockImplementationOnce(() => first.promise)
        .mockImplementationOnce(() => second.promise);

      const openingFirst = app.controller.openEditor("/work/a.py");
      const openingSecond = app.controller.openEditor("/work/b.py");
      await Promise.resolve();
      if (order === "older-first") {
        first.resolve(openResult("/work/a.py"));
        await Promise.resolve();
        second.resolve(openResult("/work/b.py"));
      } else {
        second.resolve(openResult("/work/b.py"));
        await Promise.resolve();
        first.resolve(openResult("/work/a.py"));
      }

      expect(await openingFirst).toBe(true);
      expect(await openingSecond).toBe(true);
      expect(app.workspace.registry.sessionOrder.map(
        (sessionId) => app.workspace.registry.sessionsById[sessionId].path,
      ).sort()).toEqual(["/work/a.py", "/work/b.py"]);
      expect(fileWorkspaceActiveSession(app.workspace).path).toBe("/work/b.py");
      expect(app.workspace.openRequests.pending).toEqual([]);
    },
  );

  it("does not replace the foreground status with an older background failure", async () => {
    const app = harness();
    const first = deferred<OpenFileResult>();
    const second = deferred<OpenFileResult>();
    app.openFile
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    const openingFirst = app.controller.openEditor("/work/a.py");
    const openingSecond = app.controller.openEditor("/work/b.py");

    second.resolve(openResult("/work/b.py"));
    expect(await openingSecond).toBe(true);
    first.reject(new Error("old read failed"));
    expect(await openingFirst).toBe(false);

    expect(app.statuses.at(-1)).toContain("Opened");
    expect(app.statuses.at(-1)).not.toContain("old read failed");
  });

  it("reloads through the editor request path and resets Viewer state", async () => {
    const app = harness();
    await app.controller.openEditor("/work/a.py");
    app.openFile.mockResolvedValueOnce(openResult("/work/a.py", "new\n"));

    expect(await app.controller.reloadEditorFile("/work/a.py")).toEqual({
      kind: "reloaded",
      size: 4,
    });

    expect(app.resetLargeFile).toHaveBeenCalledOnce();
    expect(fileWorkspaceActiveSession(app.workspace).editorText).toBe("new\n");
  });

  it("allows a newly created file to open inside the create operation", async () => {
    const app = harness();
    app.busy = true;

    expect(await app.controller.openCreatedFile("/work/new.py")).toMatchObject({
      kind: "loaded",
    });
    expect(await app.controller.openEditor("/work/blocked.py")).toBe(false);
    expect(fileWorkspaceActiveSession(app.workspace).path).toBe("/work/new.py");
  });

  it("validates Agent links and opens absolute paths", async () => {
    const app = harness();

    expect(await app.controller.openAgentFileLink("relative.py")).toBe(false);
    expect(await app.controller.openAgentFileLink(" /work/a.py ")).toBe(true);

    expect(app.statuses).toContain("Codex file links must be absolute paths");
    expect(app.statPath).toHaveBeenCalledWith("conn-1", "/work/a.py");
    expect(fileWorkspaceActiveSession(app.workspace).path).toBe("/work/a.py");
  });

  it("rejects an Agent stat result after the active connection changes", async () => {
    const app = harness();
    const pending = deferred<RemoteMetadata>();
    app.statPath.mockImplementationOnce(() => pending.promise);
    const opening = app.controller.openAgentFileLink("/work/a.py");
    await Promise.resolve();

    app.connectionId = "conn-2";
    pending.resolve(metadata());

    expect(await opening).toBe(false);
    expect(app.openFile).not.toHaveBeenCalled();
    expect(app.workspace.registry.sessionOrder).toEqual([]);
  });

  it("cancels a pending large-file decision on reset", async () => {
    const app = harness();
    const opening = app.controller.selectFile(entry("/work/a.log", 6 * 1024 * 1024));
    await Promise.resolve();
    expect(app.openState.largeFilePrompt?.filePath).toBe("/work/a.log");

    app.controller.reset();

    expect(await opening).toBe(false);
    expect(app.openState).toEqual({
      generation: 1,
      resolvingLargeFileChoice: false,
      largeFilePrompt: null,
    });
    expect(app.controller.answerLargeFilePrompt("view")).toBe(false);
    expect(app.openLargeFile).not.toHaveBeenCalled();
  });

  it("formats binary and unsupported encoding failures", async () => {
    const app = harness();
    app.openFile.mockRejectedValueOnce({ kind: "binaryFile", message: "NUL byte" });

    expect(await app.controller.openEditor("/work/data.bin")).toBe(false);
    expect(app.statuses.at(-1)).toBe("Binary file blocked: NUL byte");
  });
});
