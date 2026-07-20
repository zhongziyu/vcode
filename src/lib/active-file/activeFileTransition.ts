import type {
  FileWindowResult,
  OpenFileResult,
  RemoteEntry,
  RemoteMetadata,
} from "../api/api";
import {
  clearFileSession,
  openEditorFileSession,
  openLargeFileSession,
  renameFileSessionPath,
  type FileSession,
} from "./fileSession";
import {
  clampLargeFilePageIndex,
  largeFilePageIndexFromResult,
  largeFileSnapshotKey,
} from "../large-file/largeFileModel";
import type {
  LargeFileScrollTarget,
  LargeViewMode,
} from "../large-file/largeFileTypes";
import { createFileSessionFeedback } from "./fileSessionFeedback";
import type { RemoteChangeNotice } from "../save/remoteChange";
import type { SaveRetryState } from "../save/saveWorkflow";

export type ActiveFileTransitionState = {
  fileSession: FileSession;
  largeViewMode: LargeViewMode;
  largeFileWindow: FileWindowResult | null;
  largeFilePageIndex: number;
  largeFileScrollTarget: LargeFileScrollTarget;
  remoteChangeNotice: RemoteChangeNotice;
  lastSaveFailure: SaveRetryState | null;
};

export type ActiveFileTransitionEffect =
  | { kind: "invalidateOpenFileRequests" }
  | { kind: "invalidateRemoteChangeChecks" }
  | { kind: "resetLargeFileStream" }
  | {
    kind: "resetLargeFileCache";
    metadata: RemoteMetadata | null;
    clearAutoFill: boolean;
  };

export type ActiveFileTransitionResult = {
  state: ActiveFileTransitionState;
  effects: ActiveFileTransitionEffect[];
};

export function clearActiveFileTransition(
  state: ActiveFileTransitionState,
): ActiveFileTransitionResult {
  return {
    state: {
      ...resetLargeFileViewState(state),
      fileSession: clearFileSession(state.fileSession),
      ...clearActiveFileFeedback(),
    },
    effects: [
      { kind: "invalidateOpenFileRequests" },
      { kind: "invalidateRemoteChangeChecks" },
      { kind: "resetLargeFileStream" },
      {
        kind: "resetLargeFileCache",
        metadata: null,
        clearAutoFill: true,
      },
    ],
  };
}

export function openEditorFileTransition(
  state: ActiveFileTransitionState,
  result: OpenFileResult,
): ActiveFileTransitionResult {
  return {
    state: {
      ...resetLargeFileViewState(state),
      fileSession: openEditorFileSession(state.fileSession, result),
      ...clearActiveFileFeedback(),
    },
    effects: [
      { kind: "invalidateRemoteChangeChecks" },
      { kind: "resetLargeFileStream" },
      {
        kind: "resetLargeFileCache",
        metadata: null,
        clearAutoFill: true,
      },
    ],
  };
}

export function openLargeFilePageTransition({
  state,
  result,
  pageIndex = largeFilePageIndexFromResult(result),
  cacheSnapshot,
}: {
  state: ActiveFileTransitionState;
  result: FileWindowResult;
  pageIndex?: number;
  cacheSnapshot: string;
}): ActiveFileTransitionResult {
  const effects: ActiveFileTransitionEffect[] = [
    { kind: "invalidateRemoteChangeChecks" },
    { kind: "resetLargeFileStream" },
  ];

  if (
    state.fileSession.path !== result.path ||
    cacheSnapshot !== largeFileSnapshotKey(result.metadata)
  ) {
    effects.push({
      kind: "resetLargeFileCache",
      metadata: result.metadata,
      clearAutoFill: false,
    });
  }

  return {
    state: {
      ...state,
      fileSession: openLargeFileSession(state.fileSession, result),
      largeViewMode: "page",
      largeFileWindow: result,
      largeFilePageIndex: clampLargeFilePageIndex(pageIndex, result.metadata),
      ...clearActiveFileFeedback(),
    },
    effects,
  };
}

export function renameActivePathTransition(
  state: ActiveFileTransitionState,
  oldPath: string,
  renamed: RemoteEntry,
): ActiveFileTransitionResult {
  if (!state.fileSession.path) {
    return { state, effects: [] };
  }

  const previousPath = state.fileSession.path;
  let largeFileWindow = state.largeFileWindow;

  if (previousPath === oldPath && largeFileWindow) {
    largeFileWindow = {
      ...largeFileWindow,
      path: renamed.path,
      metadata: renamed.metadata,
    };
  } else if (isRemotePathInside(previousPath, oldPath) && largeFileWindow) {
    largeFileWindow = {
      ...largeFileWindow,
      path: `${renamed.path}${largeFileWindow.path.slice(oldPath.length)}`,
    };
  }

  return {
    state: {
      ...state,
      fileSession: renameFileSessionPath(
        state.fileSession,
        oldPath,
        renamed.path,
        renamed.metadata,
      ),
      largeFileWindow,
      ...clearActiveFileFeedback(),
    },
    effects: [{ kind: "invalidateRemoteChangeChecks" }],
  };
}

function resetLargeFileViewState(
  state: ActiveFileTransitionState,
): ActiveFileTransitionState {
  return {
    ...state,
    largeViewMode: "page",
    largeFileWindow: null,
    largeFilePageIndex: 1,
    largeFileScrollTarget: "none",
  };
}

function clearActiveFileFeedback() {
  return createFileSessionFeedback();
}

function isRemotePathInside(path: string, possibleParent: string) {
  const parent = possibleParent.endsWith("/") ? possibleParent : `${possibleParent}/`;
  return path.startsWith(parent);
}
