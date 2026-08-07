import type {
  FileWindowResult,
  OpenFileResult,
  RemoteEntry,
  SaveResult,
} from "../api/api";
import type { ActiveMode } from "../large-file/largeFileTypes";
import {
  isSameOrNestedRemotePath as sharedIsSameOrNestedRemotePath,
} from "../shared/remotePath";
import {
  applySaveSuccess,
  createFileSession,
  openEditorFileSession,
  openLargeFileSession,
  openPreviewFileSession,
  renameFileSessionPath,
  type FileSession,
  type SaveSnapshot,
} from "./fileSession";

export type FileSessionId = string;
export type FileSessionOpenMode = Exclude<ActiveMode, "empty">;

export type FileSessionRegistryState = {
  activeSessionId: FileSessionId;
  sessionOrder: FileSessionId[];
  sessionsById: Record<FileSessionId, FileSession>;
  nextSessionOrdinal: number;
};

export type OpenFileSessionRegistryResult =
  | {
    kind: "created";
    state: FileSessionRegistryState;
    sessionId: FileSessionId;
    session: FileSession;
  }
  | {
    kind: "activated";
    state: FileSessionRegistryState;
    sessionId: FileSessionId;
    session: FileSession;
  }
  | {
    kind: "existing";
    state: FileSessionRegistryState;
    sessionId: FileSessionId;
    session: FileSession;
  };

export type OpenFileSessionRegistryOptions = {
  activate?: boolean;
};

export type ActivateFileSessionResult =
  | {
    kind: "activated";
    state: FileSessionRegistryState;
    sessionId: FileSessionId;
    session: FileSession;
  }
  | { kind: "missing"; state: FileSessionRegistryState; sessionId: FileSessionId };

export type CloseFileSessionOptions = {
  force?: boolean;
};

export type CloseFileSessionResult =
  | {
    kind: "closed";
    state: FileSessionRegistryState;
    closedSessionId: FileSessionId;
    activeSession: FileSession;
  }
  | {
    kind: "dirty";
    state: FileSessionRegistryState;
    sessionId: FileSessionId;
    session: FileSession;
  }
  | { kind: "missing"; state: FileSessionRegistryState; sessionId: FileSessionId };

export type UpdateFileSessionRegistryResult =
  | {
    kind: "updated";
    state: FileSessionRegistryState;
    sessionId: FileSessionId;
    session: FileSession;
  }
  | { kind: "missing"; state: FileSessionRegistryState; sessionId: FileSessionId };

export type RenameFileSessionsRegistryResult =
  | {
    kind: "renamed";
    state: FileSessionRegistryState;
    updatedSessionIds: FileSessionId[];
  }
  | { kind: "unchanged"; state: FileSessionRegistryState };

export type RemoveFileSessionsOptions = {
  force?: boolean;
};

export type RemoveFileSessionsRegistryResult =
  | {
    kind: "removed";
    state: FileSessionRegistryState;
    removedSessionIds: FileSessionId[];
  }
  | {
    kind: "dirty";
    state: FileSessionRegistryState;
    affectedSessionIds: FileSessionId[];
    dirtySessionIds: FileSessionId[];
  }
  | { kind: "unchanged"; state: FileSessionRegistryState };

export type ApplyFileSessionSaveSuccessRegistryResult =
  | {
    kind: "saved" | "overwritten" | "localEditsRemain";
    state: FileSessionRegistryState;
    sessionId: FileSessionId;
    session: FileSession;
  }
  | { kind: "staleSession"; state: FileSessionRegistryState; sessionId: FileSessionId };

export type SetSingleActiveFileSessionRegistryResult =
  | {
    kind: "active";
    state: FileSessionRegistryState;
    sessionId: FileSessionId;
    session: FileSession;
  }
  | {
    kind: "empty";
    state: FileSessionRegistryState;
    session: FileSession;
  };

export function createFileSessionRegistry(): FileSessionRegistryState {
  return {
    activeSessionId: "",
    sessionOrder: [],
    sessionsById: {},
    nextSessionOrdinal: 1,
  };
}

export function activeFileSession(state: FileSessionRegistryState): FileSession {
  return state.sessionsById[state.activeSessionId] ?? createFileSession();
}

export function clearFileSessionRegistry(
  state: FileSessionRegistryState,
): FileSessionRegistryState {
  return {
    ...createFileSessionRegistry(),
    nextSessionOrdinal: state.nextSessionOrdinal,
  };
}

export function getFileSession(
  state: FileSessionRegistryState,
  sessionId: FileSessionId,
): FileSession | null {
  return state.sessionsById[sessionId] ?? null;
}

export function findFileSessionId(
  state: FileSessionRegistryState,
  path: string,
  mode?: FileSessionOpenMode,
): FileSessionId {
  return state.sessionOrder.find((sessionId) => {
    const session = state.sessionsById[sessionId];
    return Boolean(
      session
      && session.path === path
      && (!mode || session.mode === mode),
    );
  }) ?? "";
}

export function openEditorFileInRegistry(
  state: FileSessionRegistryState,
  result: OpenFileResult,
  options: OpenFileSessionRegistryOptions = {},
): OpenFileSessionRegistryResult {
  const activate = options.activate ?? true;
  const existingSessionId = findFileSessionId(state, result.path, "editor");
  if (existingSessionId) {
    if (activate) {
      return activateExistingSession(state, existingSessionId);
    }

    return {
      kind: "existing",
      state,
      sessionId: existingSessionId,
      session: state.sessionsById[existingSessionId],
    };
  }

  return addFileSessionToRegistry(
    state,
    openEditorFileSession(createFileSession(), result),
    activate,
  );
}

export function openLargeFileInRegistry(
  state: FileSessionRegistryState,
  result: FileWindowResult,
): OpenFileSessionRegistryResult {
  const existingSessionId = findFileSessionId(state, result.path, "largeView");
  if (existingSessionId) {
    return activateExistingSession(state, existingSessionId);
  }

  return addFileSessionToRegistry(
    state,
    openLargeFileSession(createFileSession(), result),
  );
}

export function openPreviewFileInRegistry(
  state: FileSessionRegistryState,
  entry: RemoteEntry,
): OpenFileSessionRegistryResult {
  const existingSessionId = findFileSessionId(state, entry.path, "preview");
  if (existingSessionId) {
    return activateExistingSession(state, existingSessionId);
  }

  return addFileSessionToRegistry(
    state,
    openPreviewFileSession(createFileSession(), entry),
  );
}

export function setSingleActiveFileSessionInRegistry(
  state: FileSessionRegistryState,
  session: FileSession,
): SetSingleActiveFileSessionRegistryResult {
  if (!session.path || session.mode === "empty") {
    return {
      kind: "empty",
      state: clearFileSessionRegistry(state),
      session,
    };
  }

  const existingActiveSession = state.sessionsById[state.activeSessionId];
  const nextId = existingActiveSession
    ? { sessionId: state.activeSessionId, nextSessionOrdinal: state.nextSessionOrdinal }
    : nextFileSessionId(state);

  return {
    kind: "active",
    state: {
      ...state,
      activeSessionId: nextId.sessionId,
      sessionOrder: [nextId.sessionId],
      sessionsById: {
        [nextId.sessionId]: session,
      },
      nextSessionOrdinal: nextId.nextSessionOrdinal,
    },
    sessionId: nextId.sessionId,
    session,
  };
}

export function activateFileSession(
  state: FileSessionRegistryState,
  sessionId: FileSessionId,
): ActivateFileSessionResult {
  const session = state.sessionsById[sessionId];
  if (!session) {
    return { kind: "missing", state, sessionId };
  }

  return {
    kind: "activated",
    state: {
      ...state,
      activeSessionId: sessionId,
    },
    sessionId,
    session,
  };
}

export function closeFileSession(
  state: FileSessionRegistryState,
  sessionId = state.activeSessionId,
  options: CloseFileSessionOptions = {},
): CloseFileSessionResult {
  const session = state.sessionsById[sessionId];
  if (!session) {
    return { kind: "missing", state, sessionId };
  }

  if (session.dirty && !options.force) {
    return {
      kind: "dirty",
      state,
      sessionId,
      session,
    };
  }

  const nextState = removeSessionIdsFromRegistry(state, [sessionId]);
  return {
    kind: "closed",
    state: nextState,
    closedSessionId: sessionId,
    activeSession: activeFileSession(nextState),
  };
}

export function updateFileSessionInRegistry(
  state: FileSessionRegistryState,
  sessionId: FileSessionId,
  update: (session: FileSession) => FileSession,
): UpdateFileSessionRegistryResult {
  const session = state.sessionsById[sessionId];
  if (!session) {
    return { kind: "missing", state, sessionId };
  }

  const nextSession = update(session);
  return {
    kind: "updated",
    state: {
      ...state,
      sessionsById: {
        ...state.sessionsById,
        [sessionId]: nextSession,
      },
    },
    sessionId,
    session: nextSession,
  };
}

export function renameFileSessionsInRegistry(
  state: FileSessionRegistryState,
  oldPath: string,
  renamed: RemoteEntry,
): RenameFileSessionsRegistryResult {
  if (!oldPath || !renamed.path) {
    return { kind: "unchanged", state };
  }

  const updatedSessionIds: FileSessionId[] = [];
  let sessionsById = state.sessionsById;

  for (const sessionId of state.sessionOrder) {
    const session = state.sessionsById[sessionId];
    if (!session) {
      continue;
    }

    const nextSession = renameFileSessionPath(
      session,
      oldPath,
      renamed.path,
      renamed.metadata,
    );
    if (nextSession === session) {
      continue;
    }

    if (sessionsById === state.sessionsById) {
      sessionsById = { ...state.sessionsById };
    }
    sessionsById[sessionId] = nextSession;
    updatedSessionIds.push(sessionId);
  }

  if (updatedSessionIds.length === 0) {
    return { kind: "unchanged", state };
  }

  return {
    kind: "renamed",
    state: {
      ...state,
      sessionsById,
    },
    updatedSessionIds,
  };
}

export function removeFileSessionsUnderPath(
  state: FileSessionRegistryState,
  path: string,
  options: RemoveFileSessionsOptions = {},
): RemoveFileSessionsRegistryResult {
  if (!path) {
    return { kind: "unchanged", state };
  }

  const affectedSessionIds = state.sessionOrder.filter((sessionId) => {
    const session = state.sessionsById[sessionId];
    return Boolean(session && isSameOrNestedRemotePath(session.path, path));
  });

  if (affectedSessionIds.length === 0) {
    return { kind: "unchanged", state };
  }

  const dirtySessionIds = affectedSessionIds.filter(
    (sessionId) => state.sessionsById[sessionId]?.dirty,
  );
  if (dirtySessionIds.length > 0 && !options.force) {
    return {
      kind: "dirty",
      state,
      affectedSessionIds,
      dirtySessionIds,
    };
  }

  return {
    kind: "removed",
    state: removeSessionIdsFromRegistry(state, affectedSessionIds),
    removedSessionIds: affectedSessionIds,
  };
}

export function applyFileSessionSaveSuccessInRegistry(
  state: FileSessionRegistryState,
  sessionId: FileSessionId,
  snapshot: SaveSnapshot,
  result: SaveResult,
): ApplyFileSessionSaveSuccessRegistryResult {
  const session = state.sessionsById[sessionId];
  if (!session) {
    return { kind: "staleSession", state, sessionId };
  }

  const outcome = applySaveSuccess(session, snapshot, result.metadata);
  if (outcome.kind === "staleActiveFile") {
    return { kind: "staleSession", state, sessionId };
  }

  const nextState = {
    ...state,
    sessionsById: {
      ...state.sessionsById,
      [sessionId]: outcome.session,
    },
  };

  return {
    kind: outcome.kind === "saved" && snapshot.conflictPolicy === "overwrite"
      ? "overwritten"
      : outcome.kind,
    state: nextState,
    sessionId,
    session: outcome.session,
  };
}

function addFileSessionToRegistry(
  state: FileSessionRegistryState,
  session: FileSession,
  activate = true,
): Extract<OpenFileSessionRegistryResult, { kind: "created" }> {
  const { sessionId, nextSessionOrdinal } = nextFileSessionId(state);
  const hasActiveSession = Boolean(
    state.activeSessionId && state.sessionsById[state.activeSessionId],
  );

  return {
    kind: "created",
    state: {
      ...state,
      activeSessionId: activate || !hasActiveSession ? sessionId : state.activeSessionId,
      sessionOrder: [...state.sessionOrder, sessionId],
      sessionsById: {
        ...state.sessionsById,
        [sessionId]: session,
      },
      nextSessionOrdinal,
    },
    sessionId,
    session,
  };
}

function activateExistingSession(
  state: FileSessionRegistryState,
  sessionId: FileSessionId,
): Extract<OpenFileSessionRegistryResult, { kind: "activated" }> {
  const activated = activateFileSession(state, sessionId);
  if (activated.kind === "missing") {
    throw new Error(`missing file session ${sessionId}`);
  }

  return {
    kind: "activated",
    state: activated.state,
    sessionId,
    session: activated.session,
  };
}

function nextFileSessionId(state: FileSessionRegistryState) {
  let nextSessionOrdinal = state.nextSessionOrdinal;
  let sessionId = `session-${nextSessionOrdinal}`;

  while (state.sessionsById[sessionId]) {
    nextSessionOrdinal += 1;
    sessionId = `session-${nextSessionOrdinal}`;
  }

  return {
    sessionId,
    nextSessionOrdinal: nextSessionOrdinal + 1,
  };
}

function removeSessionIdsFromRegistry(
  state: FileSessionRegistryState,
  sessionIds: FileSessionId[],
): FileSessionRegistryState {
  const idsToRemove = new Set(sessionIds);
  const sessionsById = { ...state.sessionsById };

  for (const sessionId of idsToRemove) {
    delete sessionsById[sessionId];
  }

  const sessionOrder = state.sessionOrder.filter((sessionId) => !idsToRemove.has(sessionId));
  const activeSessionId = idsToRemove.has(state.activeSessionId)
    ? replacementActiveSessionId(state.sessionOrder, state.activeSessionId, idsToRemove)
    : state.activeSessionId;

  return {
    ...state,
    activeSessionId: sessionOrder.includes(activeSessionId)
      ? activeSessionId
      : sessionOrder[0] ?? "",
    sessionOrder,
    sessionsById,
  };
}

function replacementActiveSessionId(
  sessionOrder: FileSessionId[],
  removedActiveSessionId: FileSessionId,
  idsToRemove: Set<FileSessionId>,
) {
  const activeIndex = sessionOrder.indexOf(removedActiveSessionId);

  for (let index = activeIndex + 1; index < sessionOrder.length; index += 1) {
    const sessionId = sessionOrder[index];
    if (!idsToRemove.has(sessionId)) {
      return sessionId;
    }
  }

  for (let index = activeIndex - 1; index >= 0; index -= 1) {
    const sessionId = sessionOrder[index];
    if (!idsToRemove.has(sessionId)) {
      return sessionId;
    }
  }

  return "";
}

function isSameOrNestedRemotePath(path: string, possibleParent: string) {
  return sharedIsSameOrNestedRemotePath(path, possibleParent);
}
