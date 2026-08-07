import { describe, expect, it } from "vitest";
import type {
  FileWindowEncoding,
  FileWindowResult,
  LineEnding,
  OpenFileResult,
  RemoteEntry,
  RemoteMetadata,
  SaveResult,
  TextEncoding,
} from "../api/api";
import {
  activeFileSession,
  activateFileSession,
  applyFileSessionSaveSuccessInRegistry,
  closeFileSession,
  createFileSessionRegistry,
  findFileSessionId,
  getFileSession,
  openEditorFileInRegistry,
  openLargeFileInRegistry,
  openPreviewFileInRegistry,
  removeFileSessionsUnderPath,
  renameFileSessionsInRegistry,
  setSingleActiveFileSessionInRegistry,
  updateFileSessionInRegistry,
} from "./fileSessionRegistry";
import {
  createFileSession,
  createSaveSnapshot,
  markFileSessionDirty,
} from "./fileSession";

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
  encoding = "utf8",
  lineEnding = "lf",
}: {
  path?: string;
  text?: string;
  size?: number;
  encoding?: TextEncoding;
  lineEnding?: LineEnding;
} = {}): OpenFileResult {
  return {
    path,
    text,
    metadata: metadata(size),
    encoding,
    lineEnding,
  };
}

function fileWindowResult({
  path = "/var/log/app.log",
  text = "tail\n",
  size = 4096,
  startOffset = 4000,
  endOffset = 4005,
  encoding = "utf8",
}: {
  path?: string;
  text?: string;
  size?: number;
  startOffset?: number;
  endOffset?: number;
  encoding?: FileWindowEncoding;
} = {}): FileWindowResult {
  return {
    path,
    text,
    metadata: metadata(size),
    startOffset,
    endOffset,
    encoding,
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

function saveResult(size: number, mtimeMs: number): SaveResult {
  return {
    metadata: metadata(size, mtimeMs),
  };
}

describe("fileSessionRegistry", () => {
  it("creates editor sessions and activates the newest opened session", () => {
    let state = createFileSessionRegistry();

    const first = openEditorFileInRegistry(
      state,
      openFileResult({ path: "/tmp/a.py", text: "a = 1\n" }),
    );
    state = first.state;
    const second = openEditorFileInRegistry(
      state,
      openFileResult({ path: "/tmp/b.py", text: "b = 1\n" }),
    );

    expect(first.kind).toBe("created");
    expect(second.kind).toBe("created");
    expect(second.state.sessionOrder).toEqual([first.sessionId, second.sessionId]);
    expect(second.state.activeSessionId).toBe(second.sessionId);
    expect(activeFileSession(second.state)).toMatchObject({
      path: "/tmp/b.py",
      mode: "editor",
      editorText: "b = 1\n",
    });
  });

  it("adds completed background opens without changing the active session", () => {
    const active = openEditorFileInRegistry(
      createFileSessionRegistry(),
      openFileResult({ path: "/tmp/active.py" }),
    );
    const background = openEditorFileInRegistry(
      active.state,
      openFileResult({ path: "/tmp/background.py" }),
      { activate: false },
    );

    expect(background.kind).toBe("created");
    expect(background.state.sessionOrder).toEqual([active.sessionId, background.sessionId]);
    expect(background.state.activeSessionId).toBe(active.sessionId);
    expect(activeFileSession(background.state).path).toBe("/tmp/active.py");

    const existing = openEditorFileInRegistry(
      background.state,
      openFileResult({ path: "/tmp/background.py" }),
      { activate: false },
    );
    expect(existing.kind).toBe("existing");
    expect(existing.state).toBe(background.state);
    expect(existing.state.activeSessionId).toBe(active.sessionId);
  });

  it("activates a background result when no other tab can own focus", () => {
    const background = openEditorFileInRegistry(
      createFileSessionRegistry(),
      openFileResult({ path: "/tmp/background.py" }),
      { activate: false },
    );

    expect(background.kind).toBe("created");
    expect(background.state.activeSessionId).toBe(background.sessionId);
    expect(activeFileSession(background.state).path).toBe("/tmp/background.py");
  });

  it("reuses an existing editor session for the same path without overwriting dirty edits", () => {
    let state = createFileSessionRegistry();
    const opened = openEditorFileInRegistry(state, openFileResult({ text: "remote\n" }));
    state = opened.state;

    const dirtyUpdate = updateFileSessionInRegistry(
      state,
      opened.sessionId,
      markFileSessionDirty,
    );
    if (dirtyUpdate.kind !== "updated") {
      throw new Error("expected dirty update");
    }
    state = dirtyUpdate.state;

    const reopened = openEditorFileInRegistry(
      state,
      openFileResult({ text: "new remote text\n" }),
    );

    expect(reopened.kind).toBe("activated");
    expect(reopened.sessionId).toBe(opened.sessionId);
    expect(reopened.session.editorText).toBe("remote\n");
    expect(reopened.session.dirty).toBe(true);
    expect(reopened.state.sessionOrder).toEqual([opened.sessionId]);
  });

  it("keeps editor and large-view sessions separate for the same path", () => {
    let state = createFileSessionRegistry();
    const editor = openEditorFileInRegistry(
      state,
      openFileResult({ path: "/var/log/app.log" }),
    );
    state = editor.state;
    const largeView = openLargeFileInRegistry(
      state,
      fileWindowResult({ path: "/var/log/app.log" }),
    );

    expect(largeView.kind).toBe("created");
    expect(largeView.sessionId).not.toBe(editor.sessionId);
    expect(largeView.state.sessionOrder).toEqual([editor.sessionId, largeView.sessionId]);
    expect(findFileSessionId(largeView.state, "/var/log/app.log", "editor")).toBe(editor.sessionId);
    expect(findFileSessionId(largeView.state, "/var/log/app.log", "largeView")).toBe(
      largeView.sessionId,
    );
  });

  it("reuses previews while keeping editor and preview sessions separate", () => {
    const path = "/tmp/chart.png";
    const editor = openEditorFileInRegistry(
      createFileSessionRegistry(),
      openFileResult({ path, text: "not really an image\n" }),
    );
    const preview = openPreviewFileInRegistry(editor.state, remoteEntry(path));
    const reopened = openPreviewFileInRegistry(preview.state, remoteEntry(path));

    expect(preview.kind).toBe("created");
    expect(preview.sessionId).not.toBe(editor.sessionId);
    expect(preview.session.mode).toBe("preview");
    expect(reopened.kind).toBe("activated");
    expect(reopened.sessionId).toBe(preview.sessionId);
    expect(reopened.state.sessionOrder).toEqual([editor.sessionId, preview.sessionId]);
    expect(findFileSessionId(reopened.state, path, "editor")).toBe(editor.sessionId);
    expect(findFileSessionId(reopened.state, path, "preview")).toBe(preview.sessionId);
  });

  it("activates existing sessions and ignores stale session ids", () => {
    let state = createFileSessionRegistry();
    const first = openEditorFileInRegistry(state, openFileResult({ path: "/tmp/a.py" }));
    state = first.state;
    const second = openEditorFileInRegistry(state, openFileResult({ path: "/tmp/b.py" }));
    state = second.state;

    const activated = activateFileSession(state, first.sessionId);
    const missing = activateFileSession(activated.state, "missing-session");

    expect(activated.kind).toBe("activated");
    expect(activated.state.activeSessionId).toBe(first.sessionId);
    expect(missing.kind).toBe("missing");
    expect(missing.state).toBe(activated.state);
  });

  it("can replace the registry with a single visible active session", () => {
    let state = createFileSessionRegistry();
    const first = openEditorFileInRegistry(state, openFileResult({ path: "/tmp/a.py" }));
    state = first.state;
    const second = openEditorFileInRegistry(state, openFileResult({ path: "/tmp/b.py" }));
    state = second.state;

    const active = setSingleActiveFileSessionInRegistry(
      state,
      markFileSessionDirty(second.session),
    );

    expect(active.kind).toBe("active");
    if (active.kind !== "active") {
      throw new Error("expected active single session");
    }
    expect(active.sessionId).toBe(second.sessionId);
    expect(active.state.sessionOrder).toEqual([second.sessionId]);
    expect(active.state.sessionsById).toEqual({
      [second.sessionId]: {
        ...second.session,
        dirty: true,
        editorChangeVersion: 1,
      },
    });
    expect(activeFileSession(active.state)).toEqual({
      ...second.session,
      dirty: true,
      editorChangeVersion: 1,
    });
  });

  it("clears the registry when the single visible active session is empty", () => {
    let state = createFileSessionRegistry();
    const opened = openEditorFileInRegistry(state, openFileResult());
    state = opened.state;
    const emptySession = {
      ...createFileSession(),
      editorDocumentVersion: 3,
    };

    const cleared = setSingleActiveFileSessionInRegistry(state, emptySession);

    expect(cleared.kind).toBe("empty");
    expect(cleared.session.editorDocumentVersion).toBe(3);
    expect(cleared.state.activeSessionId).toBe("");
    expect(cleared.state.sessionOrder).toEqual([]);
    expect(cleared.state.sessionsById).toEqual({});
    expect(cleared.state.nextSessionOrdinal).toBe(2);
  });

  it("closes clean active sessions and activates the next neighbor", () => {
    let state = createFileSessionRegistry();
    const first = openEditorFileInRegistry(state, openFileResult({ path: "/tmp/a.py" }));
    state = first.state;
    const second = openEditorFileInRegistry(state, openFileResult({ path: "/tmp/b.py" }));
    state = second.state;
    const third = openEditorFileInRegistry(state, openFileResult({ path: "/tmp/c.py" }));
    state = third.state;

    const activated = activateFileSession(state, second.sessionId);
    if (activated.kind !== "activated") {
      throw new Error("expected activation");
    }

    const closed = closeFileSession(activated.state, second.sessionId);

    expect(closed.kind).toBe("closed");
    if (closed.kind !== "closed") {
      throw new Error("expected closed");
    }
    expect(closed.state.sessionOrder).toEqual([first.sessionId, third.sessionId]);
    expect(closed.state.activeSessionId).toBe(third.sessionId);
    expect(closed.activeSession.path).toBe("/tmp/c.py");
  });

  it("blocks dirty session close unless forced", () => {
    let state = createFileSessionRegistry();
    const opened = openEditorFileInRegistry(state, openFileResult());
    state = opened.state;

    const dirtyUpdate = updateFileSessionInRegistry(
      state,
      opened.sessionId,
      markFileSessionDirty,
    );
    if (dirtyUpdate.kind !== "updated") {
      throw new Error("expected dirty update");
    }
    state = dirtyUpdate.state;

    const blocked = closeFileSession(state, opened.sessionId);
    const forced = closeFileSession(state, opened.sessionId, { force: true });

    expect(blocked.kind).toBe("dirty");
    expect(forced.kind).toBe("closed");
    if (forced.kind !== "closed") {
      throw new Error("expected forced close");
    }
    expect(forced.state.sessionOrder).toEqual([]);
    expect(activeFileSession(forced.state).mode).toBe("empty");
  });

  it("renames exact file sessions and nested paths under a renamed directory", () => {
    let state = createFileSessionRegistry();
    const file = openEditorFileInRegistry(
      state,
      openFileResult({ path: "/tmp/project/app.py" }),
    );
    state = file.state;
    const child = openEditorFileInRegistry(
      state,
      openFileResult({ path: "/tmp/project/src/main.py" }),
    );
    state = child.state;
    const sibling = openEditorFileInRegistry(
      state,
      openFileResult({ path: "/tmp/project-old/app.py" }),
    );
    state = sibling.state;

    const renamedParent = renameFileSessionsInRegistry(
      state,
      "/tmp/project",
      remoteEntry("/tmp/renamed", metadata(0, 3000)),
    );
    if (renamedParent.kind !== "renamed") {
      throw new Error("expected parent rename");
    }

    const renamedFile = renameFileSessionsInRegistry(
      renamedParent.state,
      "/tmp/renamed/app.py",
      remoteEntry("/tmp/renamed/main.py", metadata(32, 4000)),
    );
    if (renamedFile.kind !== "renamed") {
      throw new Error("expected file rename");
    }

    expect(renamedParent.updatedSessionIds).toEqual([file.sessionId, child.sessionId]);
    expect(renamedFile.updatedSessionIds).toEqual([file.sessionId]);
    expect(getFileSession(renamedFile.state, file.sessionId)).toMatchObject({
      path: "/tmp/renamed/main.py",
      metadata: metadata(32, 4000),
      dirty: false,
    });
    expect(getFileSession(renamedFile.state, child.sessionId)?.path).toBe(
      "/tmp/renamed/src/main.py",
    );
    expect(getFileSession(renamedFile.state, sibling.sessionId)?.path).toBe(
      "/tmp/project-old/app.py",
    );
  });

  it("blocks removing dirty sessions under a deleted path unless forced", () => {
    let state = createFileSessionRegistry();
    const parent = openEditorFileInRegistry(
      state,
      openFileResult({ path: "/tmp/project/app.py" }),
    );
    state = parent.state;
    const child = openEditorFileInRegistry(
      state,
      openFileResult({ path: "/tmp/project/src/main.py" }),
    );
    state = child.state;
    const sibling = openEditorFileInRegistry(
      state,
      openFileResult({ path: "/tmp/project-old/app.py" }),
    );
    state = sibling.state;

    const dirtyUpdate = updateFileSessionInRegistry(
      state,
      child.sessionId,
      markFileSessionDirty,
    );
    if (dirtyUpdate.kind !== "updated") {
      throw new Error("expected dirty update");
    }
    state = dirtyUpdate.state;

    const blocked = removeFileSessionsUnderPath(state, "/tmp/project");
    const forced = removeFileSessionsUnderPath(state, "/tmp/project", { force: true });

    expect(blocked.kind).toBe("dirty");
    if (blocked.kind !== "dirty") {
      throw new Error("expected dirty remove block");
    }
    expect(blocked.affectedSessionIds).toEqual([parent.sessionId, child.sessionId]);
    expect(blocked.dirtySessionIds).toEqual([child.sessionId]);
    expect(forced.kind).toBe("removed");
    if (forced.kind !== "removed") {
      throw new Error("expected forced remove");
    }
    expect(forced.removedSessionIds).toEqual([parent.sessionId, child.sessionId]);
    expect(forced.state.sessionOrder).toEqual([sibling.sessionId]);
    expect(forced.state.activeSessionId).toBe(sibling.sessionId);
  });

  it("ignores empty rename and remove paths", () => {
    let state = createFileSessionRegistry();
    const opened = openEditorFileInRegistry(
      state,
      openFileResult({ path: "/tmp/app.py" }),
    );
    state = opened.state;

    const renamed = renameFileSessionsInRegistry(
      state,
      "",
      remoteEntry("/tmp/main.py"),
    );
    const removed = removeFileSessionsUnderPath(state, "");

    expect(renamed.kind).toBe("unchanged");
    expect(renamed.state).toBe(state);
    expect(removed.kind).toBe("unchanged");
    expect(removed.state).toBe(state);
    expect(getFileSession(state, opened.sessionId)?.path).toBe("/tmp/app.py");
  });

  it("applies save success to the requested session without changing the active tab", () => {
    let state = createFileSessionRegistry();
    const first = openEditorFileInRegistry(
      state,
      openFileResult({ path: "/tmp/a.py", text: "a = 1\n" }),
    );
    state = first.state;
    const dirtyUpdate = updateFileSessionInRegistry(
      state,
      first.sessionId,
      markFileSessionDirty,
    );
    if (dirtyUpdate.kind !== "updated") {
      throw new Error("expected dirty update");
    }
    state = dirtyUpdate.state;
    const snapshot = createSaveSnapshot(dirtyUpdate.session, "a = 2\n");
    if (!snapshot.ok) {
      throw new Error("expected save snapshot");
    }

    const second = openEditorFileInRegistry(state, openFileResult({ path: "/tmp/b.py" }));
    state = second.state;

    const saved = applyFileSessionSaveSuccessInRegistry(
      state,
      first.sessionId,
      snapshot.snapshot,
      saveResult(6, 5000),
    );

    expect(saved.kind).toBe("saved");
    if (saved.kind === "staleSession") {
      throw new Error("expected save to apply");
    }
    expect(saved.state.activeSessionId).toBe(second.sessionId);
    expect(getFileSession(saved.state, first.sessionId)).toMatchObject({
      path: "/tmp/a.py",
      editorText: "a = 2\n",
      dirty: false,
    });
    expect(activeFileSession(saved.state).path).toBe("/tmp/b.py");
  });

  it("keeps local edits when a save result returns after newer edits in the same session", () => {
    let state = createFileSessionRegistry();
    const opened = openEditorFileInRegistry(state, openFileResult());
    state = opened.state;
    const dirtyOnce = updateFileSessionInRegistry(
      state,
      opened.sessionId,
      markFileSessionDirty,
    );
    if (dirtyOnce.kind !== "updated") {
      throw new Error("expected dirty update");
    }
    const snapshot = createSaveSnapshot(dirtyOnce.session, "saved copy\n");
    if (!snapshot.ok) {
      throw new Error("expected save snapshot");
    }

    const dirtyTwice = updateFileSessionInRegistry(
      dirtyOnce.state,
      opened.sessionId,
      markFileSessionDirty,
    );
    if (dirtyTwice.kind !== "updated") {
      throw new Error("expected second dirty update");
    }

    const saved = applyFileSessionSaveSuccessInRegistry(
      dirtyTwice.state,
      opened.sessionId,
      snapshot.snapshot,
      saveResult(11, 6000),
    );

    expect(saved.kind).toBe("localEditsRemain");
    if (saved.kind === "staleSession") {
      throw new Error("expected save to apply");
    }
    expect(saved.session.editorText).toBe("print('hi')\n");
    expect(saved.session.editorChangeVersion).toBe(2);
    expect(saved.session.dirty).toBe(true);
    expect(saved.session.metadata?.mtimeMs).toBe(6000);
  });

  it("ignores stale save results for missing or mismatched sessions", () => {
    let state = createFileSessionRegistry();
    const opened = openEditorFileInRegistry(
      state,
      openFileResult({ path: "/tmp/a.py" }),
    );
    state = opened.state;
    const snapshot = createSaveSnapshot(opened.session, "a = 2\n");
    if (!snapshot.ok) {
      throw new Error("expected save snapshot");
    }

    const renamed = renameFileSessionsInRegistry(
      state,
      "/tmp/a.py",
      remoteEntry("/tmp/b.py"),
    );
    if (renamed.kind !== "renamed") {
      throw new Error("expected rename");
    }

    const stalePath = applyFileSessionSaveSuccessInRegistry(
      renamed.state,
      opened.sessionId,
      snapshot.snapshot,
      saveResult(6, 7000),
    );
    const removed = closeFileSession(state, opened.sessionId, { force: true });
    if (removed.kind !== "closed") {
      throw new Error("expected close");
    }
    const staleMissing = applyFileSessionSaveSuccessInRegistry(
      removed.state,
      opened.sessionId,
      snapshot.snapshot,
      saveResult(6, 7000),
    );

    expect(stalePath.kind).toBe("staleSession");
    expect(getFileSession(stalePath.state, opened.sessionId)?.path).toBe("/tmp/b.py");
    expect(staleMissing.kind).toBe("staleSession");
    expect(staleMissing.state).toBe(removed.state);
  });
});
