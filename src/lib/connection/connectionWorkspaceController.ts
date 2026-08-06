import type {
  AppInfo,
  ConnectAttemptFinished,
  RemoteEntry,
  SshHost,
} from "../api/api";
import type {
  AppOperationKind,
  AppOperationToken,
} from "../app/appOperation";
import {
  applyDirectoryLoadSuccess,
  beginDirectoryLoad,
  connectDirectorySession,
  createDirectorySession,
  resetDirectorySession,
  resolveDirectoryLoadFailure,
  type DirectorySession,
} from "../directory/directorySession";
import {
  beginDirectoryRefreshAfterMutation,
  type DirectoryMutation,
} from "../directory/directoryMutationWorkflow";
import {
  applyConnectAttemptStarted,
  beginConnectionTransition,
  beginDisconnect,
  beginStopConnect,
  canStopConnecting,
  createConnectionWorkflowState,
  resolveConnectAttemptFailure,
  resolveConnectAttemptFinished,
  resolveStopConnect,
  resolveStopConnectFailure,
  type ConnectRunRequest,
  type ConnectStartRequest,
  type ConnectionWorkflowState,
} from "./connectionWorkflow";

export type ConnectionWorkspaceState = {
  appInfo: AppInfo;
  hosts: SshHost[];
  selectedHost: string;
  connectedHostAlias: string;
  directory: DirectorySession;
  directoryOperationGeneration: number;
  directoryOperation: DirectoryOperation | null;
  workflow: ConnectionWorkflowState;
};

export type DirectoryOperation = {
  kind: "loading";
  generation: number;
  path: string;
};

export type ConnectionWorkspaceControllerOptions = {
  getWorkspace: () => ConnectionWorkspaceState;
  setWorkspace: (state: ConnectionWorkspaceState) => void;
  getBusy: () => boolean;
  setStatus: (message: string) => void;
  resolveDirtyBefore: (actionLabel: string) => Promise<boolean>;
  startOperation: (
    kind: AppOperationKind,
    label?: string,
  ) => AppOperationToken | null;
  replaceOperation: (
    token: AppOperationToken | null,
    kind: AppOperationKind,
    label?: string,
  ) => AppOperationToken | null;
  finishOperation: (token: AppOperationToken | null) => boolean;
  getAppInfo: () => Promise<AppInfo>;
  listSshHosts: () => Promise<SshHost[]>;
  startConnectHost: (hostAlias: string) => Promise<{ attemptId: string }>;
  runConnectHost: (attemptId: string) => Promise<ConnectAttemptFinished>;
  cancelConnectHost: (attemptId: string) => Promise<boolean>;
  disconnectHost: (connectionId: string) => Promise<boolean>;
  listDir: (connectionId: string, path: string) => Promise<RemoteEntry[]>;
  onConnectionReset: () => void;
  onConnectionEstablished: () => void;
  errorMessage?: (error: unknown) => string;
};

export type ConnectionWorkspaceController = {
  initialize: () => Promise<void>;
  selectHost: (hostAlias: string) => void;
  connectSelectedHost: () => Promise<void>;
  stopConnecting: () => Promise<void>;
  disconnectCurrentHost: () => Promise<void>;
  loadDirectory: (path: string) => Promise<boolean>;
  refreshDirectory: () => Promise<boolean>;
  loadChildren: (path: string) => Promise<RemoteEntry[]>;
  refreshAfterMutation: (mutation: DirectoryMutation) => Promise<void>;
};

export function createConnectionWorkspaceState(): ConnectionWorkspaceState {
  return {
    appInfo: { name: "vcode", version: "0.1.0" },
    hosts: [],
    selectedHost: "",
    connectedHostAlias: "",
    directory: createDirectorySession(),
    directoryOperationGeneration: 0,
    directoryOperation: null,
    workflow: createConnectionWorkflowState(),
  };
}

export function connectionWorkspaceCanStop(state: ConnectionWorkspaceState) {
  return canStopConnecting(state.workflow);
}

export function connectionWorkspaceDirectoryBusy(state: ConnectionWorkspaceState) {
  return state.directoryOperation !== null;
}

export function createConnectionWorkspaceController(
  options: ConnectionWorkspaceControllerOptions,
): ConnectionWorkspaceController {
  let operationToken: AppOperationToken | null = null;
  const errorMessage = options.errorMessage ?? defaultErrorMessage;

  function getWorkspace() {
    return options.getWorkspace();
  }

  function setWorkspace(state: ConnectionWorkspaceState) {
    options.setWorkspace(state);
  }

  function updateWorkspace(
    update: (state: ConnectionWorkspaceState) => ConnectionWorkspaceState,
  ) {
    setWorkspace(update(getWorkspace()));
  }

  function setWorkflow(workflow: ConnectionWorkflowState) {
    updateWorkspace((state) => ({ ...state, workflow }));
  }

  function finishConnectionOperation() {
    options.finishOperation(operationToken);
    operationToken = null;
  }

  function beginDirectoryOperation(path: string) {
    const workspace = getWorkspace();
    if (workspace.directoryOperation) {
      options.setStatus("Wait for the current directory operation");
      return null;
    }

    const operation = {
      kind: "loading" as const,
      generation: workspace.directoryOperationGeneration + 1,
      path,
    };
    updateWorkspace((state) => ({
      ...state,
      directoryOperationGeneration: operation.generation,
      directoryOperation: operation,
    }));
    return operation;
  }

  function finishDirectoryOperation(operation: DirectoryOperation | null) {
    if (!operation) {
      return false;
    }
    const workspace = getWorkspace();
    if (
      workspace.directoryOperation?.kind !== operation.kind
      || workspace.directoryOperationGeneration !== operation.generation
    ) {
      return false;
    }

    updateWorkspace((state) => ({ ...state, directoryOperation: null }));
    return true;
  }

  function connectionBusy() {
    return options.getBusy() || connectionWorkspaceDirectoryBusy(getWorkspace());
  }

  function resetActiveConnection() {
    updateWorkspace((state) => ({
      ...state,
      connectedHostAlias: "",
      directory: resetDirectorySession(state.directory),
      directoryOperationGeneration: state.directoryOperationGeneration + 1,
      directoryOperation: null,
    }));
    options.onConnectionReset();
  }

  async function initialize() {
    try {
      const appInfo = await options.getAppInfo();
      const hosts = await options.listSshHosts();
      updateWorkspace((state) => ({
        ...state,
        appInfo,
        hosts,
        selectedHost: hosts[0]?.alias ?? "",
      }));
      options.setStatus(hosts.length > 0 ? "Ready" : "No SSH hosts");
    } catch (error) {
      options.setStatus(errorMessage(error));
    }
  }

  function selectHost(hostAlias: string) {
    updateWorkspace((state) => ({ ...state, selectedHost: hostAlias }));
  }

  async function connectSelectedHost() {
    const initial = getWorkspace();
    if (!initial.selectedHost || connectionBusy()) {
      return;
    }

    if (!(await options.resolveDirtyBefore("connecting to another host"))) {
      return;
    }

    const current = getWorkspace();
    const transition = beginConnectionTransition(
      current.workflow,
      current.directory.connectionId,
      current.connectedHostAlias,
      current.selectedHost,
    );
    if (transition.kind === "missingHost") {
      return;
    }

    const connect = transition.request.connect;
    let activeRequest: ConnectStartRequest | ConnectRunRequest = connect;
    const disconnect = transition.request.disconnect;
    const startedOperation = options.startOperation(
      disconnect ? "disconnecting" : "connecting",
      disconnect
        ? `disconnecting from ${disconnect.hostAlias}`
        : `connecting to ${connect.hostAlias}`,
    );
    if (!startedOperation) {
      return;
    }

    operationToken = startedOperation;
    setWorkflow(transition.state);

    try {
      if (disconnect) {
        options.setStatus(`Disconnecting from ${disconnect.hostAlias}`);
        await options.disconnectHost(disconnect.connectionId);
        resetActiveConnection();

        const connectingOperation = options.replaceOperation(
          operationToken,
          "connecting",
          `connecting to ${connect.hostAlias}`,
        );
        if (!connectingOperation) {
          throw new Error("Connection switch was interrupted");
        }
        operationToken = connectingOperation;
      }

      options.setStatus(`Connecting to ${connect.hostAlias}`);
      const result = await options.startConnectHost(connect.hostAlias);
      const started = applyConnectAttemptStarted(
        getWorkspace().workflow,
        connect,
        result.attemptId,
      );
      if (started.kind === "stale") {
        return;
      }

      setWorkflow(started.state);
      activeRequest = started.request;
      options.setStatus(`Connecting to ${started.request.hostAlias}`);

      const outcome = await options.runConnectHost(started.request.attemptId);
      await handleConnectAttemptFinished(outcome, started.request);
    } catch (error) {
      const failure = resolveConnectAttemptFailure(getWorkspace().workflow, activeRequest);
      if (failure.kind === "stale") {
        return;
      }

      setWorkflow(failure.state);
      finishConnectionOperation();
      options.setStatus(errorMessage(error));
    }
  }

  async function stopConnecting() {
    const workspace = getWorkspace();
    const stop = beginStopConnect(workspace.workflow);
    if (stop.kind === "notConnecting") {
      return;
    }

    if (stop.kind === "alreadyStopping") {
      options.setStatus("Connection stop already in progress");
      return;
    }

    const hostAlias = stop.request.hostAlias || workspace.selectedHost;
    const stoppingOperation = options.replaceOperation(
      operationToken,
      "stoppingConnection",
      `stopping connection to ${hostAlias}`,
    );
    if (!stoppingOperation) {
      return;
    }

    operationToken = stoppingOperation;
    setWorkflow(stop.state);
    options.setStatus(`Stopping connection to ${hostAlias}`);

    try {
      const canceled = await options.cancelConnectHost(stop.request.attemptId);
      const outcome = resolveStopConnect(getWorkspace().workflow, stop.request, canceled);
      if (outcome.kind === "stale") {
        return;
      }

      setWorkflow(outcome.state);
      if (outcome.kind === "stopped") {
        finishConnectionOperation();
        options.setStatus(`Stopped connecting to ${outcome.hostAlias}`);
        return;
      }

      const finishingOperation = options.replaceOperation(
        operationToken,
        "finishingConnection",
        `finishing connection to ${outcome.hostAlias}`,
      );
      if (finishingOperation) {
        operationToken = finishingOperation;
      }
      options.setStatus(`Connection to ${outcome.hostAlias} already finished; waiting for result`);
    } catch (error) {
      const failure = resolveStopConnectFailure(getWorkspace().workflow, stop.request);
      if (failure.kind === "stale") {
        return;
      }

      setWorkflow(failure.state);
      const connectingOperation = options.replaceOperation(
        operationToken,
        "connecting",
        `connecting to ${hostAlias}`,
      );
      if (connectingOperation) {
        operationToken = connectingOperation;
      }
      options.setStatus(errorMessage(error));
    }
  }

  async function disconnectCurrentHost() {
    const workspace = getWorkspace();
    if (!workspace.directory.connectionId || connectionBusy()) {
      return;
    }

    if (!(await options.resolveDirtyBefore("disconnecting"))) {
      return;
    }

    const current = getWorkspace();
    const disconnect = beginDisconnect(
      current.directory.connectionId,
      current.connectedHostAlias || current.selectedHost,
    );
    if (disconnect.kind === "notConnected") {
      return;
    }

    const token = options.startOperation(
      "disconnecting",
      `disconnecting from ${disconnect.request.hostAlias}`,
    );
    if (!token) {
      return;
    }

    options.setStatus(`Disconnecting from ${disconnect.request.hostAlias}`);

    try {
      await options.disconnectHost(disconnect.request.connectionId);
      resetActiveConnection();
      options.setStatus(`Disconnected from ${disconnect.request.hostAlias}`);
    } catch (error) {
      options.setStatus(errorMessage(error));
    } finally {
      options.finishOperation(token);
    }
  }

  async function handleConnectAttemptFinished(
    payload: ConnectAttemptFinished,
    request: ConnectRunRequest,
  ) {
    const outcome = resolveConnectAttemptFinished(getWorkspace().workflow, request, payload);
    if (outcome.kind === "stale") {
      return;
    }

    setWorkflow(outcome.state);
    finishConnectionOperation();

    if (outcome.kind === "connected") {
      updateWorkspace((state) => ({
        ...state,
        connectedHostAlias: outcome.hostAlias,
        directory: connectDirectorySession(
          state.directory,
          outcome.connectionId,
          outcome.rootPath,
        ),
      }));
      options.onConnectionEstablished();
      options.setStatus(`Connected to ${outcome.hostAlias}`);
      await loadDirectory(outcome.rootPath);
      return;
    }

    if (outcome.kind === "canceled") {
      options.setStatus(
        outcome.hostAlias ? `Stopped connecting to ${outcome.hostAlias}` : "Connection stopped",
      );
      return;
    }

    options.setStatus(outcome.message);
  }

  async function loadDirectory(path: string) {
    if (options.getBusy()) {
      return false;
    }

    const directoryOperation = beginDirectoryOperation(path);
    if (!directoryOperation) {
      return false;
    }

    const load = beginDirectoryLoad(getWorkspace().directory, path);
    if (load.kind === "notConnected") {
      options.setStatus("Not connected");
      finishDirectoryOperation(directoryOperation);
      return false;
    }

    updateWorkspace((state) => ({ ...state, directory: load.session }));
    options.setStatus(`Loading ${path}`);

    try {
      const entries = await options.listDir(load.request.connectionId, load.request.path);
      const result = applyDirectoryLoadSuccess(
        getWorkspace().directory,
        load.request,
        entries,
      );
      if (result.kind === "stale") {
        return false;
      }

      updateWorkspace((state) => ({ ...state, directory: result.session }));
      options.setStatus(`${entries.length} entries`);
      return true;
    } catch (error) {
      if (resolveDirectoryLoadFailure(getWorkspace().directory, load.request).kind === "stale") {
        return false;
      }

      options.setStatus(errorMessage(error));
      return false;
    } finally {
      finishDirectoryOperation(directoryOperation);
    }
  }

  function refreshDirectory() {
    return loadDirectory(getWorkspace().directory.currentPath);
  }

  async function loadChildren(path: string) {
    const requestConnectionId = getWorkspace().directory.connectionId;
    if (!requestConnectionId) {
      throw new Error("Not connected");
    }

    const entries = await options.listDir(requestConnectionId, path);
    if (getWorkspace().directory.connectionId !== requestConnectionId) {
      throw new Error(`Connection changed while loading ${path}`);
    }

    return entries;
  }

  async function refreshAfterMutation(mutation: DirectoryMutation) {
    const plan = beginDirectoryRefreshAfterMutation(getWorkspace().directory, mutation);
    if (plan.kind === "notConnected") {
      throw new Error("Not connected");
    }

    updateWorkspace((state) => ({ ...state, directory: plan.session }));
    if (plan.kind === "markChanged") {
      return;
    }

    const entries = await options.listDir(plan.request.connectionId, plan.request.path);
    const result = applyDirectoryLoadSuccess(
      getWorkspace().directory,
      plan.request,
      entries,
    );
    if (result.kind === "loaded") {
      updateWorkspace((state) => ({ ...state, directory: result.session }));
    }
  }

  return {
    initialize,
    selectHost,
    connectSelectedHost,
    stopConnecting,
    disconnectCurrentHost,
    loadDirectory,
    refreshDirectory,
    loadChildren,
    refreshAfterMutation,
  };
}

function defaultErrorMessage(error: unknown) {
  if (typeof error === "string") {
    return error;
  }

  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }

  return error instanceof Error ? error.message : String(error);
}
