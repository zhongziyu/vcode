import { describe, expect, it } from "vitest";
import type { FileWindowResult, OpenFileResult, RemoteMetadata } from "../api/api";
import {
  createFileSession,
  openEditorFileSession,
  openLargeFileSession,
  updateFileSessionMetadata,
} from "../active-file/fileSession";
import {
  beginRemoteChangeCheck,
  createRemoteChangeWorkflowState,
  invalidateRemoteChangeChecks,
  isRemoteChangeCheckCurrent,
  resolveRemoteChangeCheckFailure,
  resolveRemoteChangeCheckSuccess,
} from "./remoteChangeWorkflow";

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

function openFileResult(path = "/tmp/app.py", meta = metadata(12)): OpenFileResult {
  return {
    path,
    text: "print('hi')\n",
    metadata: meta,
    encoding: "utf8",
    lineEnding: "lf",
  };
}

function fileWindowResult(): FileWindowResult {
  return {
    path: "/var/log/app.log",
    text: "tail\n",
    metadata: metadata(4096),
    startOffset: 4000,
    endOffset: 4005,
    encoding: "utf8",
    hasPrevious: true,
    hasNext: false,
  };
}

describe("remoteChangeWorkflow", () => {
  it("starts idle with no active request", () => {
    expect(createRemoteChangeWorkflowState()).toEqual({
      generation: 0,
      active: null,
    });
  });

  it("refuses checks without a connection, editor session, or active file", () => {
    const state = createRemoteChangeWorkflowState();
    const editor = openEditorFileSession(createFileSession(), openFileResult());
    const largeView = openLargeFileSession(createFileSession(), fileWindowResult());

    expect(beginRemoteChangeCheck({ state, session: editor, connectionId: "" })).toEqual({
      kind: "notConnected",
      state,
    });
    expect(beginRemoteChangeCheck({ state, session: largeView, connectionId: "conn-1" })).toEqual({
      kind: "notEditor",
      state,
    });
    expect(
      beginRemoteChangeCheck({
        state,
        session: { ...editor, metadata: null },
        connectionId: "conn-1",
      }),
    ).toEqual({
      kind: "missingActiveFile",
      state,
    });
  });

  it("captures connection, path, metadata object, document version, and generation", () => {
    const session = openEditorFileSession(createFileSession(), openFileResult());
    const check = beginRemoteChangeCheck({
      state: createRemoteChangeWorkflowState(),
      session,
      connectionId: "conn-1",
    });

    expect(check.kind).toBe("ready");
    if (check.kind !== "ready") {
      throw new Error("expected ready remote change check");
    }

    expect(check.request).toEqual({
      connectionId: "conn-1",
      path: "/tmp/app.py",
      metadata: session.metadata,
      editorDocumentVersion: session.editorDocumentVersion,
      generation: 1,
    });
    expect(check.state.active).toEqual(check.request);
    expect(isRemoteChangeCheckCurrent(check.state, check.request, "conn-1", session)).toBe(true);
  });

  it("returns unchanged notices for current checks", () => {
    const session = openEditorFileSession(createFileSession(), openFileResult());
    const check = beginRemoteChangeCheck({
      state: createRemoteChangeWorkflowState(),
      session,
      connectionId: "conn-1",
    });
    if (check.kind !== "ready") {
      throw new Error("expected ready remote change check");
    }

    const result = resolveRemoteChangeCheckSuccess(
      check.state,
      check.request,
      "conn-1",
      session,
      metadata(12, 1000),
    );

    expect(result).toMatchObject({
      kind: "unchanged",
      state: {
        active: null,
      },
      notice: {
        kind: "unchanged",
        path: "/tmp/app.py",
        metadata: metadata(12, 1000),
      },
    });
  });

  it("returns changed notices with conflict details for current checks", () => {
    const openedMetadata = metadata(12, 1000);
    const session = openEditorFileSession(
      createFileSession(),
      openFileResult("/tmp/app.py", openedMetadata),
    );
    const check = beginRemoteChangeCheck({
      state: createRemoteChangeWorkflowState(),
      session,
      connectionId: "conn-1",
    });
    if (check.kind !== "ready") {
      throw new Error("expected ready remote change check");
    }

    const currentMetadata = metadata(13, 2000);
    const result = resolveRemoteChangeCheckSuccess(
      check.state,
      check.request,
      "conn-1",
      session,
      currentMetadata,
    );

    expect(result).toMatchObject({
      kind: "changed",
      state: {
        active: null,
      },
      notice: {
        kind: "changed",
        path: "/tmp/app.py",
        details: {
          expectedMetadata: openedMetadata,
          currentMetadata,
        },
      },
    });
  });

  it("treats old check results as stale after a newer request starts", () => {
    const session = openEditorFileSession(createFileSession(), openFileResult("/tmp/a.py"));
    const first = beginRemoteChangeCheck({
      state: createRemoteChangeWorkflowState(),
      session,
      connectionId: "conn-1",
    });
    if (first.kind !== "ready") {
      throw new Error("expected first request");
    }

    const secondSession = openEditorFileSession(session, openFileResult("/tmp/b.py"));
    const second = beginRemoteChangeCheck({
      state: first.state,
      session: secondSession,
      connectionId: "conn-1",
    });
    if (second.kind !== "ready") {
      throw new Error("expected second request");
    }

    expect(
      resolveRemoteChangeCheckSuccess(
        second.state,
        first.request,
        "conn-1",
        session,
        metadata(12),
      ),
    ).toEqual({
      kind: "stale",
      state: second.state,
      path: "/tmp/a.py",
    });
  });

  it("treats checks as stale after connection, path, metadata, or document changes", () => {
    const session = openEditorFileSession(createFileSession(), openFileResult());
    const check = beginRemoteChangeCheck({
      state: createRemoteChangeWorkflowState(),
      session,
      connectionId: "conn-1",
    });
    if (check.kind !== "ready") {
      throw new Error("expected ready remote change check");
    }

    const differentPath = openEditorFileSession(session, openFileResult("/tmp/other.py"));
    const differentMetadata = updateFileSessionMetadata(session, metadata(12, 1000));
    const differentDocument = openEditorFileSession(session, openFileResult());

    expect(
      resolveRemoteChangeCheckSuccess(
        check.state,
        check.request,
        "conn-2",
        session,
        metadata(12),
      ).kind,
    ).toBe("stale");
    expect(
      resolveRemoteChangeCheckSuccess(
        check.state,
        check.request,
        "conn-1",
        differentPath,
        metadata(12),
      ).kind,
    ).toBe("stale");
    expect(
      resolveRemoteChangeCheckSuccess(
        check.state,
        check.request,
        "conn-1",
        differentMetadata,
        metadata(12),
      ).kind,
    ).toBe("stale");
    expect(
      resolveRemoteChangeCheckSuccess(
        check.state,
        check.request,
        "conn-1",
        differentDocument,
        metadata(12),
      ).kind,
    ).toBe("stale");
  });

  it("returns unavailable notices only for current failures", () => {
    const session = openEditorFileSession(createFileSession(), openFileResult());
    const check = beginRemoteChangeCheck({
      state: createRemoteChangeWorkflowState(),
      session,
      connectionId: "conn-1",
    });
    if (check.kind !== "ready") {
      throw new Error("expected ready remote change check");
    }

    expect(
      resolveRemoteChangeCheckFailure(
        check.state,
        check.request,
        "conn-1",
        session,
        "stat failed",
      ),
    ).toMatchObject({
      kind: "failed",
      state: {
        active: null,
      },
      notice: {
        kind: "unavailable",
        path: "/tmp/app.py",
        message: "stat failed",
      },
    });

    const newer = beginRemoteChangeCheck({
      state: check.state,
      session,
      connectionId: "conn-1",
    });
    if (newer.kind !== "ready") {
      throw new Error("expected newer request");
    }

    expect(
      resolveRemoteChangeCheckFailure(
        newer.state,
        check.request,
        "conn-1",
        session,
        "stat failed",
      ),
    ).toEqual({
      kind: "stale",
      state: newer.state,
      path: "/tmp/app.py",
    });
  });

  it("invalidates active checks", () => {
    const session = openEditorFileSession(createFileSession(), openFileResult());
    const check = beginRemoteChangeCheck({
      state: createRemoteChangeWorkflowState(),
      session,
      connectionId: "conn-1",
    });
    if (check.kind !== "ready") {
      throw new Error("expected ready remote change check");
    }

    const invalidated = invalidateRemoteChangeChecks(check.state);

    expect(invalidated.active).toBeNull();
    expect(invalidated.generation).toBe(2);
    expect(isRemoteChangeCheckCurrent(invalidated, check.request, "conn-1", session)).toBe(false);
  });
});
