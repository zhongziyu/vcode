import { describe, expect, it, vi } from "vitest";
import type {
  FileWindowResult,
  OpenFileResult,
  RemoteEntry,
  RemoteMetadata,
} from "../api/api";
import { createLargeFileWorkspaceState } from "../large-file/largeFileWorkspaceController";
import { markFileSessionDirty } from "./fileSession";
import { setRemoteChangeNotice } from "./fileSessionFeedback";
import {
  createFileWorkspaceController,
  createFileWorkspaceState,
  fileWorkspaceActiveFeedback,
  fileWorkspaceActiveSession,
  fileWorkspaceEditorText,
  type FileWorkspaceState,
} from "./fileWorkspaceController";
import { createFileViewCoordinator } from "./fileViewCoordinator";

function metadata(size = 300_000, mtimeMs = 1_000): RemoteMetadata {
  return {
    kind: "file",
    size,
    mtimeMs,
    permissions: 0o644,
    uid: null,
    gid: null,
  };
}

function editorResult(path: string, text = `${path}\n`): OpenFileResult {
  return {
    path,
    text,
    metadata: metadata(text.length),
    encoding: "utf8",
    lineEnding: "lf",
  };
}

function windowResult(path = "/var/log/app.log"): FileWindowResult {
  return {
    path,
    text: "window\n",
    metadata: metadata(),
    startOffset: 0,
    endOffset: 7,
    encoding: "utf8",
    hasPrevious: false,
    hasNext: true,
  };
}

function entry(path: string): RemoteEntry {
  return {
    path,
    name: path.split("/").at(-1) ?? path,
    metadata: metadata(),
  };
}

function createHarness() {
  let workspace = createFileWorkspaceState();
  let largeFileWorkspace = createLargeFileWorkspaceState();
  let editorText: string | null = null;
  let busy = false;
  const statuses: string[] = [];
  const afterSessionActivated = vi.fn(async () => {});
  const loadPage = vi.fn(async () => true);
  const renamePath = vi.fn();
  const previewRenamePath = vi.fn(() => true);
  const startStream = vi.fn(async () => true);
  const stopStream = vi.fn();
  const syncActiveSession = vi.fn();
  const openEditor = vi.fn(async () => true);
  let coordinator: ReturnType<typeof createFileViewCoordinator>;
  const fileController = createFileWorkspaceController({
    getWorkspace: () => workspace,
    setWorkspace: (nextWorkspace) => {
      workspace = nextWorkspace;
    },
    onActiveSessionChanged: (_previous, next) => {
      coordinator.syncActiveSession(next);
    },
  });
  coordinator = createFileViewCoordinator({
    getWorkspace: () => workspace,
    fileController,
    getLargeFileWorkspace: () => largeFileWorkspace,
    largeFileController: {
      loadPage,
      renamePath,
      startStream,
      stopStream,
      syncActiveSession,
    },
    previewController: {
      renamePath: previewRenamePath,
    },
    readEditorText: () => editorText,
    afterSessionActivated,
    openEditor,
    isBusy: () => busy,
    setStatus: (message) => {
      statuses.push(message);
    },
  });

  return {
    coordinator,
    fileController,
    statuses,
    afterSessionActivated,
    loadPage,
    renamePath,
    previewRenamePath,
    startStream,
    stopStream,
    syncActiveSession,
    openEditor,
    get workspace(): FileWorkspaceState {
      return workspace;
    },
    get largeFileWorkspace() {
      return largeFileWorkspace;
    },
    set largeFileWorkspace(next) {
      largeFileWorkspace = next;
    },
    set editorText(text: string | null) {
      editorText = text;
    },
    set busy(value: boolean) {
      busy = value;
    },
  };
}

describe("fileViewCoordinator", () => {
  it("captures dirty Monaco text and ignores clean sessions", () => {
    const app = createHarness();
    const opened = app.fileController.openEditorResult(
      editorResult("/work/main.py", "saved\n"),
    );
    app.editorText = "edited in Monaco\n";

    expect(app.coordinator.syncActiveEditorLiveText()).toBe(false);
    expect(fileWorkspaceEditorText(app.workspace)).toBe("saved\n");

    app.fileController.updateActiveSession(markFileSessionDirty);
    expect(app.coordinator.syncActiveEditorLiveText()).toBe(true);
    expect(app.workspace.liveText.textBySessionId[opened.sessionId]).toBe(
      "edited in Monaco\n",
    );
  });

  it("marks the active editor dirty and clears an unchanged notice", () => {
    const app = createHarness();
    const opened = app.fileController.openEditorResult(
      editorResult("/work/main.py"),
    );
    app.fileController.updateFeedback(opened.sessionId, (feedback) =>
      setRemoteChangeNotice(feedback, {
        kind: "unchanged",
        path: "/work/main.py",
        metadata: metadata(),
      }));

    app.coordinator.markDirty();

    expect(fileWorkspaceActiveSession(app.workspace)).toMatchObject({
      dirty: true,
      editorChangeVersion: 1,
    });
    expect(fileWorkspaceActiveFeedback(app.workspace).remoteChangeNotice).toEqual({
      kind: "unknown",
    });
  });

  it("syncs the previous editor before activating and restoring a Viewer tab", async () => {
    const app = createHarness();
    const viewer = app.fileController.openLargeFileResult(windowResult());
    const editor = app.fileController.openEditorResult(
      editorResult("/work/main.py", "saved\n"),
    );
    app.fileController.updateActiveSession(markFileSessionDirty);
    app.editorText = "unsent editor text\n";

    await expect(app.coordinator.activateSession(viewer.sessionId)).resolves.toBe(true);

    expect(app.workspace.liveText.textBySessionId[editor.sessionId]).toBe(
      "unsent editor text\n",
    );
    expect(app.afterSessionActivated).toHaveBeenCalledOnce();
    expect(app.loadPage).toHaveBeenCalledWith({
      path: "/var/log/app.log",
      requestedPageIndex: 3,
      scrollTarget: "bottom",
      metadata: metadata(),
      firstPaint: "bottom",
    });
    expect(app.statuses).toEqual(["Activated /var/log/app.log"]);
  });

  it("rejects missing, current, and busy tab activation safely", async () => {
    const app = createHarness();
    const opened = app.fileController.openEditorResult(editorResult("/work/main.py"));

    await expect(app.coordinator.activateSession(opened.sessionId)).resolves.toBe(false);
    await expect(app.coordinator.activateSession("missing")).resolves.toBe(false);
    expect(app.statuses).toEqual(["File tab no longer exists"]);

    const second = app.fileController.openEditorResult(editorResult("/work/next.py"));
    app.busy = true;
    await expect(app.coordinator.activateSession(opened.sessionId)).resolves.toBe(false);
    expect(fileWorkspaceActiveSession(app.workspace).path).toBe(second.session.path);
  });

  it("does not restore or announce a tab cleared while activation settles", async () => {
    const app = createHarness();
    const viewer = app.fileController.openLargeFileResult(windowResult());
    app.fileController.openEditorResult(editorResult("/work/main.py"));
    let releaseActivation!: () => void;
    app.afterSessionActivated.mockImplementationOnce(() =>
      new Promise<void>((resolve) => {
        releaseActivation = resolve;
      }));

    const activating = app.coordinator.activateSession(viewer.sessionId);
    app.coordinator.clear();
    releaseActivation();

    await expect(activating).resolves.toBe(false);
    expect(app.loadPage).not.toHaveBeenCalled();
    expect(app.statuses).toEqual([]);
  });

  it("reloads the visible Viewer page and resumes Stream mode", async () => {
    const app = createHarness();
    const result = windowResult();
    app.fileController.openLargeFileResult(result);
    const session = fileWorkspaceActiveSession(app.workspace);
    app.largeFileWorkspace = {
      ...app.largeFileWorkspace,
      window: result,
      pageIndex: 2,
    };

    await expect(app.coordinator.reloadLargeFile(session)).resolves.toBe(true);
    expect(app.loadPage).toHaveBeenCalledWith({
      path: result.path,
      requestedPageIndex: 2,
      scrollTarget: "top",
      metadata: result.metadata,
      firstPaint: "top",
    });

    app.largeFileWorkspace = {
      ...app.largeFileWorkspace,
      mode: "stream",
    };
    await expect(app.coordinator.reloadLargeFile(session)).resolves.toBe(true);
    expect(app.startStream).toHaveBeenCalledOnce();
  });

  it("switches a Viewer file to Editor unless another operation is active", async () => {
    const app = createHarness();
    app.fileController.openLargeFileResult(windowResult());

    await expect(app.coordinator.editLargeFile()).resolves.toBe(true);
    expect(app.stopStream).toHaveBeenCalledWith("pause");
    expect(app.openEditor).toHaveBeenCalledWith("/var/log/app.log");

    app.busy = true;
    app.stopStream.mockClear();
    app.openEditor.mockClear();
    await expect(app.coordinator.editLargeFile()).resolves.toBe(false);
    expect(app.stopStream).not.toHaveBeenCalled();
    expect(app.openEditor).not.toHaveBeenCalled();

    app.busy = false;
    app.fileController.openEditorResult(editorResult("/work/main.py"));
    await expect(app.coordinator.editLargeFile()).resolves.toBe(false);
    expect(app.stopStream).not.toHaveBeenCalled();
    expect(app.openEditor).not.toHaveBeenCalled();
  });

  it("applies Viewer results after preserving the active dirty editor", () => {
    const app = createHarness();
    const editor = app.fileController.openEditorResult(
      editorResult("/work/main.py", "saved\n"),
    );
    app.fileController.updateActiveSession(markFileSessionDirty);
    app.editorText = "latest text\n";
    const remoteGeneration = app.workspace.remoteChangeRequests.generation;

    app.coordinator.handleLargeFileWindowResult(windowResult());

    expect(app.workspace.liveText.textBySessionId[editor.sessionId]).toBe(
      "latest text\n",
    );
    expect(app.workspace.remoteChangeRequests.generation).toBe(
      remoteGeneration + 1,
    );
    expect(fileWorkspaceActiveSession(app.workspace)).toMatchObject({
      path: "/var/log/app.log",
      mode: "largeView",
      metadata: metadata(),
    });
  });

  it("propagates rename and delete effects across file and Viewer state", () => {
    const app = createHarness();
    app.fileController.openEditorResult(editorResult("/work/project/main.py"));
    app.fileController.beginOpenRequest(
      "editorOpen",
      "conn-1",
      "/work/project/late.py",
    );
    app.fileController.beginRemoteChange("conn-1");
    const openGeneration = app.workspace.openRequests.generation;
    const remoteGeneration = app.workspace.remoteChangeRequests.generation;
    const renamed = entry("/work/renamed");

    expect(app.coordinator.applyRenamedPath("/work/project", renamed)).toBe(true);
    expect(fileWorkspaceActiveSession(app.workspace).path).toBe(
      "/work/renamed/main.py",
    );
    expect(app.renamePath).toHaveBeenCalledWith(
      "/work/project",
      "/work/renamed",
      renamed.metadata,
    );
    expect(app.previewRenamePath).toHaveBeenCalledWith(
      "/work/project",
      "/work/renamed",
    );

    expect(app.coordinator.applyDeletedPath("/work/renamed")).toBe(true);
    expect(app.workspace.registry.sessionOrder).toEqual([]);
    expect(app.workspace.openRequests.generation).toBe(openGeneration + 1);
    expect(app.workspace.remoteChangeRequests.generation).toBe(
      remoteGeneration + 2,
    );
  });

  it("clears all file state and only publishes a non-empty status", () => {
    const app = createHarness();
    app.fileController.openEditorResult(editorResult("/work/main.py"));

    app.coordinator.clear();
    expect(app.workspace.registry.sessionOrder).toEqual([]);
    expect(app.statuses).toEqual([]);

    app.coordinator.clear("Workspace cleared");
    expect(app.statuses).toEqual(["Workspace cleared"]);
  });
});
