import { describe, expect, it } from "vitest";
import type { RemoteMetadata } from "../api/api";
import {
  clearFileSessionFeedback,
  clearLastSaveFailure,
  clearUnchangedRemoteChangeNotice,
  createFileSessionFeedback,
  createFileSessionFeedbackState,
  getFileSessionFeedback,
  retainFileSessionFeedback,
  setFileSessionFeedback,
  setLastSaveFailure,
  setRemoteChangeNotice,
  updateFileSessionFeedback,
} from "./fileSessionFeedback";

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

describe("fileSessionFeedback", () => {
  it("creates default unknown feedback", () => {
    expect(createFileSessionFeedback()).toEqual({
      remoteChangeNotice: { kind: "unknown" },
      lastSaveFailure: null,
    });
    expect(createFileSessionFeedbackState()).toEqual({
      feedbackBySessionId: {},
    });
  });

  it("returns default feedback for missing or empty session ids without mutating state", () => {
    const state = createFileSessionFeedbackState();

    expect(getFileSessionFeedback(state, "")).toEqual(createFileSessionFeedback());
    expect(getFileSessionFeedback(state, "missing")).toEqual(createFileSessionFeedback());
    expect(state.feedbackBySessionId).toEqual({});
  });

  it("sets and updates feedback per session", () => {
    let state = createFileSessionFeedbackState();
    const failure = {
      path: "/tmp/app.py",
      editorDocumentVersion: 2,
      message: "save failed",
    };
    const changed = {
      kind: "changed" as const,
      path: "/tmp/app.py",
      details: {
        expectedMetadata: metadata(10, 1000),
        currentMetadata: metadata(11, 2000),
      },
    };

    state = setFileSessionFeedback(state, "session-1", {
      remoteChangeNotice: changed,
      lastSaveFailure: null,
    });
    const updated = updateFileSessionFeedback(state, "session-1", (feedback) =>
      setLastSaveFailure(feedback, failure),
    );

    expect(updated.feedback).toEqual({
      remoteChangeNotice: changed,
      lastSaveFailure: failure,
    });
    expect(getFileSessionFeedback(updated.state, "session-1")).toEqual(updated.feedback);
    expect(getFileSessionFeedback(updated.state, "session-2")).toEqual(
      createFileSessionFeedback(),
    );
  });

  it("ignores writes for empty session ids but still returns the computed feedback", () => {
    const state = createFileSessionFeedbackState();
    const failure = {
      path: "/tmp/app.py",
      editorDocumentVersion: 2,
      message: "save failed",
    };
    const updated = updateFileSessionFeedback(state, "", (feedback) =>
      setLastSaveFailure(feedback, failure),
    );

    expect(updated.state).toBe(state);
    expect(updated.feedback.lastSaveFailure).toBe(failure);
    expect(updated.state.feedbackBySessionId).toEqual({});
  });

  it("clears feedback for one session and retains feedback for live sessions", () => {
    const first = {
      ...createFileSessionFeedback(),
      lastSaveFailure: {
        path: "/tmp/a.py",
        editorDocumentVersion: 1,
        message: "a failed",
      },
    };
    const second = {
      ...createFileSessionFeedback(),
      remoteChangeNotice: {
        kind: "unchanged" as const,
        path: "/tmp/b.py",
        metadata: metadata(12, 2000),
      },
    };
    let state = createFileSessionFeedbackState();
    state = setFileSessionFeedback(state, "session-1", first);
    state = setFileSessionFeedback(state, "session-2", second);
    state = setFileSessionFeedback(state, "session-3", createFileSessionFeedback());

    const cleared = clearFileSessionFeedback(state, "session-1");
    const retained = retainFileSessionFeedback(cleared, ["session-2"]);

    expect(getFileSessionFeedback(cleared, "session-1")).toEqual(createFileSessionFeedback());
    expect(retained.feedbackBySessionId).toEqual({
      "session-2": second,
    });
  });

  it("clears only unchanged remote notices after local edits", () => {
    const unchanged = setRemoteChangeNotice(createFileSessionFeedback(), {
      kind: "unchanged",
      path: "/tmp/app.py",
      metadata: metadata(10, 1000),
    });
    const changed = setRemoteChangeNotice(createFileSessionFeedback(), {
      kind: "changed",
      path: "/tmp/app.py",
      details: {
        expectedMetadata: metadata(10, 1000),
        currentMetadata: metadata(11, 2000),
      },
    });
    const failure = {
      path: "/tmp/app.py",
      editorDocumentVersion: 1,
      message: "save failed",
    };

    expect(clearUnchangedRemoteChangeNotice(unchanged).remoteChangeNotice).toEqual({
      kind: "unknown",
    });
    expect(clearUnchangedRemoteChangeNotice(changed)).toBe(changed);
    expect(clearLastSaveFailure(setLastSaveFailure(changed, failure))).toEqual(changed);
  });
});
