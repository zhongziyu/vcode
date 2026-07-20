import { describe, expect, it } from "vitest";
import type { FileWindowEncoding, FileWindowResult, RemoteMetadata } from "../api/api";
import {
  cacheLargeFileWindowResult,
  beginLargeFileCacheOperation,
  completeLargeFilePrefetch,
  createLargeFileCacheState,
  finishLargeFileAutoFill,
  finishLargeFilePrefetch,
  getCachedLargeFileWindow,
  resetLargeFileCacheState,
  startLargeFileAutoFill,
  startLargeFilePrefetch,
} from "./largeFileCacheModel";
import { largeFileRangeKey, largeFileSnapshotKey } from "./largeFileModel";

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
  size = 1024,
  startOffset = 0,
  endOffset = 128,
  encoding = "utf8",
  mtimeMs = 1000,
}: {
  path?: string;
  size?: number;
  startOffset?: number;
  endOffset?: number;
  encoding?: FileWindowEncoding;
  mtimeMs?: number | null;
} = {}): FileWindowResult {
  return {
    path,
    text: "log\n",
    metadata: metadata(size, mtimeMs),
    startOffset,
    endOffset,
    encoding,
    hasPrevious: startOffset > 0,
    hasNext: endOffset < size,
  };
}

describe("largeFileCacheModel", () => {
  it("caches and retrieves exact range windows for the active snapshot", () => {
    const result = windowResult();
    let state = createLargeFileCacheState();

    state = cacheLargeFileWindowResult(state, result);

    expect(state.snapshot).toBe(largeFileSnapshotKey(result.metadata));
    expect(state.generation).toBe(0);
    expect(getCachedLargeFileWindow(state, result.path, 0, 128)).toBe(result);
    expect(getCachedLargeFileWindow(state, result.path, 0, 129)).toBeNull();
  });

  it("resets stale snapshot cache when a new window has newer metadata", () => {
    const first = windowResult({ mtimeMs: 1000, startOffset: 0, endOffset: 128 });
    const second = windowResult({ mtimeMs: 2000, startOffset: 128, endOffset: 256 });
    let state = createLargeFileCacheState();

    state = cacheLargeFileWindowResult(state, first);
    state = startLargeFilePrefetch(
      state,
      largeFileSnapshotKey(first.metadata),
      first.path,
      256,
      384,
    ).state;
    state = cacheLargeFileWindowResult(state, second);

    expect(state.snapshot).toBe(largeFileSnapshotKey(second.metadata));
    expect(state.generation).toBe(1);
    expect(state.prefetchKeys.size).toBe(0);
    expect(getCachedLargeFileWindow(state, first.path, 0, 128)).toBeNull();
    expect(getCachedLargeFileWindow(state, second.path, 128, 256)).toBe(second);
  });

  it("resets cache contents and advances generation", () => {
    const result = windowResult();
    let state = cacheLargeFileWindowResult(createLargeFileCacheState(), result);

    state = resetLargeFileCacheState(state, metadata(2048, 2000));

    expect(state.snapshot).toBe("2048:2000");
    expect(state.generation).toBe(1);
    expect(state.windows.size).toBe(0);
    expect(state.prefetchKeys.size).toBe(0);
  });

  it("can clear autofill while resetting cache", () => {
    const started = startLargeFileAutoFill(
      createLargeFileCacheState(),
      "1024:1000",
      "/var/log/app.log",
      1,
    );

    expect(started.state.autoFillKey).toBe(started.key);
    expect(resetLargeFileCacheState(started.state).autoFillKey).toBe(started.key);
    expect(resetLargeFileCacheState(started.state, null, { clearAutoFill: true }).autoFillKey).toBe("");
  });

  it("begins foreground operations by clearing autofill and advancing generation", () => {
    const result = startLargeFileAutoFill(
      createLargeFileCacheState(),
      "1024:1000",
      "/var/log/app.log",
      2,
    );
    let state = result.state;

    expect(state.autoFillKey).toBe(result.key);

    state = beginLargeFileCacheOperation(state);

    expect(state.autoFillKey).toBe("");
    expect(state.generation).toBe(1);
  });

  it("blocks competing autofill keys and only clears the matching key", () => {
    let state = createLargeFileCacheState();
    const first = startLargeFileAutoFill(state, "1024:1000", "/var/log/app.log", 1);
    expect(first.started).toBe(true);
    state = first.state;

    const second = startLargeFileAutoFill(state, "1024:1000", "/var/log/app.log", 2);
    expect(second.started).toBe(false);
    expect(second.state.autoFillKey).toBe(first.key);

    state = finishLargeFileAutoFill(state, second.key);
    expect(state.autoFillKey).toBe(first.key);

    state = finishLargeFileAutoFill(state, first.key);
    expect(state.autoFillKey).toBe("");
  });

  it("tracks prefetch inflight keys and skips invalid, cached, or duplicate ranges", () => {
    const result = windowResult({ startOffset: 0, endOffset: 128 });
    const snapshot = largeFileSnapshotKey(result.metadata);
    let state = cacheLargeFileWindowResult(createLargeFileCacheState(), result);

    expect(startLargeFilePrefetch(state, snapshot, result.path, 128, 128).started).toBe(false);
    expect(startLargeFilePrefetch(state, snapshot, result.path, 0, 128).started).toBe(false);

    const started = startLargeFilePrefetch(state, snapshot, result.path, 128, 256);
    expect(started.started).toBe(true);
    state = started.state;

    expect(state.prefetchKeys.has(started.key)).toBe(true);
    expect(startLargeFilePrefetch(state, snapshot, result.path, 128, 256).started).toBe(false);

    state = finishLargeFilePrefetch(state, started.key);
    expect(state.prefetchKeys.has(started.key)).toBe(false);
  });

  it("stores only matching completed prefetch results", () => {
    const result = windowResult({ startOffset: 128, endOffset: 256 });
    const snapshot = largeFileSnapshotKey(result.metadata);
    const key = largeFileRangeKey(snapshot, result.path, 128, 256);
    let state = createLargeFileCacheState();

    state = completeLargeFilePrefetch(state, key, result, {
      snapshot,
      startOffset: 128,
      endOffset: 256,
    });
    expect(getCachedLargeFileWindow(state, result.path, 128, 256)).toBeNull();

    state = resetLargeFileCacheState(state, result.metadata);
    state = completeLargeFilePrefetch(state, key, result, {
      snapshot,
      startOffset: 128,
      endOffset: 255,
    });
    expect(getCachedLargeFileWindow(state, result.path, 128, 256)).toBeNull();

    state = completeLargeFilePrefetch(state, key, result, {
      snapshot,
      startOffset: 128,
      endOffset: 256,
    });
    expect(getCachedLargeFileWindow(state, result.path, 128, 256)).toBe(result);
  });
});
