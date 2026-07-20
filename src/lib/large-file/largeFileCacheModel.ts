import type { FileWindowResult, RemoteMetadata } from "../api/api";
import {
  largeFilePageCacheKey,
  largeFileRangeKey,
  largeFileSnapshotKey,
} from "./largeFileModel";

export type LargeFileCacheState = {
  autoFillKey: string;
  snapshot: string;
  generation: number;
  windows: Map<string, FileWindowResult>;
  prefetchKeys: Set<string>;
};

export type LargeFileCacheResetOptions = {
  clearAutoFill?: boolean;
};

export type LargeFileAutoFillStart =
  | { started: true; state: LargeFileCacheState; key: string }
  | { started: false; state: LargeFileCacheState; key: string };

export type LargeFilePrefetchStart =
  | { started: true; state: LargeFileCacheState; key: string }
  | { started: false; state: LargeFileCacheState; key: string };

export function createLargeFileCacheState(): LargeFileCacheState {
  return {
    autoFillKey: "",
    snapshot: "",
    generation: 0,
    windows: new Map(),
    prefetchKeys: new Set(),
  };
}

export function getCachedLargeFileWindow(
  state: LargeFileCacheState,
  path: string,
  startOffset: number,
  endOffset: number,
) {
  const cached = state.windows.get(
    largeFileRangeKey(state.snapshot, path, startOffset, endOffset),
  );
  if (!cached || largeFileSnapshotKey(cached.metadata) !== state.snapshot) {
    return null;
  }

  return cached;
}

export function cacheLargeFileWindowResult(
  state: LargeFileCacheState,
  result: FileWindowResult,
): LargeFileCacheState {
  const snapshot = largeFileSnapshotKey(result.metadata);
  const baseState = nextCacheStateForSnapshot(state, result.metadata);
  const windows = new Map(baseState.windows);

  windows.set(
    largeFileRangeKey(snapshot, result.path, result.startOffset, result.endOffset),
    result,
  );

  return {
    ...baseState,
    snapshot,
    windows,
  };
}

export function resetLargeFileCacheState(
  state: LargeFileCacheState,
  metadata: RemoteMetadata | null = null,
  options: LargeFileCacheResetOptions = {},
): LargeFileCacheState {
  return {
    ...state,
    autoFillKey: options.clearAutoFill ? "" : state.autoFillKey,
    snapshot: metadata ? largeFileSnapshotKey(metadata) : "",
    generation: state.generation + 1,
    windows: new Map(),
    prefetchKeys: new Set(),
  };
}

export function beginLargeFileCacheOperation(state: LargeFileCacheState): LargeFileCacheState {
  return {
    ...state,
    autoFillKey: "",
    generation: state.generation + 1,
  };
}

export function startLargeFileAutoFill(
  state: LargeFileCacheState,
  snapshot: string,
  path: string,
  pageIndex: number,
): LargeFileAutoFillStart {
  const key = largeFilePageCacheKey(snapshot, path, pageIndex);
  if (state.autoFillKey && state.autoFillKey !== key) {
    return { started: false, state, key };
  }

  return {
    started: true,
    key,
    state: {
      ...state,
      autoFillKey: key,
    },
  };
}

export function finishLargeFileAutoFill(
  state: LargeFileCacheState,
  key: string,
): LargeFileCacheState {
  if (state.autoFillKey !== key) {
    return state;
  }

  return {
    ...state,
    autoFillKey: "",
  };
}

export function startLargeFilePrefetch(
  state: LargeFileCacheState,
  snapshot: string,
  path: string,
  startOffset: number,
  endOffset: number,
): LargeFilePrefetchStart {
  const key = largeFileRangeKey(snapshot, path, startOffset, endOffset);
  if (
    state.snapshot !== snapshot ||
    endOffset <= startOffset ||
    state.windows.has(key) ||
    state.prefetchKeys.has(key)
  ) {
    return { started: false, state, key };
  }

  const prefetchKeys = new Set(state.prefetchKeys);
  prefetchKeys.add(key);

  return {
    started: true,
    key,
    state: {
      ...state,
      prefetchKeys,
    },
  };
}

export function completeLargeFilePrefetch(
  state: LargeFileCacheState,
  key: string,
  result: FileWindowResult,
  expected: {
    snapshot: string;
    startOffset: number;
    endOffset: number;
  },
): LargeFileCacheState {
  if (
    state.snapshot !== expected.snapshot ||
    largeFileSnapshotKey(result.metadata) !== expected.snapshot ||
    result.startOffset !== expected.startOffset ||
    result.endOffset !== expected.endOffset
  ) {
    return state;
  }

  const windows = new Map(state.windows);
  windows.set(key, result);

  return {
    ...state,
    windows,
  };
}

export function finishLargeFilePrefetch(
  state: LargeFileCacheState,
  key: string,
): LargeFileCacheState {
  if (!state.prefetchKeys.has(key)) {
    return state;
  }

  const prefetchKeys = new Set(state.prefetchKeys);
  prefetchKeys.delete(key);

  return {
    ...state,
    prefetchKeys,
  };
}

function nextCacheStateForSnapshot(
  state: LargeFileCacheState,
  metadata: RemoteMetadata,
): LargeFileCacheState {
  if (!state.snapshot) {
    return {
      ...state,
      snapshot: largeFileSnapshotKey(metadata),
    };
  }

  if (state.snapshot === largeFileSnapshotKey(metadata)) {
    return state;
  }

  return resetLargeFileCacheState(state, metadata);
}
