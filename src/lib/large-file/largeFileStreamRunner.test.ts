import { describe, expect, it } from "vitest";
import {
  LARGE_FILE_INITIAL_WINDOW_BYTES,
  STREAM_READ_LIMIT_BYTES,
  type FileWindowRequest,
  type FileWindowResult,
  type RemoteMetadata,
} from "../api/api";
import {
  pollLargeFileStreamRun,
  resetLargeFileStreamAfterTruncateRun,
  startLargeFileStreamRun,
  type StatPathFn,
} from "./largeFileStreamRunner";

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

function windowResult({
  path = "/var/log/app.log",
  text = "tail\n",
  size = 1024,
  startOffset = 0,
  endOffset = 5,
}: {
  path?: string;
  text?: string;
  size?: number;
  startOffset?: number;
  endOffset?: number;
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

function statFor(size: number): StatPathFn {
  return async () => metadata(size);
}

describe("largeFileStreamRunner", () => {
  it("starts stream mode by statting and reading the initial tail", async () => {
    let request: FileWindowRequest | null = null;
    const result = await startLargeFileStreamRun({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      generation: 2,
      statPath: statFor(LARGE_FILE_INITIAL_WINDOW_BYTES + 8),
      readFileWindow: async (_connectionId, nextRequest) => {
        request = nextRequest;
        return windowResult({
          size: LARGE_FILE_INITIAL_WINDOW_BYTES + 8,
          startOffset: 8,
          endOffset: LARGE_FILE_INITIAL_WINDOW_BYTES + 8,
        });
      },
      isCurrent: () => true,
    });

    expect(result).toMatchObject({
      kind: "loaded",
      metadata: metadata(LARGE_FILE_INITIAL_WINDOW_BYTES + 8),
      result: {
        startOffset: 8,
        endOffset: LARGE_FILE_INITIAL_WINDOW_BYTES + 8,
      },
    });
    expect(request).toEqual({
      path: { raw: "/var/log/app.log" },
      anchor: "offset",
      offset: 8,
      maxBytes: LARGE_FILE_INITIAL_WINDOW_BYTES,
    });
  });

  it("starts an empty stream without reading a file window", async () => {
    let reads = 0;
    const result = await startLargeFileStreamRun({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      generation: 2,
      statPath: statFor(0),
      readFileWindow: async () => {
        reads += 1;
        return windowResult();
      },
      isCurrent: () => true,
    });

    expect(result).toEqual({ kind: "empty", metadata: metadata(0) });
    expect(reads).toBe(0);
  });

  it("marks start results stale when the active stream changes", async () => {
    const staleAfterStat = await startLargeFileStreamRun({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      generation: 2,
      statPath: statFor(32),
      readFileWindow: async () => windowResult({ size: 32, startOffset: 0, endOffset: 32 }),
      isCurrent: () => false,
    });

    expect(staleAfterStat).toEqual({ kind: "stale" });

    let freshnessChecks = 0;
    const staleAfterRead = await startLargeFileStreamRun({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      generation: 2,
      statPath: statFor(32),
      readFileWindow: async () => windowResult({ size: 32, startOffset: 0, endOffset: 32 }),
      isCurrent: () => {
        freshnessChecks += 1;
        return freshnessChecks === 1;
      },
    });

    expect(staleAfterRead).toEqual({ kind: "stale" });
  });

  it("returns failed start results for remote errors", async () => {
    const error = new Error("stat failed");
    const result = await startLargeFileStreamRun({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      generation: 2,
      statPath: async () => {
        throw error;
      },
      readFileWindow: async () => windowResult(),
      isCurrent: () => true,
    });

    expect(result).toEqual({ kind: "failed", error });
  });

  it("polls idle streams without reading additional bytes", async () => {
    let reads = 0;
    const result = await pollLargeFileStreamRun({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      generation: 2,
      offset: 32,
      statPath: statFor(32),
      readFileWindow: async () => {
        reads += 1;
        return windowResult();
      },
      isCurrent: () => true,
    });

    expect(result).toEqual({ kind: "idle", metadata: metadata(32) });
    expect(reads).toBe(0);
  });

  it("polls appended stream bytes and reports skipped backlog", async () => {
    let request: FileWindowRequest | null = null;
    const result = await pollLargeFileStreamRun({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      generation: 2,
      offset: 0,
      statPath: statFor(STREAM_READ_LIMIT_BYTES * 2),
      readFileWindow: async (_connectionId, nextRequest) => {
        request = nextRequest;
        return windowResult({
          size: STREAM_READ_LIMIT_BYTES * 2,
          startOffset: STREAM_READ_LIMIT_BYTES,
          endOffset: STREAM_READ_LIMIT_BYTES * 2,
        });
      },
      isCurrent: () => true,
    });

    expect(result).toMatchObject({
      kind: "read",
      metadata: metadata(STREAM_READ_LIMIT_BYTES * 2),
      pendingBytes: STREAM_READ_LIMIT_BYTES * 2,
      skippedBytes: STREAM_READ_LIMIT_BYTES,
      result: {
        startOffset: STREAM_READ_LIMIT_BYTES,
        endOffset: STREAM_READ_LIMIT_BYTES * 2,
      },
    });
    expect(request).toEqual({
      path: { raw: "/var/log/app.log" },
      anchor: "offset",
      offset: STREAM_READ_LIMIT_BYTES,
      maxBytes: STREAM_READ_LIMIT_BYTES,
    });
  });

  it("resets after truncation and reads the new tail", async () => {
    const result = await pollLargeFileStreamRun({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      generation: 2,
      offset: 100,
      statPath: statFor(12),
      readFileWindow: async () => windowResult({ size: 12, startOffset: 0, endOffset: 12 }),
      isCurrent: () => true,
    });

    expect(result).toMatchObject({
      kind: "truncated",
      metadata: metadata(12),
      result: {
        startOffset: 0,
        endOffset: 12,
      },
    });
  });

  it("handles truncation to an empty file without reading", async () => {
    let reads = 0;
    const result = await resetLargeFileStreamAfterTruncateRun({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      metadata: metadata(0),
      generation: 2,
      readFileWindow: async () => {
        reads += 1;
        return windowResult();
      },
      isCurrent: () => true,
    });

    expect(result).toEqual({
      kind: "truncated",
      metadata: metadata(0),
      result: null,
    });
    expect(reads).toBe(0);
  });

  it("marks poll and truncate reads stale when the active stream changes", async () => {
    let pollChecks = 0;
    const stalePoll = await pollLargeFileStreamRun({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      generation: 2,
      offset: 0,
      statPath: statFor(32),
      readFileWindow: async () => windowResult({ size: 32, startOffset: 0, endOffset: 32 }),
      isCurrent: () => {
        pollChecks += 1;
        return pollChecks === 1;
      },
    });

    expect(stalePoll).toEqual({ kind: "stale" });

    let truncateChecks = 0;
    const staleTruncate = await resetLargeFileStreamAfterTruncateRun({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      metadata: metadata(32),
      generation: 2,
      readFileWindow: async () => windowResult({ size: 32, startOffset: 0, endOffset: 32 }),
      isCurrent: () => {
        truncateChecks += 1;
        return truncateChecks === 1;
      },
    });

    expect(staleTruncate).toEqual({ kind: "stale" });
  });

  it("returns failed poll results for remote read errors", async () => {
    const error = new Error("read failed");
    const result = await pollLargeFileStreamRun({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      generation: 2,
      offset: 0,
      statPath: statFor(32),
      readFileWindow: async () => {
        throw error;
      },
      isCurrent: () => true,
    });

    expect(result).toEqual({ kind: "failed", error });
  });

  it("does not surface remote errors from stale stream operations", async () => {
    let checks = 0;
    const result = await pollLargeFileStreamRun({
      connectionId: "conn-1",
      path: "/var/log/app.log",
      generation: 2,
      offset: 0,
      statPath: statFor(32),
      readFileWindow: async () => {
        throw new Error("read failed");
      },
      isCurrent: () => {
        checks += 1;
        return checks === 1;
      },
    });

    expect(result).toEqual({ kind: "stale" });
  });
});
