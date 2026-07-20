import { describe, expect, it } from "vitest";
import type {
  FileWindowEncoding,
  FileWindowResult,
  LineEnding,
  OpenFileResult,
  RemoteMetadata,
  TextEncoding,
} from "../api/api";
import {
  applySaveSuccess,
  clearFileSession,
  createFileSession,
  createSaveSnapshot,
  discardFileSessionChanges,
  markFileSessionDirty,
  openEditorFileSession,
  openLargeFileSession,
  renameFileSessionPath,
  updateFileSessionMetadata,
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

describe("fileSession", () => {
  it("opens editor files as a clean editable session", () => {
    const session = openEditorFileSession(createFileSession(), openFileResult());

    expect(session.path).toBe("/tmp/app.py");
    expect(session.mode).toBe("editor");
    expect(session.editorText).toBe("print('hi')\n");
    expect(session.editorDocumentVersion).toBe(1);
    expect(session.editorChangeVersion).toBe(0);
    expect(session.dirty).toBe(false);
  });

  it("marks only editor sessions dirty", () => {
    const empty = createFileSession();
    expect(markFileSessionDirty(empty)).toBe(empty);

    const editor = openEditorFileSession(empty, openFileResult());
    const dirty = markFileSessionDirty(editor);

    expect(dirty.dirty).toBe(true);
    expect(dirty.editorChangeVersion).toBe(1);
  });

  it("discards dirty editor changes by restoring the loaded document version", () => {
    const dirty = markFileSessionDirty(openEditorFileSession(createFileSession(), openFileResult()));
    const discarded = discardFileSessionChanges(dirty);

    expect(discarded.path).toBe("/tmp/app.py");
    expect(discarded.editorText).toBe("print('hi')\n");
    expect(discarded.editorDocumentVersion).toBe(dirty.editorDocumentVersion + 1);
    expect(discarded.editorChangeVersion).toBe(0);
    expect(discarded.dirty).toBe(false);
    expect(discardFileSessionChanges(createFileSession())).toEqual(createFileSession());
  });

  it("captures save snapshots with path, metadata, encoding, and change version", () => {
    const session = markFileSessionDirty(
      openEditorFileSession(
        createFileSession(),
        openFileResult({ encoding: "utf8Bom", lineEnding: "crlf" }),
      ),
    );

    const result = createSaveSnapshot(session, "changed\r\n");

    expect(result).toMatchObject({
      ok: true,
      snapshot: {
        path: "/tmp/app.py",
        text: "changed\r\n",
        encoding: "utf8Bom",
        lineEnding: "crlf",
        conflictPolicy: "stop",
        changeVersion: 1,
      },
    });
  });

  it("rejects save snapshots for stale expected paths", () => {
    const session = openEditorFileSession(createFileSession(), openFileResult());

    expect(createSaveSnapshot(session, "", { expectedPath: "/tmp/old.py" })).toEqual({
      ok: false,
      reason: "pathMismatch",
      expectedPath: "/tmp/old.py",
    });
  });

  it("applies save success and clears dirty when no later edits exist", () => {
    const dirty = markFileSessionDirty(openEditorFileSession(createFileSession(), openFileResult()));
    const snapshotResult = createSaveSnapshot(dirty, "changed\n");
    if (!snapshotResult.ok) {
      throw new Error("expected save snapshot");
    }

    const outcome = applySaveSuccess(dirty, snapshotResult.snapshot, metadata(8, 2000));

    expect(outcome.kind).toBe("saved");
    expect(outcome.session.editorText).toBe("changed\n");
    expect(outcome.session.editorChangeVersion).toBe(0);
    expect(outcome.session.dirty).toBe(false);
    expect(outcome.session.metadata?.mtimeMs).toBe(2000);
  });

  it("keeps dirty state when the user edits while a save is in flight", () => {
    const dirty = markFileSessionDirty(openEditorFileSession(createFileSession(), openFileResult()));
    const snapshotResult = createSaveSnapshot(dirty, "saved copy\n");
    if (!snapshotResult.ok) {
      throw new Error("expected save snapshot");
    }

    const editedAgain = markFileSessionDirty(dirty);
    const outcome = applySaveSuccess(editedAgain, snapshotResult.snapshot, metadata(11, 3000));

    expect(outcome.kind).toBe("localEditsRemain");
    expect(outcome.session.editorText).toBe("print('hi')\n");
    expect(outcome.session.editorChangeVersion).toBe(2);
    expect(outcome.session.dirty).toBe(true);
    expect(outcome.session.metadata?.mtimeMs).toBe(3000);
  });

  it("leaves stale active sessions untouched when a save completes for another file", () => {
    const first = openEditorFileSession(createFileSession(), openFileResult({ path: "/tmp/a.py" }));
    const snapshotResult = createSaveSnapshot(first, "a = 1\n");
    if (!snapshotResult.ok) {
      throw new Error("expected save snapshot");
    }

    const second = openEditorFileSession(first, openFileResult({ path: "/tmp/b.py" }));
    const outcome = applySaveSuccess(second, snapshotResult.snapshot, metadata(6, 4000));

    expect(outcome.kind).toBe("staleActiveFile");
    expect(outcome.session).toBe(second);
  });

  it("opens large file views without incrementing editor document version", () => {
    const editor = openEditorFileSession(createFileSession(), openFileResult());
    const largeView = openLargeFileSession(editor, fileWindowResult());

    expect(largeView.path).toBe("/var/log/app.log");
    expect(largeView.mode).toBe("largeView");
    expect(largeView.editorText).toBe("");
    expect(largeView.editorDocumentVersion).toBe(editor.editorDocumentVersion);
    expect(largeView.dirty).toBe(false);
  });

  it("updates metadata and rename paths without disturbing unrelated editor state", () => {
    const dirty = markFileSessionDirty(
      openEditorFileSession(createFileSession(), openFileResult({ path: "/tmp/project/app.py" })),
    );
    const updated = updateFileSessionMetadata(dirty, metadata(32, 5000));
    const renamedParent = renameFileSessionPath(
      updated,
      "/tmp/project",
      "/tmp/renamed",
      metadata(0, 6000),
    );
    const renamedFile = renameFileSessionPath(
      renamedParent,
      "/tmp/renamed/app.py",
      "/tmp/renamed/main.py",
      metadata(64, 7000),
    );

    expect(updated.metadata?.mtimeMs).toBe(5000);
    expect(renamedParent.path).toBe("/tmp/renamed/app.py");
    expect(renamedParent.dirty).toBe(true);
    expect(renamedFile.path).toBe("/tmp/renamed/main.py");
    expect(renamedFile.metadata?.mtimeMs).toBe(7000);
    expect(renamedFile.dirty).toBe(false);
  });

  it("clears active state and advances editor document version", () => {
    const session = openEditorFileSession(createFileSession(), openFileResult());
    const cleared = clearFileSession(markFileSessionDirty(session));

    expect(cleared.path).toBe("");
    expect(cleared.metadata).toBeNull();
    expect(cleared.mode).toBe("empty");
    expect(cleared.dirty).toBe(false);
    expect(cleared.editorDocumentVersion).toBe(2);
  });
});
