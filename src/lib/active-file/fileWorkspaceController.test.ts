import { describe, expect, it, vi } from "vitest";
import type { OpenFileResult, RemoteEntry, RemoteMetadata } from "../api/api";
import { markFileSessionDirty } from "./fileSession";
import {
  createFileSessionFeedback,
  setRemoteChangeNotice,
} from "./fileSessionFeedback";
import {
  createFileWorkspaceController,
  createFileWorkspaceState,
  fileWorkspaceActiveFeedback,
  fileWorkspaceActiveSession,
  fileWorkspaceEditorText,
  type FileWorkspaceState,
} from "./fileWorkspaceController";

function metadata(size = 12, mtimeMs = 1000): RemoteMetadata {
  return {
    kind: "file",
    size,
    mtimeMs,
    permissions: 0o644,
    uid: null,
    gid: null,
  };
}

function openResult(path: string, text = `${path}\n`): OpenFileResult {
  return {
    path,
    text,
    metadata: metadata(text.length),
    encoding: "utf8",
    lineEnding: "lf",
  };
}

function renamedEntry(path: string): RemoteEntry {
  return {
    path,
    name: path.split("/").pop() ?? path,
    metadata: metadata(),
  };
}

function harness() {
  let state = createFileWorkspaceState();
  const onActiveSessionChanged = vi.fn();
  const onSessionsRemoved = vi.fn();
  const controller = createFileWorkspaceController({
    getWorkspace: () => state,
    setWorkspace: (next) => {
      state = next;
    },
    onActiveSessionChanged,
    onSessionsRemoved,
  });
  return {
    controller,
    get state(): FileWorkspaceState {
      return state;
    },
    onActiveSessionChanged,
    onSessionsRemoved,
  };
}

describe("fileWorkspaceController", () => {
  it("derives the active session, feedback, and live text from one workspace", () => {
    const app = harness();
    const opened = app.controller.openEditorResult(openResult("/tmp/a.py", "a = 1\n"));
    app.controller.setLiveText(opened.sessionId, "a = 2\n");
    app.controller.updateFeedback(opened.sessionId, (feedback) =>
      setRemoteChangeNotice(feedback, {
        kind: "unchanged",
        path: "/tmp/a.py",
        metadata: metadata(6, 2000),
      }));

    expect(fileWorkspaceActiveSession(app.state).path).toBe("/tmp/a.py");
    expect(fileWorkspaceEditorText(app.state)).toBe("a = 2\n");
    expect(fileWorkspaceActiveFeedback(app.state).remoteChangeNotice.kind).toBe("unchanged");
  });

  it("retains per-session state atomically and removes closed-session data", () => {
    const app = harness();
    const first = app.controller.openEditorResult(openResult("/tmp/a.py"));
    const second = app.controller.openEditorResult(openResult("/tmp/b.py"));
    app.controller.setLiveText(first.sessionId, "edited a");
    app.controller.setLiveText(second.sessionId, "edited b");
    app.controller.setFeedback(first.sessionId, createFileSessionFeedback());
    app.controller.setFeedback(second.sessionId, createFileSessionFeedback());

    const closed = app.controller.closeSession(first.sessionId, true);
    app.controller.setLiveText(first.sessionId, "late write");
    app.controller.setFeedback(first.sessionId, createFileSessionFeedback());

    expect(closed.kind).toBe("closed");
    expect(app.state.liveText.textBySessionId).toEqual({
      [second.sessionId]: "edited b",
    });
    expect(Object.keys(app.state.feedback.feedbackBySessionId)).toEqual([second.sessionId]);
    expect(app.onSessionsRemoved).toHaveBeenCalledWith([
      expect.objectContaining({
        sessionId: first.sessionId,
        session: expect.objectContaining({ path: "/tmp/a.py" }),
      }),
    ]);
  });

  it("updates inactive sessions without changing the active tab", () => {
    const app = harness();
    const first = app.controller.openEditorResult(openResult("/tmp/a.py"));
    const second = app.controller.openEditorResult(openResult("/tmp/b.py"));
    app.onActiveSessionChanged.mockClear();

    app.controller.updateSession(first.sessionId, markFileSessionDirty);

    expect(app.state.registry.activeSessionId).toBe(second.sessionId);
    expect(app.state.registry.sessionsById[first.sessionId].dirty).toBe(true);
    expect(app.onActiveSessionChanged).not.toHaveBeenCalled();
  });

  it("activates and closes tabs through the active-session callback", () => {
    const app = harness();
    const first = app.controller.openEditorResult(openResult("/tmp/a.py"));
    const second = app.controller.openEditorResult(openResult("/tmp/b.py"));
    app.onActiveSessionChanged.mockClear();

    app.controller.activateSession(first.sessionId);
    app.controller.closeSession(first.sessionId, true);

    expect(app.onActiveSessionChanged).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ path: "/tmp/b.py" }),
      expect.objectContaining({ path: "/tmp/a.py" }),
    );
    expect(app.onActiveSessionChanged).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ path: "/tmp/a.py" }),
      expect.objectContaining({ path: "/tmp/b.py" }),
    );
    expect(app.state.registry.activeSessionId).toBe(second.sessionId);
  });

  it.each(["older-first", "newer-first"] as const)(
    "keeps concurrent editor results and newest focus when completing %s",
    (order) => {
      const app = harness();
      const first = app.controller.beginOpenRequest("editorOpen", "conn-1", "/tmp/a.py");
      if (first.kind !== "ready") throw new Error("expected first request");
      const second = app.controller.beginOpenRequest("editorOpen", "conn-1", "/tmp/b.py");
      if (second.kind !== "ready") throw new Error("expected second request");

      const requests = order === "older-first"
        ? [first.request, second.request]
        : [second.request, first.request];
      for (const request of requests) {
        const outcome = app.controller.resolveEditorOpen(
          request,
          "conn-1",
          openResult(request.path),
        );
        if (outcome.kind !== "loaded") throw new Error("expected loaded result");
        app.controller.openEditorResult(outcome.result, {
          activate: outcome.activation === "foreground",
        });
      }

      expect(app.state.registry.sessionOrder.map(
        (sessionId) => app.state.registry.sessionsById[sessionId].path,
      ).sort()).toEqual(["/tmp/a.py", "/tmp/b.py"]);
      expect(fileWorkspaceActiveSession(app.state).path).toBe("/tmp/b.py");
      expect(app.state.openRequests.pending).toEqual([]);
    },
  );

  it("does not notify the Viewer callback for a background result", () => {
    const app = harness();
    app.controller.openEditorResult(openResult("/tmp/active.py"));
    app.onActiveSessionChanged.mockClear();

    app.controller.openEditorResult(openResult("/tmp/background.py"), { activate: false });

    expect(fileWorkspaceActiveSession(app.state).path).toBe("/tmp/active.py");
    expect(app.onActiveSessionChanged).not.toHaveBeenCalled();
  });

  it("invalidates open and remote-change requests when cleared", () => {
    const app = harness();
    const session = app.controller.openEditorResult(openResult("/tmp/a.py"));
    const opened = app.controller.beginOpenRequest("editorOpen", "conn-1", "/tmp/b.py");
    expect(opened.kind).toBe("ready");
    const checked = app.controller.beginRemoteChange("conn-1");
    expect(checked.kind).toBe("ready");
    const openGeneration = app.state.openRequests.generation;
    const checkGeneration = app.state.remoteChangeRequests.generation;

    app.controller.clear();

    expect(app.state.registry.sessionOrder).toEqual([]);
    expect(app.state.openRequests).toMatchObject({
      generation: openGeneration + 1,
      active: null,
      pending: [],
    });
    expect(app.state.remoteChangeRequests).toMatchObject({
      generation: checkGeneration + 1,
      active: null,
    });
    expect(app.onSessionsRemoved).toHaveBeenCalledWith([
      expect.objectContaining({
        sessionId: session.sessionId,
        session: expect.objectContaining({ path: "/tmp/a.py" }),
      }),
    ]);
  });

  it("renames and removes sessions without leaking associated state", () => {
    const app = harness();
    const nested = app.controller.openEditorResult(openResult("/tmp/project/a.py"));
    const sibling = app.controller.openEditorResult(openResult("/tmp/other.py"));
    app.controller.setLiveText(nested.sessionId, "edited nested");
    app.controller.updateFeedback(nested.sessionId, (feedback) =>
      setRemoteChangeNotice(feedback, {
        kind: "unchanged",
        path: "/tmp/project/a.py",
        metadata: metadata(),
      }));
    app.controller.updateFeedback(sibling.sessionId, (feedback) =>
      setRemoteChangeNotice(feedback, {
        kind: "unchanged",
        path: "/tmp/other.py",
        metadata: metadata(),
      }));

    const renamed = app.controller.renameSessions(
      "/tmp/project",
      renamedEntry("/tmp/renamed"),
    );
    expect(
      app.state.feedback.feedbackBySessionId[nested.sessionId].remoteChangeNotice.kind,
    ).toBe("unknown");
    expect(
      app.state.feedback.feedbackBySessionId[sibling.sessionId].remoteChangeNotice.kind,
    ).toBe("unchanged");
    const removed = app.controller.removeSessions("/tmp/renamed", { force: true });

    expect(renamed.kind).toBe("renamed");
    expect(removed.kind).toBe("removed");
    expect(app.state.registry.sessionOrder).toEqual([sibling.sessionId]);
    expect(app.state.liveText.textBySessionId[nested.sessionId]).toBeUndefined();
    expect(app.state.feedback.feedbackBySessionId[nested.sessionId]).toBeUndefined();
    expect(app.onSessionsRemoved).toHaveBeenCalledWith([
      expect.objectContaining({
        sessionId: nested.sessionId,
        session: expect.objectContaining({ path: "/tmp/renamed/a.py" }),
      }),
    ]);
  });

  it("ignores stale session mutations safely", () => {
    const app = harness();
    app.controller.openEditorResult(openResult("/tmp/a.py"));
    const stateBefore = app.state;

    const updated = app.controller.updateSession("missing", markFileSessionDirty);
    const activated = app.controller.activateSession("missing");

    expect(updated?.kind).toBe("missing");
    expect(activated.kind).toBe("missing");
    expect(app.state).toBe(stateBefore);
  });
});
