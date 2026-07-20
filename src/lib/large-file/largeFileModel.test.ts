import { describe, expect, it } from "vitest";
import {
  LARGE_FILE_INCREMENT_BYTES,
  LARGE_FILE_INITIAL_WINDOW_BYTES,
  LARGE_FILE_WINDOW_BYTES,
  type FileWindowEncoding,
  type FileWindowResult,
  type RemoteMetadata,
} from "../api/api";
import {
  adjacentLargeFilePageRanges,
  appendStreamChunk,
  clampLargeFilePageIndex,
  largeFilePageBounds,
  largeFilePageCacheKey,
  largeFilePageIndexFromResult,
  largeFileRangeKey,
  largeFileSnapshotKey,
  largeFileTotalPages,
  largeFileWindowByteLength,
  mergeLargeFileWindows,
  nextLargeFileFillBytes,
  sameLargeFileRange,
  trimStreamBuffer,
} from "./largeFileModel";

const textEncoder = new TextEncoder();

function metadata(size: number, mtimeMs: number | null = 1234): RemoteMetadata {
  return {
    kind: "file",
    size,
    mtimeMs,
    permissions: null,
    uid: null,
    gid: null,
  };
}

function fileWindow({
  path = "/var/log/app.log",
  text = "",
  size,
  startOffset,
  endOffset,
  encoding = "utf8",
  mtimeMs = 1234,
}: {
  path?: string;
  text?: string;
  size: number;
  startOffset: number;
  endOffset: number;
  encoding?: FileWindowEncoding;
  mtimeMs?: number | null;
}): FileWindowResult {
  return {
    path,
    text,
    metadata: metadata(size, mtimeMs),
    startOffset,
    endOffset,
    encoding,
    hasPrevious: startOffset > 0,
    hasNext: endOffset < size,
  };
}

function pageNumbers(ranges: Array<{ startOffset: number }>) {
  return ranges.map((range) => range.startOffset / LARGE_FILE_WINDOW_BYTES + 1);
}

function byteLength(text: string) {
  return textEncoder.encode(text).byteLength;
}

describe("largeFileModel", () => {
  it("calculates total pages for empty and boundary-sized files", () => {
    expect(largeFileTotalPages(null)).toBe(1);
    expect(largeFileTotalPages(metadata(0))).toBe(1);
    expect(largeFileTotalPages(metadata(LARGE_FILE_WINDOW_BYTES))).toBe(1);
    expect(largeFileTotalPages(metadata(LARGE_FILE_WINDOW_BYTES + 1))).toBe(2);
  });

  it("clamps requested page indexes to valid pages", () => {
    const twoPageFile = metadata(LARGE_FILE_WINDOW_BYTES * 2);

    expect(clampLargeFilePageIndex(Number.NaN, twoPageFile)).toBe(1);
    expect(clampLargeFilePageIndex(0, twoPageFile)).toBe(1);
    expect(clampLargeFilePageIndex(1.9, twoPageFile)).toBe(1);
    expect(clampLargeFilePageIndex(99, twoPageFile)).toBe(2);
  });

  it("calculates byte ranges for pages", () => {
    const fileSize = LARGE_FILE_WINDOW_BYTES + 72 * 1024;

    expect(largeFilePageBounds(1, 0)).toEqual({ startOffset: 0, endOffset: 0 });
    expect(largeFilePageBounds(1, fileSize)).toEqual({
      startOffset: 0,
      endOffset: LARGE_FILE_WINDOW_BYTES,
    });
    expect(largeFilePageBounds(2, fileSize)).toEqual({
      startOffset: LARGE_FILE_WINDOW_BYTES,
      endOffset: fileSize,
    });
  });

  it("derives page index and window byte length from window results", () => {
    expect(
      largeFilePageIndexFromResult(
        fileWindow({ size: 0, startOffset: 0, endOffset: 0 }),
      ),
    ).toBe(1);
    expect(
      largeFilePageIndexFromResult(
        fileWindow({
          size: LARGE_FILE_WINDOW_BYTES * 3,
          startOffset: LARGE_FILE_WINDOW_BYTES,
          endOffset: LARGE_FILE_WINDOW_BYTES + 1,
        }),
      ),
    ).toBe(2);
    expect(largeFileWindowByteLength(null)).toBe(0);
    expect(
      largeFileWindowByteLength(
        fileWindow({ size: LARGE_FILE_WINDOW_BYTES, startOffset: 16, endOffset: 48 }),
      ),
    ).toBe(32);
  });

  it("limits incremental page fill reads to the page and chunk bounds", () => {
    const fileSize = LARGE_FILE_WINDOW_BYTES * 2;

    expect(
      nextLargeFileFillBytes(
        fileWindow({
          size: fileSize,
          startOffset: 0,
          endOffset: LARGE_FILE_INITIAL_WINDOW_BYTES,
        }),
        "after",
        1,
      ),
    ).toBe(LARGE_FILE_INCREMENT_BYTES);

    expect(
      nextLargeFileFillBytes(
        fileWindow({
          size: fileSize,
          startOffset: LARGE_FILE_WINDOW_BYTES - LARGE_FILE_INITIAL_WINDOW_BYTES,
          endOffset: LARGE_FILE_WINDOW_BYTES,
        }),
        "before",
        1,
      ),
    ).toBe(LARGE_FILE_INCREMENT_BYTES);

    expect(
      nextLargeFileFillBytes(
        fileWindow({
          size: fileSize,
          startOffset: 0,
          endOffset: LARGE_FILE_WINDOW_BYTES,
        }),
        "after",
        1,
      ),
    ).toBe(0);

    expect(
      nextLargeFileFillBytes(
        fileWindow({
          size: fileSize,
          startOffset: LARGE_FILE_WINDOW_BYTES,
          endOffset: LARGE_FILE_WINDOW_BYTES + LARGE_FILE_INITIAL_WINDOW_BYTES,
        }),
        "before",
        2,
      ),
    ).toBe(0);
  });

  it("creates stable snapshot and cache keys", () => {
    expect(largeFileSnapshotKey(metadata(42, null))).toBe("42:");
    expect(largeFileSnapshotKey(metadata(42, 99))).toBe("42:99");
    expect(largeFileRangeKey("42:99", "/tmp/a.log", 10, 20)).toBe(
      ["42:99", "/tmp/a.log", "10", "20"].join("\0"),
    );
    expect(largeFilePageCacheKey("42:99", "/tmp/a.log", 3)).toBe(
      ["42:99", "/tmp/a.log", "page", "3"].join("\0"),
    );
  });

  it("compares and merges adjacent windows safely", () => {
    const current = fileWindow({
      text: "middle",
      size: LARGE_FILE_WINDOW_BYTES,
      startOffset: 32,
      endOffset: 64,
    });
    const before = fileWindow({
      text: "before-",
      size: LARGE_FILE_WINDOW_BYTES,
      startOffset: 0,
      endOffset: 32,
    });
    const after = fileWindow({
      text: "-after",
      size: LARGE_FILE_WINDOW_BYTES,
      startOffset: 64,
      endOffset: 96,
      encoding: "utf8Lossy",
    });

    expect(sameLargeFileRange(current, { ...current })).toBe(true);
    expect(sameLargeFileRange(current, { ...current, endOffset: 65 })).toBe(false);

    expect(mergeLargeFileWindows(before, current, "before")).toMatchObject({
      text: "before-middle",
      startOffset: 0,
      endOffset: 64,
      encoding: "utf8",
    });
    expect(mergeLargeFileWindows(after, current, "after")).toMatchObject({
      text: "middle-after",
      startOffset: 32,
      endOffset: 96,
      encoding: "utf8Lossy",
    });
    expect(
      mergeLargeFileWindows(
        fileWindow({ size: LARGE_FILE_WINDOW_BYTES, startOffset: 0, endOffset: 31 }),
        current,
        "before",
      ),
    ).toBeNull();
    expect(
      mergeLargeFileWindows(
        fileWindow({ size: LARGE_FILE_WINDOW_BYTES, startOffset: 64, endOffset: 96, mtimeMs: 999 }),
        current,
        "after",
      ),
    ).toBeNull();
  });

  it("selects adjacent page ranges without crossing file bounds", () => {
    expect(pageNumbers(adjacentLargeFilePageRanges(1, LARGE_FILE_WINDOW_BYTES * 7))).toEqual([2, 3, 4]);
    expect(pageNumbers(adjacentLargeFilePageRanges(4, LARGE_FILE_WINDOW_BYTES * 7))).toEqual([
      3,
      5,
      2,
      6,
      1,
      7,
    ]);
    expect(pageNumbers(adjacentLargeFilePageRanges(7, LARGE_FILE_WINDOW_BYTES * 7))).toEqual([6, 5, 4]);
  });

  it("appends stream chunks and ignores empty no-op appends", () => {
    const empty = {
      chunks: [],
      bufferBytes: 0,
      droppedBytes: 0,
    };

    expect(appendStreamChunk(empty, "", 0, 1024)).toBe(empty);

    const appended = appendStreamChunk(empty, "line1\n", byteLength("line1\n"), 1024);
    expect(appended).toEqual({
      chunks: [{ text: "line1\n", bytes: byteLength("line1\n") }],
      bufferBytes: byteLength("line1\n"),
      droppedBytes: 0,
    });
  });

  it("trims stream chunk buffers from the front and records dropped bytes", () => {
    const underLimit = {
      chunks: [{ text: "line1\nline2", bytes: byteLength("line1\nline2") }],
      bufferBytes: byteLength("line1\nline2"),
      droppedBytes: 7,
    };
    expect(trimStreamBuffer(underLimit, underLimit.bufferBytes)).toBe(underLimit);

    const text = "line1\nline2\nline3";
    const limitBytes = byteLength(text) - 5;
    const trimmed = trimStreamBuffer(
      {
        chunks: [{ text, bytes: byteLength(text) }],
        bufferBytes: byteLength(text),
        droppedBytes: 2,
      },
      limitBytes,
    );

    expect(trimmed.chunks).toEqual([{ text: "line2\nline3", bytes: byteLength("line2\nline3") }]);
    expect(trimmed.bufferBytes).toBeLessThanOrEqual(limitBytes);
    expect(trimmed.droppedBytes).toBe(2 + byteLength("line1\n"));
  });

  it("prefers dropping whole stream chunks when trimming", () => {
    const oldText = "old\n";
    const currentText = "current\n";
    const trimmed = trimStreamBuffer(
      {
        chunks: [
          { text: oldText, bytes: byteLength(oldText) },
          { text: currentText, bytes: byteLength(currentText) },
        ],
        bufferBytes: byteLength(oldText) + byteLength(currentText),
        droppedBytes: 10,
      },
      byteLength(currentText),
    );

    expect(trimmed.chunks).toEqual([{ text: currentText, bytes: byteLength(currentText) }]);
    expect(trimmed.bufferBytes).toBe(byteLength(currentText));
    expect(trimmed.droppedBytes).toBe(10 + byteLength(oldText));
  });
});
