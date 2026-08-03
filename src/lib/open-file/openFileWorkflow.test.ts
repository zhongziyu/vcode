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
  beginOpenFileRequest,
  createOpenFileWorkflowState,
  invalidateOpenFileRequests,
  isOpenFileRequestCurrent,
  resolveEditorOpenSuccess,
  resolveLargeFileWindowSuccess,
  resolveOpenFileFailure,
} from "./openFileWorkflow";
import {
  activeFileSession,
  createFileSessionRegistry,
  openEditorFileInRegistry,
} from "../active-file/fileSessionRegistry";

function metadata(size = 12): RemoteMetadata {
  return {
    kind: "file",
    size,
    mtimeMs: 1000,
    permissions: 0o644,
    uid: null,
    gid: null,
  };
}

function openFileResult({
  path = "/tmp/app.py",
  text = "print('hi')\n",
  encoding = "utf8",
  lineEnding = "lf",
}: {
  path?: string;
  text?: string;
  encoding?: TextEncoding;
  lineEnding?: LineEnding;
} = {}): OpenFileResult {
  return {
    path,
    text,
    metadata: metadata(text.length),
    encoding,
    lineEnding,
  };
}

function fileWindowResult({
  path = "/var/log/app.log",
  size = 4096,
  startOffset = 0,
  endOffset = 128,
  encoding = "utf8",
}: {
  path?: string;
  size?: number;
  startOffset?: number;
  endOffset?: number;
  encoding?: FileWindowEncoding;
} = {}): FileWindowResult {
  return {
    path,
    text: "window\n",
    metadata: metadata(size),
    startOffset,
    endOffset,
    encoding,
    hasPrevious: startOffset > 0,
    hasNext: endOffset < size,
  };
}

describe("openFileWorkflow", () => {
  it("starts idle with no active request", () => {
    expect(createOpenFileWorkflowState()).toEqual({
      generation: 0,
      active: null,
      pending: [],
    });
  });

  it("refuses open requests without a connection or path", () => {
    const state = createOpenFileWorkflowState();

    expect(
      beginOpenFileRequest({
        state,
        kind: "editorOpen",
        connectionId: "",
        path: "/tmp/app.py",
      }),
    ).toEqual({
      kind: "notConnected",
      state,
    });
    expect(
      beginOpenFileRequest({
        state,
        kind: "editorOpen",
        connectionId: "conn-1",
        path: "",
      }),
    ).toEqual({
      kind: "missingPath",
      state,
    });
  });

  it("captures connection, path, kind, and generation for editor opens", () => {
    const opened = beginOpenFileRequest({
      state: createOpenFileWorkflowState(),
      kind: "editorOpen",
      connectionId: "conn-1",
      path: "/tmp/app.py",
    });

    expect(opened.kind).toBe("ready");
    if (opened.kind !== "ready") {
      throw new Error("expected ready open request");
    }

    expect(opened.request).toEqual({
      kind: "editorOpen",
      connectionId: "conn-1",
      path: "/tmp/app.py",
      generation: 1,
    });
    expect(opened.state.active).toEqual(opened.request);
    expect(opened.state.pending).toEqual([opened.request]);
    expect(isOpenFileRequestCurrent(opened.state, opened.request, "conn-1")).toBe(true);
  });

  it("applies fresh editor open results and clears the active request", () => {
    const opened = beginOpenFileRequest({
      state: createOpenFileWorkflowState(),
      kind: "editorOpen",
      connectionId: "conn-1",
      path: "/tmp/app.py",
    });
    if (opened.kind !== "ready") {
      throw new Error("expected ready open request");
    }

    const result = resolveEditorOpenSuccess(
      opened.state,
      opened.request,
      "conn-1",
      openFileResult(),
    );

    expect(result.kind).toBe("loaded");
    expect(result).toMatchObject({ activation: "foreground" });
    expect(result.state.active).toBeNull();
    expect(result.state.pending).toEqual([]);
  });

  it("loads older editor results in the background after a newer request starts", () => {
    const first = beginOpenFileRequest({
      state: createOpenFileWorkflowState(),
      kind: "editorOpen",
      connectionId: "conn-1",
      path: "/tmp/a.py",
    });
    if (first.kind !== "ready") {
      throw new Error("expected first request");
    }

    const second = beginOpenFileRequest({
      state: first.state,
      kind: "editorOpen",
      connectionId: "conn-1",
      path: "/tmp/b.py",
    });
    if (second.kind !== "ready") {
      throw new Error("expected second request");
    }

    const background = resolveEditorOpenSuccess(
      second.state,
      first.request,
      "conn-1",
      openFileResult({ path: "/tmp/a.py" }),
    );

    expect(background).toMatchObject({
      kind: "loaded",
      activation: "background",
      state: {
        active: second.request,
        pending: [second.request],
      },
    });
  });

  it("keeps older editor requests valid when the newer result finishes first", () => {
    const first = beginOpenFileRequest({
      state: createOpenFileWorkflowState(),
      kind: "editorOpen",
      connectionId: "conn-1",
      path: "/tmp/a.py",
    });
    if (first.kind !== "ready") {
      throw new Error("expected first request");
    }
    const second = beginOpenFileRequest({
      state: first.state,
      kind: "editorOpen",
      connectionId: "conn-1",
      path: "/tmp/b.py",
    });
    if (second.kind !== "ready") {
      throw new Error("expected second request");
    }

    const foreground = resolveEditorOpenSuccess(
      second.state,
      second.request,
      "conn-1",
      openFileResult({ path: "/tmp/b.py" }),
    );
    expect(foreground).toMatchObject({
      kind: "loaded",
      activation: "foreground",
      state: {
        active: null,
        pending: [first.request],
      },
    });
    if (foreground.kind !== "loaded") {
      throw new Error("expected foreground result");
    }

    const background = resolveEditorOpenSuccess(
      foreground.state,
      first.request,
      "conn-1",
      openFileResult({ path: "/tmp/a.py" }),
    );
    expect(background).toMatchObject({
      kind: "loaded",
      activation: "background",
      state: {
        active: null,
        pending: [],
      },
    });
  });

  it.each(["older-first", "newer-first"] as const)(
    "keeps both tabs and the newer request active when results finish %s",
    (completionOrder) => {
      const first = beginOpenFileRequest({
        state: createOpenFileWorkflowState(),
        kind: "editorOpen",
        connectionId: "conn-1",
        path: "/tmp/a.py",
      });
      if (first.kind !== "ready") {
        throw new Error("expected first request");
      }
      const second = beginOpenFileRequest({
        state: first.state,
        kind: "editorOpen",
        connectionId: "conn-1",
        path: "/tmp/b.py",
      });
      if (second.kind !== "ready") {
        throw new Error("expected second request");
      }

      let workflow = second.state;
      let registry = createFileSessionRegistry();
      const requests = completionOrder === "older-first"
        ? [first.request, second.request]
        : [second.request, first.request];

      for (const request of requests) {
        const outcome = resolveEditorOpenSuccess(
          workflow,
          request,
          "conn-1",
          openFileResult({ path: request.path }),
        );
        expect(outcome.kind).toBe("loaded");
        if (outcome.kind !== "loaded") {
          throw new Error("expected loaded result");
        }

        workflow = outcome.state;
        registry = openEditorFileInRegistry(
          registry,
          outcome.result,
          { activate: outcome.activation === "foreground" },
        ).state;
      }

      expect(
        registry.sessionOrder.map((sessionId) => registry.sessionsById[sessionId].path).sort(),
      ).toEqual(["/tmp/a.py", "/tmp/b.py"]);
      expect(activeFileSession(registry).path).toBe("/tmp/b.py");
      expect(workflow.pending).toEqual([]);
    },
  );

  it("treats editor results as stale after connection or result path changes", () => {
    const opened = beginOpenFileRequest({
      state: createOpenFileWorkflowState(),
      kind: "editorOpen",
      connectionId: "conn-1",
      path: "/tmp/app.py",
    });
    if (opened.kind !== "ready") {
      throw new Error("expected ready open request");
    }

    expect(
      resolveEditorOpenSuccess(
        opened.state,
        opened.request,
        "conn-2",
        openFileResult(),
      ).kind,
    ).toBe("stale");
    expect(
      resolveEditorOpenSuccess(
        opened.state,
        opened.request,
        "conn-1",
        openFileResult({ path: "/tmp/other.py" }),
      ).kind,
    ).toBe("stale");
  });

  it("clears the matching request when its result cannot be applied", () => {
    const opened = beginOpenFileRequest({
      state: createOpenFileWorkflowState(),
      kind: "editorOpen",
      connectionId: "conn-1",
      path: "/tmp/app.py",
    });
    if (opened.kind !== "ready") {
      throw new Error("expected ready open request");
    }

    const stale = resolveEditorOpenSuccess(
      opened.state,
      opened.request,
      "conn-1",
      openFileResult({ path: "/tmp/other.py" }),
    );

    expect(stale.kind).toBe("stale");
    expect(stale.state.active).toBeNull();
    expect(stale.state.pending).toEqual([]);
  });

  it("clears current failures but keeps newer requests on stale failures", () => {
    const opened = beginOpenFileRequest({
      state: createOpenFileWorkflowState(),
      kind: "editorReload",
      connectionId: "conn-1",
      path: "/tmp/app.py",
    });
    if (opened.kind !== "ready") {
      throw new Error("expected ready open request");
    }

    const failed = resolveOpenFileFailure(opened.state, opened.request, "conn-1");
    expect(failed.kind).toBe("failed");
    expect(failed).toMatchObject({ activation: "foreground" });
    expect(failed.state.active).toBeNull();

    const newer = beginOpenFileRequest({
      state: opened.state,
      kind: "editorOpen",
      connectionId: "conn-1",
      path: "/tmp/other.py",
    });
    if (newer.kind !== "ready") {
      throw new Error("expected newer open request");
    }

    expect(resolveOpenFileFailure(newer.state, opened.request, "conn-1")).toMatchObject({
      kind: "stale",
      state: {
        active: newer.request,
        pending: [newer.request],
      },
    });
  });

  it("settles older editor failures without disturbing the foreground request", () => {
    const first = beginOpenFileRequest({
      state: createOpenFileWorkflowState(),
      kind: "editorOpen",
      connectionId: "conn-1",
      path: "/tmp/a.py",
    });
    if (first.kind !== "ready") {
      throw new Error("expected first request");
    }
    const second = beginOpenFileRequest({
      state: first.state,
      kind: "editorOpen",
      connectionId: "conn-1",
      path: "/tmp/b.py",
    });
    if (second.kind !== "ready") {
      throw new Error("expected second request");
    }

    expect(resolveOpenFileFailure(second.state, first.request, "conn-1")).toMatchObject({
      kind: "failed",
      activation: "background",
      state: {
        active: second.request,
        pending: [second.request],
      },
    });
  });

  it("invalidates active requests", () => {
    const opened = beginOpenFileRequest({
      state: createOpenFileWorkflowState(),
      kind: "editorOpen",
      connectionId: "conn-1",
      path: "/tmp/app.py",
    });
    if (opened.kind !== "ready") {
      throw new Error("expected ready open request");
    }

    const invalidated = invalidateOpenFileRequests(opened.state);

    expect(invalidated.active).toBeNull();
    expect(invalidated.pending).toEqual([]);
    expect(invalidated.generation).toBe(2);
    expect(isOpenFileRequestCurrent(invalidated, opened.request, "conn-1")).toBe(false);
  });

  it("applies large-file window results only for matching large-file requests", () => {
    const opened = beginOpenFileRequest({
      state: createOpenFileWorkflowState(),
      kind: "largeFilePage",
      connectionId: "conn-1",
      path: "/var/log/app.log",
    });
    if (opened.kind !== "ready") {
      throw new Error("expected ready large-file request");
    }

    expect(
      resolveLargeFileWindowSuccess(
        opened.state,
        opened.request,
        "conn-1",
        fileWindowResult(),
      ),
    ).toMatchObject({
      kind: "loaded",
      state: {
        active: null,
      },
    });

    const editorRequest = {
      ...opened.request,
      kind: "editorOpen" as const,
    };
    expect(
      resolveLargeFileWindowSuccess(
        { ...opened.state, active: editorRequest },
        editorRequest,
        "conn-1",
        fileWindowResult(),
      ).kind,
    ).toBe("stale");
  });
});
