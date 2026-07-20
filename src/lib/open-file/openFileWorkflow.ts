import type { FileWindowResult, OpenFileResult } from "../api/api";

export type OpenFileRequestKind = "editorOpen" | "editorReload" | "largeFilePage";

export type OpenFileWorkflowState = {
  generation: number;
  active: OpenFileRequest | null;
};

export type OpenFileRequest = {
  kind: OpenFileRequestKind;
  connectionId: string;
  path: string;
  generation: number;
};

export type BeginOpenFileRequestResult =
  | { kind: "notConnected"; state: OpenFileWorkflowState }
  | { kind: "missingPath"; state: OpenFileWorkflowState }
  | { kind: "ready"; state: OpenFileWorkflowState; request: OpenFileRequest };

export type ResolveEditorOpenSuccessResult =
  | { kind: "loaded"; state: OpenFileWorkflowState; result: OpenFileResult }
  | { kind: "stale"; state: OpenFileWorkflowState };

export type ResolveLargeFileWindowSuccessResult =
  | { kind: "loaded"; state: OpenFileWorkflowState; result: FileWindowResult }
  | { kind: "stale"; state: OpenFileWorkflowState };

export type ResolveOpenFileFailureResult =
  | { kind: "failed"; state: OpenFileWorkflowState }
  | { kind: "stale"; state: OpenFileWorkflowState };

export function createOpenFileWorkflowState(): OpenFileWorkflowState {
  return {
    generation: 0,
    active: null,
  };
}

export function beginOpenFileRequest({
  state,
  kind,
  connectionId,
  path,
}: {
  state: OpenFileWorkflowState;
  kind: OpenFileRequestKind;
  connectionId: string;
  path: string;
}): BeginOpenFileRequestResult {
  if (!connectionId) {
    return { kind: "notConnected", state };
  }

  if (!path) {
    return { kind: "missingPath", state };
  }

  const generation = state.generation + 1;
  const request = {
    kind,
    connectionId,
    path,
    generation,
  };

  return {
    kind: "ready",
    state: {
      generation,
      active: request,
    },
    request,
  };
}

export function resolveEditorOpenSuccess(
  state: OpenFileWorkflowState,
  request: OpenFileRequest,
  currentConnectionId: string,
  result: OpenFileResult,
): ResolveEditorOpenSuccessResult {
  if (
    request.kind !== "editorOpen"
    && request.kind !== "editorReload"
  ) {
    return { kind: "stale", state };
  }

  if (
    !isOpenFileRequestCurrent(state, request, currentConnectionId)
    || result.path !== request.path
  ) {
    return { kind: "stale", state: clearMatchingOpenFileRequest(state, request) };
  }

  return {
    kind: "loaded",
    state: clearActiveOpenFileRequest(state),
    result,
  };
}

export function resolveLargeFileWindowSuccess(
  state: OpenFileWorkflowState,
  request: OpenFileRequest,
  currentConnectionId: string,
  result: FileWindowResult,
): ResolveLargeFileWindowSuccessResult {
  if (request.kind !== "largeFilePage") {
    return { kind: "stale", state };
  }

  if (
    !isOpenFileRequestCurrent(state, request, currentConnectionId)
    || result.path !== request.path
  ) {
    return { kind: "stale", state: clearMatchingOpenFileRequest(state, request) };
  }

  return {
    kind: "loaded",
    state: clearActiveOpenFileRequest(state),
    result,
  };
}

export function resolveOpenFileFailure(
  state: OpenFileWorkflowState,
  request: OpenFileRequest,
  currentConnectionId: string,
): ResolveOpenFileFailureResult {
  if (!isOpenFileRequestCurrent(state, request, currentConnectionId)) {
    return { kind: "stale", state: clearMatchingOpenFileRequest(state, request) };
  }

  return {
    kind: "failed",
    state: clearActiveOpenFileRequest(state),
  };
}

export function invalidateOpenFileRequests(
  state: OpenFileWorkflowState,
): OpenFileWorkflowState {
  return {
    generation: state.generation + 1,
    active: null,
  };
}

export function isOpenFileRequestCurrent(
  state: OpenFileWorkflowState,
  request: OpenFileRequest,
  currentConnectionId: string,
) {
  return (
    isMatchingOpenFileRequest(state, request)
    && currentConnectionId === request.connectionId
  );
}

function clearActiveOpenFileRequest(
  state: OpenFileWorkflowState,
): OpenFileWorkflowState {
  return {
    ...state,
    active: null,
  };
}

function clearMatchingOpenFileRequest(
  state: OpenFileWorkflowState,
  request: OpenFileRequest,
): OpenFileWorkflowState {
  if (!isMatchingOpenFileRequest(state, request)) {
    return state;
  }

  return clearActiveOpenFileRequest(state);
}

function isMatchingOpenFileRequest(
  state: OpenFileWorkflowState,
  request: OpenFileRequest,
) {
  return (
    state.active?.generation === request.generation
    && state.active.kind === request.kind
    && state.active.connectionId === request.connectionId
    && state.active.path === request.path
  );
}
