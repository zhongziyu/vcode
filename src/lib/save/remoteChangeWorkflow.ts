import type { RemoteMetadata } from "../api/api";
import type { FileSession } from "../active-file/fileSession";
import {
  checkRemoteMetadataChange,
  type RemoteChangeNotice,
} from "./remoteChange";

export type RemoteChangeWorkflowState = {
  generation: number;
  active: RemoteChangeCheckRequest | null;
};

export type RemoteChangeCheckRequest = {
  connectionId: string;
  path: string;
  metadata: RemoteMetadata;
  editorDocumentVersion: number;
  generation: number;
};

export type BeginRemoteChangeCheckResult =
  | { kind: "notConnected"; state: RemoteChangeWorkflowState }
  | { kind: "notEditor"; state: RemoteChangeWorkflowState }
  | { kind: "missingActiveFile"; state: RemoteChangeWorkflowState }
  | {
    kind: "ready";
    state: RemoteChangeWorkflowState;
    request: RemoteChangeCheckRequest;
  };

export type RemoteChangeCheckSuccessResult =
  | {
    kind: "unchanged";
    state: RemoteChangeWorkflowState;
    notice: Extract<RemoteChangeNotice, { kind: "unchanged" }>;
  }
  | {
    kind: "changed";
    state: RemoteChangeWorkflowState;
    notice: Extract<RemoteChangeNotice, { kind: "changed" }>;
  }
  | { kind: "notEditor"; state: RemoteChangeWorkflowState }
  | { kind: "missingActiveFile"; state: RemoteChangeWorkflowState }
  | { kind: "stale"; state: RemoteChangeWorkflowState; path: string };

export type RemoteChangeCheckFailureResult =
  | {
    kind: "failed";
    state: RemoteChangeWorkflowState;
    notice: Extract<RemoteChangeNotice, { kind: "unavailable" }>;
  }
  | { kind: "stale"; state: RemoteChangeWorkflowState; path: string };

export function createRemoteChangeWorkflowState(): RemoteChangeWorkflowState {
  return {
    generation: 0,
    active: null,
  };
}

export function beginRemoteChangeCheck({
  state,
  session,
  connectionId,
}: {
  state: RemoteChangeWorkflowState;
  session: FileSession;
  connectionId: string;
}): BeginRemoteChangeCheckResult {
  if (!connectionId) {
    return { kind: "notConnected", state };
  }

  if (session.mode !== "editor") {
    return { kind: "notEditor", state };
  }

  if (!session.path || !session.metadata) {
    return { kind: "missingActiveFile", state };
  }

  const generation = state.generation + 1;
  const request = {
    connectionId,
    path: session.path,
    metadata: session.metadata,
    editorDocumentVersion: session.editorDocumentVersion,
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

export function resolveRemoteChangeCheckSuccess(
  state: RemoteChangeWorkflowState,
  request: RemoteChangeCheckRequest,
  currentConnectionId: string,
  session: FileSession,
  metadata: RemoteMetadata,
): RemoteChangeCheckSuccessResult {
  if (!isRemoteChangeCheckCurrent(state, request, currentConnectionId, session)) {
    return {
      kind: "stale",
      state: clearMatchingRemoteChangeCheck(state, request),
      path: request.path,
    };
  }

  const nextState = clearActiveRemoteChangeCheck(state);
  const result = checkRemoteMetadataChange(session, metadata, request.path);

  switch (result.kind) {
    case "unchanged":
      return {
        kind: "unchanged",
        state: nextState,
        notice: {
          kind: "unchanged",
          path: result.path,
          metadata: result.metadata,
        },
      };
    case "changed":
      return {
        kind: "changed",
        state: nextState,
        notice: {
          kind: "changed",
          path: result.path,
          details: result.details,
        },
      };
    case "notEditor":
      return { kind: "notEditor", state: nextState };
    case "missingActiveFile":
      return { kind: "missingActiveFile", state: nextState };
    case "staleActiveFile":
      return {
        kind: "stale",
        state: nextState,
        path: result.expectedPath,
      };
  }
}

export function resolveRemoteChangeCheckFailure(
  state: RemoteChangeWorkflowState,
  request: RemoteChangeCheckRequest,
  currentConnectionId: string,
  session: FileSession,
  message: string,
): RemoteChangeCheckFailureResult {
  if (!isRemoteChangeCheckCurrent(state, request, currentConnectionId, session)) {
    return {
      kind: "stale",
      state: clearMatchingRemoteChangeCheck(state, request),
      path: request.path,
    };
  }

  return {
    kind: "failed",
    state: clearActiveRemoteChangeCheck(state),
    notice: {
      kind: "unavailable",
      path: request.path,
      message,
    },
  };
}

export function invalidateRemoteChangeChecks(
  state: RemoteChangeWorkflowState,
): RemoteChangeWorkflowState {
  return {
    generation: state.generation + 1,
    active: null,
  };
}

export function isRemoteChangeCheckCurrent(
  state: RemoteChangeWorkflowState,
  request: RemoteChangeCheckRequest,
  currentConnectionId: string,
  session: FileSession,
) {
  return (
    isMatchingRemoteChangeCheck(state, request)
    && currentConnectionId === request.connectionId
    && session.mode === "editor"
    && session.path === request.path
    && session.metadata === request.metadata
    && session.editorDocumentVersion === request.editorDocumentVersion
  );
}

function clearActiveRemoteChangeCheck(
  state: RemoteChangeWorkflowState,
): RemoteChangeWorkflowState {
  return {
    ...state,
    active: null,
  };
}

function clearMatchingRemoteChangeCheck(
  state: RemoteChangeWorkflowState,
  request: RemoteChangeCheckRequest,
): RemoteChangeWorkflowState {
  if (!isMatchingRemoteChangeCheck(state, request)) {
    return state;
  }

  return clearActiveRemoteChangeCheck(state);
}

function isMatchingRemoteChangeCheck(
  state: RemoteChangeWorkflowState,
  request: RemoteChangeCheckRequest,
) {
  return (
    state.active?.generation === request.generation
    && state.active.connectionId === request.connectionId
    && state.active.path === request.path
    && state.active.metadata === request.metadata
    && state.active.editorDocumentVersion === request.editorDocumentVersion
  );
}
