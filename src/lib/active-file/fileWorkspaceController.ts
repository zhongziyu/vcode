import type { FileWindowResult, OpenFileResult, RemoteEntry, RemoteMetadata } from "../api/api";
import {
  clearEditorLiveText,
  createEditorLiveTextState,
  getEditorLiveText,
  retainEditorLiveText,
  setEditorLiveText,
  type EditorLiveTextState,
} from "../editor/editorLiveText";
import {
  beginOpenFileRequest,
  createOpenFileWorkflowState,
  invalidateOpenFileRequests,
  resolveEditorOpenSuccess,
  resolveOpenFileFailure,
  type BeginOpenFileRequestResult,
  type OpenFileRequest,
  type OpenFileRequestKind,
  type OpenFileWorkflowState,
  type ResolveEditorOpenSuccessResult,
  type ResolveOpenFileFailureResult,
} from "../open-file/openFileWorkflow";
import {
  beginRemoteChangeCheck,
  createRemoteChangeWorkflowState,
  invalidateRemoteChangeChecks,
  resolveRemoteChangeCheckFailure,
  resolveRemoteChangeCheckSuccess,
  type BeginRemoteChangeCheckResult,
  type RemoteChangeCheckFailureResult,
  type RemoteChangeCheckRequest,
  type RemoteChangeCheckSuccessResult,
  type RemoteChangeWorkflowState,
} from "../save/remoteChangeWorkflow";
import type { RemoteChangeNotice } from "../save/remoteChange";
import type { SaveRetryState } from "../save/saveWorkflow";
import {
  createFileSession,
  openEditorFileSession,
  type FileSession,
} from "./fileSession";
import {
  createFileSessionFeedback,
  createFileSessionFeedbackState,
  getFileSessionFeedback,
  retainFileSessionFeedback,
  setFileSessionFeedback,
  updateFileSessionFeedback,
  type FileSessionFeedback,
  type FileSessionFeedbackState,
} from "./fileSessionFeedback";
import {
  activeFileSession,
  activateFileSession,
  clearFileSessionRegistry,
  closeFileSession,
  createFileSessionRegistry,
  openEditorFileInRegistry,
  openLargeFileInRegistry,
  openPreviewFileInRegistry,
  removeFileSessionsUnderPath,
  renameFileSessionsInRegistry,
  updateFileSessionInRegistry,
  type ActivateFileSessionResult,
  type CloseFileSessionResult,
  type FileSessionId,
  type FileSessionRegistryState,
  type OpenFileSessionRegistryOptions,
  type OpenFileSessionRegistryResult,
  type RemoveFileSessionsOptions,
  type RemoveFileSessionsRegistryResult,
  type RenameFileSessionsRegistryResult,
  type UpdateFileSessionRegistryResult,
} from "./fileSessionRegistry";

export type FileWorkspaceState = {
  registry: FileSessionRegistryState;
  liveText: EditorLiveTextState;
  feedback: FileSessionFeedbackState;
  openRequests: OpenFileWorkflowState;
  remoteChangeRequests: RemoteChangeWorkflowState;
};

export type FileWorkspaceControllerOptions = {
  getWorkspace: () => FileWorkspaceState;
  setWorkspace: (workspace: FileWorkspaceState) => void;
  onActiveSessionChanged?: (previous: FileSession, next: FileSession) => void;
  onSessionsRemoved?: (sessions: Array<{ sessionId: FileSessionId; session: FileSession }>) => void;
};

export type FileWorkspaceUpdateOptions = {
  syncActiveSession?: boolean;
};

export type FileWorkspaceController = {
  updateActiveSession: (
    update: (session: FileSession) => FileSession,
  ) => UpdateFileSessionRegistryResult | null;
  replaceSession: (
    sessionId: FileSessionId,
    session: FileSession,
  ) => UpdateFileSessionRegistryResult | null;
  updateSession: (
    sessionId: FileSessionId,
    update: (session: FileSession) => FileSession,
  ) => UpdateFileSessionRegistryResult | null;
  activateSession: (sessionId: FileSessionId) => ActivateFileSessionResult;
  closeSession: (sessionId: FileSessionId, force?: boolean) => CloseFileSessionResult;
  openEditorResult: (
    result: OpenFileResult,
    options?: OpenFileSessionRegistryOptions,
  ) => OpenFileSessionRegistryResult;
  reloadActiveEditor: (result: OpenFileResult) => UpdateFileSessionRegistryResult | null;
  openLargeFileResult: (result: FileWindowResult) => OpenFileSessionRegistryResult;
  openPreviewEntry: (entry: RemoteEntry) => OpenFileSessionRegistryResult;
  renameSessions: (oldPath: string, renamed: RemoteEntry) => RenameFileSessionsRegistryResult;
  removeSessions: (
    path: string,
    options?: RemoveFileSessionsOptions,
  ) => RemoveFileSessionsRegistryResult;
  setLiveText: (sessionId: FileSessionId, text: string) => void;
  clearLiveText: (sessionId: FileSessionId) => void;
  setFeedback: (sessionId: FileSessionId, feedback: FileSessionFeedback) => void;
  updateFeedback: (
    sessionId: FileSessionId,
    update: (feedback: FileSessionFeedback) => FileSessionFeedback,
  ) => FileSessionFeedback;
  beginOpenRequest: (
    kind: OpenFileRequestKind,
    connectionId: string,
    path: string,
  ) => BeginOpenFileRequestResult;
  resolveEditorOpen: (
    request: OpenFileRequest,
    connectionId: string,
    result: OpenFileResult,
  ) => ResolveEditorOpenSuccessResult;
  resolveOpenFailure: (
    request: OpenFileRequest,
    connectionId: string,
  ) => ResolveOpenFileFailureResult;
  replaceOpenRequests: (state: OpenFileWorkflowState) => void;
  beginRemoteChange: (
    connectionId: string,
    session?: FileSession,
  ) => BeginRemoteChangeCheckResult;
  resolveRemoteChangeSuccess: (
    request: RemoteChangeCheckRequest,
    connectionId: string,
    metadata: RemoteMetadata,
    session?: FileSession,
  ) => RemoteChangeCheckSuccessResult;
  resolveRemoteChangeFailure: (
    request: RemoteChangeCheckRequest,
    connectionId: string,
    message: string,
    session?: FileSession,
  ) => RemoteChangeCheckFailureResult;
  invalidateOpenRequests: () => void;
  invalidateRemoteChangeRequests: () => void;
  clear: () => void;
};

export function createFileWorkspaceState(): FileWorkspaceState {
  return {
    registry: createFileSessionRegistry(),
    liveText: createEditorLiveTextState(),
    feedback: createFileSessionFeedbackState(),
    openRequests: createOpenFileWorkflowState(),
    remoteChangeRequests: createRemoteChangeWorkflowState(),
  };
}

export function fileWorkspaceActiveSession(state: FileWorkspaceState): FileSession {
  return activeFileSession(state.registry);
}

export function fileWorkspaceActiveFeedback(
  state: FileWorkspaceState,
): FileSessionFeedback {
  return getFileSessionFeedback(state.feedback, state.registry.activeSessionId);
}

export function fileWorkspaceEditorText(state: FileWorkspaceState): string {
  const session = fileWorkspaceActiveSession(state);
  return getEditorLiveText(
    state.liveText,
    state.registry.activeSessionId,
    session.editorText,
  );
}

export function fileWorkspaceRemoteChangeNotice(
  state: FileWorkspaceState,
): RemoteChangeNotice {
  return fileWorkspaceActiveFeedback(state).remoteChangeNotice;
}

export function fileWorkspaceLastSaveFailure(
  state: FileWorkspaceState,
): SaveRetryState | null {
  return fileWorkspaceActiveFeedback(state).lastSaveFailure;
}

export function createFileWorkspaceController(
  options: FileWorkspaceControllerOptions,
): FileWorkspaceController {
  function getWorkspace() {
    return options.getWorkspace();
  }

  function commit(
    next: FileWorkspaceState,
    updateOptions: FileWorkspaceUpdateOptions = {},
  ) {
    const previousWorkspace = getWorkspace();
    const previousSession = fileWorkspaceActiveSession(previousWorkspace);
    options.setWorkspace(next);
    if (updateOptions.syncActiveSession !== false) {
      options.onActiveSessionChanged?.(previousSession, fileWorkspaceActiveSession(next));
    }
    const removedSessions = previousWorkspace.registry.sessionOrder.flatMap((sessionId) => {
      const session = previousWorkspace.registry.sessionsById[sessionId];
      return session && !next.registry.sessionsById[sessionId]
        ? [{ sessionId, session }]
        : [];
    });
    if (removedSessions.length > 0) {
      options.onSessionsRemoved?.(removedSessions);
    }
  }

  function applyRegistry(
    registry: FileSessionRegistryState,
    updateOptions: FileWorkspaceUpdateOptions = {},
  ) {
    const current = getWorkspace();
    commit({
      ...current,
      registry,
      liveText: retainEditorLiveText(current.liveText, registry.sessionOrder),
      feedback: retainFileSessionFeedback(current.feedback, registry.sessionOrder),
    }, updateOptions);
  }

  function updateSession(
    sessionId: FileSessionId,
    update: (session: FileSession) => FileSession,
  ) {
    const result = updateFileSessionInRegistry(getWorkspace().registry, sessionId, update);
    if (result.kind === "updated") {
      applyRegistry(result.state, { syncActiveSession: false });
    }
    return result;
  }

  function replaceSession(sessionId: FileSessionId, session: FileSession) {
    return updateSession(sessionId, () => session);
  }

  function updateActiveSession(update: (session: FileSession) => FileSession) {
    const current = getWorkspace();
    if (!current.registry.activeSessionId) {
      return null;
    }
    return updateSession(current.registry.activeSessionId, update);
  }

  function activateSession(sessionId: FileSessionId) {
    const result = activateFileSession(getWorkspace().registry, sessionId);
    if (result.kind === "activated") {
      applyRegistry(result.state);
    }
    return result;
  }

  function closeSession(sessionId: FileSessionId, force = false) {
    const current = getWorkspace();
    const result = closeFileSession(current.registry, sessionId, { force });
    if (result.kind === "closed") {
      applyRegistry(result.state, {
        syncActiveSession: current.registry.activeSessionId !== result.state.activeSessionId,
      });
    }
    return result;
  }

  function openEditorResult(
    result: OpenFileResult,
    openOptions: OpenFileSessionRegistryOptions = {},
  ) {
    const current = getWorkspace();
    const opened = openEditorFileInRegistry(current.registry, result, openOptions);
    let liveText = current.liveText;
    let feedback = current.feedback;
    if (opened.kind === "created" || !opened.session.dirty) {
      liveText = clearEditorLiveText(liveText, opened.sessionId);
    }
    if (opened.kind === "created") {
      feedback = setFileSessionFeedback(
        feedback,
        opened.sessionId,
        createFileSessionFeedback(),
      );
    }
    commit({
      ...current,
      registry: opened.state,
      liveText: retainEditorLiveText(liveText, opened.state.sessionOrder),
      feedback: retainFileSessionFeedback(feedback, opened.state.sessionOrder),
    }, { syncActiveSession: false });
    return opened;
  }

  function reloadActiveEditor(result: OpenFileResult) {
    const current = getWorkspace();
    const sessionId = current.registry.activeSessionId;
    const session = activeFileSession(current.registry);
    if (!sessionId || session.mode !== "editor") {
      return null;
    }
    const updated = updateFileSessionInRegistry(
      current.registry,
      sessionId,
      () => openEditorFileSession(session, result),
    );
    if (updated.kind === "missing") {
      return updated;
    }
    commit({
      ...current,
      registry: updated.state,
      liveText: clearEditorLiveText(current.liveText, sessionId),
      feedback: setFileSessionFeedback(
        current.feedback,
        sessionId,
        createFileSessionFeedback(),
      ),
    }, { syncActiveSession: false });
    return updated;
  }

  function openLargeFileResult(result: FileWindowResult) {
    const current = getWorkspace();
    const opened = openLargeFileInRegistry(current.registry, result);
    const feedback = opened.kind === "created"
      ? setFileSessionFeedback(
        current.feedback,
        opened.sessionId,
        createFileSessionFeedback(),
      )
      : current.feedback;
    commit({
      ...current,
      registry: opened.state,
      liveText: retainEditorLiveText(current.liveText, opened.state.sessionOrder),
      feedback: retainFileSessionFeedback(feedback, opened.state.sessionOrder),
    }, { syncActiveSession: false });
    return opened;
  }

  function openPreviewEntry(entry: RemoteEntry) {
    const current = getWorkspace();
    const opened = openPreviewFileInRegistry(current.registry, entry);
    const feedback = opened.kind === "created"
      ? setFileSessionFeedback(
        current.feedback,
        opened.sessionId,
        createFileSessionFeedback(),
      )
      : current.feedback;
    commit({
      ...current,
      registry: opened.state,
      liveText: retainEditorLiveText(current.liveText, opened.state.sessionOrder),
      feedback: retainFileSessionFeedback(feedback, opened.state.sessionOrder),
    }, { syncActiveSession: false });
    return opened;
  }

  function renameSessions(oldPath: string, renamed: RemoteEntry) {
    const current = getWorkspace();
    const result = renameFileSessionsInRegistry(current.registry, oldPath, renamed);
    if (result.kind === "renamed") {
      let feedback = current.feedback;
      for (const sessionId of result.updatedSessionIds) {
        feedback = setFileSessionFeedback(
          feedback,
          sessionId,
          createFileSessionFeedback(),
        );
      }
      commit({
        ...current,
        registry: result.state,
        liveText: retainEditorLiveText(current.liveText, result.state.sessionOrder),
        feedback: retainFileSessionFeedback(feedback, result.state.sessionOrder),
      }, { syncActiveSession: false });
    }
    return result;
  }

  function removeSessions(path: string, removeOptions: RemoveFileSessionsOptions = {}) {
    const result = removeFileSessionsUnderPath(
      getWorkspace().registry,
      path,
      removeOptions,
    );
    if (result.kind === "removed") {
      applyRegistry(result.state);
    }
    return result;
  }

  function setLiveTextForSession(sessionId: FileSessionId, text: string) {
    const current = getWorkspace();
    if (!current.registry.sessionsById[sessionId]) {
      return;
    }
    options.setWorkspace({
      ...current,
      liveText: setEditorLiveText(current.liveText, sessionId, text),
    });
  }

  function clearLiveTextForSession(sessionId: FileSessionId) {
    const current = getWorkspace();
    if (!current.registry.sessionsById[sessionId]) {
      return;
    }
    options.setWorkspace({
      ...current,
      liveText: clearEditorLiveText(current.liveText, sessionId),
    });
  }

  function setFeedbackForSession(sessionId: FileSessionId, feedback: FileSessionFeedback) {
    const current = getWorkspace();
    if (!current.registry.sessionsById[sessionId]) {
      return;
    }
    options.setWorkspace({
      ...current,
      feedback: setFileSessionFeedback(current.feedback, sessionId, feedback),
    });
  }

  function updateFeedbackForSession(
    sessionId: FileSessionId,
    update: (feedback: FileSessionFeedback) => FileSessionFeedback,
  ) {
    const current = getWorkspace();
    if (!current.registry.sessionsById[sessionId]) {
      return getFileSessionFeedback(current.feedback, sessionId);
    }
    const result = updateFileSessionFeedback(current.feedback, sessionId, update);
    options.setWorkspace({ ...current, feedback: result.state });
    return result.feedback;
  }

  function beginOpenRequest(
    kind: OpenFileRequestKind,
    connectionId: string,
    path: string,
  ) {
    const current = getWorkspace();
    const result = beginOpenFileRequest({
      state: current.openRequests,
      kind,
      connectionId,
      path,
    });
    options.setWorkspace({ ...current, openRequests: result.state });
    return result;
  }

  function resolveEditorOpen(
    request: OpenFileRequest,
    connectionId: string,
    result: OpenFileResult,
  ) {
    const current = getWorkspace();
    const outcome = resolveEditorOpenSuccess(
      current.openRequests,
      request,
      connectionId,
      result,
    );
    options.setWorkspace({ ...current, openRequests: outcome.state });
    return outcome;
  }

  function resolveOpenFailure(request: OpenFileRequest, connectionId: string) {
    const current = getWorkspace();
    const outcome = resolveOpenFileFailure(current.openRequests, request, connectionId);
    options.setWorkspace({ ...current, openRequests: outcome.state });
    return outcome;
  }

  function replaceOpenRequests(state: OpenFileWorkflowState) {
    const current = getWorkspace();
    options.setWorkspace({ ...current, openRequests: state });
  }

  function beginRemoteChange(connectionId: string, session?: FileSession) {
    const current = getWorkspace();
    const result = beginRemoteChangeCheck({
      state: current.remoteChangeRequests,
      session: session ?? fileWorkspaceActiveSession(current),
      connectionId,
    });
    options.setWorkspace({ ...current, remoteChangeRequests: result.state });
    return result;
  }

  function resolveRemoteChangeSuccessForRequest(
    request: RemoteChangeCheckRequest,
    connectionId: string,
    metadata: RemoteMetadata,
    session?: FileSession,
  ) {
    const current = getWorkspace();
    const result = resolveRemoteChangeCheckSuccess(
      current.remoteChangeRequests,
      request,
      connectionId,
      session ?? fileWorkspaceActiveSession(current),
      metadata,
    );
    options.setWorkspace({ ...current, remoteChangeRequests: result.state });
    return result;
  }

  function resolveRemoteChangeFailureForRequest(
    request: RemoteChangeCheckRequest,
    connectionId: string,
    message: string,
    session?: FileSession,
  ) {
    const current = getWorkspace();
    const result = resolveRemoteChangeCheckFailure(
      current.remoteChangeRequests,
      request,
      connectionId,
      session ?? fileWorkspaceActiveSession(current),
      message,
    );
    options.setWorkspace({ ...current, remoteChangeRequests: result.state });
    return result;
  }

  function invalidateOpenRequests() {
    const current = getWorkspace();
    options.setWorkspace({
      ...current,
      openRequests: invalidateOpenFileRequests(current.openRequests),
    });
  }

  function invalidateRemoteChangeRequests() {
    const current = getWorkspace();
    options.setWorkspace({
      ...current,
      remoteChangeRequests: invalidateRemoteChangeChecks(current.remoteChangeRequests),
    });
  }

  function clear() {
    const current = getWorkspace();
    commit({
      registry: clearFileSessionRegistry(current.registry),
      liveText: createEditorLiveTextState(),
      feedback: createFileSessionFeedbackState(),
      openRequests: invalidateOpenFileRequests(current.openRequests),
      remoteChangeRequests: invalidateRemoteChangeChecks(current.remoteChangeRequests),
    });
  }

  return {
    updateActiveSession,
    replaceSession,
    updateSession,
    activateSession,
    closeSession,
    openEditorResult,
    reloadActiveEditor,
    openLargeFileResult,
    openPreviewEntry,
    renameSessions,
    removeSessions,
    setLiveText: setLiveTextForSession,
    clearLiveText: clearLiveTextForSession,
    setFeedback: setFeedbackForSession,
    updateFeedback: updateFeedbackForSession,
    beginOpenRequest,
    resolveEditorOpen,
    resolveOpenFailure,
    replaceOpenRequests,
    beginRemoteChange,
    resolveRemoteChangeSuccess: resolveRemoteChangeSuccessForRequest,
    resolveRemoteChangeFailure: resolveRemoteChangeFailureForRequest,
    invalidateOpenRequests,
    invalidateRemoteChangeRequests,
    clear,
  };
}
