import { describe, expect, it } from "vitest";
import {
  LARGE_FILE_WINDOW_BYTES,
  type FileWindowEncoding,
  type FileWindowResult,
  type RemoteMetadata,
} from "../api/api";
import {
  createLargeFilePageViewState,
  createLargeFileStreamViewState,
  createLargeFileViewerState,
  largeFileEncodingLabel,
} from "./largeFileViewModel";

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
  size = LARGE_FILE_WINDOW_BYTES * 2,
  startOffset = 0,
  endOffset = LARGE_FILE_WINDOW_BYTES,
  encoding = "utf8",
}: {
  size?: number;
  startOffset?: number;
  endOffset?: number;
  encoding?: FileWindowEncoding;
} = {}): FileWindowResult {
  return {
    path: "/var/log/app.log",
    text: "tail\n",
    metadata: metadata(size),
    startOffset,
    endOffset,
    encoding,
    hasPrevious: startOffset > 0,
    hasNext: endOffset < size,
  };
}

describe("largeFileViewModel", () => {
  it("creates page controls and labels from a window result", () => {
    const state = createLargeFilePageViewState(fileWindow(), false, 1, 2);

    expect(state).toMatchObject({
      hasResult: true,
      canHead: false,
      canPrevious: false,
      canNext: true,
      canTail: true,
      canRefresh: true,
      canStream: true,
      canEdit: true,
      windowSizeLabel: "128.0 KiB",
      visibleRangeLabel: "0 B - 128.0 KiB",
      totalSizeLabel: "256.0 KiB",
      encodingLabel: "UTF-8",
    });
  });

  it("disables page controls while busy or empty", () => {
    expect(createLargeFilePageViewState(null, false, 1, 1)).toMatchObject({
      hasResult: false,
      canRefresh: false,
      windowSizeLabel: "-",
      visibleRangeLabel: "-",
      totalSizeLabel: "-",
    });

    expect(createLargeFilePageViewState(fileWindow(), true, 2, 3)).toMatchObject({
      canHead: false,
      canPrevious: false,
      canNext: false,
      canTail: false,
      canRefresh: false,
      canStream: false,
      canEdit: false,
    });
  });

  it("creates stream labels from stream counters", () => {
    const state = createLargeFileStreamViewState({
      chunks: [{ text: "hello\n", bytes: 6 }],
      running: true,
      follow: true,
      polling: true,
      bufferBytes: 32768,
      offset: 65536,
      droppedBytes: 1024,
      skippedBytes: 2048,
      encoding: "utf8Lossy",
    });

    expect(state).toMatchObject({
      statusLabel: "Stream running",
      pollingTitle: "Polling",
      pollingAriaLabel: "Polling remote file",
      offsetLabel: "64.0 KiB",
      bufferLabel: "32.0 KiB",
      droppedLabel: "1.0 KiB",
      skippedLabel: "2.0 KiB",
      encodingLabel: "UTF-8 lossy",
    });
    expect(state.chunks).toEqual([{ text: "hello\n", bytes: 6 }]);
  });

  it("creates a complete viewer state", () => {
    const result = fileWindow({ size: LARGE_FILE_WINDOW_BYTES * 3 });
    const state = createLargeFileViewerState({
      result,
      busy: false,
      mode: "page",
      pageIndex: 2,
      metadata: result.metadata,
      streamChunks: [],
      streamRunning: false,
      streamFollow: false,
      streamPolling: false,
      streamBufferBytes: 0,
      streamOffset: 0,
      streamDroppedBytes: 0,
      streamSkippedBytes: 0,
      streamEncoding: "utf8",
      scrollTarget: "top",
      scrollRequest: 3,
    });

    expect(state.totalPages).toBe(3);
    expect(state.page.canPrevious).toBe(true);
    expect(state.page.canNext).toBe(true);
    expect(state.stream.statusLabel).toBe("Stream paused");
    expect(state.scrollTarget).toBe("top");
    expect(state.scrollRequest).toBe(3);
  });

  it("formats large file encodings", () => {
    expect(largeFileEncodingLabel("utf8")).toBe("UTF-8");
    expect(largeFileEncodingLabel("utf8Lossy")).toBe("UTF-8 lossy");
  });
});
