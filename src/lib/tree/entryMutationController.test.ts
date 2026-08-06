import { describe, expect, it, vi } from "vitest";
import type {
  OpenFileResult,
  RemoteEntry,
  RemoteFileKind,
  RemoteMetadata,
} from "../api/api";
import type { EditorFileLoadResult } from "../open-file/fileOpenController";
import {
  createEntryMutationController,
  createEntryMutationState,
  type EntryMutationContext,
  type EntryMutationState,
} from "./entryMutationController";
import type { FileMutationOperationToken } from "./fileMutationOperation";

function metadata(kind: RemoteFileKind): RemoteMetadata {
  return {
    kind,
    size: 0,
    mtimeMs: 1000,
    permissions: 0o644,
    uid: null,
    gid: null,
  };
}

function entry(path: string, kind: RemoteFileKind = "file"): RemoteEntry {
  return {
    path,
    name: path.split("/").at(-1) ?? path,
    metadata: metadata(kind),
  };
}

function openResult(path: string): OpenFileResult {
  return {
    path,
    text: "",
    metadata: metadata("file"),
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

async function settle() {
  await Promise.resolve();
  await Promise.resolve();
}

function harness() {
  let state = createEntryMutationState();
  let context: EntryMutationContext = {
    connectionId: "connection-1",
    currentPath: "/work",
    entries: [],
    busy: false,
  };
  const statuses: string[] = [];
  let operationGeneration = 0;
  const startOperation = vi.fn((kind: "creatingEntry" | "renamingEntry") => ({
    kind,
    generation: ++operationGeneration,
  }) as FileMutationOperationToken);
  const finishOperation = vi.fn(() => true);
  const createFile = vi.fn(async (_connectionId: string, parent: string, name: string) => (
    entry(`${parent}/${name}`)
  ));
  const createDir = vi.fn(async (_connectionId: string, parent: string, name: string) => (
    entry(`${parent}/${name}`, "directory")
  ));
  const renameEntry = vi.fn(async (
    _connectionId: string,
    path: string,
    newName: string,
  ) => entry(`${path.slice(0, path.lastIndexOf("/") + 1)}${newName}`));
  const refreshAfterCreate = vi.fn(async () => {});
  const refreshAfterRename = vi.fn(async () => {});
  const openCreatedFile = vi.fn(async (
    path: string,
  ): Promise<EditorFileLoadResult> => ({
    kind: "loaded",
    result: openResult(path),
    activation: "foreground",
  }));
  const applyRenamedPath = vi.fn();
  const resolveDirtyBeforeRename = vi.fn(async () => true);
  const controller = createEntryMutationController({
    getState: () => state,
    setState: (next) => {
      state = next;
    },
    getContext: () => context,
    resolveDirtyBeforeRename,
    startOperation,
    finishOperation,
    createFile,
    createDir,
    renameEntry,
    refreshAfterCreate,
    refreshAfterRename,
    openCreatedFile,
    applyRenamedPath,
    setStatus: (message) => statuses.push(message),
    errorMessage: (error) => error instanceof Error ? error.message : String(error),
  });

  return {
    controller,
    get state(): EntryMutationState {
      return state;
    },
    get context() {
      return context;
    },
    set context(next: EntryMutationContext) {
      context = next;
    },
    statuses,
    startOperation,
    finishOperation,
    createFile,
    createDir,
    renameEntry,
    refreshAfterCreate,
    refreshAfterRename,
    openCreatedFile,
    applyRenamedPath,
    resolveDirtyBeforeRename,
  };
}

describe("entryMutationController", () => {
  it("opens and closes a create prompt for the requested parent", () => {
    const app = harness();

    expect(app.controller.openCreatePrompt("directory", "/work/output")).toBe(true);
    expect(app.state.createPrompt).toEqual({
      kind: "directory",
      parentPath: "/work/output",
      error: "",
    });
    expect(app.controller.closeCreatePrompt()).toBe(true);
    expect(app.state.createPrompt).toBeNull();
  });

  it("validates create conflicts from the current loaded directory", async () => {
    const app = harness();
    app.context = {
      ...app.context,
      entries: [entry("/work/output", "directory")],
    };
    app.controller.openCreatePrompt("file");

    expect(await app.controller.submitCreate("output")).toBe(false);

    expect(app.state.createPrompt?.error).toBe("output already exists as a folder");
    expect(app.createFile).not.toHaveBeenCalled();
  });

  it("creates and opens a file without navigating into it", async () => {
    const app = harness();
    app.controller.openCreatePrompt("file", "/work/src");

    expect(await app.controller.submitCreate("main.py")).toBe(true);

    expect(app.createFile).toHaveBeenCalledWith(
      "connection-1",
      "/work/src",
      "main.py",
    );
    expect(app.refreshAfterCreate).toHaveBeenCalledWith("/work/src");
    expect(app.openCreatedFile).toHaveBeenCalledWith("/work/src/main.py");
    expect(app.state.createPrompt).toBeNull();
    expect(app.statuses.at(-1)).toBe("Created main.py");
    expect(app.finishOperation).toHaveBeenCalledOnce();
  });

  it("creates a folder without opening or entering it", async () => {
    const app = harness();
    app.controller.openCreatePrompt("directory");

    expect(await app.controller.submitCreate("output")).toBe(true);

    expect(app.createDir).toHaveBeenCalledWith(
      "connection-1",
      "/work",
      "output",
    );
    expect(app.openCreatedFile).not.toHaveBeenCalled();
    expect(app.state.createPrompt).toBeNull();
  });

  it("keeps API failures in the create prompt", async () => {
    const app = harness();
    app.createFile.mockRejectedValueOnce(new Error("already exists"));
    app.controller.openCreatePrompt("file");

    expect(await app.controller.submitCreate("main.py")).toBe(false);

    expect(app.state.createPrompt?.error).toBe("already exists");
    expect(app.statuses.at(-1)).toBe("already exists");
  });

  it("treats refresh and open failures as post-create warnings", async () => {
    const app = harness();
    app.refreshAfterCreate.mockRejectedValueOnce(new Error("list failed"));
    app.openCreatedFile.mockResolvedValueOnce({
      kind: "failed",
      message: "read failed",
      activation: "foreground",
    });
    app.controller.openCreatePrompt("file");

    expect(await app.controller.submitCreate("main.py")).toBe(true);

    expect(app.state.createPrompt).toBeNull();
    expect(app.statuses.at(-1)).toBe("Created main.py; refresh failed: list failed");
  });

  it("treats an unexpected open rejection as a post-create warning", async () => {
    const app = harness();
    app.openCreatedFile.mockRejectedValueOnce(new Error("reader crashed"));
    app.controller.openCreatePrompt("file");

    expect(await app.controller.submitCreate("main.py")).toBe(true);

    expect(app.state.createPrompt).toBeNull();
    expect(app.statuses.at(-1)).toBe("Created main.py; open failed: reader crashed");
  });

  it("opens rename only after dirty state is resolved", async () => {
    const app = harness();
    const target = entry("/work/main.py");

    expect(await app.controller.openRenamePrompt(target)).toBe(true);

    expect(app.resolveDirtyBeforeRename).toHaveBeenCalledWith(target);
    expect(app.state.renamePrompt).toEqual({ target, error: "" });
  });

  it("rejects a stale rename-open continuation after reset", async () => {
    const app = harness();
    const dirty = deferred<boolean>();
    app.resolveDirtyBeforeRename.mockReturnValueOnce(dirty.promise);
    const opening = app.controller.openRenamePrompt(entry("/work/main.py"));
    await settle();

    app.controller.reset();
    dirty.resolve(true);

    expect(await opening).toBe(false);
    expect(app.state.renamePrompt).toBeNull();
  });

  it("validates and applies a rename after a second dirty check", async () => {
    const app = harness();
    const target = entry("/work/main.py");
    app.context = {
      ...app.context,
      entries: [target, entry("/work/output", "directory")],
    };
    await app.controller.openRenamePrompt(target);

    expect(await app.controller.submitRename("output")).toBe(false);
    expect(app.state.renamePrompt?.error).toBe("output already exists as a folder");
    expect(await app.controller.submitRename("app.py")).toBe(true);

    const renamed = entry("/work/app.py");
    expect(app.resolveDirtyBeforeRename).toHaveBeenCalledTimes(2);
    expect(app.renameEntry).toHaveBeenCalledWith(
      "connection-1",
      "/work/main.py",
      "app.py",
    );
    expect(app.applyRenamedPath).toHaveBeenCalledWith("/work/main.py", renamed);
    expect(app.refreshAfterRename).toHaveBeenCalledWith("/work/main.py");
    expect(app.state.renamePrompt).toBeNull();
    expect(app.statuses.at(-1)).toBe("Renamed main.py to app.py");
  });

  it("closes a successful rename even when directory refresh fails", async () => {
    const app = harness();
    const target = entry("/work/main.py");
    app.refreshAfterRename.mockRejectedValueOnce(new Error("list failed"));
    await app.controller.openRenamePrompt(target);

    expect(await app.controller.submitRename("app.py")).toBe(true);

    expect(app.applyRenamedPath).toHaveBeenCalledOnce();
    expect(app.state.renamePrompt).toBeNull();
    expect(app.statuses.at(-1)).toBe(
      "Renamed main.py to app.py; refresh failed: list failed",
    );
  });

  it("closes a successful rename when the local path adapter fails", async () => {
    const app = harness();
    const target = entry("/work/main.py");
    app.applyRenamedPath.mockImplementationOnce(() => {
      throw new Error("session update failed");
    });
    await app.controller.openRenamePrompt(target);

    expect(await app.controller.submitRename("app.py")).toBe(true);

    expect(app.state.renamePrompt).toBeNull();
    expect(app.refreshAfterRename).toHaveBeenCalledOnce();
    expect(app.statuses.at(-1)).toBe(
      "Renamed main.py to app.py; local update failed: session update failed",
    );
  });

  it("ignores late remote completion after the connection resets", async () => {
    const app = harness();
    const created = deferred<RemoteEntry>();
    app.createFile.mockReturnValueOnce(created.promise);
    app.controller.openCreatePrompt("file");
    const submitting = app.controller.submitCreate("main.py");
    await settle();

    app.controller.reset();
    app.context = { ...app.context, connectionId: "connection-2" };
    created.resolve(entry("/work/main.py"));

    expect(await submitting).toBe(false);
    expect(app.refreshAfterCreate).not.toHaveBeenCalled();
    expect(app.openCreatedFile).not.toHaveBeenCalled();
    expect(app.state.createPrompt).toBeNull();
    expect(app.finishOperation).toHaveBeenCalledOnce();
  });

  it("does not apply a late rename result to a replacement connection", async () => {
    const app = harness();
    const target = entry("/work/main.py");
    const renamed = deferred<RemoteEntry>();
    await app.controller.openRenamePrompt(target);
    app.renameEntry.mockReturnValueOnce(renamed.promise);
    const submitting = app.controller.submitRename("app.py");
    await settle();

    app.controller.reset();
    app.context = { ...app.context, connectionId: "connection-2" };
    renamed.resolve(entry("/work/app.py"));

    expect(await submitting).toBe(false);
    expect(app.applyRenamedPath).not.toHaveBeenCalled();
    expect(app.refreshAfterRename).not.toHaveBeenCalled();
    expect(app.state.renamePrompt).toBeNull();
    expect(app.finishOperation).toHaveBeenCalledOnce();
  });

  it("does not close prompts while another operation is busy", async () => {
    const app = harness();
    app.controller.openCreatePrompt("file");
    app.context = { ...app.context, busy: true };

    expect(app.controller.closeCreatePrompt()).toBe(false);
    expect(await app.controller.submitCreate("main.py")).toBe(false);
    expect(app.state.createPrompt).not.toBeNull();
  });
});
