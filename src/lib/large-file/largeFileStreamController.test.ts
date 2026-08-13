import { describe, expect, it } from "vitest";
import {
  LARGE_FILE_INITIAL_WINDOW_BYTES,
  STREAM_READ_LIMIT_BYTES,
  type FileWindowRequest,
  type FileWindowResult,
  type RemoteMetadata,
} from "../api/api";
import {
  createLargeFileStreamInitialReadRange,
  createLargeFileStreamPollPlan,
  isLargeFileStreamCurrent,
  readLargeFileStreamRangeForConnection,
  type LargeFileStreamCurrentState,
} from "./largeFileStreamController";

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

function currentState(
  overrides: Partial<LargeFileStreamCurrentState> = {},
): LargeFileStreamCurrentState {
  return {
    connectionId: "conn-1",
    activePath: "/var/log/app.log",
    activeMode: "largeView",
    largeViewMode: "stream",
    streamRunning: true,
    streamGeneration: 3,
    ...overrides,
  };
}

function windowResult({
  path = "/var/log/app.log",
  size = 1024,
  startOffset = 0,
  endOffset = 16,
}: {
  path?: string;
  size?: number;
  startOffset?: number;
  endOffset?: number;
} = {}): FileWindowResult {
  return {
    path,
    text: "stream\n",
    metadata: metadata(size),
    startOffset,
    endOffset,
    encoding: "utf8",
    hasPrevious: startOffset > 0,
    hasNext: endOffset < size,
  };
}

describe("largeFileStreamController", () => {
  it("checks whether a stream operation still matches the active view", () => {
    expect(isLargeFileStreamCurrent(currentState(), 3, "/var/log/app.log")).toBe(true);
    expect(isLargeFileStreamCurrent(currentState({ connectionId: "" }), 3, "/var/log/app.log")).toBe(false);
    expect(isLargeFileStreamCurrent(currentState({ activePath: "/tmp/other.log" }), 3, "/var/log/app.log")).toBe(false);
    expect(isLargeFileStreamCurrent(currentState({ activeMode: "editor" }), 3, "/var/log/app.log")).toBe(false);
    expect(isLargeFileStreamCurrent(currentState({ largeViewMode: "page" }), 3, "/var/log/app.log")).toBe(false);
    expect(isLargeFileStreamCurrent(currentState({ streamRunning: false }), 3, "/var/log/app.log")).toBe(false);
    expect(isLargeFileStreamCurrent(currentState(), 4, "/var/log/app.log")).toBe(false);
  });

  it("creates initial tail read ranges for non-empty stream files", () => {
    expect(createLargeFileStreamInitialReadRange(metadata(0))).toBeNull();
    expect(createLargeFileStreamInitialReadRange(metadata(16))).toEqual({
      startOffset: 0,
      endOffset: 16,
    });
    expect(createLargeFileStreamInitialReadRange(metadata(LARGE_FILE_INITIAL_WINDOW_BYTES + 8))).toEqual({
      startOffset: 8,
      endOffset: LARGE_FILE_INITIAL_WINDOW_BYTES + 8,
    });
  });

  it("plans stream polling for truncate, idle, normal read, and skipped backlog", () => {
    expect(createLargeFileStreamPollPlan({ metadata: metadata(10), offset: 20 })).toEqual({
      kind: "truncated",
      metadata: metadata(10),
    });

    expect(createLargeFileStreamPollPlan({ metadata: metadata(20), offset: 20 })).toEqual({
      kind: "idle",
      metadata: metadata(20),
    });

    expect(createLargeFileStreamPollPlan({ metadata: metadata(30), offset: 20 })).toEqual({
      kind: "read",
      metadata: metadata(30),
      readPlan: {
        pendingBytes: 10,
        readStart: 20,
        skippedBytes: 0,
        shouldRead: true,
      },
    });

    expect(
      createLargeFileStreamPollPlan({
        metadata: metadata(STREAM_READ_LIMIT_BYTES * 2),
        offset: 0,
      }),
    ).toEqual({
      kind: "read",
      metadata: metadata(STREAM_READ_LIMIT_BYTES * 2),
      readPlan: {
        pendingBytes: STREAM_READ_LIMIT_BYTES * 2,
        readStart: STREAM_READ_LIMIT_BYTES,
        skippedBytes: STREAM_READ_LIMIT_BYTES,
        shouldRead: true,
      },
    });
  });

  it("reads exact stream ranges through injected I/O", async () => {
    let request: FileWindowRequest | null = null;
    let priority = "";
    const result = await readLargeFileStreamRangeForConnection({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      startOffset: 8,
      endOffset: 24,
      readFileWindow: async (_connectionId, nextRequest, nextPriority) => {
        request = nextRequest;
        priority = nextPriority ?? "";
        return windowResult({ startOffset: 8, endOffset: 24 });
      },
    });

    expect(result).toEqual(windowResult({ startOffset: 8, endOffset: 24 }));
    expect(request).toEqual({
      path: { raw: "/var/log/app.log" },
      anchor: "offset",
      offset: 8,
      maxBytes: 16,
    });
    expect(priority).toBe("background");
  });

  it("rejects empty stream reads and changed remote ranges", async () => {
    await expect(
      readLargeFileStreamRangeForConnection({
        connectionId: "",
        path: "/var/log/app.log",
        startOffset: 0,
        endOffset: 16,
        readFileWindow: async () => windowResult(),
      }),
    ).rejects.toThrow("No stream range to read");

    await expect(
      readLargeFileStreamRangeForConnection({
        connectionId: "conn-1",
        path: "/var/log/app.log",
        startOffset: 0,
        endOffset: 16,
        readFileWindow: async () => windowResult({ startOffset: 1, endOffset: 16 }),
      }),
    ).rejects.toThrow("Remote file changed while reading stream output");
  });
});
