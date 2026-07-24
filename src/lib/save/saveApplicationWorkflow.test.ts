import { describe, expect, it } from "vitest";
import type {
  OpenFileResult,
  RemoteMetadata,
  SaveConflictDetails,
  SaveResult,
} from "../api/api";
import {
  createFileSession,
  createSaveSnapshot,
  markFileSessionDirty,
  openEditorFileSession,
} from "../active-file/fileSession";
import {
  createFileSessionFeedback,
  setLastSaveFailure,
  setRemoteChangeNotice,
} from "../active-file/fileSessionFeedback";
import {
  resolveSaveFailureApplication,
  resolveSaveSuccessApplication,
} from "./saveApplicationWorkflow";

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

function saveResult(size: number, mtimeMs = 2000): SaveResult {
  return {
    metadata: metadata(size, mtimeMs),
  };
}

function conflictDetails(): SaveConflictDetails {
  return {
    expectedMetadata: metadata(12, 1000),
    currentMetadata: metadata(14, 2000),
  };
}

function saveSnapshot(
  session: ReturnType<typeof openEditorFileSession>,
  text: string,
  conflictPolicy: "stop" | "overwrite" = "stop",
) {
  const snapshot = createSaveSnapshot(session, text, { conflictPolicy });
  if (!snapshot.ok) {
    throw new Error("expected save snapshot");
  }

  return snapshot.snapshot;
}

describe("saveApplicationWorkflow", () => {
  it("clears live text and feedback after a normal save applies", () => {
    const session = markFileSessionDirty(
      openEditorFileSession(createFileSession(), openFileResult()),
    );
    const snapshot = saveSnapshot(session, "saved\n");

    const outcome = resolveSaveSuccessApplication({
      latestSession: session,
      snapshot,
      result: saveResult(6),
      liveTextBeforeSaveResult: "saved\n",
    });

    expect(outcome.kind).toBe("applied");
    if (outcome.kind !== "applied") {
      throw new Error("expected applied save");
    }

    expect(outcome.saveKind).toBe("saved");
    expect(outcome.editorLiveTextEffect).toEqual({ kind: "clear" });
    expect(outcome.feedback).toEqual(createFileSessionFeedback());
    expect(outcome.session.dirty).toBe(false);
    expect(outcome.status).toBe("Saved 6 B");
  });

  it("labels explicit overwrite saves", () => {
    const session = markFileSessionDirty(
      openEditorFileSession(createFileSession(), openFileResult()),
    );
    const snapshot = saveSnapshot(session, "saved\n", "overwrite");

    const outcome = resolveSaveSuccessApplication({
      latestSession: session,
      snapshot,
      result: saveResult(6),
      liveTextBeforeSaveResult: "saved\n",
    });

    expect(outcome).toMatchObject({
      kind: "applied",
      saveKind: "overwritten",
      editorLiveTextEffect: { kind: "clear" },
      status: "Overwrote remote file (6 B)",
    });
  });

  it("keeps newer live text when local edits continue while saving", () => {
    const dirty = markFileSessionDirty(
      openEditorFileSession(createFileSession(), openFileResult()),
    );
    const snapshot = saveSnapshot(dirty, "saved copy\n");
    const editedAgain = markFileSessionDirty(dirty);

    const outcome = resolveSaveSuccessApplication({
      latestSession: editedAgain,
      snapshot,
      result: saveResult(11),
      liveTextBeforeSaveResult: "new local edit\n",
    });

    expect(outcome).toMatchObject({
      kind: "applied",
      saveKind: "localEditsRemain",
      editorLiveTextEffect: {
        kind: "set",
        text: "new local edit\n",
      },
      status: "Saved 11 B; local edits remain",
    });
  });

  it("leaves live text alone for stale active-file save results", () => {
    const first = openEditorFileSession(createFileSession(), openFileResult("/tmp/a.py"));
    const snapshot = saveSnapshot(first, "a = 1\n");
    const second = openEditorFileSession(first, openFileResult("/tmp/b.py"));

    const outcome = resolveSaveSuccessApplication({
      latestSession: second,
      snapshot,
      result: saveResult(6),
      liveTextBeforeSaveResult: "b = 1\n",
    });

    expect(outcome).toMatchObject({
      kind: "applied",
      saveKind: "staleActiveFile",
      session: second,
      editorLiveTextEffect: { kind: "unchanged" },
      status: "Saved /tmp/a.py; active file changed",
    });
  });

  it("reports saves that complete after the tab is closed", () => {
    const session = openEditorFileSession(createFileSession(), openFileResult("/tmp/app.py"));
    const snapshot = saveSnapshot(session, "saved\n");

    expect(
      resolveSaveSuccessApplication({
        latestSession: null,
        snapshot,
        result: saveResult(6),
        liveTextBeforeSaveResult: "saved\n",
      }),
    ).toEqual({
      kind: "tabClosed",
      status: "Saved /tmp/app.py; file tab closed",
    });
  });

  it("turns conflict failures into remote-change feedback and clears retry state", () => {
    const session = openEditorFileSession(createFileSession(), openFileResult("/tmp/app.py"));
    const snapshot = saveSnapshot(session, "saved\n");
    const previousFeedback = setLastSaveFailure(createFileSessionFeedback(), {
      path: "/tmp/app.py",
      editorDocumentVersion: 1,
      message: "network failed",
    });
    const details = conflictDetails();

    const outcome = resolveSaveFailureApplication({
      failure: {
        kind: "conflict",
        path: "/tmp/app.py",
        details,
      },
      session,
      snapshot,
      feedback: previousFeedback,
    });

    expect(outcome).toEqual({
      kind: "conflict",
      path: "/tmp/app.py",
      details,
      feedback: {
        remoteChangeNotice: {
          kind: "changed",
          path: "/tmp/app.py",
          details,
        },
        lastSaveFailure: null,
      },
      status: "Remote file changed",
    });
  });

  it("keeps existing remote-change notice when conflict details are unavailable", () => {
    const session = openEditorFileSession(createFileSession(), openFileResult("/tmp/app.py"));
    const snapshot = saveSnapshot(session, "saved\n");
    const unchangedNotice = {
      kind: "unchanged" as const,
      path: "/tmp/app.py",
      metadata: metadata(12, 1000),
    };
    const feedback = setRemoteChangeNotice(createFileSessionFeedback(), unchangedNotice);

    const outcome = resolveSaveFailureApplication({
      failure: {
        kind: "conflict",
        path: "/tmp/app.py",
        details: null,
      },
      session,
      snapshot,
      feedback,
    });

    expect(outcome.kind).toBe("conflict");
    expect(outcome.feedback.remoteChangeNotice).toBe(unchangedNotice);
    expect(outcome.feedback.lastSaveFailure).toBeNull();
  });

  it("records retryable save failures for the same editor document", () => {
    const session = openEditorFileSession(createFileSession(), openFileResult("/tmp/app.py"));
    const snapshot = saveSnapshot(session, "saved\n");

    const outcome = resolveSaveFailureApplication({
      failure: {
        kind: "failed",
        message: "network failed",
      },
      session,
      snapshot,
      feedback: createFileSessionFeedback(),
    });

    expect(outcome).toEqual({
      kind: "failed",
      message: "network failed",
      feedback: {
        remoteChangeNotice: { kind: "unknown" },
        lastSaveFailure: {
          path: "/tmp/app.py",
          editorDocumentVersion: 1,
          message: "network failed",
        },
      },
      status: "network failed",
    });
  });
});
