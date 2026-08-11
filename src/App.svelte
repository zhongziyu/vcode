<script lang="ts">
  import { onMount, tick } from "svelte";
  import { Channel } from "@tauri-apps/api/core";
  import { listen } from "@tauri-apps/api/event";
  import { getCurrentWindow } from "@tauri-apps/api/window";
  import {
    Bot,
    Download as DownloadIcon,
    Power,
    RefreshCw,
    Server,
    Settings,
    Square,
  } from "lucide-svelte";
  import Editor from "./lib/editor/Editor.svelte";
  import EditorToolbar from "./lib/editor/EditorToolbar.svelte";
  import AgentPanel from "./lib/agent/AgentPanel.svelte";
  import DownloadsPanel from "./lib/downloads/DownloadsPanel.svelte";
  import FileTree from "./lib/tree/FileTree.svelte";
  import LargeFileViewer from "./lib/large-file/LargeFileViewer.svelte";
  import PreviewHost from "./lib/preview/PreviewHost.svelte";
  import StatusBar from "./lib/status/StatusBar.svelte";
  import TerminalPanel from "./lib/terminal/TerminalPanel.svelte";
  import CreateEntryDialog from "./lib/dialogs/CreateEntryDialog.svelte";
  import DeleteEntryDialog from "./lib/dialogs/DeleteEntryDialog.svelte";
  import DirtyChangesDialog from "./lib/dialogs/DirtyChangesDialog.svelte";
  import LargeFileDialog from "./lib/dialogs/LargeFileDialog.svelte";
  import RenameEntryDialog from "./lib/dialogs/RenameEntryDialog.svelte";
  import SaveConflictDialog from "./lib/dialogs/SaveConflictDialog.svelte";
  import {
    cancelConnectHost,
    cancelDeleteTask,
    confirmDeleteTask,
    createDir,
    createFile,
    deleteEntry,
    detectRemoteCodex,
    drainAgentOutput,
    cancelDownloadTask,
    dismissDeleteTask,
    dismissDownloadTask,
    disconnectHost,
    drainTerminalOutput,
    getAppInfo,
    getDeleteTask,
    getDownloadTask,
    listDir,
    listSshHosts,
    openDownloadFolder,
    openFile,
    readRemoteByteRange,
    readFileWindow,
    readRemoteSnapshot,
    readNpyPreview,
    readTorchPreview,
    readTorchTensorPreview,
    readWorkbookPreview,
    renameEntry,
    resizeTerminal,
    runConnectHost,
    saveFile,
    statPath,
    startAgentSession,
    startDeleteEntry,
    startDownloadEntry,
    startConnectHost,
    startTerminal,
    stopTerminal,
    writeAgentSession,
    writeTerminal,
    type AgentOutput,
    type RemoteEntry,
    type TerminalOutput,
  } from "./lib/api/api";
  import {
    commandErrorMessage as errorMessage,
    openFileCommandErrorMessage as openFileErrorMessage,
  } from "./lib/api/commandError";
  import type { DirectoryChange } from "./lib/tree/fileTreeTypes";
  import {
    createDeleteWorkspaceController,
    createDeleteWorkspaceState,
    createDeleteWorkspaceViewState,
    type DeleteWorkspaceState,
    type DeleteWorkspaceViewState,
  } from "./lib/tree/deleteWorkspaceController";
  import {
    createDownloadWorkspaceController,
    createDownloadWorkspaceState,
    createDownloadWorkspaceViewState,
    type DownloadWorkspaceState,
    type DownloadWorkspaceViewState,
  } from "./lib/downloads/downloadWorkspaceController";
  import {
    createLargeFileViewerState,
    type LargeFileViewerState,
  } from "./lib/large-file/largeFileViewModel";
  import {
    createLargeFileWorkspaceController,
    createLargeFileWorkspaceState,
    largeFileWorkspaceBusy,
    type LargeFileWorkspaceState,
  } from "./lib/large-file/largeFileWorkspaceController";
  import { formatBytes } from "./lib/shared/format";
  import { parentRemotePath } from "./lib/shared/remotePath";
  import type { FileSession } from "./lib/active-file/fileSession";
  import {
    type FileSessionId,
    type FileSessionRegistryState,
  } from "./lib/active-file/fileSessionRegistry";
  import {
    createFileWorkspaceController,
    createFileWorkspaceState,
    fileWorkspaceActiveSession,
    fileWorkspaceEditorText,
    fileWorkspaceLastSaveFailure,
    fileWorkspaceRemoteChangeNotice,
    type FileWorkspaceState,
  } from "./lib/active-file/fileWorkspaceController";
  import {
    createFileViewCoordinator,
  } from "./lib/active-file/fileViewCoordinator";
  import {
    activePreviewRecord,
    createPreviewWorkspaceController,
    createPreviewWorkspaceState,
  } from "./lib/preview/previewWorkspaceController";
  import type {
    PreviewRecord,
    PreviewWorkspaceState,
  } from "./lib/preview/previewTypes";
  import type { SaveRetryState } from "./lib/save/saveWorkflow";
  import { isWorkbookEntry } from "./lib/documents/documentRouter";
  import {
    createFilePersistenceController,
    createFilePersistenceState,
    filePersistenceBusy,
    type FilePersistenceState,
  } from "./lib/save/filePersistenceController";
  import {
    createDirtyFileController,
    createDirtyFileState,
    type DirtyFileState,
  } from "./lib/save/dirtyFileController";
  import {
    createEntryMutationController,
    createEntryMutationState,
    type EntryMutationState,
  } from "./lib/tree/entryMutationController";
  import {
    beginFileMutationOperation,
    createFileMutationOperationState,
    fileMutationOperationBusy,
    finishFileMutationOperation,
    resetFileMutationOperation,
  } from "./lib/tree/fileMutationOperation";
  import {
    createEditorToolbarState,
    type EditorToolbarState,
  } from "./lib/editor/editorToolbarModel";
  import {
    createLayoutWorkspaceController,
    createLayoutWorkspaceState,
    type LayoutRect,
    type LayoutWorkspaceState,
  } from "./lib/layout/layoutWorkspaceController";
  import {
    createStatusBarState,
    type StatusBarState,
  } from "./lib/status/statusBarModel";
  import {
    connectionWorkspaceCanStop,
    connectionWorkspaceDirectoryBusy,
    createConnectionWorkspaceController,
    createConnectionWorkspaceState,
    type ConnectionWorkspaceState,
  } from "./lib/connection/connectionWorkspaceController";
  import {
    createConnectionDependentResetCoordinator,
  } from "./lib/connection/connectionDependentResetCoordinator";
  import {
    createAppOperationState,
    isAppOperationBusy,
    type AppOperationState,
  } from "./lib/app/appOperation";
  import {
    createAppOperationController,
  } from "./lib/app/appOperationController";
  import {
    createFileOpenController,
    createFileOpenState,
    type FileOpenState,
  } from "./lib/open-file/fileOpenController";
  import { createAppLifecycleController } from "./lib/app/appLifecycleController";
  import {
    createTerminalWorkspaceState,
    type TerminalWorkspaceState,
  } from "./lib/terminal/terminalWorkspaceModel";
  import { createTerminalWorkspaceController } from "./lib/terminal/terminalWorkspaceController";
  import { createAgentProcessController } from "./lib/agent/agentProcessController";
  import { createAgentProtocolController } from "./lib/agent/agentProtocolController";
  import {
    createAgentWorkspaceState,
    type AgentWorkspaceState,
  } from "./lib/agent/agentWorkspaceModel";
  import {
    agentPanelThreadSettings,
    createAgentPanelController,
    createAgentPanelState,
    type AgentPanelState,
  } from "./lib/agent/agentPanelController";

  let connectionWorkspace: ConnectionWorkspaceState = createConnectionWorkspaceState();
  let appInfo = connectionWorkspace.appInfo;
  let hosts = connectionWorkspace.hosts;
  let selectedHost = connectionWorkspace.selectedHost;
  let connectionId = connectionWorkspace.directory.connectionId;
  let currentPath = connectionWorkspace.directory.currentPath;
  let entries: RemoteEntry[] = connectionWorkspace.directory.entries;
  let directoryChange: DirectoryChange | null = connectionWorkspace.directory.directoryChange;
  let canGoUp = false;
  let appOperation: AppOperationState = createAppOperationState();
  let canStopConnection = false;
  let status = "Idle";
  const appOperationController = createAppOperationController({
    getState: () => appOperation,
    setState: (nextOperation) => {
      appOperation = nextOperation;
    },
    setStatus: (message) => {
      status = message;
    },
  });
  let fileWorkspace: FileWorkspaceState = createFileWorkspaceState();
  let fileOpenState: FileOpenState = createFileOpenState();
  let filePersistenceState: FilePersistenceState = createFilePersistenceState();
  let dirtyFileState: DirtyFileState = createDirtyFileState();
  let previewWorkspace: PreviewWorkspaceState = createPreviewWorkspaceState();
  let terminalWorkspace: TerminalWorkspaceState = createTerminalWorkspaceState();
  let fileTreeRefreshVersion = 0;
  let agentWorkspace: AgentWorkspaceState = createAgentWorkspaceState();
  let agentPanelState: AgentPanelState = createAgentPanelState();
  let connectionResetCoordinator: ReturnType<
    typeof createConnectionDependentResetCoordinator
  >;
  const terminalController = createTerminalWorkspaceController({
    getWorkspace: () => terminalWorkspace,
    setWorkspace: (nextWorkspace) => {
      terminalWorkspace = nextWorkspace;
    },
    getConnection: remoteProcessConnectionSnapshot,
    setStatus: (message) => {
      status = message;
    },
    createOutputChannel: (_sessionId, _requestId, onOutput) => (
      new Channel<TerminalOutput>((payload) => {
        onOutput(payload);
      })
    ),
    startTerminal,
    stopTerminal,
    resizeTerminal,
    drainTerminalOutput,
    writeTerminal,
    getDefaultCwd: () => currentPath || ".",
    setTimeout: (callback, delayMs) => window.setTimeout(callback, delayMs),
    clearTimeout: (timerId) => {
      window.clearTimeout(timerId as ReturnType<typeof window.setTimeout>);
    },
    errorMessage,
  });
  let dirtyFileController: ReturnType<typeof createDirtyFileController>;
  const connectionController = createConnectionWorkspaceController({
    getWorkspace: () => connectionWorkspace,
    setWorkspace: (nextWorkspace) => {
      connectionWorkspace = nextWorkspace;
    },
    getBusy: () => appOperationController.isBusy()
      || filePersistenceBusy(filePersistenceState)
      || fileMutationOperationBusy(fileMutationOperationState),
    setStatus: (message) => {
      status = message;
    },
    resolveDirtyBefore: (actionLabel) =>
      dirtyFileController.resolveAllBefore(actionLabel),
    startOperation: appOperationController.start,
    replaceOperation: appOperationController.replace,
    finishOperation: appOperationController.finish,
    getAppInfo,
    listSshHosts,
    startConnectHost,
    runConnectHost,
    cancelConnectHost,
    disconnectHost,
    listDir,
    onConnectionReset: () => connectionResetCoordinator.reset(),
    onConnectionEstablished: () => {
      terminalController.syncConnection();
      fileViewCoordinator.clear();
    },
    errorMessage,
  });
  let fileSessionRegistry: FileSessionRegistryState = fileWorkspace.registry;
  let fileSession: FileSession = fileWorkspaceActiveSession(fileWorkspace);
  let remoteChangeNotice = fileWorkspaceRemoteChangeNotice(fileWorkspace);
  let lastSaveFailure: SaveRetryState | null = fileWorkspaceLastSaveFailure(fileWorkspace);
  let editorToolbarState: EditorToolbarState = createEditorToolbarState({
    session: fileSession,
    connected: false,
    busy: false,
    checkingRemoteChange: false,
    remoteChangeNotice: { kind: "unknown" },
    lastSaveFailure: null,
  });
  let statusBarState: StatusBarState = createStatusBarState({
    selectedHost,
    currentPath,
    entryCount: 0,
    session: fileSession,
    largeViewMode: "page",
    largeFileWindow: null,
    largeFilePageIndex: 1,
    streamOffset: 0,
    streamBufferBytes: 0,
    status,
  });
  let editorText = fileSession.editorText;
  let activeSessionId = fileSessionRegistry.activeSessionId;
  let activePath = fileSession.path;
  let activeMetadata = fileSession.metadata;
  let activeMode = fileSession.mode;
  let largeFileViewerState: LargeFileViewerState = createLargeFileViewerState({
    result: null,
    busy: false,
    mode: "page",
    pageIndex: 1,
    metadata: null,
    streamChunks: [],
    streamRunning: false,
    streamFollow: true,
    streamPolling: false,
    streamBufferBytes: 0,
    streamOffset: 0,
    streamDroppedBytes: 0,
    streamSkippedBytes: 0,
    streamEncoding: "utf8",
    scrollTarget: "none",
    scrollRequest: 0,
  });
  let largeFileWorkspace: LargeFileWorkspaceState = createLargeFileWorkspaceState();
  let largeViewMode = largeFileWorkspace.mode;
  let largeFileWindow = largeFileWorkspace.window;
  let largeFilePageIndex = largeFileWorkspace.pageIndex;
  let largeFileScrollTarget = largeFileWorkspace.scrollTarget;
  let largeFileScrollRequest = largeFileWorkspace.scrollRequest;
  let dirty = fileSession.dirty;
  let busy = false;
  let checkingRemoteChange = filePersistenceState.checkingRemoteChange;
  let entryMutationState: EntryMutationState = createEntryMutationState();
  let fileMutationOperationState = createFileMutationOperationState();
  let deleteWorkspace: DeleteWorkspaceState = createDeleteWorkspaceState();
  let deleteWorkspaceView: DeleteWorkspaceViewState = createDeleteWorkspaceViewState(
    deleteWorkspace,
  );
  let downloadWorkspace: DownloadWorkspaceState = createDownloadWorkspaceState();
  let downloadWorkspaceView: DownloadWorkspaceViewState = createDownloadWorkspaceViewState(
    downloadWorkspace,
  );
  let editorComponent: { getText: () => string } | null = null;
  let editorDocumentVersion = fileSession.editorDocumentVersion;
  let editorSessionIds: FileSessionId[] = [];
  let activeEditorSessionId = "";
  let activeEditorPath = "";
  let activeEditorText = "";
  let activeEditorDocumentVersion = 0;
  let activePreview: PreviewRecord | null = null;
  let workspaceElement: HTMLElement | null = null;
  let editorPaneElement: HTMLElement | null = null;
  let downloadsMenuElement: HTMLDivElement | null = null;
  let layoutWorkspace: LayoutWorkspaceState = createLayoutWorkspaceState();
  let sidebarWidth = layoutWorkspace.sidebarWidth;
  let resizingSidebar = false;
  let agentPanelWidth = layoutWorkspace.agentPanelWidth;
  let resizingAgentPanel = false;
  let terminalHeight = layoutWorkspace.terminalHeight;
  let resizingTerminal = false;

  const layoutController = createLayoutWorkspaceController({
    getState: () => layoutWorkspace,
    setState: (nextWorkspace) => {
      layoutWorkspace = nextWorkspace;
    },
    getWorkspaceRect: () => elementLayoutRect(
      workspaceElement,
      window.innerWidth,
      window.innerHeight,
    ),
    getEditorPaneRect: () => elementLayoutRect(
      editorPaneElement,
      window.innerWidth,
      window.innerHeight,
    ),
    getAgentVisible: () => agentWorkspace.visible,
    getEventTarget: () => window,
    readStoredValue: (key) => window.localStorage.getItem(key),
    writeStoredValue: (key, value) => window.localStorage.setItem(key, value),
  });

  let largeFileController: ReturnType<typeof createLargeFileWorkspaceController>;
  let fileViewCoordinator: ReturnType<typeof createFileViewCoordinator>;
  let previewController: ReturnType<typeof createPreviewWorkspaceController>;
  const fileController = createFileWorkspaceController({
    getWorkspace: () => fileWorkspace,
    setWorkspace: (nextWorkspace) => {
      fileWorkspace = nextWorkspace;
    },
    onActiveSessionChanged: (_previousSession, nextSession) => {
      fileViewCoordinator?.syncActiveSession(nextSession);
    },
    onSessionsRemoved: (sessions) => {
      previewController?.removeSessions(sessions.map(({ sessionId }) => sessionId));
    },
  });
  previewController = createPreviewWorkspaceController({
    getWorkspace: () => previewWorkspace,
    setWorkspace: (nextWorkspace) => {
      previewWorkspace = nextWorkspace;
    },
    getConnection: () => ({
      connectionId: connectionWorkspace.directory.connectionId,
      busy: appOperationController.isBusy()
        || filePersistenceBusy(filePersistenceState)
        || fileMutationOperationBusy(fileMutationOperationState),
    }),
    getSession: (sessionId) => fileWorkspace.registry.sessionsById[sessionId] ?? null,
    getActiveSessionId: () => fileWorkspace.registry.activeSessionId,
    fileController,
    statPath,
    readRemoteSnapshot,
    readRemoteByteRange,
    readNpyPreview,
    readTorchPreview,
    readTorchTensorPreview,
    readWorkbookPreview,
    createObjectUrl: (bytes, mimeType) => {
      const buffer = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer;
      return URL.createObjectURL(new Blob([buffer], { type: mimeType }));
    },
    revokeObjectUrl: (objectUrl) => URL.revokeObjectURL(objectUrl),
    setStatus: (message) => {
      status = message;
    },
    errorMessage,
  });
  largeFileController = createLargeFileWorkspaceController({
    getWorkspace: () => largeFileWorkspace,
    setWorkspace: (nextWorkspace) => {
      largeFileWorkspace = nextWorkspace;
    },
    getContext: () => {
      const activeSession = fileWorkspaceActiveSession(fileWorkspace);
      return {
        connectionId: connectionWorkspace.directory.connectionId,
        activePath: activeSession.path,
        activeMode: activeSession.mode,
        activeMetadata: activeSession.metadata,
        busy: appOperationController.isBusy()
          || filePersistenceBusy(filePersistenceState)
          || fileMutationOperationBusy(fileMutationOperationState),
      };
    },
    getOpenRequests: () => fileWorkspace.openRequests,
    replaceOpenRequests: fileController.replaceOpenRequests,
    statPath,
    readFileWindow,
    onWindowResult: (result) =>
      fileViewCoordinator.handleLargeFileWindowResult(result),
    updateActiveMetadata: (metadata) =>
      fileViewCoordinator.updateActiveMetadata(metadata),
    setStatus: (message) => {
      status = message;
    },
    errorMessage: openFileErrorMessage,
    setTimeout: (callback, delayMs) => window.setTimeout(callback, delayMs),
    clearTimeout: (timerId) => window.clearTimeout(timerId),
  });
  const fileOpenController = createFileOpenController({
    getState: () => fileOpenState,
    setState: (nextState) => {
      fileOpenState = nextState;
    },
    getWorkspace: () => fileWorkspace,
    fileController,
    getConnection: () => ({
      connectionId: connectionWorkspace.directory.connectionId,
      busy: appOperationController.isBusy()
        || filePersistenceBusy(filePersistenceState)
        || fileMutationOperationBusy(fileMutationOperationState),
    }),
    syncActiveEditorLiveText: () =>
      fileViewCoordinator.syncActiveEditorLiveText(),
    openFile,
    statPath,
    openLargeFile: (entry) => fileViewCoordinator.openLargeFile(entry),
    openPreview: (entry, previewKind) => previewKind === "image"
      ? previewController.openImage(entry)
      : previewKind === "array"
        ? previewController.openArray(entry)
        : previewKind === "torch"
          ? previewController.openTorch(entry)
          : isWorkbookEntry(entry)
            ? previewController.openWorkbook(entry)
            : previewController.openTable(entry),
    resetLargeFile: () => largeFileController.reset(null),
    resolveDirtyBefore: (reason) => dirtyFileController.resolveBefore(reason),
    setStatus: (message) => {
      status = message;
    },
    errorMessage,
  });
  fileViewCoordinator = createFileViewCoordinator({
    getWorkspace: () => fileWorkspace,
    fileController,
    getLargeFileWorkspace: () => largeFileWorkspace,
    largeFileController,
    previewController,
    readEditorText: () => editorComponent?.getText() ?? null,
    afterSessionActivated: tick,
    openEditor: fileOpenController.openEditor,
    isBusy: () => appOperationController.isBusy()
      || filePersistenceBusy(filePersistenceState)
      || fileMutationOperationBusy(fileMutationOperationState),
    setStatus: (message) => {
      status = message;
    },
  });
  const filePersistenceController = createFilePersistenceController({
    getState: () => filePersistenceState,
    setState: (nextState) => {
      filePersistenceState = nextState;
    },
    getWorkspace: () => fileWorkspace,
    fileController,
    getConnection: () => ({
      connectionId: connectionWorkspace.directory.connectionId,
      busy: appOperationController.isBusy()
        || fileMutationOperationBusy(fileMutationOperationState),
    }),
    getActiveEditorText: fileViewCoordinator.currentEditorText,
    syncActiveEditorLiveText: fileViewCoordinator.syncActiveEditorLiveText,
    saveFile,
    statPath,
    activateSession: fileViewCoordinator.activateSession,
    reloadEditorFile: fileOpenController.reloadEditorFile,
    reloadLargeFile: fileViewCoordinator.reloadLargeFile,
    setStatus: (message) => {
      status = message;
    },
    errorMessage,
  });
  dirtyFileController = createDirtyFileController({
    getState: () => dirtyFileState,
    setState: (nextState) => {
      dirtyFileState = nextState;
    },
    getWorkspace: () => fileWorkspace,
    fileController,
    getBusy: () => appOperationController.isBusy()
      || filePersistenceBusy(filePersistenceState)
      || fileMutationOperationBusy(fileMutationOperationState),
    syncActiveEditorLiveText: fileViewCoordinator.syncActiveEditorLiveText,
    activateSession: fileViewCoordinator.activateSession,
    saveFileSession: filePersistenceController.saveFileSession,
    reloadActiveFile: filePersistenceController.reloadActiveFile,
    ensureActiveLargeViewLoaded:
      fileViewCoordinator.ensureActiveLargeViewLoaded,
    setStatus: (message) => {
      status = message;
    },
  });
  const entryMutationController = createEntryMutationController({
    getState: () => entryMutationState,
    setState: (nextState) => {
      entryMutationState = nextState;
    },
    getContext: () => ({
      connectionId: connectionWorkspace.directory.connectionId,
      currentPath: connectionWorkspace.directory.currentPath,
      entries: connectionWorkspace.directory.entries,
      busy: treeBusy,
    }),
    resolveDirtyBeforeRename: dirtyFileController.resolveBeforeRename,
    startOperation: (kind, label) => {
      const result = beginFileMutationOperation(
        fileMutationOperationState,
        kind,
        label,
      );
      if (result.kind === "busy") {
        status = `Wait for ${result.active.label}`;
        return null;
      }
      fileMutationOperationState = result.state;
      return result.token;
    },
    finishOperation: (token) => {
      const result = finishFileMutationOperation(fileMutationOperationState, token);
      if (result.kind === "stale") {
        return false;
      }
      fileMutationOperationState = result.state;
      return true;
    },
    createFile,
    createDir,
    renameEntry,
    refreshAfterCreate: async (parentPath) => {
      await connectionController.refreshAfterMutation({
        kind: "create",
        parentPath,
      });
    },
    refreshAfterRename: async (path) => {
      await connectionController.refreshAfterMutation({ kind: "rename", path });
    },
    openCreatedFile: fileOpenController.openCreatedFile,
    applyRenamedPath: fileViewCoordinator.applyRenamedPath,
    setStatus: (message) => {
      status = message;
    },
    errorMessage,
  });
  const deleteController = createDeleteWorkspaceController({
    getWorkspace: () => deleteWorkspace,
    setWorkspace: (nextWorkspace) => {
      deleteWorkspace = nextWorkspace;
    },
    getContext: () => ({
      connectionId: connectionWorkspace.directory.connectionId,
      busy: treeBusy,
    }),
    resolveDirtyBeforeDeleting: dirtyFileController.resolveBeforeDelete,
    startOperation: (label) => {
      const result = beginFileMutationOperation(
        fileMutationOperationState,
        "deletingEntry",
        label,
      );
      if (result.kind === "busy") {
        status = `Wait for ${result.active.label}`;
        return null;
      }
      fileMutationOperationState = result.state;
      return result.token;
    },
    finishOperation: (token) => {
      const result = finishFileMutationOperation(fileMutationOperationState, token);
      if (result.kind === "stale") {
        return false;
      }
      fileMutationOperationState = result.state;
      return true;
    },
    deleteEntry,
    startDeleteEntry,
    confirmDeleteTask,
    getDeleteTask,
    cancelDeleteTask,
    dismissDeleteTask,
    refreshAfterDelete: async (path) => {
      await connectionController.refreshAfterMutation({ kind: "delete", path });
    },
    applyDeletedPath: fileViewCoordinator.applyDeletedPath,
    setStatus: (message) => {
      status = message;
    },
    errorMessage,
    setTimeout: (callback, delayMs) => window.setTimeout(callback, delayMs),
    clearTimeout: (timerId) => window.clearTimeout(timerId),
  });
  const downloadController = createDownloadWorkspaceController({
    getWorkspace: () => downloadWorkspace,
    setWorkspace: (nextWorkspace) => {
      downloadWorkspace = nextWorkspace;
    },
    getContext: () => ({
      connectionId: connectionWorkspace.directory.connectionId,
      busy: appOperationController.isBusy(),
    }),
    startDownloadEntry,
    getDownloadTask,
    cancelDownloadTask,
    dismissDownloadTask,
    openDownloadFolder,
    setStatus: (message) => {
      status = message;
    },
    errorMessage,
    now: Date.now,
    setTimeout: (callback, delayMs) => window.setTimeout(callback, delayMs),
    clearTimeout: (timerId) => window.clearTimeout(timerId),
  });
  const agentProtocolController = createAgentProtocolController({
    getWorkspace: () => agentWorkspace,
    setWorkspace: (nextWorkspace) => {
      agentWorkspace = nextWorkspace;
    },
    getAppVersion: () => connectionWorkspace.appInfo.version,
    getThreadSettings: () => agentPanelThreadSettings(agentPanelState),
    writeAgentSession,
    setStatus: (message) => {
      status = message;
    },
    errorMessage,
  });
  const agentProcessController = createAgentProcessController({
    getWorkspace: () => agentWorkspace,
    setWorkspace: (nextWorkspace) => {
      agentWorkspace = nextWorkspace;
    },
    getConnection: remoteProcessConnectionSnapshot,
    detectRemoteCodex,
    startAgentSession: (activeConnectionId, cwd, onOutput) => {
      const outputChannel = new Channel<AgentOutput>((payload) => {
        onOutput(payload);
      });
      return startAgentSession(activeConnectionId, cwd, outputChannel);
    },
    drainAgentOutput,
    onSessionStarted: agentProtocolController.bootstrap,
    onOutputApplied: agentProtocolController.handleOutputApplied,
    setStatus: (message) => {
      status = message;
    },
    errorMessage,
  });
  const agentPanelController = createAgentPanelController({
    getState: () => agentPanelState,
    setState: (nextState) => {
      agentPanelState = nextState;
    },
    getWorkspace: () => agentWorkspace,
    setWorkspace: (nextWorkspace) => {
      agentWorkspace = nextWorkspace;
    },
    getContext: () => ({
      connection: remoteProcessConnectionSnapshot(),
      currentPath: connectionWorkspace.directory.currentPath,
    }),
    detectIfNeeded: agentProcessController.detectIfNeeded,
    detectAndStartActive: agentProcessController.detectAndStartActive,
    ensureSessionStarted: agentProcessController.ensureSessionStarted,
    startSession: agentProcessController.startSession,
    refreshSessionDataIfIdle: agentProtocolController.refreshSessionDataIfIdle,
    setStatus: (message) => {
      status = message;
    },
  });
  connectionResetCoordinator = createConnectionDependentResetCoordinator({
    resetEntryMutation: () => {
      entryMutationController.reset();
      fileMutationOperationState = resetFileMutationOperation(fileMutationOperationState);
    },
    resetDeleteWorkspace: deleteController.reset,
    resetDownloadWorkspace: downloadController.resetConnection,
    invalidateAgentPanel: agentPanelController.invalidateConnection,
    resetFileOpen: fileOpenController.reset,
    resetFilePersistence: filePersistenceController.reset,
    resetDirtyFile: dirtyFileController.reset,
    resetTerminalWorkspace: terminalController.resetWorkspace,
    resetAgentProcess: agentProcessController.resetWorkspace,
    clearFileView: fileViewCoordinator.clear,
  });
  const appLifecycleController = createAppLifecycleController({
    eventTarget: window,
    listenEvent: listenAppEvent,
    getAppWindow: () => {
      try {
        return getCurrentWindow();
      } catch {
        return null;
      }
    },
    getDownloadsPanelOpen: () => downloadWorkspace.panelOpen,
    isDownloadsPanelEventTarget: (target) => {
      if (!downloadsMenuElement) {
        return null;
      }
      return target instanceof Node && downloadsMenuElement.contains(target);
    },
    closeDownloadsPanel: downloadController.closePanel,
    toggleTerminalPanel: terminalController.toggleVisibilityOrCreate,
    saveActiveFile: filePersistenceController.saveActiveFile,
    onDeleteTaskProgress: (snapshot) => {
      void deleteController.handleProgress(snapshot);
    },
    onDownloadTaskProgress: (snapshot) => {
      void downloadController.handleProgress(snapshot);
    },
    onTerminalExit: terminalController.handleExit,
    onAgentExit: (payload) => {
      void agentProcessController.handleExit(payload);
    },
    syncActiveEditorLiveText: fileViewCoordinator.syncActiveEditorLiveText,
    hasDirtySessions: dirtyFileController.hasDirtySessions,
    resolveDirtyBeforeClose: () => dirtyFileController.resolveAllBefore(
      "closing the window",
    ),
    initializeConnection: connectionController.initialize,
    mountLayout: layoutController.mount,
    disposeResources: [
      deleteController.dispose,
      downloadController.dispose,
      terminalController.stopAllRecovery,
      previewController.reset,
      layoutController.dispose,
    ],
    setStatus: (message) => {
      status = message;
    },
    errorMessage,
  });

  $: appInfo = connectionWorkspace.appInfo;
  $: hosts = connectionWorkspace.hosts;
  $: selectedHost = connectionWorkspace.selectedHost;
  $: connectionId = connectionWorkspace.directory.connectionId;
  $: currentPath = connectionWorkspace.directory.currentPath;
  $: entries = connectionWorkspace.directory.entries;
  $: directoryChange = connectionWorkspace.directory.directoryChange;
  $: fileSessionRegistry = fileWorkspace.registry;
  $: fileSession = fileWorkspaceActiveSession(fileWorkspace);
  $: activeSessionId = fileSessionRegistry.activeSessionId;
  $: editorText = fileWorkspaceEditorText(fileWorkspace);
  $: remoteChangeNotice = fileWorkspaceRemoteChangeNotice(fileWorkspace);
  $: lastSaveFailure = fileWorkspaceLastSaveFailure(fileWorkspace);
  $: largeViewMode = largeFileWorkspace.mode;
  $: largeFileWindow = largeFileWorkspace.window;
  $: largeFilePageIndex = largeFileWorkspace.pageIndex;
  $: largeFileScrollTarget = largeFileWorkspace.scrollTarget;
  $: largeFileScrollRequest = largeFileWorkspace.scrollRequest;
  $: activePath = fileSession.path;
  $: activeMetadata = fileSession.metadata;
  $: sidebarWidth = layoutWorkspace.sidebarWidth;
  $: agentPanelWidth = layoutWorkspace.agentPanelWidth;
  $: terminalHeight = layoutWorkspace.terminalHeight;
  $: resizingSidebar = layoutWorkspace.activeResize === "sidebar";
  $: resizingAgentPanel = layoutWorkspace.activeResize === "agent";
  $: resizingTerminal = layoutWorkspace.activeResize === "terminal";
  $: if (agentWorkspace.visible) layoutController.reconcile();
  $: activeMode = fileSession.mode;
  $: dirty = fileSession.dirty;
  $: busy = isAppOperationBusy(appOperation);
  $: directoryBusy = connectionWorkspaceDirectoryBusy(connectionWorkspace);
  $: activeFileBusy = filePersistenceBusy(filePersistenceState);
  $: fileMutationBusy = fileMutationOperationBusy(fileMutationOperationState);
  $: connectionBusy = busy || directoryBusy || activeFileBusy || fileMutationBusy;
  $: treeBusy = connectionBusy;
  $: checkingRemoteChange = filePersistenceState.checkingRemoteChange;
  $: editorDocumentVersion = fileSession.editorDocumentVersion;
  $: editorSessionIds = fileSessionRegistry.sessionOrder.filter(
    (sessionId) => fileSessionRegistry.sessionsById[sessionId]?.mode === "editor",
  );
  $: activeEditorSessionId = activeMode === "editor" ? activeSessionId : "";
  $: activeEditorPath = activeMode === "editor" ? activePath : "";
  $: activeEditorText = activeMode === "editor" ? editorText : "";
  $: activeEditorDocumentVersion = activeMode === "editor" ? editorDocumentVersion : 0;
  $: activePreview = activePreviewRecord(previewWorkspace, activeSessionId);
  $: canStopConnection = connectionWorkspaceCanStop(connectionWorkspace);
  $: canGoUp = Boolean(connectionId) && currentPath !== "/" && currentPath !== "";
  $: deleteWorkspaceView = createDeleteWorkspaceViewState(deleteWorkspace);
  $: downloadWorkspaceView = createDownloadWorkspaceViewState(downloadWorkspace);
  $: editorToolbarState = createEditorToolbarState({
    session: fileSession,
    registry: fileSessionRegistry,
    connected: Boolean(connectionId),
    busy: busy || activeFileBusy,
    checkingRemoteChange,
    remoteChangeNotice,
    lastSaveFailure,
  });
  $: statusBarState = createStatusBarState({
    selectedHost,
    currentPath,
    entryCount: entries.length,
    session: fileSession,
    largeViewMode,
    largeFileWindow,
    largeFilePageIndex,
    streamOffset: largeFileWorkspace.stream.offset,
    streamBufferBytes: largeFileWorkspace.stream.bufferBytes,
    status,
  });
  $: largeFileViewerState = createLargeFileViewerState({
    result: largeFileWindow,
    busy: busy || largeFileWorkspaceBusy(largeFileWorkspace),
    mode: largeViewMode,
    pageIndex: largeFilePageIndex,
    metadata: activeMetadata,
    streamChunks: largeFileWorkspace.stream.chunks,
    streamRunning: largeFileWorkspace.stream.running,
    streamFollow: largeFileWorkspace.stream.follow,
    streamPolling: largeFileWorkspace.stream.polling,
    streamBufferBytes: largeFileWorkspace.stream.bufferBytes,
    streamOffset: largeFileWorkspace.stream.offset,
    streamDroppedBytes: largeFileWorkspace.stream.droppedBytes,
    streamSkippedBytes: largeFileWorkspace.stream.skippedBytes,
    streamEncoding: largeFileWorkspace.stream.encoding,
    scrollTarget: largeFileScrollTarget,
    scrollRequest: largeFileScrollRequest,
  });

  onMount(appLifecycleController.mount);

  function elementLayoutRect(
    element: HTMLElement | null,
    fallbackWidth: number,
    fallbackHeight: number,
  ): LayoutRect {
    const rect = element?.getBoundingClientRect();
    return {
      left: rect?.left ?? 0,
      right: rect?.right ?? fallbackWidth,
      bottom: rect?.bottom ?? fallbackHeight,
      width: rect?.width ?? fallbackWidth,
      height: rect?.height ?? fallbackHeight,
    };
  }

  function selectHost(event: Event) {
    connectionController.selectHost((event.currentTarget as HTMLSelectElement).value);
  }

  async function loadParentDirectory() {
    if (!canGoUp) {
      return;
    }

    await connectionController.loadDirectory(parentRemotePath(currentPath));
  }

  async function refreshFileTree() {
    if (await connectionController.refreshDirectory()) {
      fileTreeRefreshVersion += 1;
    }
  }

  function updateStatus(message: string) {
    status = message;
  }

  function remoteProcessConnectionSnapshot() {
    const workspace = connectionWorkspace;
    return {
      connectionId: workspace.directory.connectionId,
      hostAlias: workspace.connectedHostAlias || workspace.selectedHost,
    };
  }

  function listenAppEvent<Payload>(
    eventName: string,
    onPayload: (payload: Payload) => void,
  ) {
    return listen<Payload>(eventName, (event) => onPayload(event.payload));
  }

</script>

<main class="app-shell">
  <header class="topbar">
    <div class="brand">
      <Server size={18} />
      <span>{appInfo.name}</span>
    </div>

    <label class="host-picker">
      <span>Host</span>
      <select value={selectedHost} onchange={selectHost}>
        {#if hosts.length === 0}
          <option value="">No hosts found</option>
        {:else}
          {#each hosts as host}
            <option value={host.alias}>{host.alias}</option>
          {/each}
        {/if}
      </select>
    </label>

    <button class="connect-button" type="button" disabled={!selectedHost || connectionBusy} onclick={connectionController.connectSelectedHost}>
      Connect
    </button>
    <button class="stop-button" type="button" disabled={!canStopConnection} onclick={connectionController.stopConnecting}>
      <Square size={12} />
      <span>Stop</span>
    </button>
    <button class="disconnect-button" type="button" disabled={!connectionId || connectionBusy} onclick={connectionController.disconnectCurrentHost}>
      <Power size={14} />
      <span>Disconnect</span>
    </button>
    <button class="icon-button" type="button" title="Refresh" disabled={!connectionId || connectionBusy} onclick={refreshFileTree}>
      <RefreshCw size={16} />
    </button>
    <div
      bind:this={downloadsMenuElement}
      class="downloads-toolbar-anchor"
    >
      <button
        class="icon-button downloads-toolbar-button"
        class:active={downloadWorkspace.panelOpen}
        class:downloading={downloadWorkspaceView.active}
        type="button"
        title="Downloads"
        aria-haspopup="dialog"
        aria-expanded={downloadWorkspace.panelOpen}
        onclick={downloadController.togglePanel}
      >
        <DownloadIcon size={16} />
        {#if downloadWorkspace.unreadCount > 0}
          <span class="downloads-badge">
            {downloadWorkspace.unreadCount > 9 ? "9+" : downloadWorkspace.unreadCount}
          </span>
        {/if}
      </button>
      {#if downloadWorkspace.panelOpen}
        <DownloadsPanel
          records={downloadWorkspace.history}
          canCancel={downloadWorkspaceView.canCancel}
          onCancel={downloadController.cancelActive}
          onClose={downloadController.closePanel}
          onOpenFolder={downloadController.openFolder}
        />
      {/if}
    </div>
    <button class="icon-button" type="button" title="Codex" disabled={!connectionId} onclick={agentPanelController.toggle}>
      <Bot size={16} />
    </button>
    <button class="icon-button" type="button" title="Settings">
      <Settings size={16} />
    </button>
  </header>

  <section
    bind:this={workspaceElement}
    class="workspace"
    class:resizing-sidebar={resizingSidebar}
    class:resizing-agent={resizingAgentPanel}
    class:agent-visible={agentWorkspace.visible}
    style={`--sidebar-width: ${sidebarWidth}px; --agent-panel-width: ${agentPanelWidth}px;`}
  >
    <FileTree
      connected={Boolean(connectionId)}
      treeSessionKey={connectionId}
      {entries}
      {currentPath}
      {directoryChange}
      refreshVersion={fileTreeRefreshVersion}
      busy={treeBusy}
      canNavigateUp={canGoUp}
      onNavigateUp={loadParentDirectory}
      onLoadChildren={connectionController.loadChildren}
      onOpenFile={fileOpenController.selectFile}
      onOpenWithViewer={fileOpenController.openWithViewer}
      onEnterDirectory={(entry) => connectionController.loadDirectory(entry.path)}
      onRename={entryMutationController.openRenamePrompt}
      onDelete={deleteController.openPrompt}
      onDownload={downloadController.start}
      onCreate={entryMutationController.openCreatePrompt}
      onOpenTerminal={terminalController.createTerminal}
      onOpenCodex={agentPanelController.openAt}
      onRefresh={refreshFileTree}
      onStatus={updateStatus}
    />

    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class="workspace-resizer"
      role="separator"
      aria-label="Resize file tree"
      aria-orientation="vertical"
      aria-valuemin={layoutController.sidebarBounds().min}
      aria-valuemax={layoutController.sidebarBounds().max}
      aria-valuenow={sidebarWidth}
      tabindex="0"
      onpointerdown={layoutController.startSidebarResize}
      onkeydown={layoutController.handleSidebarKeydown}
    ></div>

    <section
      bind:this={editorPaneElement}
      class="editor-pane"
      class:resizing-terminal={resizingTerminal}
    >
      <EditorToolbar
        state={editorToolbarState}
        onClose={dirtyFileController.closeSession}
        onActivateTab={fileViewCoordinator.activateSession}
        onSave={filePersistenceController.saveActiveFile}
        onCheckRemoteChange={filePersistenceController.checkActiveRemoteChange}
        onRetrySave={filePersistenceController.retryLastSaveFailure}
      />
      <div class="editor-content">
        <div class="editor-layer" class:hidden-pane={activeMode === "largeView" || activeMode === "preview"}>
          <Editor
            bind:this={editorComponent}
            value={activeEditorText}
            path={activeEditorPath}
            documentKey={activeEditorSessionId}
            documentKeys={editorSessionIds}
            documentVersion={activeEditorDocumentVersion}
            placeholder="Select a file"
            readOnly={!activeEditorPath || activeMode !== "editor"}
            onChange={fileViewCoordinator.markDirty}
            onSave={filePersistenceController.saveActiveFile}
          />
        </div>
        {#if activeMode === "largeView"}
          <div class="viewer-layer">
            <LargeFileViewer
              state={largeFileViewerState}
              onHead={largeFileController.loadHead}
              onPrevious={largeFileController.loadPrevious}
              onNext={largeFileController.loadNext}
              onTail={largeFileController.loadTail}
              onRefresh={largeFileController.refresh}
              onEdit={fileViewCoordinator.editLargeFile}
              onGoPage={largeFileController.goToPage}
              onStream={largeFileController.startStream}
              onPauseStream={largeFileController.pauseStream}
              onResumeStream={largeFileController.resumeStream}
              onSetStreamFollow={largeFileController.setStreamFollow}
              onBackToPage={largeFileController.backToPage}
            />
          </div>
        {/if}
        {#if activeMode === "preview"}
          <div class="preview-layer">
            <PreviewHost
              record={activePreview}
              onRetry={previewController.reload}
              onLoadMore={previewController.loadMore}
              onSelectSheet={previewController.selectSheet}
              onSelectAxes={previewController.selectArrayAxes}
              onSelectTensor={previewController.selectTorchTensor}
              onSelectTensorAxes={previewController.selectTorchTensorAxes}
              onLoadMoreTensor={previewController.loadMoreTorchTensor}
            />
          </div>
        {/if}
      </div>
      <TerminalPanel
        workspace={terminalWorkspace}
        height={terminalHeight}
        resizing={resizingTerminal}
        minHeight={layoutController.terminalBounds().min}
        maxHeight={layoutController.terminalBounds().max}
        onHide={terminalController.hidePanel}
        onNew={terminalController.createTerminal}
        onKill={terminalController.killTerminal}
        onActivate={terminalController.activateTerminal}
        onReady={terminalController.handleReady}
        onInput={terminalController.writeData}
        onResize={terminalController.resizeView}
        onResizeStart={layoutController.startTerminalResize}
        onResizeKeydown={layoutController.handleTerminalKeydown}
        onProcessTitle={terminalController.handleProcessTitle}
        onError={terminalController.handlePanelError}
      />
    </section>
    {#if agentWorkspace.visible}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
      <div
        class="agent-panel-resizer"
        role="separator"
        aria-label="Resize Codex panel"
        aria-orientation="vertical"
        aria-valuemin={layoutController.agentBounds().min}
        aria-valuemax={layoutController.agentBounds().max}
        aria-valuenow={agentPanelWidth}
        tabindex="0"
        onpointerdown={layoutController.startAgentResize}
        onkeydown={layoutController.handleAgentKeydown}
      ></div>
      <AgentPanel
        workspace={agentWorkspace}
        connected={Boolean(connectionId)}
        onHide={agentPanelController.hide}
        onDetect={() => agentPanelController.detect(true)}
        onSend={agentProtocolController.sendPrompt}
        onStop={agentProtocolController.interruptTurn}
        approvalProfile={agentPanelState.approvalProfile}
        reasoningEffort={agentPanelState.reasoningEffort}
        model={agentPanelState.model}
        onApprovalProfileChange={agentPanelController.updateApprovalProfile}
        onReasoningEffortChange={agentPanelController.updateReasoningEffort}
        onModelChange={agentPanelController.updateModel}
        onResolveApproval={agentProtocolController.respondToApproval}
        onRefreshHistory={agentProtocolController.refreshHistory}
        onReadHistoryThread={agentProtocolController.readHistoryThread}
        onOpenLiveConversation={agentProtocolController.openLiveConversation}
        onCloseHistoryThread={agentProtocolController.closeHistoryThread}
        onOpenFileLink={fileOpenController.openAgentFileLink}
        onEditUserMessage={agentProtocolController.editUserMessage}
      />
    {/if}
  </section>

  <StatusBar
    state={statusBarState}
    canCancelDownload={downloadWorkspaceView.canCancel}
    onCancelDownload={downloadController.cancelActive}
  />

  {#if dirtyFileState.prompt}
    <DirtyChangesDialog
      filePath={dirtyFileState.prompt.filePath}
      actionLabel={dirtyFileState.prompt.actionLabel}
      onAnswer={dirtyFileController.answerPrompt}
    />
  {/if}

  {#if filePersistenceState.saveConflictPrompt}
    <SaveConflictDialog
      filePath={filePersistenceState.saveConflictPrompt.filePath}
      details={filePersistenceState.saveConflictPrompt.details}
      onAnswer={filePersistenceController.answerSaveConflictPrompt}
    />
  {/if}

  {#if fileOpenState.largeFilePrompt}
    <LargeFileDialog
      filePath={fileOpenState.largeFilePrompt.filePath}
      sizeLabel={formatBytes(fileOpenState.largeFilePrompt.size)}
      onAnswer={fileOpenController.answerLargeFilePrompt}
    />
  {/if}

  {#if entryMutationState.createPrompt}
    <CreateEntryDialog
      kind={entryMutationState.createPrompt.kind}
      parentPath={entryMutationState.createPrompt.parentPath}
      error={entryMutationState.createPrompt.error}
      busy={treeBusy}
      onCancel={entryMutationController.closeCreatePrompt}
      onSubmit={entryMutationController.submitCreate}
    />
  {/if}

  {#if entryMutationState.renamePrompt}
    <RenameEntryDialog
      target={entryMutationState.renamePrompt.target}
      error={entryMutationState.renamePrompt.error}
      busy={treeBusy}
      onCancel={entryMutationController.closeRenamePrompt}
      onSubmit={entryMutationController.submitRename}
    />
  {/if}

  {#if deleteWorkspace.prompt}
    <DeleteEntryDialog
      prompt={deleteWorkspace.prompt}
      error={deleteWorkspace.error}
      taskSnapshot={deleteWorkspace.snapshot}
      progressLabel={deleteWorkspaceView.progressLabel}
      taskRunning={deleteWorkspaceView.taskRunning}
      taskReady={deleteWorkspaceView.taskReady}
      canConfirmTask={deleteWorkspaceView.canConfirmTask}
      canStopTask={deleteWorkspaceView.canStopTask}
      busy={treeBusy}
      onCancel={deleteController.closePrompt}
      onConfirm={deleteController.submit}
      onCancelTask={deleteController.cancelActiveTask}
      onConfirmTask={deleteController.confirmActiveTask}
    />
  {/if}
</main>
