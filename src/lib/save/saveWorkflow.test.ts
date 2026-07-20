import { describe, expect, it } from "vitest";
import type { OpenFileResult, RemoteMetadata, SaveResult } from "../api/api";
import {
  createFileSession,
  markFileSessionDirty,
  openEditorFileSession,
} from "../active-file/fileSession";
import {
  beginSaveWorkflow,
  canRetrySaveFailure,
  prepareSaveWorkflow,
  rememberSaveFailure,
  resolveSaveFailureWorkflow,
  resolveSaveSuccessWorkflow,
} from "./saveWorkflow";
import type { RemoteChangeNotice } from "./remoteChange";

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

describe("saveWorkflow", () => {
  it("prepares a backend save request from an editor session", () => {
    const session = markFileSessionDirty(
      openEditorFileSession(createFileSession(), openFileResult()),
    );

    const outcome = prepareSaveWorkflow(session, "changed\n");

    expect(outcome).toMatchObject({
      kind: "ready",
      snapshot: {
        path: "/tmp/app.py",
        text: "changed\n",
        conflictPolicy: "stop",
        changeVersion: 1,
      },
      request: {
        path: { raw: "/tmp/app.py" },
        text: "changed\n",
        conflictPolicy: "stop",
      },
    });
  });

  it("reports path mismatches before saving", () => {
    const session = openEditorFileSession(createFileSession(), openFileResult("/tmp/new.py"));
    const notice: RemoteChangeNotice = {
      kind: "changed",
      path: "/tmp/new.py",
      details: {
        expectedMetadata: metadata(12, 1000),
        currentMetadata: metadata(14, 2000),
      },
    };

    expect(prepareSaveWorkflow(session, "", { expectedPath: "/tmp/old.py" })).toEqual({
      kind: "pathMismatch",
      expectedPath: "/tmp/old.py",
    });
    expect(
      beginSaveWorkflow({
        session,
        text: "",
        options: { expectedPath: "/tmp/old.py" },
        remoteChangeNotice: notice,
      }),
    ).toEqual({
      kind: "pathMismatch",
      expectedPath: "/tmp/old.py",
    });
  });

  it("begins saves with known remote-change conflict preflight", () => {
    const session = markFileSessionDirty(
      openEditorFileSession(createFileSession(), openFileResult()),
    );
    const notice: RemoteChangeNotice = {
      kind: "changed",
      path: "/tmp/app.py",
      details: {
        expectedMetadata: metadata(12, 1000),
        currentMetadata: metadata(14, 2000),
      },
    };

    expect(
      beginSaveWorkflow({
        session,
        text: "changed\n",
        remoteChangeNotice: notice,
      }),
    ).toEqual({
      kind: "knownConflict",
      path: "/tmp/app.py",
      details: notice.details,
    });
  });

  it("does not preflight scoped saves or explicit overwrites as known conflicts", () => {
    const session = markFileSessionDirty(
      openEditorFileSession(createFileSession(), openFileResult()),
    );
    const notice: RemoteChangeNotice = {
      kind: "changed",
      path: "/tmp/app.py",
      details: {
        expectedMetadata: metadata(12, 1000),
        currentMetadata: metadata(14, 2000),
      },
    };

    expect(
      beginSaveWorkflow({
        session,
        text: "changed\n",
        options: { expectedPath: "/tmp/app.py" },
        remoteChangeNotice: notice,
      }).kind,
    ).toBe("ready");
    expect(
      beginSaveWorkflow({
        session,
        text: "changed\n",
        options: { conflictPolicy: "overwrite" },
        remoteChangeNotice: notice,
      }).kind,
    ).toBe("ready");
  });

  it("classifies normal saves and overwrites", () => {
    const session = markFileSessionDirty(
      openEditorFileSession(createFileSession(), openFileResult()),
    );
    const prepared = prepareSaveWorkflow(session, "saved\n");
    if (prepared.kind !== "ready") {
      throw new Error("expected ready save");
    }

    const saved = resolveSaveSuccessWorkflow(session, prepared.snapshot, saveResult(6));
    expect(saved.kind).toBe("saved");
    expect(saved.session.dirty).toBe(false);

    const overwritePrepared = prepareSaveWorkflow(session, "saved\n", {
      conflictPolicy: "overwrite",
    });
    if (overwritePrepared.kind !== "ready") {
      throw new Error("expected ready overwrite");
    }

    expect(
      resolveSaveSuccessWorkflow(session, overwritePrepared.snapshot, saveResult(6)).kind,
    ).toBe("overwritten");
  });

  it("keeps local edits when a save result returns after another edit", () => {
    const dirty = markFileSessionDirty(openEditorFileSession(createFileSession(), openFileResult()));
    const prepared = prepareSaveWorkflow(dirty, "saved copy\n");
    if (prepared.kind !== "ready") {
      throw new Error("expected ready save");
    }

    const editedAgain = markFileSessionDirty(dirty);
    const outcome = resolveSaveSuccessWorkflow(editedAgain, prepared.snapshot, saveResult(11));

    expect(outcome.kind).toBe("localEditsRemain");
    expect(outcome.session.dirty).toBe(true);
    expect(outcome.session.editorChangeVersion).toBe(2);
  });

  it("classifies stale active file save results", () => {
    const first = openEditorFileSession(createFileSession(), openFileResult("/tmp/a.py"));
    const prepared = prepareSaveWorkflow(first, "a = 1\n");
    if (prepared.kind !== "ready") {
      throw new Error("expected ready save");
    }

    const second = openEditorFileSession(first, openFileResult("/tmp/b.py"));
    const outcome = resolveSaveSuccessWorkflow(second, prepared.snapshot, saveResult(6));

    expect(outcome).toMatchObject({
      kind: "staleActiveFile",
      path: "/tmp/a.py",
    });
    expect(outcome.session).toBe(second);
  });

  it("classifies stop-policy conflicts separately from failures", () => {
    const session = openEditorFileSession(createFileSession(), openFileResult());
    const prepared = prepareSaveWorkflow(session, "changed\n");
    if (prepared.kind !== "ready") {
      throw new Error("expected ready save");
    }

    const conflict = resolveSaveFailureWorkflow({
      snapshot: prepared.snapshot,
      isConflict: true,
      details: {
        expectedMetadata: metadata(10, 1000),
        currentMetadata: metadata(12, 2000),
      },
      message: "remote changed",
    });

    expect(conflict).toMatchObject({
      kind: "conflict",
      path: "/tmp/app.py",
      details: {
        currentMetadata: {
          size: 12,
          mtimeMs: 2000,
        },
      },
    });

    expect(
      resolveSaveFailureWorkflow({
        snapshot: prepared.snapshot,
        isConflict: false,
        details: null,
        message: "network failed",
      }),
    ).toEqual({
      kind: "failed",
      message: "network failed",
    });
  });

  it("remembers retryable failures only for the same editor document", () => {
    const session = openEditorFileSession(createFileSession(), openFileResult("/tmp/app.py"));
    const failure = rememberSaveFailure(session, "/tmp/app.py", "network failed");

    expect(failure).toEqual({
      path: "/tmp/app.py",
      editorDocumentVersion: 1,
      message: "network failed",
    });
    expect(canRetrySaveFailure(session, failure)).toBe(true);

    const otherPath = openEditorFileSession(session, openFileResult("/tmp/other.py"));
    expect(canRetrySaveFailure(otherPath, failure)).toBe(false);

    const reopenedSamePath = openEditorFileSession(session, openFileResult("/tmp/app.py"));
    expect(reopenedSamePath.editorDocumentVersion).toBe(2);
    expect(canRetrySaveFailure(reopenedSamePath, failure)).toBe(false);
  });
});
