import { describe, expect, it } from "vitest";
import {
  LARGE_FILE_INITIAL_WINDOW_BYTES,
  LARGE_FILE_WINDOW_BYTES,
  type FileWindowRequest,
  type FileWindowResult,
  type RemoteMetadata,
} from "../api/api";
import {
  beginLargeFilePageLoad,
  loadLargeFilePageWindow,
  readLargeFileRangeForConnection,
} from "./largeFilePageController";
import { createLargeFileCacheState } from "./largeFileCacheModel";
import { createLargeFilePageLoadPlan } from "./largeFileLoadPlan";
import {
  beginOpenFileRequest,
  createOpenFileWorkflowState,
} from "../open-file/openFileWorkflow";

function metadata(size = LARGE_FILE_WINDOW_BYTES * 2, mtimeMs: number | null = 1000): RemoteMetadata {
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
  size = LARGE_FILE_WINDOW_BYTES * 2,
  startOffset = 0,
  endOffset = LARGE_FILE_INITIAL_WINDOW_BYTES,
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

describe("largeFilePageController", () => {
  it("begins page loads by capturing an open request and cache operation", () => {
    const openFileWorkflow = createOpenFileWorkflowState();
    const largeFileCache = createLargeFileCacheState();

    const result = beginLargeFilePageLoad({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      openFileWorkflow,
      largeFileCache,
    });

    expect(result.kind).toBe("ready");
    if (result.kind !== "ready") {
      throw new Error("expected ready page load");
    }

    expect(result.request).toEqual({
      kind: "largeFilePage",
      connectionId: "conn-1",
      path: "/var/log/app.log",
      generation: 1,
    });
    expect(result.openFileWorkflow.active).toEqual(result.request);
    expect(result.largeFileCache.generation).toBe(1);
  });

  it("reports missing connection or path without changing cache state", () => {
    const openFileWorkflow = createOpenFileWorkflowState();
    const largeFileCache = createLargeFileCacheState();

    expect(
      beginLargeFilePageLoad({
        connectionId: "",
        path: "/var/log/app.log",
        openFileWorkflow,
        largeFileCache,
      }),
    ).toEqual({
      kind: "notConnected",
      openFileWorkflow,
      largeFileCache,
    });
    expect(
      beginLargeFilePageLoad({
        connectionId: "conn-1",
        path: "",
        openFileWorkflow,
        largeFileCache,
      }),
    ).toEqual({
      kind: "missingPath",
      openFileWorkflow,
      largeFileCache,
    });
  });

  it("loads matching cached page windows without remote reads", async () => {
    const plan = createLargeFilePageLoadPlan({
      requestedPageIndex: 1,
      metadata: metadata(),
      firstPaint: "top",
    });
    const begin = beginLargeFilePageLoad({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      openFileWorkflow: createOpenFileWorkflowState(),
      largeFileCache: createLargeFileCacheState(),
    });
    if (begin.kind !== "ready") {
      throw new Error("expected ready page load");
    }

    let workflow = begin.openFileWorkflow;
    const cached = windowResult({ endOffset: LARGE_FILE_WINDOW_BYTES });
    const result = await loadLargeFilePageWindow({
      request: begin.request,
      plan,
      getCachedWindow: (path, startOffset, endOffset) => {
        expect([path, startOffset, endOffset]).toEqual([
          "/var/log/app.log",
          0,
          LARGE_FILE_WINDOW_BYTES,
        ]);
        return cached;
      },
      readRange: async () => {
        throw new Error("cache hit should not read remotely");
      },
      getOpenFileWorkflow: () => workflow,
      getCurrentConnectionId: () => "conn-1",
    });

    expect(result).toMatchObject({
      kind: "loaded",
      source: "cache",
      result: cached,
      pageIndex: 1,
      openFileWorkflow: {
        active: null,
      },
    });
    if (result.kind === "loaded") {
      workflow = result.openFileWorkflow;
    }
    expect(workflow.active).toBeNull();
  });

  it("loads initial page windows from the remote range reader on cache miss", async () => {
    const plan = createLargeFilePageLoadPlan({
      requestedPageIndex: 1,
      metadata: metadata(),
      firstPaint: "top",
    });
    const begin = beginLargeFilePageLoad({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      openFileWorkflow: createOpenFileWorkflowState(),
      largeFileCache: createLargeFileCacheState(),
    });
    if (begin.kind !== "ready") {
      throw new Error("expected ready page load");
    }

    const remote = windowResult();
    const result = await loadLargeFilePageWindow({
      request: begin.request,
      plan,
      getCachedWindow: () => null,
      readRange: async (connectionId, path, startOffset, endOffset) => {
        expect([connectionId, path, startOffset, endOffset]).toEqual([
          "conn-1",
          "/var/log/app.log",
          0,
          LARGE_FILE_INITIAL_WINDOW_BYTES,
        ]);
        return remote;
      },
      getOpenFileWorkflow: () => begin.openFileWorkflow,
      getCurrentConnectionId: () => "conn-1",
    });

    expect(result).toMatchObject({
      kind: "loaded",
      source: "remote",
      result: remote,
      pageIndex: 1,
      openFileWorkflow: {
        active: null,
      },
    });
  });

  it("ignores page results after a newer open request starts", async () => {
    const plan = createLargeFilePageLoadPlan({
      requestedPageIndex: 1,
      metadata: metadata(),
      firstPaint: "top",
    });
    const first = beginLargeFilePageLoad({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      openFileWorkflow: createOpenFileWorkflowState(),
      largeFileCache: createLargeFileCacheState(),
    });
    if (first.kind !== "ready") {
      throw new Error("expected first page load");
    }

    const second = beginOpenFileRequest({
      state: first.openFileWorkflow,
      kind: "largeFilePage",
      connectionId: "conn-1",
      path: "/var/log/other.log",
    });
    if (second.kind !== "ready") {
      throw new Error("expected second open request");
    }

    const result = await loadLargeFilePageWindow({
      request: first.request,
      plan,
      getCachedWindow: () => null,
      readRange: async () => windowResult(),
      getOpenFileWorkflow: () => second.state,
      getCurrentConnectionId: () => "conn-1",
    });

    expect(result).toMatchObject({
      kind: "stale",
      openFileWorkflow: {
        active: second.request,
        pending: [second.request],
      },
    });
  });

  it("clears current failures but keeps newer requests on stale failures", async () => {
    const plan = createLargeFilePageLoadPlan({
      requestedPageIndex: 1,
      metadata: metadata(),
      firstPaint: "top",
    });
    const current = beginLargeFilePageLoad({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      openFileWorkflow: createOpenFileWorkflowState(),
      largeFileCache: createLargeFileCacheState(),
    });
    if (current.kind !== "ready") {
      throw new Error("expected current page load");
    }

    const failed = await loadLargeFilePageWindow({
      request: current.request,
      plan,
      getCachedWindow: () => null,
      readRange: async () => {
        throw new Error("network failed");
      },
      getOpenFileWorkflow: () => current.openFileWorkflow,
      getCurrentConnectionId: () => "conn-1",
    });

    expect(failed).toMatchObject({
      kind: "failed",
      openFileWorkflow: {
        active: null,
      },
    });

    const newer = beginOpenFileRequest({
      state: current.openFileWorkflow,
      kind: "largeFilePage",
      connectionId: "conn-1",
      path: "/var/log/other.log",
    });
    if (newer.kind !== "ready") {
      throw new Error("expected newer request");
    }

    const staleFailure = await loadLargeFilePageWindow({
      request: current.request,
      plan,
      getCachedWindow: () => null,
      readRange: async () => {
        throw new Error("network failed");
      },
      getOpenFileWorkflow: () => newer.state,
      getCurrentConnectionId: () => "conn-1",
    });

    expect(staleFailure).toMatchObject({
      kind: "stale",
      openFileWorkflow: {
        active: newer.request,
        pending: [newer.request],
      },
    });
  });

  it("reads ranges through cached windows before remote reads", async () => {
    const cached = windowResult({ startOffset: 0, endOffset: 32 });
    let remoteReads = 0;

    const result = await readLargeFileRangeForConnection({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      startOffset: 0,
      endOffset: 32,
      readFileWindow: async () => {
        remoteReads += 1;
        return windowResult({ startOffset: 0, endOffset: 32 });
      },
      getCachedWindow: () => cached,
    });

    expect(result).toBe(cached);
    expect(remoteReads).toBe(0);
  });

  it("validates and caches remote range reads", async () => {
    let request: FileWindowRequest | null = null;
    let priority = "";
    let cached: FileWindowResult | null = null;
    const remote = windowResult({ startOffset: 16, endOffset: 48 });

    const result = await readLargeFileRangeForConnection({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      startOffset: 16,
      endOffset: 48,
      readFileWindow: async (_connectionId, nextRequest, nextPriority) => {
        request = nextRequest;
        priority = nextPriority ?? "";
        return remote;
      },
      cacheWindow: (nextResult) => {
        cached = nextResult;
      },
    });

    expect(result).toBe(remote);
    expect(request).toEqual({
      path: { raw: "/var/log/app.log" },
      anchor: "offset",
      offset: 16,
      maxBytes: 32,
    });
    expect(priority).toBe("interactive");
    expect(cached).toBe(remote);
  });

  it("passes background priority to remote range reads", async () => {
    let priority = "";

    await readLargeFileRangeForConnection({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      startOffset: 0,
      endOffset: 32,
      priority: "background",
      readFileWindow: async (_connectionId, _request, nextPriority) => {
        priority = nextPriority ?? "";
        return windowResult({ startOffset: 0, endOffset: 32 });
      },
    });

    expect(priority).toBe("background");
  });

  it("rejects empty reads and changed remote ranges", async () => {
    await expect(
      readLargeFileRangeForConnection({
        connectionId: "",
        path: "/var/log/app.log",
        startOffset: 0,
        endOffset: 32,
        readFileWindow: async () => windowResult(),
      }),
    ).rejects.toThrow("No large file range to read");

    await expect(
      readLargeFileRangeForConnection({
        connectionId: "conn-1",
        path: "/var/log/app.log",
        startOffset: 0,
        endOffset: 32,
        readFileWindow: async () => windowResult({ startOffset: 1, endOffset: 32 }),
      }),
    ).rejects.toThrow("Remote file changed while reading the view window");
  });
});
