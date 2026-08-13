import {
  LARGE_FILE_INITIAL_WINDOW_BYTES,
  STREAM_READ_LIMIT_BYTES,
  type FileWindowRequest,
  type FileWindowResult,
  type RemoteMetadata,
  type RemoteIoPriority,
} from "../api/api";
import {
  createLargeFileStreamReadPlan,
  type LargeFileStreamReadPlan,
} from "./largeFileStreamModel";
import type {
  ActiveMode,
  LargeFilePageRange,
  LargeViewMode,
} from "./largeFileTypes";

export type LargeFileStreamCurrentState = {
  connectionId: string;
  activePath: string;
  activeMode: ActiveMode;
  largeViewMode: LargeViewMode;
  streamRunning: boolean;
  streamGeneration: number;
};

export type LargeFileStreamPollPlan =
  | { kind: "truncated"; metadata: RemoteMetadata }
  | { kind: "idle"; metadata: RemoteMetadata }
  | {
    kind: "read";
    metadata: RemoteMetadata;
    readPlan: LargeFileStreamReadPlan;
  };

export type ReadFileWindowFn = (
  connectionId: string,
  request: FileWindowRequest,
  priority?: RemoteIoPriority,
) => Promise<FileWindowResult>;

export function isLargeFileStreamCurrent(
  state: LargeFileStreamCurrentState,
  generation: number,
  path: string,
) {
  return Boolean(
    state.connectionId &&
      state.activePath === path &&
      state.activeMode === "largeView" &&
      state.largeViewMode === "stream" &&
      state.streamRunning &&
      state.streamGeneration === generation,
  );
}

export function createLargeFileStreamInitialReadRange(
  metadata: RemoteMetadata,
): LargeFilePageRange | null {
  if (metadata.size <= 0) {
    return null;
  }

  return {
    startOffset: Math.max(0, metadata.size - LARGE_FILE_INITIAL_WINDOW_BYTES),
    endOffset: metadata.size,
  };
}

export function createLargeFileStreamPollPlan({
  metadata,
  offset,
  readLimitBytes = STREAM_READ_LIMIT_BYTES,
}: {
  metadata: RemoteMetadata;
  offset: number;
  readLimitBytes?: number;
}): LargeFileStreamPollPlan {
  if (metadata.size < offset) {
    return { kind: "truncated", metadata };
  }

  const readPlan = createLargeFileStreamReadPlan({
    fileSize: metadata.size,
    offset,
    readLimitBytes,
  });

  return readPlan.shouldRead
    ? { kind: "read", metadata, readPlan }
    : { kind: "idle", metadata };
}

export async function readLargeFileStreamRangeForConnection({
  connectionId,
  path,
  startOffset,
  endOffset,
  readFileWindow,
  priority = "background",
}: {
  connectionId: string;
  path: string;
  startOffset: number;
  endOffset: number;
  readFileWindow: ReadFileWindowFn;
  priority?: RemoteIoPriority;
}) {
  const maxBytes = Math.max(0, endOffset - startOffset);
  if (!connectionId || maxBytes <= 0) {
    throw new Error("No stream range to read");
  }

  const result = await readFileWindow(connectionId, {
    path: { raw: path },
    anchor: "offset",
    offset: startOffset,
    maxBytes,
  }, priority);

  if (result.startOffset !== startOffset || result.endOffset !== endOffset) {
    throw new Error("Remote file changed while reading stream output");
  }

  return result;
}
