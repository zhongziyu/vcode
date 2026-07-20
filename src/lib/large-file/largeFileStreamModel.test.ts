import { describe, expect, it } from "vitest";
import {
  STREAM_BUFFER_LIMIT_BYTES,
  STREAM_READ_LIMIT_BYTES,
  type FileWindowEncoding,
  type FileWindowResult,
  type RemoteMetadata,
} from "../api/api";
import {
  addLargeFileStreamSkippedBytes,
  appendLargeFileStreamResult,
  createLargeFileStreamReadPlan,
  createLargeFileStreamState,
  mergeLargeFileStreamEncoding,
  resetLargeFileStreamBuffer,
  resetLargeFileStreamForTruncate,
  resumeLargeFileStreamState,
  setLargeFileStreamFollow,
  setLargeFileStreamMetadata,
  setLargeFileStreamPolling,
  setLargeFileStreamRunning,
  startLargeFileStreamState,
  stopLargeFileStreamState,
} from "./largeFileStreamModel";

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

function fileWindow({
  path = "/var/log/app.log",
  text = "hello\n",
  size = 1024,
  startOffset = 0,
  endOffset = 6,
  encoding = "utf8",
}: {
  path?: string;
  text?: string;
  size?: number;
  startOffset?: number;
  endOffset?: number;
  encoding?: FileWindowEncoding;
} = {}): FileWindowResult {
  return {
    path,
    text,
    metadata: metadata(size),
    startOffset,
    endOffset,
    encoding,
    hasPrevious: startOffset > 0,
    hasNext: endOffset < size,
  };
}

describe("largeFileStreamModel", () => {
  it("starts, pauses, resumes, follows, and polls stream state", () => {
    let state = createLargeFileStreamState();

    state = startLargeFileStreamState(state);
    expect(state.running).toBe(true);
    expect(state.follow).toBe(true);

    state = setLargeFileStreamFollow(state, false);
    expect(state.follow).toBe(false);

    state = setLargeFileStreamPolling(state, true);
    expect(state.polling).toBe(true);

    state = stopLargeFileStreamState(state, "pause");
    expect(state.running).toBe(false);
    expect(state.polling).toBe(false);
    expect(state.generation).toBe(1);
    expect(state.follow).toBe(false);

    state = resumeLargeFileStreamState(state);
    expect(state.running).toBe(true);
    expect(state.generation).toBe(1);

    state = setLargeFileStreamPolling(state, true);
    state = setLargeFileStreamRunning(state, false);
    expect(state.running).toBe(false);
    expect(state.polling).toBe(false);
    expect(state.generation).toBe(1);
  });

  it("resets stream state and advances generation", () => {
    let state = startLargeFileStreamState(createLargeFileStreamState());
    state = appendLargeFileStreamResult(state, fileWindow());
    state = addLargeFileStreamSkippedBytes(state, 12);
    state = setLargeFileStreamFollow(state, false);

    state = stopLargeFileStreamState(state, "reset");

    expect(state).toMatchObject({
      chunks: [],
      metadata: null,
      offset: 0,
      bufferBytes: 0,
      droppedBytes: 0,
      skippedBytes: 0,
      running: false,
      follow: true,
      polling: false,
      generation: 1,
      encoding: "utf8",
    });
  });

  it("appends stream results and merges lossy encoding", () => {
    let state = createLargeFileStreamState();

    state = appendLargeFileStreamResult(
      state,
      fileWindow({ text: "abc", startOffset: 0, endOffset: 3, encoding: "utf8" }),
    );
    expect(state.chunks).toEqual([{ text: "abc", bytes: 3 }]);
    expect(state.bufferBytes).toBe(3);
    expect(state.droppedBytes).toBe(0);
    expect(state.offset).toBe(3);
    expect(state.encoding).toBe("utf8");

    state = appendLargeFileStreamResult(
      state,
      fileWindow({
        text: "lossy",
        startOffset: 3,
        endOffset: 8,
        encoding: "utf8Lossy",
      }),
    );
    expect(state.offset).toBe(8);
    expect(state.encoding).toBe("utf8Lossy");
  });

  it("keeps the stream buffer bounded and tracks dropped bytes", () => {
    let state = createLargeFileStreamState();

    state = appendLargeFileStreamResult(
      state,
      fileWindow({
        text: "a".repeat(STREAM_BUFFER_LIMIT_BYTES + 16),
        startOffset: 0,
        endOffset: STREAM_BUFFER_LIMIT_BYTES + 16,
      }),
    );

    expect(state.bufferBytes).toBeLessThanOrEqual(STREAM_BUFFER_LIMIT_BYTES);
    expect(state.droppedBytes).toBeGreaterThan(0);
  });

  it("plans bounded polling reads and skipped backlog", () => {
    expect(
      createLargeFileStreamReadPlan({
        fileSize: 100,
        offset: 40,
        readLimitBytes: STREAM_READ_LIMIT_BYTES,
      }),
    ).toEqual({
      pendingBytes: 60,
      readStart: 40,
      skippedBytes: 0,
      shouldRead: true,
    });

    const overflow = createLargeFileStreamReadPlan({
      fileSize: STREAM_READ_LIMIT_BYTES * 2,
      offset: 0,
      readLimitBytes: STREAM_READ_LIMIT_BYTES,
    });

    expect(overflow).toEqual({
      pendingBytes: STREAM_READ_LIMIT_BYTES * 2,
      readStart: STREAM_READ_LIMIT_BYTES,
      skippedBytes: STREAM_READ_LIMIT_BYTES,
      shouldRead: true,
    });

    expect(createLargeFileStreamReadPlan({ fileSize: 50, offset: 50 })).toMatchObject({
      pendingBytes: 0,
      skippedBytes: 0,
      shouldRead: false,
    });
  });

  it("adds skipped bytes without accepting negative values", () => {
    let state = createLargeFileStreamState();

    state = addLargeFileStreamSkippedBytes(state, 12);
    state = addLargeFileStreamSkippedBytes(state, -8);

    expect(state.skippedBytes).toBe(12);
  });

  it("resets stream buffer without changing metadata or offset", () => {
    let state = appendLargeFileStreamResult(createLargeFileStreamState(), fileWindow());

    state = resetLargeFileStreamBuffer(state);

    expect(state.chunks).toEqual([]);
    expect(state.bufferBytes).toBe(0);
    expect(state.droppedBytes).toBe(0);
    expect(state.skippedBytes).toBe(0);
    expect(state.offset).toBe(6);
    expect(state.metadata).toEqual(metadata(1024));
  });

  it("resets stream after truncate while keeping running state", () => {
    let state = startLargeFileStreamState(createLargeFileStreamState());
    state = appendLargeFileStreamResult(state, fileWindow());

    state = resetLargeFileStreamForTruncate(state, metadata(3, 2000));

    expect(state.running).toBe(true);
    expect(state.metadata).toEqual(metadata(3, 2000));
    expect(state.offset).toBe(0);
    expect(state.encoding).toBe("utf8");
    expect(state.chunks).toEqual([]);
  });

  it("updates stream metadata independently of buffered text", () => {
    let state = appendLargeFileStreamResult(createLargeFileStreamState(), fileWindow());

    state = setLargeFileStreamMetadata(state, metadata(2048, 2000));

    expect(state.metadata).toEqual(metadata(2048, 2000));
    expect(state.offset).toBe(6);
    expect(state.chunks.length).toBe(1);
  });

  it("merges stream encodings conservatively", () => {
    expect(mergeLargeFileStreamEncoding("utf8", "utf8")).toBe("utf8");
    expect(mergeLargeFileStreamEncoding("utf8", "utf8Lossy")).toBe("utf8Lossy");
    expect(mergeLargeFileStreamEncoding("utf8Lossy", "utf8")).toBe("utf8Lossy");
  });
});
