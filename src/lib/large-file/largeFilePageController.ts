import type {
  FileWindowRequest,
  FileWindowResult,
  RemoteIoPriority,
} from "../api/api";
import {
  beginLargeFileCacheOperation,
  type LargeFileCacheState,
} from "./largeFileCacheModel";
import type { LargeFilePageLoadPlan } from "./largeFileLoadPlan";
import {
  beginOpenFileRequest,
  resolveLargeFileWindowSuccess,
  resolveOpenFileFailure,
  type OpenFileRequest,
  type OpenFileWorkflowState,
} from "../open-file/openFileWorkflow";

export type LargeFilePageLoadBeginResult =
  | {
    kind: "ready";
    request: OpenFileRequest;
    openFileWorkflow: OpenFileWorkflowState;
    largeFileCache: LargeFileCacheState;
  }
  | {
    kind: "notConnected" | "missingPath";
    openFileWorkflow: OpenFileWorkflowState;
    largeFileCache: LargeFileCacheState;
  };

export type LargeFilePageWindowLoadResult =
  | {
    kind: "loaded";
    source: "cache" | "remote";
    result: FileWindowResult;
    pageIndex: number;
    openFileWorkflow: OpenFileWorkflowState;
  }
  | { kind: "stale"; openFileWorkflow: OpenFileWorkflowState }
  | { kind: "failed"; error: unknown; openFileWorkflow: OpenFileWorkflowState };

export type ReadFileWindowFn = (
  connectionId: string,
  request: FileWindowRequest,
  priority?: RemoteIoPriority,
) => Promise<FileWindowResult>;

export type LargeFileRangeReader = (
  connectionId: string,
  path: string,
  startOffset: number,
  endOffset: number,
) => Promise<FileWindowResult>;

export function beginLargeFilePageLoad({
  connectionId,
  path,
  openFileWorkflow,
  largeFileCache,
}: {
  connectionId: string;
  path: string;
  openFileWorkflow: OpenFileWorkflowState;
  largeFileCache: LargeFileCacheState;
}): LargeFilePageLoadBeginResult {
  const request = beginOpenFileRequest({
    state: openFileWorkflow,
    kind: "largeFilePage",
    connectionId,
    path,
  });

  if (request.kind === "notConnected" || request.kind === "missingPath") {
    return {
      kind: request.kind,
      openFileWorkflow: request.state,
      largeFileCache,
    };
  }

  return {
    kind: "ready",
    request: request.request,
    openFileWorkflow: request.state,
    largeFileCache: beginLargeFileCacheOperation(largeFileCache),
  };
}

export async function loadLargeFilePageWindow({
  request,
  plan,
  getCachedWindow,
  readRange,
  getOpenFileWorkflow,
  getCurrentConnectionId,
}: {
  request: OpenFileRequest;
  plan: LargeFilePageLoadPlan;
  getCachedWindow: (
    path: string,
    startOffset: number,
    endOffset: number,
  ) => FileWindowResult | null;
  readRange: LargeFileRangeReader;
  getOpenFileWorkflow: () => OpenFileWorkflowState;
  getCurrentConnectionId: () => string;
}): Promise<LargeFilePageWindowLoadResult> {
  const cached = getCachedWindow(
    request.path,
    plan.pageRange.startOffset,
    plan.pageRange.endOffset,
  );
  if (cached) {
    return resolveLargeFilePageWindow({
      request,
      result: cached,
      source: "cache",
      pageIndex: plan.pageIndex,
      getOpenFileWorkflow,
      getCurrentConnectionId,
    });
  }

  try {
    const result = await readRange(
      request.connectionId,
      request.path,
      plan.initialReadRange.startOffset,
      plan.initialReadRange.endOffset,
    );

    return resolveLargeFilePageWindow({
      request,
      result,
      source: "remote",
      pageIndex: plan.pageIndex,
      getOpenFileWorkflow,
      getCurrentConnectionId,
    });
  } catch (error) {
    const failure = resolveOpenFileFailure(
      getOpenFileWorkflow(),
      request,
      getCurrentConnectionId(),
    );

    return failure.kind === "stale"
      ? { kind: "stale", openFileWorkflow: failure.state }
      : { kind: "failed", error, openFileWorkflow: failure.state };
  }
}

export async function readLargeFileRangeForConnection({
  connectionId,
  path,
  startOffset,
  endOffset,
  readFileWindow,
  getCachedWindow,
  cacheWindow,
  priority = "interactive",
}: {
  connectionId: string;
  path: string;
  startOffset: number;
  endOffset: number;
  readFileWindow: ReadFileWindowFn;
  getCachedWindow?: (
    path: string,
    startOffset: number,
    endOffset: number,
  ) => FileWindowResult | null;
  cacheWindow?: (result: FileWindowResult) => void;
  priority?: RemoteIoPriority;
}) {
  const maxBytes = Math.max(0, endOffset - startOffset);
  if (!connectionId || maxBytes <= 0) {
    throw new Error("No large file range to read");
  }

  const cached = getCachedWindow?.(path, startOffset, endOffset);
  if (cached) {
    return cached;
  }

  const result = await readFileWindow(connectionId, {
    path: { raw: path },
    anchor: "offset",
    offset: startOffset,
    maxBytes,
  }, priority);

  const expectedEndOffset = Math.min(endOffset, result.metadata.size);
  if (result.startOffset !== startOffset || result.endOffset !== expectedEndOffset) {
    throw new Error("Remote file changed while reading the view window");
  }

  cacheWindow?.(result);
  return result;
}

function resolveLargeFilePageWindow({
  request,
  result,
  source,
  pageIndex,
  getOpenFileWorkflow,
  getCurrentConnectionId,
}: {
  request: OpenFileRequest;
  result: FileWindowResult;
  source: "cache" | "remote";
  pageIndex: number;
  getOpenFileWorkflow: () => OpenFileWorkflowState;
  getCurrentConnectionId: () => string;
}): LargeFilePageWindowLoadResult {
  const outcome = resolveLargeFileWindowSuccess(
    getOpenFileWorkflow(),
    request,
    getCurrentConnectionId(),
    result,
  );

  return outcome.kind === "stale"
    ? { kind: "stale", openFileWorkflow: outcome.state }
    : {
      kind: "loaded",
      source,
      result: outcome.result,
      pageIndex,
      openFileWorkflow: outcome.state,
    };
}
