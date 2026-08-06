import type {
  RemoteMetadata,
  SaveConflictDetails,
  SaveRequest,
  SaveResult,
} from "../api/api";
import {
  commandErrorKind,
  saveConflictDetailsFromCommandError,
} from "../api/commandError";
import type {
  FileSession,
  SaveActiveFileOptions,
} from "../active-file/fileSession";
import type {
  FileSessionId,
} from "../active-file/fileSessionRegistry";
import {
  type FileWorkspaceController,
  type FileWorkspaceState,
  fileWorkspaceActiveSession,
} from "../active-file/fileWorkspaceController";
import {
  clearLastSaveFailure,
  getFileSessionFeedback,
  setRemoteChangeNotice,
} from "../active-file/fileSessionFeedback";
import type { SaveConflictChoice } from "../dialogs/types";
import { getEditorLiveText } from "../editor/editorLiveText";
import { formatBytes } from "../shared/format";
import {
  resolveSaveFailureApplication,
  resolveSaveSuccessApplication,
  type SaveEditorLiveTextEffect,
} from "./saveApplicationWorkflow";
import {
  createSaveConflictWorkflowPrompt,
  resolveSaveConflictWorkflow,
} from "./saveConflictWorkflow";
import {
  beginSaveWorkflow,
  canRetrySaveFailure,
  resolveSaveFailureWorkflow,
  type SaveFailureWorkflowOutcome,
} from "./saveWorkflow";
import type { SaveConflictPromptState } from "./promptWorkflow";

export type FilePersistenceState = {
  generation: number;
  operationGeneration: number;
  operation: FilePersistenceOperation | null;
  checkingRemoteChange: boolean;
  resolvingSaveConflict: boolean;
  saveConflictPrompt: SaveConflictPromptState | null;
};

export type FilePersistenceOperation = {
  kind: "saving" | "reloading" | "checkingRemoteChange";
  generation: number;
  sessionId: FileSessionId;
  path: string;
};

export type ReloadEditorFileResult =
  | { kind: "reloaded"; size: number }
  | { kind: "stale" }
  | { kind: "failed"; message: string }
  | { kind: "unavailable" };

type PersistenceFileController = Pick<
  FileWorkspaceController,
  | "beginRemoteChange"
  | "resolveRemoteChangeSuccess"
  | "resolveRemoteChangeFailure"
  | "replaceSession"
  | "setLiveText"
  | "clearLiveText"
  | "setFeedback"
  | "updateFeedback"
>;

export type FilePersistenceControllerOptions = {
  getState: () => FilePersistenceState;
  setState: (state: FilePersistenceState) => void;
  getWorkspace: () => FileWorkspaceState;
  fileController: PersistenceFileController;
  getConnection: () => { connectionId: string; busy: boolean };
  getActiveEditorText: () => string;
  syncActiveEditorLiveText: () => void;
  saveFile: (connectionId: string, request: SaveRequest) => Promise<SaveResult>;
  statPath: (connectionId: string, path: string) => Promise<RemoteMetadata>;
  activateSession: (sessionId: FileSessionId) => Promise<boolean>;
  reloadEditorFile: (path: string) => Promise<ReloadEditorFileResult>;
  reloadLargeFile: (session: FileSession) => Promise<boolean>;
  setStatus: (message: string) => void;
  errorMessage: (error: unknown) => string;
};

type PendingSaveConflictChoice = {
  resolve: (choice: SaveConflictChoice) => void;
};

export function createFilePersistenceState(): FilePersistenceState {
  return {
    generation: 0,
    operationGeneration: 0,
    operation: null,
    checkingRemoteChange: false,
    resolvingSaveConflict: false,
    saveConflictPrompt: null,
  };
}

export function filePersistenceBusy(state: FilePersistenceState) {
  return state.operation?.kind === "saving" || state.operation?.kind === "reloading";
}

export function createFilePersistenceController(
  options: FilePersistenceControllerOptions,
) {
  let pendingSaveConflictChoice: PendingSaveConflictChoice | null = null;

  function getState() {
    return options.getState();
  }

  function setState(state: FilePersistenceState) {
    options.setState(state);
  }

  function getWorkspace() {
    return options.getWorkspace();
  }

  function beginOperation(
    kind: FilePersistenceOperation["kind"],
    sessionId: FileSessionId,
    path: string,
  ) {
    const current = getState();
    if (current.operation) {
      options.setStatus("Wait for the current file operation");
      return null;
    }

    const operation = {
      kind,
      generation: current.operationGeneration + 1,
      sessionId,
      path,
    };
    setState({
      ...current,
      operationGeneration: operation.generation,
      operation,
    });
    return operation;
  }

  function finishOperation(operation: FilePersistenceOperation | null) {
    if (!operation) {
      return false;
    }
    const current = getState();
    if (
      current.operation?.kind !== operation.kind
      || current.operation.sessionId !== operation.sessionId
      || current.operationGeneration !== operation.generation
    ) {
      return false;
    }

    setState({ ...current, operation: null });
    return true;
  }

  function isBusy() {
    return getState().operation !== null;
  }

  async function saveActiveFile(
    saveOptions: SaveActiveFileOptions = {},
  ): Promise<boolean> {
    return saveFileSession(getWorkspace().registry.activeSessionId, saveOptions);
  }

  async function saveFileSession(
    sessionId: FileSessionId,
    saveOptions: SaveActiveFileOptions = {},
  ): Promise<boolean> {
    options.syncActiveEditorLiveText();
    const workspace = getWorkspace();
    const session = workspace.registry.sessionsById[sessionId];
    if (!session) {
      options.setStatus("File tab no longer exists");
      return false;
    }

    if (session.mode !== "editor") {
      options.setStatus(
        session.mode === "largeView" ? "Large file view is read-only" : "No file to save",
      );
      return false;
    }

    const connection = options.getConnection();
    if (!connection.connectionId || connection.busy) {
      return false;
    }
    if (getState().checkingRemoteChange) {
      options.setStatus("Wait for remote check");
      return false;
    }
    if (getState().resolvingSaveConflict) {
      options.setStatus("Resolve the save conflict first");
      return false;
    }

    const text = sessionId === workspace.registry.activeSessionId
      ? options.getActiveEditorText()
      : getEditorLiveText(workspace.liveText, sessionId, session.editorText);
    const feedback = getFileSessionFeedback(workspace.feedback, sessionId);
    const prepared = beginSaveWorkflow({
      session,
      text,
      options: saveOptions,
      remoteChangeNotice: feedback.remoteChangeNotice,
    });

    switch (prepared.kind) {
      case "missingActiveFile":
        options.setStatus("No file to save");
        return false;
      case "pathMismatch":
        options.setStatus(`Save canceled; ${prepared.expectedPath} is no longer active`);
        return false;
      case "knownConflict":
        options.setStatus("Remote file changed");
        return resolveSaveConflict(prepared.path, prepared.details, sessionId);
      case "notEditor":
        return false;
      case "ready":
        break;
    }

    const operation = beginOperation("saving", sessionId, prepared.snapshot.path);
    if (!operation) {
      return false;
    }

    const generation = getState().generation;
    options.setStatus(`Saving ${prepared.snapshot.path}`);
    let saveFailure: SaveFailureWorkflowOutcome | null = null;

    try {
      const result = await options.saveFile(connection.connectionId, prepared.request);
      if (!isRequestCurrent(generation, connection.connectionId)) {
        return false;
      }

      options.syncActiveEditorLiveText();
      const current = getWorkspace();
      const latestSession = current.registry.sessionsById[sessionId] ?? null;
      const liveTextBeforeSaveResult = getEditorLiveText(
        current.liveText,
        sessionId,
        session.editorText,
      );
      const application = resolveSaveSuccessApplication({
        latestSession,
        snapshot: prepared.snapshot,
        result,
        liveTextBeforeSaveResult,
      });

      if (application.kind === "tabClosed") {
        options.setStatus(application.status);
        return true;
      }

      options.fileController.replaceSession(sessionId, application.session);
      applyEditorLiveTextEffect(sessionId, application.editorLiveTextEffect);
      options.fileController.setFeedback(sessionId, application.feedback);
      options.setStatus(application.status);
    } catch (error) {
      if (!isRequestCurrent(generation, connection.connectionId)) {
        return false;
      }
      saveFailure = resolveSaveFailureWorkflow({
        snapshot: prepared.snapshot,
        isConflict: commandErrorKind(error) === "conflict",
        details: saveConflictDetailsFromCommandError(error),
        message: options.errorMessage(error),
      });
    } finally {
      finishOperation(operation);
    }

    if (!saveFailure || !isRequestCurrent(generation, connection.connectionId)) {
      return saveFailure === null;
    }

    const failureApplication = resolveSaveFailureApplication({
      failure: saveFailure,
      session,
      snapshot: prepared.snapshot,
      feedback: getFileSessionFeedback(getWorkspace().feedback, sessionId),
    });
    options.fileController.setFeedback(sessionId, failureApplication.feedback);
    options.setStatus(failureApplication.status);

    if (failureApplication.kind === "conflict") {
      return resolveSaveConflict(
        failureApplication.path,
        failureApplication.details,
        sessionId,
      );
    }

    return false;
  }

  async function checkActiveRemoteChange() {
    const connection = options.getConnection();
    if (
      connection.busy
      || isBusy()
      || getState().checkingRemoteChange
      || getState().resolvingSaveConflict
    ) {
      options.setStatus("Wait for the current operation");
      return false;
    }

    const check = options.fileController.beginRemoteChange(connection.connectionId);
    switch (check.kind) {
      case "notConnected":
        options.setStatus("Not connected");
        return false;
      case "notEditor":
        options.setStatus(
          fileWorkspaceActiveSession(getWorkspace()).mode === "largeView"
            ? "Large file view is read-only"
            : "No file to check",
        );
        return false;
      case "missingActiveFile":
        options.setStatus("No file to check");
        return false;
      case "ready":
        break;
    }

    const generation = getState().generation + 1;
    const operation = beginOperation(
      "checkingRemoteChange",
      getWorkspace().registry.activeSessionId,
      check.request.path,
    );
    if (!operation) {
      return false;
    }
    setState({
      ...getState(),
      generation,
      checkingRemoteChange: true,
      resolvingSaveConflict: false,
    });
    const sessionId = getWorkspace().registry.activeSessionId;
    options.setStatus(`Checking ${check.request.path}`);

    try {
      const metadata = await options.statPath(
        check.request.connectionId,
        check.request.path,
      );
      const result = options.fileController.resolveRemoteChangeSuccess(
        check.request,
        options.getConnection().connectionId,
        metadata,
      );
      if (!isRequestCurrent(generation, check.request.connectionId)) {
        return false;
      }

      switch (result.kind) {
        case "unchanged":
          options.fileController.updateFeedback(sessionId, (feedback) =>
            setRemoteChangeNotice(feedback, result.notice));
          options.setStatus("Remote unchanged");
          return true;
        case "changed":
          options.fileController.updateFeedback(sessionId, (feedback) =>
            setRemoteChangeNotice(feedback, result.notice));
          options.setStatus("Remote file changed");
          return false;
        case "missingActiveFile":
          options.setStatus("No file to check");
          return false;
        case "notEditor":
          options.setStatus("Only editor files can be checked");
          return false;
        case "stale":
          return false;
      }
    } catch (error) {
      const result = options.fileController.resolveRemoteChangeFailure(
        check.request,
        options.getConnection().connectionId,
        options.errorMessage(error),
      );
      if (
        result.kind === "failed"
        && isRequestCurrent(generation, check.request.connectionId)
      ) {
        options.fileController.updateFeedback(sessionId, (feedback) =>
          setRemoteChangeNotice(feedback, result.notice));
        options.setStatus(result.notice.message);
      }
      return false;
    } finally {
      if (getState().generation === generation) {
        setState({
          ...getState(),
          generation,
          checkingRemoteChange: false,
          resolvingSaveConflict: false,
        });
      }
      finishOperation(operation);
    }
  }

  async function reloadActiveFile(expectedPath?: string) {
    const connection = options.getConnection();
    const session = fileWorkspaceActiveSession(getWorkspace());
    if (
      !connection.connectionId
      || !session.path
      || connection.busy
      || getState().checkingRemoteChange
      || getState().resolvingSaveConflict
    ) {
      return false;
    }
    if (expectedPath && session.path !== expectedPath) {
      options.setStatus(`Reload canceled; ${expectedPath} is no longer active`);
      return false;
    }
    if (session.mode === "largeView") {
      return options.reloadLargeFile(session);
    }
    if (session.mode !== "editor") {
      return false;
    }

    const operation = beginOperation("reloading", workspaceSessionId(getWorkspace()), session.path);
    if (!operation) {
      return false;
    }
    const generation = getState().generation;
    options.setStatus(`Reloading ${session.path}`);

    try {
      const result = await options.reloadEditorFile(session.path);
      if (!isRequestCurrent(generation, connection.connectionId)) {
        return false;
      }
      switch (result.kind) {
        case "reloaded":
          options.setStatus(`Reloaded ${formatBytes(result.size)}`);
          return true;
        case "failed":
          options.setStatus(result.message);
          return false;
        case "stale":
        case "unavailable":
          return false;
      }
    } finally {
      finishOperation(operation);
    }
  }

  async function resolveSaveConflict(
    filePath: string,
    details: SaveConflictDetails | null,
    sessionId = getWorkspace().registry.activeSessionId,
  ): Promise<boolean> {
    const currentState = getState();
    if (currentState.resolvingSaveConflict) {
      options.setStatus("Resolve the save conflict first");
      return false;
    }
    const generation = currentState.generation;
    const connectionId = options.getConnection().connectionId;
    setState({ ...currentState, resolvingSaveConflict: true });
    if (sessionId && sessionId !== getWorkspace().registry.activeSessionId) {
      try {
        if (!await options.activateSession(sessionId)) {
          clearSaveConflictLock(generation);
          return false;
        }
      } catch (error) {
        clearSaveConflictLock(generation);
        throw error;
      }
      if (!isRequestCurrent(generation, connectionId)) {
        return false;
      }
    }

    const prompt = createSaveConflictWorkflowPrompt(filePath, details);
    let choice: SaveConflictChoice;
    try {
      choice = await requestSaveConflictChoice(prompt);
    } finally {
      clearSaveConflictLock(generation);
    }
    if (!isRequestCurrent(generation, connectionId)) {
      return false;
    }
    const outcome = resolveSaveConflictWorkflow({
      activePath: fileWorkspaceActiveSession(getWorkspace()).path,
      prompt,
      choice,
    });

    switch (outcome.kind) {
      case "cancel":
      case "stale":
        options.setStatus(outcome.status);
        return false;
      case "reload":
        await reloadActiveFile(outcome.filePath);
        return false;
      case "overwrite":
        return saveFileSession(sessionId, outcome.saveOptions);
    }
  }

  function retryLastSaveFailure() {
    const workspace = getWorkspace();
    const session = fileWorkspaceActiveSession(workspace);
    const sessionId = workspace.registry.activeSessionId;
    const failure = getFileSessionFeedback(workspace.feedback, sessionId).lastSaveFailure;
    if (!failure || !canRetrySaveFailure(session, failure)) {
      options.fileController.updateFeedback(sessionId, clearLastSaveFailure);
      options.setStatus("No failed save to retry");
      return false;
    }

    void saveActiveFile({ expectedPath: failure.path });
    return true;
  }

  function answerSaveConflictPrompt(choice: SaveConflictChoice) {
    const pending = pendingSaveConflictChoice;
    if (!pending) {
      return false;
    }

    pendingSaveConflictChoice = null;
    setState({ ...getState(), saveConflictPrompt: null });
    pending.resolve(choice);
    return true;
  }

  function requestSaveConflictChoice(prompt: SaveConflictPromptState) {
    let resolveChoice!: (choice: SaveConflictChoice) => void;
    const promise = new Promise<SaveConflictChoice>((resolve) => {
      resolveChoice = resolve;
    });
    pendingSaveConflictChoice = { resolve: resolveChoice };
    setState({ ...getState(), saveConflictPrompt: prompt });
    return promise;
  }

  function reset() {
    const pending = pendingSaveConflictChoice;
    pendingSaveConflictChoice = null;
    setState({
      generation: getState().generation + 1,
      operationGeneration: getState().operationGeneration + 1,
      operation: null,
      checkingRemoteChange: false,
      resolvingSaveConflict: false,
      saveConflictPrompt: null,
    });
    pending?.resolve("cancel");
  }

  function applyEditorLiveTextEffect(
    sessionId: FileSessionId,
    effect: SaveEditorLiveTextEffect,
  ) {
    switch (effect.kind) {
      case "clear":
        options.fileController.clearLiveText(sessionId);
        return;
      case "set":
        options.fileController.setLiveText(sessionId, effect.text);
        return;
      case "unchanged":
        return;
    }
  }

  function isRequestCurrent(generation: number, connectionId: string) {
    return (
      getState().generation === generation
      && Boolean(connectionId)
      && options.getConnection().connectionId === connectionId
    );
  }

  function clearSaveConflictLock(generation: number) {
    if (getState().generation === generation) {
      setState({ ...getState(), resolvingSaveConflict: false });
    }
  }

  return {
    saveActiveFile,
    saveFileSession,
    checkActiveRemoteChange,
    reloadActiveFile,
    resolveSaveConflict,
    retryLastSaveFailure,
    answerSaveConflictPrompt,
    reset,
    isBusy,
  };
}

function workspaceSessionId(workspace: FileWorkspaceState): FileSessionId {
  return workspace.registry.activeSessionId;
}
