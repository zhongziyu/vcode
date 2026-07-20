import { describe, expect, it } from "vitest";
import type {
  FileWindowResult,
  OpenFileResult,
  RemoteEntry,
  RemoteMetadata,
} from "../api/api";
import {
  clearActiveFileTransition,
  openEditorFileTransition,
  openLargeFilePageTransition,
  renameActivePathTransition,
  type ActiveFileTransitionState,
} from "./activeFileTransition";
import {
  createFileSession,
  markFileSessionDirty,
  openEditorFileSession,
  openLargeFileSession,
} from "./fileSession";
import { largeFileSnapshotKey } from "../large-file/largeFileModel";

function metadata(size: number, mtimeMs: number | null = 1000): RemoteMetadata {
  return {
    kind: "file",
    size,
    mtimeMs,
    permissions: 0o644,
    uid: null,
    gid: null,
  };
}

function openFileResult({
  path = "/tmp/app.py",
  text = "print('hi')\n",
  size = text.length,
}: {
  path?: string;
  text?: string;
  size?: number;
} = {}): OpenFileResult {
  return {
    path,
    text,
    metadata: metadata(size),
    encoding: "utf8",
    lineEnding: "lf",
  };
}

function fileWindowResult({
  path = "/var/log/app.log",
  text = "tail\n",
  size = 4096,
  startOffset = 4000,
  endOffset = 4005,
}: {
  path?: string;
  text?: string;
  size?: number;
  startOffset?: number;
  endOffset?: number;
} = {}): FileWindowResult {
  return {
    path,
    text,
    metadata: metadata(size),
    startOffset,
    endOffset,
    encoding: "utf8",
    hasPrevious: startOffset > 0,
    hasNext: endOffset < size,
  };
}

function remoteEntry(path: string, entryMetadata = metadata(128, 2000)): RemoteEntry {
  return {
    path,
    name: path.split("/").pop() ?? path,
    metadata: entryMetadata,
  };
}

function transitionState(
  overrides: Partial<ActiveFileTransitionState> = {},
): ActiveFileTransitionState {
  return {
    fileSession: createFileSession(),
    largeViewMode: "page",
    largeFileWindow: null,
    largeFilePageIndex: 1,
    largeFileScrollTarget: "none",
    remoteChangeNotice: { kind: "unknown" },
    lastSaveFailure: null,
    ...overrides,
  };
}

describe("activeFileTransition", () => {
  it("clears active files and requests all active-view reset effects", () => {
    const editor = markFileSessionDirty(
      openEditorFileSession(createFileSession(), openFileResult()),
    );
    const state = transitionState({
      fileSession: editor,
      largeViewMode: "stream",
      largeFileWindow: fileWindowResult(),
      largeFilePageIndex: 3,
      largeFileScrollTarget: "bottom",
      remoteChangeNotice: {
        kind: "unavailable",
        path: "/tmp/app.py",
        message: "offline",
      },
      lastSaveFailure: {
        path: "/tmp/app.py",
        editorDocumentVersion: editor.editorDocumentVersion,
        message: "save failed",
      },
    });

    const result = clearActiveFileTransition(state);

    expect(result.state).toMatchObject({
      fileSession: {
        path: "",
        mode: "empty",
        dirty: false,
        editorDocumentVersion: editor.editorDocumentVersion + 1,
      },
      largeViewMode: "page",
      largeFileWindow: null,
      largeFilePageIndex: 1,
      largeFileScrollTarget: "none",
      remoteChangeNotice: { kind: "unknown" },
      lastSaveFailure: null,
    });
    expect(result.effects).toEqual([
      { kind: "invalidateOpenFileRequests" },
      { kind: "invalidateRemoteChangeChecks" },
      { kind: "resetLargeFileStream" },
      { kind: "resetLargeFileCache", metadata: null, clearAutoFill: true },
    ]);
  });

  it("opens editor files as the active mode and clears large-view state", () => {
    const state = transitionState({
      fileSession: openLargeFileSession(createFileSession(), fileWindowResult()),
      largeViewMode: "stream",
      largeFileWindow: fileWindowResult(),
      largeFilePageIndex: 4,
      largeFileScrollTarget: "bottom",
    });

    const result = openEditorFileTransition(state, openFileResult());

    expect(result.state).toMatchObject({
      fileSession: {
        path: "/tmp/app.py",
        mode: "editor",
        editorText: "print('hi')\n",
        dirty: false,
      },
      largeViewMode: "page",
      largeFileWindow: null,
      largeFilePageIndex: 1,
      largeFileScrollTarget: "none",
      remoteChangeNotice: { kind: "unknown" },
      lastSaveFailure: null,
    });
    expect(result.effects).toEqual([
      { kind: "invalidateRemoteChangeChecks" },
      { kind: "resetLargeFileStream" },
      { kind: "resetLargeFileCache", metadata: null, clearAutoFill: true },
    ]);
  });

  it("opens large file pages and resets cache when path or snapshot changes", () => {
    const window = fileWindowResult({ size: 8192, startOffset: 4096, endOffset: 8192 });
    const state = transitionState({
      fileSession: openEditorFileSession(createFileSession(), openFileResult()),
    });

    const result = openLargeFilePageTransition({
      state,
      result: window,
      pageIndex: 99,
      cacheSnapshot: "",
    });

    expect(result.state.fileSession.path).toBe("/var/log/app.log");
    expect(result.state.fileSession.mode).toBe("largeView");
    expect(result.state.largeViewMode).toBe("page");
    expect(result.state.largeFileWindow).toBe(window);
    expect(result.state.largeFilePageIndex).toBe(1);
    expect(result.effects).toEqual([
      { kind: "invalidateRemoteChangeChecks" },
      { kind: "resetLargeFileStream" },
      { kind: "resetLargeFileCache", metadata: window.metadata, clearAutoFill: false },
    ]);
  });

  it("keeps cache when opening another page for the same active large-file snapshot", () => {
    const window = fileWindowResult();
    const state = transitionState({
      fileSession: openLargeFileSession(createFileSession(), window),
      largeFileWindow: window,
      largeFilePageIndex: 2,
    });

    const result = openLargeFilePageTransition({
      state,
      result: window,
      cacheSnapshot: largeFileSnapshotKey(window.metadata),
    });

    expect(result.state.largeFileWindow).toBe(window);
    expect(result.effects).toEqual([
      { kind: "invalidateRemoteChangeChecks" },
      { kind: "resetLargeFileStream" },
    ]);
  });

  it("renames the active file and updates the large-file window for exact matches", () => {
    const window = fileWindowResult({ path: "/tmp/app.log" });
    const state = transitionState({
      fileSession: openLargeFileSession(createFileSession(), window),
      largeFileWindow: window,
    });
    const renamed = remoteEntry("/tmp/main.log", metadata(512, 3000));

    const result = renameActivePathTransition(state, "/tmp/app.log", renamed);

    expect(result.state.fileSession.path).toBe("/tmp/main.log");
    expect(result.state.fileSession.metadata).toEqual(renamed.metadata);
    expect(result.state.largeFileWindow).toMatchObject({
      path: "/tmp/main.log",
      metadata: renamed.metadata,
    });
    expect(result.state.remoteChangeNotice).toEqual({ kind: "unknown" });
    expect(result.effects).toEqual([{ kind: "invalidateRemoteChangeChecks" }]);
  });

  it("renames active paths inside renamed directories without replacing child metadata", () => {
    const window = fileWindowResult({ path: "/tmp/project/output/app.log" });
    const childMetadata = window.metadata;
    const state = transitionState({
      fileSession: openLargeFileSession(createFileSession(), window),
      largeFileWindow: window,
    });

    const result = renameActivePathTransition(
      state,
      "/tmp/project",
      remoteEntry("/tmp/renamed", metadata(0, 4000)),
    );

    expect(result.state.fileSession.path).toBe("/tmp/renamed/output/app.log");
    expect(result.state.fileSession.metadata).toEqual(childMetadata);
    expect(result.state.largeFileWindow).toMatchObject({
      path: "/tmp/renamed/output/app.log",
      metadata: childMetadata,
    });
  });

  it("leaves empty active state unchanged on rename", () => {
    const state = transitionState();
    const result = renameActivePathTransition(
      state,
      "/tmp/app.py",
      remoteEntry("/tmp/main.py"),
    );

    expect(result.state).toBe(state);
    expect(result.effects).toEqual([]);
  });
});
