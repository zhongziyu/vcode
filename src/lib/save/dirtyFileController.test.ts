import { describe, expect, it, vi } from "vitest";
import type { OpenFileResult, RemoteEntry, RemoteMetadata } from "../api/api";
import { markFileSessionDirty } from "../active-file/fileSession";
import {
  createFileWorkspaceController,
  createFileWorkspaceState,
  fileWorkspaceActiveSession,
  type FileWorkspaceState,
} from "../active-file/fileWorkspaceController";
import {
  createDirtyFileController,
  createDirtyFileState,
  type DirtyFileState,
} from "./dirtyFileController";

function metadata(size = 6): RemoteMetadata {
  return {
    kind: "file",
    size,
    mtimeMs: 1000,
    permissions: 0o644,
    uid: null,
    gid: null,
  };
}

function openResult(path: string): OpenFileResult {
  return {
    path,
    text: `${path}\n`,
    metadata: metadata(path.length + 1),
    encoding: "utf8",
    lineEnding: "lf",
  };
}

function entry(path: string): RemoteEntry {
  return {
    path,
    name: path.split("/").at(-1) ?? path,
    metadata: metadata(),
  };
}

async function settle() {
  await Promise.resolve();
  await Promise.resolve();
}

function harness() {
  let workspace = createFileWorkspaceState();
  let dirtyState = createDirtyFileState();
  let busy = false;
  const statuses: string[] = [];
  const fileController = createFileWorkspaceController({
    getWorkspace: () => workspace,
    setWorkspace: (next) => {
      workspace = next;
    },
  });
  const activateSession = vi.fn(async (sessionId: string) => (
    fileController.activateSession(sessionId).kind === "activated"
  ));
  const saveFileSession = vi.fn(async (sessionId: string) => {
    fileController.updateSession(sessionId, (session) => ({
      ...session,
      dirty: false,
      editorChangeVersion: 0,
    }));
    return true;
  });
  const reloadActiveFile = vi.fn(async () => true);
  const ensureActiveLargeViewLoaded = vi.fn(async () => {});
  const syncActiveEditorLiveText = vi.fn();
  const controller = createDirtyFileController({
    getState: () => dirtyState,
    setState: (next) => {
      dirtyState = next;
    },
    getWorkspace: () => workspace,
    fileController,
    getBusy: () => busy,
    syncActiveEditorLiveText,
    activateSession,
    saveFileSession,
    reloadActiveFile,
    ensureActiveLargeViewLoaded,
    setStatus: (message) => statuses.push(message),
  });

  function open(path: string, dirty = true) {
    const opened = fileController.openEditorResult(openResult(path));
    if (dirty) {
      fileController.updateSession(opened.sessionId, markFileSessionDirty);
      fileController.setLiveText(opened.sessionId, `edited ${path}`);
    }
    return opened.sessionId;
  }

  return {
    controller,
    fileController,
    open,
    get workspace(): FileWorkspaceState {
      return workspace;
    },
    get dirtyState(): DirtyFileState {
      return dirtyState;
    },
    set busy(next: boolean) {
      busy = next;
    },
    statuses,
    activateSession,
    saveFileSession,
    reloadActiveFile,
    ensureActiveLargeViewLoaded,
    syncActiveEditorLiveText,
  };
}

describe("dirtyFileController", () => {
  it("discards the active session and clears its live retry state", async () => {
    const app = harness();
    const sessionId = app.open("/work/a.py");
    app.fileController.updateFeedback(sessionId, (feedback) => ({
      ...feedback,
      lastSaveFailure: {
        path: "/work/a.py",
        editorDocumentVersion: 1,
        message: "failed",
      },
    }));
    const resolving = app.controller.resolveBefore("closing the file");
    await settle();

    app.controller.answerPrompt("discard");

    expect(await resolving).toBe(true);
    expect(app.workspace.registry.sessionsById[sessionId].dirty).toBe(false);
    expect(app.workspace.liveText.textBySessionId[sessionId]).toBeUndefined();
    expect(app.workspace.feedback.feedbackBySessionId[sessionId].lastSaveFailure).toBeNull();
  });

  it("saves the selected session and verifies that it became clean", async () => {
    const app = harness();
    const sessionId = app.open("/work/a.py");
    const resolving = app.controller.resolveSessionBefore(sessionId, "switching host");
    await settle();

    app.controller.answerPrompt("save");

    expect(await resolving).toBe(true);
    expect(app.saveFileSession).toHaveBeenCalledWith(sessionId, {
      expectedPath: "/work/a.py",
    });
  });

  it("keeps dirty state when the user cancels", async () => {
    const app = harness();
    const sessionId = app.open("/work/a.py");
    const resolving = app.controller.resolveBefore("closing the file");
    await settle();

    app.controller.answerPrompt("cancel");

    expect(await resolving).toBe(false);
    expect(app.workspace.registry.sessionsById[sessionId].dirty).toBe(true);
    expect(app.statuses.at(-1)).toBe("Unsaved changes kept");
  });

  it("blocks a second dirty workflow while a prompt is pending", async () => {
    const app = harness();
    app.open("/work/a.py");
    const first = app.controller.resolveBefore("closing the file");
    await settle();

    expect(await app.controller.resolveBefore("switching host")).toBe(false);
    expect(app.statuses.at(-1)).toBe("Resolve the unsaved changes prompt first");
    app.controller.answerPrompt("cancel");
    expect(await first).toBe(false);
  });

  it("invalidates and cancels a pending decision on reset", async () => {
    const app = harness();
    const sessionId = app.open("/work/a.py");
    const resolving = app.controller.resolveBefore("switching host");
    await settle();

    app.controller.reset();

    expect(await resolving).toBe(false);
    expect(app.dirtyState.prompt).toBeNull();
    expect(app.workspace.registry.sessionsById[sessionId].dirty).toBe(true);
  });

  it("rejects a decision after another tab becomes active", async () => {
    const app = harness();
    const first = app.open("/work/a.py");
    const second = app.open("/work/b.py", false);
    app.fileController.activateSession(first);
    const resolving = app.controller.resolveSessionBefore(first, "closing the file");
    await settle();

    app.fileController.activateSession(second);
    app.controller.answerPrompt("discard");

    expect(await resolving).toBe(false);
    expect(app.workspace.registry.sessionsById[first].dirty).toBe(true);
    expect(app.statuses.at(-1)).toContain("is no longer active");
  });

  it("resolves every dirty tab sequentially", async () => {
    const app = harness();
    app.open("/work/a.py");
    app.open("/work/b.py");
    const resolving = app.controller.resolveAllBefore("closing the window");
    await settle();

    app.controller.answerPrompt("discard");
    await settle();
    app.controller.answerPrompt("discard");

    expect(await resolving).toBe(true);
    expect(app.workspace.registry.sessionOrder.every(
      (sessionId) => !app.workspace.registry.sessionsById[sessionId].dirty,
    )).toBe(true);
    expect(app.activateSession).toHaveBeenCalled();
  });

  it("reloads a dirty file when rename chooses discard", async () => {
    const app = harness();
    app.open("/work/a.py");
    const resolving = app.controller.resolveBeforeRename(entry("/work/a.py"));
    await settle();

    app.controller.answerPrompt("discard");

    expect(await resolving).toBe(true);
    expect(app.reloadActiveFile).toHaveBeenCalledWith("/work/a.py");
  });

  it("resolves dirty sessions nested under a delete target", async () => {
    const app = harness();
    app.open("/work/dir/a.py");
    app.open("/work/dir/nested/b.py");
    app.open("/work/other.py", false);
    const resolving = app.controller.resolveBeforeDelete(
      entry("/work/dir"),
      "deleting the folder",
    );
    await settle();

    app.controller.answerPrompt("discard");
    await settle();
    app.controller.answerPrompt("discard");

    expect(await resolving).toBe(true);
    expect(app.workspace.registry.sessionOrder.filter(
      (sessionId) => app.workspace.registry.sessionsById[sessionId].dirty,
    )).toEqual([]);
  });

  it("closes an inactive clean tab without changing the active tab", async () => {
    const app = harness();
    const first = app.open("/work/a.py", false);
    const second = app.open("/work/b.py", false);

    expect(await app.controller.closeSession(first)).toBe(true);

    expect(fileWorkspaceActiveSession(app.workspace).path).toBe("/work/b.py");
    expect(app.activateSession).not.toHaveBeenCalled();
    expect(app.ensureActiveLargeViewLoaded).not.toHaveBeenCalled();
    expect(app.workspace.registry.sessionsById[first]).toBeUndefined();
    expect(app.workspace.registry.sessionsById[second]).toBeDefined();
  });

  it("resolves and closes a dirty active tab before loading its successor", async () => {
    const app = harness();
    app.open("/work/a.py", false);
    const active = app.open("/work/b.py");
    const closing = app.controller.closeSession(active);
    await settle();

    app.controller.answerPrompt("discard");

    expect(await closing).toBe(true);
    expect(fileWorkspaceActiveSession(app.workspace).path).toBe("/work/a.py");
    expect(app.ensureActiveLargeViewLoaded).toHaveBeenCalledOnce();
  });

  it("guards dirty decisions while another operation is busy", async () => {
    const app = harness();
    app.open("/work/a.py");
    app.busy = true;

    expect(await app.controller.resolveBefore("switching host")).toBe(false);
    expect(app.dirtyState.prompt).toBeNull();
    expect(app.statuses.at(-1)).toBe("Wait for the current operation");
  });
});
