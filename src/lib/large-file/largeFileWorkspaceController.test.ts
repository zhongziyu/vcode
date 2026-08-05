import { describe, expect, it, vi } from "vitest";
import {
  LARGE_FILE_INITIAL_WINDOW_BYTES,
  type FileWindowRequest,
  type FileWindowResult,
  type RemoteMetadata,
} from "../api/api";
import { createFileSession, openLargeFileSession } from "../active-file/fileSession";
import { createOpenFileWorkflowState } from "../open-file/openFileWorkflow";
import {
  createLargeFileWorkspaceController,
  createLargeFileWorkspaceState,
  largeFileWorkspaceBusy,
  type LargeFileWorkspaceContext,
  type LargeFileWorkspaceState,
} from "./largeFileWorkspaceController";

function metadata(size = LARGE_FILE_INITIAL_WINDOW_BYTES, mtimeMs = 1000): RemoteMetadata {
  return {
    kind: "file",
    size,
    mtimeMs,
    permissions: 0o644,
    uid: null,
    gid: null,
  };
}

function windowResult({
  path = "/var/log/app.log",
  size = LARGE_FILE_INITIAL_WINDOW_BYTES,
  startOffset = 0,
  endOffset = size,
  text = "window\n",
}: {
  path?: string;
  size?: number;
  startOffset?: number;
  endOffset?: number;
  text?: string;
} = {}): FileWindowResult {
  return {
    path,
    text,
    metadata: metadata(size),
    startOffset,
    endOffset,
    encoding: "utf8",
    hasPrevious: startOffset > 0,
    hasNext: endOffset < size,
  };
}

function harness({
  readFileWindow,
  statPath,
}: {
  readFileWindow?: (
    connectionId: string,
    request: FileWindowRequest,
  ) => Promise<FileWindowResult>;
  statPath?: (connectionId: string, path: string) => Promise<RemoteMetadata>;
} = {}) {
  let workspace = createLargeFileWorkspaceState();
  let openRequests = createOpenFileWorkflowState();
  let context: LargeFileWorkspaceContext = {
    connectionId: "conn-1",
    activePath: "/var/log/app.log",
    activeMode: "largeView",
    activeMetadata: metadata(),
    busy: false,
  };
  let nextTimerId = 1;
  const timers = new Map<number, () => void>();
  const statuses: string[] = [];
  const onWindowResult = vi.fn();
  const updateActiveMetadata = vi.fn();
  const clearTimeout = vi.fn((timerId: number) => {
    timers.delete(timerId);
  });
  const controller = createLargeFileWorkspaceController({
    getWorkspace: () => workspace,
    setWorkspace: (next) => {
      workspace = next;
    },
    getContext: () => context,
    getOpenRequests: () => openRequests,
    replaceOpenRequests: (next) => {
      openRequests = next;
    },
    statPath: statPath ?? (async () => metadata(0)),
    readFileWindow: readFileWindow ?? (async (_connectionId, request) => {
      const startOffset = request.offset ?? 0;
      return windowResult({
        startOffset,
        endOffset: startOffset + request.maxBytes,
      });
    }),
    onWindowResult,
    updateActiveMetadata,
    setStatus: (message) => statuses.push(message),
    errorMessage: (error) => error instanceof Error ? error.message : String(error),
    setTimeout: (callback) => {
      const timerId = nextTimerId;
      nextTimerId += 1;
      timers.set(timerId, () => {
        timers.delete(timerId);
        callback();
      });
      return timerId;
    },
    clearTimeout,
  });

  return {
    controller,
    get workspace(): LargeFileWorkspaceState {
      return workspace;
    },
    get openRequests() {
      return openRequests;
    },
    get context() {
      return context;
    },
    set context(next: LargeFileWorkspaceContext) {
      context = next;
    },
    timers,
    statuses,
    onWindowResult,
    updateActiveMetadata,
    clearTimeout,
  };
}

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("largeFileWorkspaceController", () => {
  it("owns the page window, cache snapshot, and scroll request atomically", () => {
    const app = harness();
    const result = windowResult();

    app.controller.applyWindowResult(result, 1);

    expect(app.workspace).toMatchObject({
      mode: "page",
      window: result,
      pageIndex: 1,
      scrollTarget: "none",
    });
    expect(app.workspace.cache.snapshot).not.toBe("");
    expect(app.onWindowResult).toHaveBeenCalledWith(result);
  });

  it("resets page and stream state when the active session leaves Viewer", async () => {
    const app = harness();
    app.controller.applyWindowResult(windowResult());
    await app.controller.startStream();
    expect(app.workspace.mode).toBe("stream");

    app.controller.syncActiveSession(createFileSession());

    expect(app.workspace.mode).toBe("page");
    expect(app.workspace.window).toBeNull();
    expect(app.workspace.stream.running).toBe(false);
    expect(app.workspace.cache.windows.size).toBe(0);
  });

  it("keeps a matching Viewer session and resets for another Viewer path", () => {
    const app = harness();
    const result = windowResult();
    app.controller.applyWindowResult(result);
    const matching = openLargeFileSession(createFileSession(), result);

    app.controller.syncActiveSession(matching);
    expect(app.workspace.window).toBe(result);

    app.controller.syncActiveSession({ ...matching, path: "/var/log/other.log" });
    expect(app.workspace.window).toBeNull();
    expect(app.workspace.cache.snapshot).toBe(
      `${matching.metadata?.size}:${matching.metadata?.mtimeMs}`,
    );
  });

  it("loads a remote page and settles the shared open request", async () => {
    const reads: FileWindowRequest[] = [];
    const app = harness({
      readFileWindow: async (_connectionId, request) => {
        reads.push(request);
        const startOffset = request.offset ?? 0;
        return windowResult({
          startOffset,
          endOffset: startOffset + request.maxBytes,
        });
      },
    });

    const loaded = await app.controller.loadPage({
      path: "/var/log/app.log",
      requestedPageIndex: 1,
      scrollTarget: "top",
      metadata: metadata(),
    });

    expect(loaded).toBe(true);
    expect(reads).toHaveLength(1);
    expect(app.openRequests.active).toBeNull();
    expect(app.workspace.window?.path).toBe("/var/log/app.log");
    expect(app.workspace.scrollTarget).toBe("top");
    expect(largeFileWorkspaceBusy(app.workspace)).toBe(false);
  });

  it("keeps a pending page read local to the Viewer workspace", async () => {
    const pending: { resolve?: (result: FileWindowResult) => void } = {};
    const app = harness({
      readFileWindow: async () => new Promise<FileWindowResult>((resolve) => {
        pending.resolve = resolve;
      }),
    });

    const loading = app.controller.loadPage({
      path: "/var/log/app.log",
      requestedPageIndex: 1,
      scrollTarget: "top",
      metadata: metadata(),
    });
    await flushPromises();

    expect(largeFileWorkspaceBusy(app.workspace)).toBe(true);
    await expect(app.controller.loadPage({
      path: "/var/log/app.log",
      requestedPageIndex: 1,
      scrollTarget: "top",
      metadata: metadata(),
    })).resolves.toBe(false);
    expect(app.statuses.at(-1)).toBe("Wait for the current Viewer operation");

    if (!pending.resolve) throw new Error("expected pending read");
    pending.resolve(windowResult());
    await expect(loading).resolves.toBe(true);
    expect(largeFileWorkspaceBusy(app.workspace)).toBe(false);
  });

  it("does not let a stale page completion release a newer Viewer operation", async () => {
    const pending: Array<(result: FileWindowResult) => void> = [];
    const app = harness({
      readFileWindow: async () => new Promise<FileWindowResult>((resolve) => {
        pending.push(resolve);
      }),
    });

    const firstLoad = app.controller.loadPage({
      path: "/var/log/app.log",
      requestedPageIndex: 1,
      scrollTarget: "top",
      metadata: metadata(),
    });
    await flushPromises();
    app.controller.reset(metadata());

    const secondLoad = app.controller.loadPage({
      path: "/var/log/app.log",
      requestedPageIndex: 1,
      scrollTarget: "top",
      metadata: metadata(),
    });
    await flushPromises();
    expect(pending).toHaveLength(2);
    expect(largeFileWorkspaceBusy(app.workspace)).toBe(true);

    pending[0](windowResult());
    await expect(firstLoad).resolves.toBe(false);
    expect(largeFileWorkspaceBusy(app.workspace)).toBe(true);

    pending[1](windowResult());
    await expect(secondLoad).resolves.toBe(true);
    expect(largeFileWorkspaceBusy(app.workspace)).toBe(false);
  });

  it("rejects a late page result after the connection changes", async () => {
    const pending: { resolve?: (result: FileWindowResult) => void } = {};
    const app = harness({
      readFileWindow: async () => new Promise<FileWindowResult>((resolve) => {
        pending.resolve = resolve;
      }),
    });
    const loading = app.controller.loadPage({
      path: "/var/log/app.log",
      requestedPageIndex: 1,
      scrollTarget: "top",
      metadata: metadata(),
    });
    await flushPromises();
    app.context = { ...app.context, connectionId: "conn-2" };
    if (!pending.resolve) throw new Error("expected pending read");
    pending.resolve(windowResult());

    expect(await loading).toBe(false);
    expect(app.workspace.window).toBeNull();
    expect(app.onWindowResult).not.toHaveBeenCalled();
  });

  it("starts, pauses, and resumes Stream with one owned poll timer", async () => {
    const app = harness({ statPath: async () => metadata(0) });

    expect(await app.controller.startStream()).toBe(true);
    expect(app.workspace.stream.running).toBe(true);
    expect(app.timers.size).toBe(1);

    app.controller.pauseStream();
    expect(app.workspace.stream.running).toBe(false);
    expect(app.timers.size).toBe(0);
    expect(app.clearTimeout).toHaveBeenCalled();

    app.controller.resumeStream();
    expect(app.workspace.stream.running).toBe(true);
    expect(app.timers.size).toBe(1);
  });

  it("ignores a late Stream start after the active Viewer changes", async () => {
    const pending: { resolve?: (metadata: RemoteMetadata) => void } = {};
    const app = harness({
      statPath: async () => new Promise<RemoteMetadata>((resolve) => {
        pending.resolve = resolve;
      }),
    });
    const starting = app.controller.startStream();
    await flushPromises();

    app.context = {
      ...app.context,
      activePath: "/tmp/editor.py",
      activeMode: "editor",
    };
    app.controller.syncActiveSession(createFileSession());
    if (!pending.resolve) throw new Error("expected pending stat");
    pending.resolve(metadata(0));

    expect(await starting).toBe(false);
    expect(app.workspace.mode).toBe("page");
    expect(app.workspace.stream.running).toBe(false);
    expect(app.updateActiveMetadata).not.toHaveBeenCalled();
    expect(app.timers.size).toBe(0);
  });

  it("polls appended Stream content incrementally and reschedules", async () => {
    let remoteSize = 0;
    const app = harness({
      statPath: async () => metadata(remoteSize),
      readFileWindow: async (_connectionId, request) => {
        const startOffset = request.offset ?? 0;
        return windowResult({
          size: remoteSize,
          startOffset,
          endOffset: startOffset + request.maxBytes,
          text: "hello",
        });
      },
    });
    await app.controller.startStream();
    remoteSize = 5;
    const poll = [...app.timers.values()][0];
    poll();
    await flushPromises();

    expect(app.workspace.stream.offset).toBe(5);
    expect(app.workspace.stream.chunks.map((chunk) => chunk.text).join("")).toBe("hello");
    expect(app.workspace.stream.polling).toBe(false);
    expect(app.timers.size).toBe(1);
  });

  it("renames only exact or nested Viewer paths", () => {
    const app = harness();
    app.controller.applyWindowResult(windowResult({ path: "/tmp/project/app.log" }));

    app.controller.renamePath("/tmp/project", "/tmp/renamed", metadata());
    expect(app.workspace.window?.path).toBe("/tmp/renamed/app.log");

    app.controller.renamePath("/tmp/rename", "/tmp/wrong", metadata());
    expect(app.workspace.window?.path).toBe("/tmp/renamed/app.log");
  });
});
