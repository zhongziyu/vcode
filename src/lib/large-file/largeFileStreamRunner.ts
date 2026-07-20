import type {
  FileWindowResult,
  RemoteMetadata,
} from "../api/api";
import {
  createLargeFileStreamInitialReadRange,
  createLargeFileStreamPollPlan,
  readLargeFileStreamRangeForConnection,
  type ReadFileWindowFn,
} from "./largeFileStreamController";

export type StatPathFn = (
  connectionId: string,
  path: string,
) => Promise<RemoteMetadata>;

export type LargeFileStreamFreshnessCheck = (
  generation: number,
  path: string,
) => boolean;

export type LargeFileStreamStartResult =
  | { kind: "empty"; metadata: RemoteMetadata }
  | { kind: "loaded"; metadata: RemoteMetadata; result: FileWindowResult }
  | { kind: "stale" }
  | { kind: "failed"; error: unknown };

export type LargeFileStreamPollResult =
  | { kind: "idle"; metadata: RemoteMetadata }
  | {
    kind: "read";
    metadata: RemoteMetadata;
    result: FileWindowResult;
    pendingBytes: number;
    skippedBytes: number;
  }
  | LargeFileStreamTruncateResult
  | { kind: "stale" }
  | { kind: "failed"; error: unknown };

export type LargeFileStreamTruncateResult =
  | { kind: "truncated"; metadata: RemoteMetadata; result: FileWindowResult | null }
  | { kind: "stale" }
  | { kind: "failed"; error: unknown };

export async function startLargeFileStreamRun({
  connectionId,
  path,
  generation,
  statPath,
  readFileWindow,
  isCurrent,
}: {
  connectionId: string;
  path: string;
  generation: number;
  statPath: StatPathFn;
  readFileWindow: ReadFileWindowFn;
  isCurrent: LargeFileStreamFreshnessCheck;
}): Promise<LargeFileStreamStartResult> {
  try {
    const metadata = await statPath(connectionId, path);
    if (!isCurrent(generation, path)) {
      return { kind: "stale" };
    }

    const range = createLargeFileStreamInitialReadRange(metadata);
    if (!range) {
      return { kind: "empty", metadata };
    }

    const result = await readLargeFileStreamRangeForConnection({
      connectionId,
      path,
      startOffset: range.startOffset,
      endOffset: range.endOffset,
      readFileWindow,
    });
    if (!isCurrent(generation, path)) {
      return { kind: "stale" };
    }

    return { kind: "loaded", metadata, result };
  } catch (error) {
    return failOrStale(error, generation, path, isCurrent);
  }
}

export async function pollLargeFileStreamRun({
  connectionId,
  path,
  generation,
  offset,
  statPath,
  readFileWindow,
  isCurrent,
}: {
  connectionId: string;
  path: string;
  generation: number;
  offset: number;
  statPath: StatPathFn;
  readFileWindow: ReadFileWindowFn;
  isCurrent: LargeFileStreamFreshnessCheck;
}): Promise<LargeFileStreamPollResult> {
  try {
    const metadata = await statPath(connectionId, path);
    if (!isCurrent(generation, path)) {
      return { kind: "stale" };
    }

    const pollPlan = createLargeFileStreamPollPlan({
      metadata,
      offset,
    });

    switch (pollPlan.kind) {
      case "truncated":
        return resetLargeFileStreamAfterTruncateRun({
          connectionId,
          path,
          metadata: pollPlan.metadata,
          generation,
          readFileWindow,
          isCurrent,
        });
      case "idle":
        return { kind: "idle", metadata: pollPlan.metadata };
      case "read": {
        const result = await readLargeFileStreamRangeForConnection({
          connectionId,
          path,
          startOffset: pollPlan.readPlan.readStart,
          endOffset: pollPlan.metadata.size,
          readFileWindow,
        });
        if (!isCurrent(generation, path)) {
          return { kind: "stale" };
        }

        return {
          kind: "read",
          metadata: pollPlan.metadata,
          result,
          pendingBytes: pollPlan.readPlan.pendingBytes,
          skippedBytes: pollPlan.readPlan.skippedBytes,
        };
      }
    }
  } catch (error) {
    return failOrStale(error, generation, path, isCurrent);
  }
}

export async function resetLargeFileStreamAfterTruncateRun({
  connectionId,
  path,
  metadata,
  generation,
  readFileWindow,
  isCurrent,
}: {
  connectionId: string;
  path: string;
  metadata: RemoteMetadata;
  generation: number;
  readFileWindow: ReadFileWindowFn;
  isCurrent: LargeFileStreamFreshnessCheck;
}): Promise<LargeFileStreamTruncateResult> {
  try {
    if (!isCurrent(generation, path)) {
      return { kind: "stale" };
    }

    const range = createLargeFileStreamInitialReadRange(metadata);
    if (!range) {
      return { kind: "truncated", metadata, result: null };
    }

    const result = await readLargeFileStreamRangeForConnection({
      connectionId,
      path,
      startOffset: range.startOffset,
      endOffset: range.endOffset,
      readFileWindow,
    });
    if (!isCurrent(generation, path)) {
      return { kind: "stale" };
    }

    return { kind: "truncated", metadata, result };
  } catch (error) {
    return failOrStale(error, generation, path, isCurrent);
  }
}

function failOrStale(
  error: unknown,
  generation: number,
  path: string,
  isCurrent: LargeFileStreamFreshnessCheck,
) {
  return isCurrent(generation, path)
    ? { kind: "failed" as const, error }
    : { kind: "stale" as const };
}
