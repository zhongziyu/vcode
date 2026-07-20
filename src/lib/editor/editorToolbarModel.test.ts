import { describe, expect, it } from "vitest";
import type { OpenFileResult, RemoteMetadata } from "../api/api";
import { createFileSession, markFileSessionDirty, openEditorFileSession, openLargeFileSession } from "../active-file/fileSession";
import type { FileWindowResult } from "../api/api";
import { rememberSaveFailure } from "../save/saveWorkflow";
import {
  createEditorToolbarState,
  createEditorToolbarTabs,
  editorToolbarNotice,
  remoteBaseName,
  type EditorToolbarStateOptions,
} from "./editorToolbarModel";
import {
  createFileSessionRegistry,
  openEditorFileInRegistry,
  openLargeFileInRegistry,
  updateFileSessionInRegistry,
} from "../active-file/fileSessionRegistry";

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

function openFileResult(path = "/tmp/app.py", text = "print('hi')\n"): OpenFileResult {
  return {
    path,
    text,
    metadata: metadata(text.length),
    encoding: "utf8",
    lineEnding: "lf",
  };
}

function fileWindowResult(path = "/var/log/app.log"): FileWindowResult {
  return {
    path,
    text: "tail\n",
    metadata: metadata(4096),
    startOffset: 4000,
    endOffset: 4005,
    encoding: "utf8",
    hasPrevious: true,
    hasNext: false,
  };
}

function toolbarState(options: Partial<EditorToolbarStateOptions> = {}) {
  return createEditorToolbarState({
    session: createFileSession(),
    connected: true,
    busy: false,
    checkingRemoteChange: false,
    remoteChangeNotice: { kind: "unknown" },
    lastSaveFailure: null,
    ...options,
  });
}

describe("editorToolbarModel", () => {
  it("formats tab labels for empty, editor, and large view sessions", () => {
    expect(toolbarState().tabLabel).toBe("No file");
    expect(toolbarState().tabs).toEqual([]);

    const editor = openEditorFileSession(createFileSession(), openFileResult("/tmp/project/app.py"));
    expect(toolbarState({ session: editor }).tabLabel).toBe("app.py");
    expect(toolbarState({ session: editor }).tabTitle).toBe("/tmp/project/app.py");
    expect(toolbarState({ session: editor }).tabs).toEqual([{
      id: "active",
      label: "app.py",
      title: "/tmp/project/app.py",
      active: true,
      dirty: false,
      closeDisabled: false,
    }]);

    const largeView = openLargeFileSession(editor, fileWindowResult("/var/log/output.log"));
    expect(toolbarState({ session: largeView }).tabLabel).toBe("output.log (view)");
  });

  it("formats registry-backed tabs in session order", () => {
    let registry = createFileSessionRegistry();
    const first = openEditorFileInRegistry(registry, openFileResult("/tmp/app.py"));
    registry = first.state;
    const dirtyUpdate = updateFileSessionInRegistry(
      registry,
      first.sessionId,
      markFileSessionDirty,
    );
    if (dirtyUpdate.kind !== "updated") {
      throw new Error("expected dirty update");
    }
    registry = dirtyUpdate.state;
    const second = openLargeFileInRegistry(registry, fileWindowResult("/var/log/output.log"));

    expect(createEditorToolbarTabs({
      registry: second.state,
      fallbackSession: second.session,
      busy: true,
    })).toEqual([
      {
        id: first.sessionId,
        label: "app.py",
        title: "/tmp/app.py",
        active: false,
        dirty: true,
        closeDisabled: true,
      },
      {
        id: second.sessionId,
        label: "output.log (view)",
        title: "/var/log/output.log",
        active: true,
        dirty: false,
        closeDisabled: true,
      },
    ]);
  });

  it("enables save only for dirty editor sessions", () => {
    const clean = openEditorFileSession(createFileSession(), openFileResult());
    const dirty = markFileSessionDirty(clean);

    expect(toolbarState({ session: clean }).saveDisabled).toBe(true);
    expect(toolbarState({ session: dirty }).saveDisabled).toBe(false);
    expect(toolbarState({ session: dirty, busy: true }).saveDisabled).toBe(true);
    expect(toolbarState({ session: dirty, checkingRemoteChange: true }).saveDisabled).toBe(true);
  });

  it("enables remote checks only for connected idle editor sessions", () => {
    const editor = openEditorFileSession(createFileSession(), openFileResult());
    const largeView = openLargeFileSession(editor, fileWindowResult());

    expect(toolbarState({ session: editor }).checkDisabled).toBe(false);
    expect(toolbarState({ session: editor, connected: false }).checkDisabled).toBe(true);
    expect(toolbarState({ session: editor, busy: true }).checkDisabled).toBe(true);
    expect(toolbarState({ session: largeView }).checkDisabled).toBe(true);
  });

  it("shows retry only while the failed editor document is still active", () => {
    const editor = openEditorFileSession(createFileSession(), openFileResult());
    const failure = rememberSaveFailure(editor, "/tmp/app.py", "network failed");

    expect(toolbarState({ session: editor, lastSaveFailure: failure }).retry).toEqual({
      title: "network failed",
      disabled: false,
    });
    expect(toolbarState({ session: editor, connected: false, lastSaveFailure: failure }).retry).toEqual({
      title: "network failed",
      disabled: true,
    });

    const reopened = openEditorFileSession(editor, openFileResult());
    expect(toolbarState({ session: reopened, lastSaveFailure: failure }).retry).toBeNull();
  });

  it("maps remote change notices to compact UI notices", () => {
    const editor = openEditorFileSession(createFileSession(), openFileResult());
    const details = {
      expectedMetadata: metadata(12, 1000),
      currentMetadata: metadata(13, 2000),
    };

    expect(editorToolbarNotice(editor, { kind: "unknown" })).toBeNull();
    expect(editorToolbarNotice(editor, {
      kind: "changed",
      path: "/tmp/app.py",
      details,
    })).toEqual({
      text: "Remote changed",
      title: "Remote changed",
      changed: true,
    });
    expect(editorToolbarNotice(editor, {
      kind: "unavailable",
      path: "/tmp/app.py",
      message: "stat failed",
    })).toEqual({
      text: "Check failed",
      title: "stat failed",
      changed: false,
    });
  });

  it("extracts remote base names", () => {
    expect(remoteBaseName("/tmp/project/app.py")).toBe("app.py");
    expect(remoteBaseName("relative.txt")).toBe("relative.txt");
    expect(remoteBaseName("/tmp/project/")).toBe("project");
    expect(remoteBaseName("/")).toBe("/");
  });
});
