import type { FileWindowResult, OpenFileResult } from "../api/api";

export type OpenFileRequestKind = "editorOpen" | "editorReload" | "largeFilePage";

export type OpenFileWorkflowState = {
  generation: number;
  active: OpenFileRequest | null;
  pending: OpenFileRequest[];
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
  | {
      kind: "loaded";
      state: OpenFileWorkflowState;
      result: OpenFileResult;
      activation: "foreground" | "background";
    }
  | { kind: "stale"; state: OpenFileWorkflowState };

export type ResolveLargeFileWindowSuccessResult =
  | { kind: "loaded"; state: OpenFileWorkflowState; result: FileWindowResult }
  | { kind: "stale"; state: OpenFileWorkflowState };

export type ResolveOpenFileFailureResult =
  | {
      kind: "failed";
      state: OpenFileWorkflowState;
      activation: "foreground" | "background";
    }
  | { kind: "stale"; state: OpenFileWorkflowState };

export function createOpenFileWorkflowState(): OpenFileWorkflowState {
  return {
    generation: 0,
    active: null,
    pending: [],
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
      pending: [...state.pending, request],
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
    !isOpenFileRequestPending(state, request)
    || currentConnectionId !== request.connectionId
    || result.path !== request.path
  ) {
    return { kind: "stale", state: settleOpenFileRequest(state, request) };
  }

  const foreground = isOpenFileRequestCurrent(state, request, currentConnectionId);
  if (!foreground && request.kind !== "editorOpen") {
    return { kind: "stale", state: settleOpenFileRequest(state, request) };
  }

  return {
    kind: "loaded",
    state: settleOpenFileRequest(state, request),
    result,
    activation: foreground ? "foreground" : "background",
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
    return { kind: "stale", state: settleOpenFileRequest(state, request) };
  }

  return {
    kind: "loaded",
    state: settleOpenFileRequest(state, request),
    result,
  };
}

export function resolveOpenFileFailure(
  state: OpenFileWorkflowState,
  request: OpenFileRequest,
  currentConnectionId: string,
): ResolveOpenFileFailureResult {
  if (
    !isOpenFileRequestPending(state, request)
    || currentConnectionId !== request.connectionId
  ) {
    return { kind: "stale", state: settleOpenFileRequest(state, request) };
  }

  const foreground = isOpenFileRequestCurrent(state, request, currentConnectionId);
  if (!foreground && request.kind !== "editorOpen") {
    return { kind: "stale", state: settleOpenFileRequest(state, request) };
  }

  return {
    kind: "failed",
    state: settleOpenFileRequest(state, request),
    activation: foreground ? "foreground" : "background",
  };
}

export function invalidateOpenFileRequests(
  state: OpenFileWorkflowState,
): OpenFileWorkflowState {
  return {
    generation: state.generation + 1,
    active: null,
    pending: [],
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

function settleOpenFileRequest(
  state: OpenFileWorkflowState,
  request: OpenFileRequest,
): OpenFileWorkflowState {
  return {
    ...state,
    active: isMatchingOpenFileRequest(state, request) ? null : state.active,
    pending: state.pending.filter((candidate) => !isSameOpenFileRequest(candidate, request)),
  };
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

function isOpenFileRequestPending(
  state: OpenFileWorkflowState,
  request: OpenFileRequest,
) {
  return state.pending.some((candidate) => isSameOpenFileRequest(candidate, request));
}

function isSameOpenFileRequest(
  candidate: OpenFileRequest,
  request: OpenFileRequest,
) {
  return (
    candidate.generation === request.generation
    && candidate.kind === request.kind
    && candidate.connectionId === request.connectionId
    && candidate.path === request.path
  );
}
