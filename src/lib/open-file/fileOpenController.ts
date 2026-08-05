import type {
  OpenFileResult,
  RemoteEntry,
  RemoteMetadata,
} from "../api/api";
import type { FileSession } from "../active-file/fileSession";
import {
  type FileWorkspaceController,
  type FileWorkspaceState,
  fileWorkspaceActiveSession,
} from "../active-file/fileWorkspaceController";
import type { LargeFileChoice } from "../dialogs/types";
import type { LargeFilePromptState } from "../save/promptWorkflow";
import { formatBytes } from "../shared/format";
import {
  createFileOpenCommand,
  resumeFileOpenAfterDirtyChoice,
  type FileOpenCommand,
  type FileOpenExecutableAction,
} from "./fileOpenCoordinator";
import {
  resolveFileSelectionIntent,
  resolveLargeFilePromptIntent,
  resolveOpenWithViewerIntent,
  type FileOpenIntentAction,
} from "./fileOpenIntent";
import type {
  OpenFileRequest,
  OpenFileRequestKind,
} from "./openFileWorkflow";

export type EditorFileLoadResult =
  | {
    kind: "loaded";
    result: OpenFileResult;
    activation: "foreground" | "background";
  }
  | { kind: "failed"; message: string; activation: "foreground" | "background" }
  | { kind: "stale" }
  | { kind: "unavailable" };

export type FileOpenState = {
  generation: number;
  resolvingLargeFileChoice: boolean;
  largeFilePrompt: LargeFilePromptState | null;
};

type OpenFileWorkspaceController = Pick<
  FileWorkspaceController,
  | "beginOpenRequest"
  | "resolveEditorOpen"
  | "resolveOpenFailure"
  | "invalidateRemoteChangeRequests"
  | "openEditorResult"
  | "reloadActiveEditor"
>;

export type FileOpenControllerOptions = {
  getState: () => FileOpenState;
  setState: (state: FileOpenState) => void;
  getWorkspace: () => FileWorkspaceState;
  fileController: OpenFileWorkspaceController;
  getConnection: () => { connectionId: string; busy: boolean };
  syncActiveEditorLiveText: () => void;
  openFile: (connectionId: string, path: string) => Promise<OpenFileResult>;
  statPath: (connectionId: string, path: string) => Promise<RemoteMetadata>;
  openLargeFile: (entry: RemoteEntry) => Promise<boolean>;
  resetLargeFile: () => void;
  resolveDirtyBefore: (reason: string) => Promise<boolean>;
  setStatus: (message: string) => void;
  errorMessage: (error: unknown) => string;
};

type PendingLargeFileChoice = {
  resolve: (choice: LargeFileChoice) => void;
};

export function createFileOpenState(): FileOpenState {
  return {
    generation: 0,
    resolvingLargeFileChoice: false,
    largeFilePrompt: null,
  };
}

export function createFileOpenController(options: FileOpenControllerOptions) {
  let pendingLargeFileChoice: PendingLargeFileChoice | null = null;

  function getState() {
    return options.getState();
  }

  function setState(state: FileOpenState) {
    options.setState(state);
  }

  function getWorkspace() {
    return options.getWorkspace();
  }

  async function selectFile(entry: RemoteEntry) {
    const connection = options.getConnection();
    if (!connection.connectionId || connection.busy) {
      return false;
    }
    return executeIntent(
      resolveFileSelectionIntent({ entry, state: intentState() }),
      "opening another file",
      connection.connectionId,
    );
  }

  async function openWithViewer(entry: RemoteEntry) {
    const connection = options.getConnection();
    if (!connection.connectionId || connection.busy) {
      return false;
    }
    return executeIntent(
      resolveOpenWithViewerIntent({ entry, state: intentState() }),
      "opening the file viewer",
      connection.connectionId,
    );
  }

  async function openAgentFileLink(path: string) {
    const connection = options.getConnection();
    if (!connection.connectionId || connection.busy) {
      options.setStatus(connection.connectionId ? "Busy" : "Not connected");
      return false;
    }

    const trimmedPath = path.trim();
    if (!trimmedPath.startsWith("/")) {
      options.setStatus("Codex file links must be absolute paths");
      return false;
    }

    try {
      options.setStatus(`Opening ${trimmedPath}`);
      const metadata = await options.statPath(connection.connectionId, trimmedPath);
      if (!isConnectionCurrent(connection.connectionId)) {
        return false;
      }
      return executeIntent(
        resolveFileSelectionIntent({
          entry: {
            path: trimmedPath,
            name: remotePathName(trimmedPath),
            metadata,
          },
          state: intentState(),
        }),
        "opening linked file",
        connection.connectionId,
      );
    } catch (error) {
      if (isConnectionCurrent(connection.connectionId)) {
        options.setStatus(openFileErrorMessage(error));
      }
      return false;
    }
  }

  async function executeIntent(
    action: FileOpenIntentAction,
    dirtyReason: string,
    connectionId: string,
  ): Promise<boolean> {
    if (!isConnectionCurrent(connectionId)) {
      return false;
    }
    options.syncActiveEditorLiveText();
    return executeCommand(
      createFileOpenCommand({
        action,
        state: {
          dirty: fileWorkspaceActiveSession(getWorkspace()).dirty,
          preserveDirtyTabs: true,
        },
        dirtyReason,
      }),
      connectionId,
    );
  }

  async function executeCommand(
    command: FileOpenCommand,
    connectionId: string,
  ): Promise<boolean> {
    if (!isConnectionCurrent(connectionId)) {
      return false;
    }
    switch (command.kind) {
      case "cancel":
        if (command.status) options.setStatus(command.status);
        return false;
      case "promptLargeFile": {
        const currentState = getState();
        if (currentState.resolvingLargeFileChoice) {
          options.setStatus("Resolve the large file prompt first");
          return false;
        }
        const requestGeneration = currentState.generation;
        setState({ ...currentState, resolvingLargeFileChoice: true });
        let choice: LargeFileChoice;
        try {
          choice = await requestLargeFileChoice(command.prompt);
        } finally {
          if (getState().generation === requestGeneration) {
            setState({ ...getState(), resolvingLargeFileChoice: false });
          }
        }
        if (
          getState().generation !== requestGeneration
          || !isConnectionCurrent(connectionId)
        ) {
          return false;
        }
        return executeIntent(
          resolveLargeFilePromptIntent(command.entry, choice),
          command.dirtyReason,
          connectionId,
        );
      }
      case "confirmDirty": {
        const confirmed = await options.resolveDirtyBefore(command.reason);
        return executeCommand(
          resumeFileOpenAfterDirtyChoice({ action: command.action, confirmed }),
          connectionId,
        );
      }
      case "openEditor":
      case "openViewer":
        return executeAction(command, connectionId);
    }
  }

  async function executeAction(
    action: FileOpenExecutableAction,
    connectionId: string,
  ) {
    if (!isConnectionCurrent(connectionId)) {
      return false;
    }
    switch (action.kind) {
      case "openEditor":
        return openEditor(action.path);
      case "openViewer":
        return options.openLargeFile(action.entry);
    }
  }

  async function openEditor(path: string) {
    const connection = options.getConnection();
    if (!connection.connectionId || connection.busy) {
      return false;
    }

    options.setStatus(`Opening ${path}`);
    const result = await loadEditorFile("editorOpen", path);
    if (result.kind === "failed") {
      if (result.activation === "foreground") {
        options.setStatus(result.message);
      }
      return false;
    }
    if (result.kind !== "loaded") {
      return false;
    }
    if (result.activation === "foreground") {
      options.setStatus(`Opened ${formatBytes(result.result.metadata.size)}`);
    }
    return true;
  }

  function openCreatedFile(path: string) {
    return loadEditorFile("editorOpen", path, { allowBusy: true });
  }

  async function reloadEditorFile(path: string) {
    const result = await loadEditorFile("editorReload", path, { allowBusy: true });
    switch (result.kind) {
      case "loaded":
        return { kind: "reloaded" as const, size: result.result.metadata.size };
      case "failed":
        return { kind: "failed" as const, message: result.message };
      case "stale":
        return { kind: "stale" as const };
      case "unavailable":
        return { kind: "unavailable" as const };
    }
  }

  async function loadEditorFile(
    kind: Extract<OpenFileRequestKind, "editorOpen" | "editorReload">,
    path: string,
    loadOptions: { allowBusy?: boolean } = {},
  ): Promise<EditorFileLoadResult> {
    const connection = options.getConnection();
    if (
      !connection.connectionId
      || (!loadOptions.allowBusy && connection.busy)
    ) {
      return { kind: "unavailable" };
    }

    const request = beginRequest(kind, connection.connectionId, path);
    if (!request) {
      return { kind: "unavailable" };
    }
    return readEditorFile(request);
  }

  function beginRequest(
    kind: Extract<OpenFileRequestKind, "editorOpen" | "editorReload">,
    connectionId: string,
    path: string,
  ) {
    const result = options.fileController.beginOpenRequest(kind, connectionId, path);
    if (result.kind === "notConnected") {
      options.setStatus("Not connected");
      return null;
    }
    if (result.kind === "missingPath") {
      options.setStatus("No file to open");
      return null;
    }
    return result.request;
  }

  async function readEditorFile(request: OpenFileRequest): Promise<EditorFileLoadResult> {
    try {
      const result = await options.openFile(request.connectionId, request.path);
      const outcome = options.fileController.resolveEditorOpen(
        request,
        options.getConnection().connectionId,
        result,
      );
      if (outcome.kind === "stale") {
        return { kind: "stale" };
      }

      applyEditorResult(request, outcome.result, outcome.activation);
      return {
        kind: "loaded",
        result: outcome.result,
        activation: outcome.activation,
      };
    } catch (error) {
      const failure = options.fileController.resolveOpenFailure(
        request,
        options.getConnection().connectionId,
      );
      if (failure.kind === "stale") {
        return { kind: "stale" };
      }
      return {
        kind: "failed",
        message: openFileErrorMessage(error),
        activation: failure.activation,
      };
    }
  }

  function applyEditorResult(
    request: OpenFileRequest,
    result: OpenFileResult,
    activation: "foreground" | "background",
  ) {
    if (request.kind === "editorReload") {
      options.fileController.invalidateRemoteChangeRequests();
      options.resetLargeFile();
      options.fileController.reloadActiveEditor(result);
      return;
    }

    const registry = getWorkspace().registry;
    options.syncActiveEditorLiveText();
    if (activation === "background" && registry.sessionsById[registry.activeSessionId]) {
      options.fileController.openEditorResult(result, { activate: false });
      return;
    }
    options.fileController.invalidateRemoteChangeRequests();
    options.fileController.openEditorResult(result);
  }

  function intentState() {
    const session = fileWorkspaceActiveSession(getWorkspace());
    return {
      activePath: session.path,
      activeMode: session.mode,
      dirty: session.dirty,
    };
  }

  function answerLargeFilePrompt(choice: LargeFileChoice) {
    const pending = pendingLargeFileChoice;
    if (!pending) {
      return false;
    }

    pendingLargeFileChoice = null;
    setState({ ...getState(), largeFilePrompt: null });
    pending.resolve(choice);
    return true;
  }

  function requestLargeFileChoice(prompt: LargeFilePromptState) {
    let resolveChoice!: (choice: LargeFileChoice) => void;
    const promise = new Promise<LargeFileChoice>((resolve) => {
      resolveChoice = resolve;
    });
    pendingLargeFileChoice = { resolve: resolveChoice };
    setState({ ...getState(), largeFilePrompt: prompt });
    return promise;
  }

  function reset() {
    const pending = pendingLargeFileChoice;
    pendingLargeFileChoice = null;
    setState({
      generation: getState().generation + 1,
      resolvingLargeFileChoice: false,
      largeFilePrompt: null,
    });
    pending?.resolve("cancel");
  }

  function isConnectionCurrent(connectionId: string) {
    return Boolean(connectionId) && options.getConnection().connectionId === connectionId;
  }

  function openFileErrorMessage(error: unknown) {
    const message = options.errorMessage(error);
    switch (commandErrorKind(error)) {
      case "binaryFile":
        return `Binary file blocked: ${message}`;
      case "unsupportedEncoding":
        return `Unsupported encoding: ${message}`;
      default:
        return message;
    }
  }

  return {
    selectFile,
    openWithViewer,
    openAgentFileLink,
    openEditor,
    openCreatedFile,
    reloadEditorFile,
    answerLargeFilePrompt,
    reset,
  };
}

function remotePathName(path: string) {
  return path.split("/").filter(Boolean).at(-1) || path;
}

function commandErrorKind(error: unknown) {
  if (error && typeof error === "object" && "kind" in error) {
    return String((error as { kind: unknown }).kind);
  }
  return "";
}
