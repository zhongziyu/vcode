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
  import StatusBar from "./lib/status/StatusBar.svelte";
  import TerminalPanel from "./lib/terminal/TerminalPanel.svelte";
  import CreateEntryDialog from "./lib/dialogs/CreateEntryDialog.svelte";
  import DeleteEntryDialog from "./lib/dialogs/DeleteEntryDialog.svelte";
  import DirtyChangesDialog from "./lib/dialogs/DirtyChangesDialog.svelte";
  import LargeFileDialog from "./lib/dialogs/LargeFileDialog.svelte";
  import RenameEntryDialog from "./lib/dialogs/RenameEntryDialog.svelte";
  import SaveConflictDialog from "./lib/dialogs/SaveConflictDialog.svelte";
  import type { DirtyChoice, LargeFileChoice, SaveConflictChoice } from "./lib/dialogs/types";
  import {
    STREAM_POLL_MS,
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
    readFileWindow,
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
    type AgentExit,
    type AgentOutput,
    type AppInfo,
    type ConnectAttemptFinished,
    type DeleteTaskSnapshot,
    type DownloadTaskSnapshot,
    type FileWindowEncoding,
    type FileWindowResult,
    type OpenFileResult,
    type RemoteEntry,
    type RemoteMetadata,
    type SaveConflictDetails,
    type SshHost,
    type TerminalExit,
    type TerminalOutput,
  } from "./lib/api/api";
  import type { CreateEntryKind, DirectoryChange } from "./lib/tree/fileTreeTypes";
  import {
    createDeleteEntryIntent,
    shouldUseDeleteTask,
    type DeleteEntryPromptState,
  } from "./lib/tree/deleteEntryModel";
  import {
    canConfirmDeleteTask,
    canStopDeleteTask,
    deleteTaskProgressLabel,
    isDeleteTaskTerminal,
  } from "./lib/tree/deleteTaskProgressModel";
  import {
    canStopDownloadTask,
    downloadTaskCompletionLabel,
    downloadTaskProgressLabel,
    isDownloadTaskTerminal,
  } from "./lib/tree/downloadTaskProgressModel";
  import {
    hasActiveDownload,
    upsertDownloadRecord,
    type DownloadRecord,
  } from "./lib/downloads/downloadHistoryModel";
  import {
    adjacentLargeFilePageRanges,
    largeFilePageIndexFromResult,
    largeFileSnapshotKey,
    largeFileTotalPages,
    mergeLargeFileWindows,
    nextLargeFileFillBytes,
    sameLargeFileRange,
  } from "./lib/large-file/largeFileModel";
  import {
    createLargeFileViewerState,
    type LargeFileViewerState,
  } from "./lib/large-file/largeFileViewModel";
  import {
    cacheLargeFileWindowResult,
    completeLargeFilePrefetch,
    createLargeFileCacheState,
    finishLargeFileAutoFill,
    finishLargeFilePrefetch,
    getCachedLargeFileWindow,
    resetLargeFileCacheState,
    startLargeFileAutoFill,
    startLargeFilePrefetch,
    type LargeFileCacheState,
  } from "./lib/large-file/largeFileCacheModel";
  import {
    createLargeFilePageLoadPlan,
    type LargeFileFirstPaint,
  } from "./lib/large-file/largeFileLoadPlan";
  import {
    beginLargeFilePageLoad,
    loadLargeFilePageWindow,
    readLargeFileRangeForConnection as readLargeFileRangeForConnectionController,
  } from "./lib/large-file/largeFilePageController";
  import {
    addLargeFileStreamSkippedBytes,
    appendLargeFileStreamResult,
    createLargeFileStreamState,
    resetLargeFileStreamBuffer,
    resetLargeFileStreamForTruncate,
    resumeLargeFileStreamState,
    setLargeFileStreamFollow as setLargeFileStreamFollowState,
    setLargeFileStreamMetadata,
    setLargeFileStreamPolling,
    setLargeFileStreamRunning,
    startLargeFileStreamState,
    stopLargeFileStreamState,
    type LargeFileStreamState,
    type LargeFileStreamStopMode,
  } from "./lib/large-file/largeFileStreamModel";
  import {
    isLargeFileStreamCurrent,
  } from "./lib/large-file/largeFileStreamController";
  import {
    pollLargeFileStreamRun,
    startLargeFileStreamRun,
    type LargeFileStreamPollResult,
  } from "./lib/large-file/largeFileStreamRunner";
  import type {
    LargeFileFillDirection,
    LargeFileScrollTarget,
    LargeViewMode,
    StreamBufferChunk,
  } from "./lib/large-file/largeFileTypes";
  import { formatBytes } from "./lib/shared/format";
  import {
    basenameRemotePath,
    isRemotePathInside,
    parentRemotePath,
  } from "./lib/shared/remotePath";
  import {
    createFileSession,
    discardFileSessionChanges,
    markFileSessionDirty,
    openEditorFileSession,
    updateFileSessionMetadata,
    type FileSession,
    type SaveActiveFileOptions,
  } from "./lib/active-file/fileSession";
  import {
    activeFileSession,
    activateFileSession,
    clearFileSessionRegistry,
    closeFileSession,
    createFileSessionRegistry,
    findFileSessionId,
    openEditorFileInRegistry,
    openLargeFileInRegistry,
    removeFileSessionsUnderPath,
    renameFileSessionsInRegistry,
    updateFileSessionInRegistry,
    type FileSessionId,
    type FileSessionRegistryState,
  } from "./lib/active-file/fileSessionRegistry";
  import {
    clearFileSessionFeedback,
    clearLastSaveFailure,
    clearUnchangedRemoteChangeNotice,
    createFileSessionFeedback,
    createFileSessionFeedbackState,
    getFileSessionFeedback,
    retainFileSessionFeedback,
    setFileSessionFeedback,
    setRemoteChangeNotice,
    updateFileSessionFeedback,
    type FileSessionFeedback,
    type FileSessionFeedbackState,
  } from "./lib/active-file/fileSessionFeedback";
  import {
    beginSaveWorkflow,
    canRetrySaveFailure,
    resolveSaveFailureWorkflow,
    type SaveFailureWorkflowOutcome,
    type SaveRetryState,
  } from "./lib/save/saveWorkflow";
  import {
    resolveSaveFailureApplication,
    resolveSaveSuccessApplication,
    type SaveEditorLiveTextEffect,
  } from "./lib/save/saveApplicationWorkflow";
  import type { RemoteChangeNotice } from "./lib/save/remoteChange";
  import {
    beginRemoteChangeCheck,
    createRemoteChangeWorkflowState,
    invalidateRemoteChangeChecks,
    resolveRemoteChangeCheckFailure,
    resolveRemoteChangeCheckSuccess,
    type RemoteChangeWorkflowState,
  } from "./lib/save/remoteChangeWorkflow";
  import {
    createEditorToolbarState,
    type EditorToolbarState,
  } from "./lib/editor/editorToolbarModel";
  import {
    DEFAULT_SIDEBAR_WIDTH,
    SIDEBAR_WIDTH_STORAGE_KEY,
    clampSidebarWidth as clampSidebarWidthValue,
    parseStoredSidebarWidth,
    sidebarWidthBounds as createSidebarWidthBounds,
    sidebarWidthForKey,
    sidebarWidthFromClientX as sidebarWidthFromClientPoint,
  } from "./lib/layout/sidebarResizeModel";
  import {
    AGENT_PANEL_WIDTH_STORAGE_KEY,
    DEFAULT_AGENT_PANEL_WIDTH,
    agentPanelWidthBounds as createAgentPanelWidthBounds,
    agentPanelWidthForKey,
    agentPanelWidthFromClientX as agentPanelWidthFromClientPoint,
    clampAgentPanelWidth as clampAgentPanelWidthValue,
    parseStoredAgentPanelWidth,
  } from "./lib/layout/agentPanelResizeModel";
  import {
    DEFAULT_TERMINAL_HEIGHT,
    TERMINAL_HEIGHT_STORAGE_KEY,
    clampTerminalHeight as clampTerminalHeightValue,
    parseStoredTerminalHeight,
    terminalHeightBounds as createTerminalHeightBounds,
    terminalHeightForKey,
    terminalHeightFromClientY as terminalHeightFromClientPoint,
  } from "./lib/layout/terminalResizeModel";
  import {
    clearEditorLiveText,
    createEditorLiveTextState,
    getEditorLiveText,
    retainEditorLiveText,
    setEditorLiveText,
    type EditorLiveTextState,
  } from "./lib/editor/editorLiveText";
  import {
    createStatusBarState,
    type StatusBarState,
  } from "./lib/status/statusBarModel";
  import {
    applyDirectoryLoadSuccess,
    beginDirectoryLoad,
    connectDirectorySession,
    createDirectorySession,
    resetDirectorySession,
    resolveDirectoryLoadFailure,
    type DirectorySession,
  } from "./lib/directory/directorySession";
  import {
    beginDirectoryRefreshAfterMutation,
    type DirectoryMutation,
  } from "./lib/directory/directoryMutationWorkflow";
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
    type ConnectionWorkflowState,
    type ConnectRunRequest,
    type ConnectStartRequest,
  } from "./lib/connection/connectionWorkflow";
  import {
    appOperationBusyMessage,
    beginAppOperation,
    createAppOperationState,
    finishAppOperation as finishAppOperationState,
    isAppOperationBusy,
    replaceAppOperation,
    type AppOperationKind,
    type AppOperationState,
    type AppOperationToken,
  } from "./lib/app/appOperation";
  import {
    type DirtyPromptState,
    type LargeFilePromptState,
    type SaveConflictPromptState,
  } from "./lib/save/promptWorkflow";
  import {
    createDirtyActionPrompt,
    createRenameDirtyActionPrompt,
    resolveDirtyActionWorkflow,
    resolveRenameDirtyActionWorkflow,
  } from "./lib/save/dirtyActionWorkflow";
  import {
    createSaveConflictWorkflowPrompt,
    resolveSaveConflictWorkflow,
  } from "./lib/save/saveConflictWorkflow";
  import {
    beginOpenFileRequest,
    createOpenFileWorkflowState,
    invalidateOpenFileRequests,
    resolveEditorOpenSuccess,
    resolveOpenFileFailure,
    type OpenFileRequest,
    type OpenFileRequestKind,
    type OpenFileWorkflowState,
  } from "./lib/open-file/openFileWorkflow";
  import {
    type ActiveFileEffect,
  } from "./lib/active-file/activeFileEffects";
  import {
    resolveFileSelectionIntent,
    resolveLargeFilePromptIntent,
    resolveOpenWithViewerIntent,
    type FileOpenIntentAction,
  } from "./lib/open-file/fileOpenIntent";
  import {
    createFileOpenCommand,
    resumeFileOpenAfterDirtyChoice,
    type FileOpenCommand,
    type FileOpenExecutableAction,
  } from "./lib/open-file/fileOpenCoordinator";
  import {
    validateCreateEntryName,
    validateRenameEntryName,
  } from "./lib/tree/createEntryModel";
  import {
    isTerminalToggleShortcut,
  } from "./lib/terminal/terminalPanelModel";
  import {
    createTerminalWorkspaceState,
    type TerminalWorkspaceState,
  } from "./lib/terminal/terminalWorkspaceModel";
  import { createTerminalWorkspaceController } from "./lib/terminal/terminalWorkspaceController";
  import {
    agentWorkspaceSessionIdForBackend,
    appendAgentProtocolOutbound,
    appendAgentSessionOutput,
    beginAgentDiscovery,
    beginAgentHistoryThreadResume,
    beginAgentHistoryThreadTurn,
    beginAgentModelList,
    beginAgentPendingResumeTurn,
    beginAgentProtocolBootstrap,
    beginAgentRemoteHistoryList,
    beginAgentRemoteHistoryTurnsList,
    beginAgentSessionStart,
    beginAgentTurn,
    createAgentWorkspaceSession,
    createAgentWorkspaceState,
    hideAgentWorkspace,
    markAgentProtocolThreadStarting,
    openAgentLiveConversation,
    resetAgentWorkspace,
    reserveAgentProtocolRequestId,
    resolveAgentApprovalRequest,
    resolveAgentProtocolFailure,
    resolveAgentDiscoveryFailure,
    resolveAgentDiscoverySuccess,
    resolveAgentSessionExit,
    resolveAgentSessionStartFailure,
    resolveAgentSessionStarted,
    shouldDetectAgentProvider,
    showAgentHistoryList,
    showAgentWorkspace,
    type AgentWorkspaceState,
  } from "./lib/agent/agentWorkspaceModel";
  import {
    codexThreadStartSettingsForProfile,
    createCodexApprovalResponse,
    createCodexInitializedNotification,
    createCodexInitializeRequest,
    createCodexModelListRequest,
    createCodexThreadListRequest,
    createCodexThreadResumeRequest,
    createCodexThreadStartRequest,
    createCodexThreadTurnsListRequest,
    createCodexTurnStartRequest,
    DEFAULT_CODEX_APPROVAL_PROFILE,
    DEFAULT_CODEX_MODEL,
    DEFAULT_CODEX_REASONING_EFFORT,
    encodeCodexRpcMessage,
    type CodexApprovalDecision,
    type CodexApprovalProfile,
    type CodexReasoningEffort,
    type CodexThreadStartSettings,
    type CodexRpcOutboundMessage,
  } from "./lib/agent/codexAppServerProtocol";

  type DirtyPrompt = DirtyPromptState & {
    resolve: (choice: DirtyChoice) => void;
  };
  type SaveConflictPrompt = SaveConflictPromptState & {
    resolve: (choice: SaveConflictChoice) => void;
  };
  type LargeFilePrompt = LargeFilePromptState & {
    resolve: (choice: LargeFileChoice) => void;
  };

  const DELETE_TASK_INITIAL_POLL_MS = 100;
  const DELETE_TASK_POLL_MS = 400;
  const DOWNLOAD_TASK_INITIAL_POLL_MS = 100;
  const DOWNLOAD_TASK_POLL_MS = 400;
  let appInfo: AppInfo = { name: "vcode", version: "0.1.0" };
  let hosts: SshHost[] = [];
  let selectedHost = "";
  let connectedHostAlias = "";
  let directorySession: DirectorySession = createDirectorySession();
  let connectionId = directorySession.connectionId;
  let currentPath = directorySession.currentPath;
  let entries: RemoteEntry[] = directorySession.entries;
  let directoryChange: DirectoryChange | null = directorySession.directoryChange;
  let canGoUp = false;
  let connectionWorkflow: ConnectionWorkflowState = createConnectionWorkflowState();
  let connectionOperationToken: AppOperationToken | null = null;
  let appOperation: AppOperationState = createAppOperationState();
  let canStopConnection = false;
  let status = "Idle";
  let openFileWorkflow: OpenFileWorkflowState = createOpenFileWorkflowState();
  let terminalWorkspace: TerminalWorkspaceState = createTerminalWorkspaceState();
  let agentWorkspace: AgentWorkspaceState = createAgentWorkspaceState();
  let codexApprovalProfile: CodexApprovalProfile = DEFAULT_CODEX_APPROVAL_PROFILE;
  let codexReasoningEffort: CodexReasoningEffort = DEFAULT_CODEX_REASONING_EFFORT;
  let codexModel = DEFAULT_CODEX_MODEL;
  const terminalController = createTerminalWorkspaceController({
    getWorkspace: () => terminalWorkspace,
    setWorkspace: (nextWorkspace) => {
      terminalWorkspace = nextWorkspace;
    },
    getConnection: () => terminalConnectionSnapshot(),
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
  let fileSessionRegistry: FileSessionRegistryState = createFileSessionRegistry();
  let fileSession: FileSession = createFileSession();
  let editorLiveTextState: EditorLiveTextState = createEditorLiveTextState();
  let fileSessionFeedbackState: FileSessionFeedbackState = createFileSessionFeedbackState();
  let remoteChangeNotice: RemoteChangeNotice = { kind: "unknown" };
  let lastSaveFailure: SaveRetryState | null = null;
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
  let largeViewMode: LargeViewMode = "page";
  let largeFileWindow: FileWindowResult | null = null;
  let largeFilePageIndex = 1;
  let largeFileScrollTarget: LargeFileScrollTarget = "none";
  let largeFileScrollRequest = 0;
  let largeFileCache: LargeFileCacheState = createLargeFileCacheState();
  let streamState: LargeFileStreamState = createLargeFileStreamState();
  let streamChunks: StreamBufferChunk[] = streamState.chunks;
  let streamMetadata: RemoteMetadata | null = streamState.metadata;
  let streamOffset = streamState.offset;
  let streamBufferBytes = streamState.bufferBytes;
  let streamDroppedBytes = streamState.droppedBytes;
  let streamSkippedBytes = streamState.skippedBytes;
  let streamRunning = streamState.running;
  let streamFollow = streamState.follow;
  let streamPolling = streamState.polling;
  let streamGeneration = streamState.generation;
  let streamTimer: ReturnType<typeof window.setTimeout> | null = null;
  let streamEncoding: FileWindowEncoding = streamState.encoding;
  let dirty = fileSession.dirty;
  let busy = isAppOperationBusy(appOperation);
  let closingWindow = false;
  let dirtyPrompt: DirtyPrompt | null = null;
  let dirtyPromptPromise: Promise<DirtyChoice> | null = null;
  let saveConflictPrompt: SaveConflictPrompt | null = null;
  let saveConflictPromptPromise: Promise<SaveConflictChoice> | null = null;
  let remoteChangeWorkflow: RemoteChangeWorkflowState = createRemoteChangeWorkflowState();
  let checkingRemoteChange = false;
  let largeFilePrompt: LargeFilePrompt | null = null;
  let largeFilePromptPromise: Promise<LargeFileChoice> | null = null;
  let createEntryKind: CreateEntryKind | null = null;
  let createEntryParentPath = "";
  let createEntryError = "";
  let renameEntryTarget: RemoteEntry | null = null;
  let renameEntryError = "";
  let deleteEntryTarget: RemoteEntry | null = null;
  let deleteEntryPrompt: DeleteEntryPromptState | null = null;
  let deleteEntryError = "";
  let deleteTaskSnapshot: DeleteTaskSnapshot | null = null;
  let deleteTaskTerminalHandledTaskId = "";
  let deleteTaskPollTimer: ReturnType<typeof window.setTimeout> | null = null;
  let downloadTaskSnapshot: DownloadTaskSnapshot | null = null;
  let downloadTaskTerminalHandledTaskId = "";
  let downloadTaskPollTimer: ReturnType<typeof window.setTimeout> | null = null;
  let downloadHistory: DownloadRecord[] = [];
  let downloadUnreadCount = 0;
  let downloadPanelOpen = false;
  let editorComponent: { getText: () => string } | null = null;
  let editorDocumentVersion = fileSession.editorDocumentVersion;
  let editorSessionIds: FileSessionId[] = [];
  let activeEditorSessionId = "";
  let activeEditorPath = "";
  let activeEditorText = "";
  let activeEditorDocumentVersion = 0;
  let workspaceElement: HTMLElement | null = null;
  let editorPaneElement: HTMLElement | null = null;
  let downloadsMenuElement: HTMLDivElement | null = null;
  let sidebarWidth = DEFAULT_SIDEBAR_WIDTH;
  let resizingSidebar = false;
  let agentPanelWidth = DEFAULT_AGENT_PANEL_WIDTH;
  let resizingAgentPanel = false;
  let terminalHeight = DEFAULT_TERMINAL_HEIGHT;
  let resizingTerminal = false;
  let deleteTaskProgressText = "";
  let deleteTaskCanConfirm = false;
  let deleteTaskCanStop = false;
  let deleteTaskReady = false;
  let deleteTaskRunning = false;
  let downloadTaskCanStop = false;
  let downloadsActive = false;

  $: activeSessionId = fileSessionRegistry.activeSessionId;
  $: editorText = getEditorLiveText(
    editorLiveTextState,
    activeSessionId,
    fileSession.editorText,
  );
  $: activePath = fileSession.path;
  $: activeMetadata = fileSession.metadata;
  $: if (agentWorkspace.visible) {
    const nextAgentPanelWidth = clampAgentPanelWidth(agentPanelWidth);
    if (nextAgentPanelWidth !== agentPanelWidth) {
      agentPanelWidth = nextAgentPanelWidth;
    }

    const nextSidebarWidth = clampSidebarWidth(sidebarWidth);
    if (nextSidebarWidth !== sidebarWidth) {
      sidebarWidth = nextSidebarWidth;
    }
  }
  $: activeMode = fileSession.mode;
  $: dirty = fileSession.dirty;
  $: editorDocumentVersion = fileSession.editorDocumentVersion;
  $: editorSessionIds = fileSessionRegistry.sessionOrder.filter(
    (sessionId) => fileSessionRegistry.sessionsById[sessionId]?.mode === "editor",
  );
  $: activeEditorSessionId = activeMode === "editor" ? activeSessionId : "";
  $: activeEditorPath = activeMode === "editor" ? activePath : "";
  $: activeEditorText = activeMode === "editor" ? editorText : "";
  $: activeEditorDocumentVersion = activeMode === "editor" ? editorDocumentVersion : 0;
  $: canStopConnection = canStopConnecting(connectionWorkflow);
  $: canGoUp = Boolean(connectionId) && currentPath !== "/" && currentPath !== "";
  $: deleteTaskProgressText = deleteTaskProgressLabel(deleteTaskSnapshot);
  $: deleteTaskCanConfirm = canConfirmDeleteTask(deleteTaskSnapshot);
  $: deleteTaskCanStop = canStopDeleteTask(deleteTaskSnapshot);
  $: deleteTaskReady = Boolean(deleteTaskSnapshot?.phase === "readyToDelete");
  $: deleteTaskRunning = Boolean(
    deleteTaskSnapshot
      && !deleteTaskReady
      && !isDeleteTaskTerminal(deleteTaskSnapshot),
  );
  $: downloadTaskCanStop = canStopDownloadTask(downloadTaskSnapshot);
  $: downloadsActive = hasActiveDownload(downloadHistory);
  $: editorToolbarState = createEditorToolbarState({
    session: fileSession,
    registry: fileSessionRegistry,
    connected: Boolean(connectionId),
    busy,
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
    streamOffset,
    streamBufferBytes,
    status,
  });
  $: largeFileViewerState = createLargeFileViewerState({
    result: largeFileWindow,
    busy,
    mode: largeViewMode,
    pageIndex: largeFilePageIndex,
    metadata: activeMetadata,
    streamChunks,
    streamRunning,
    streamFollow,
    streamPolling,
    streamBufferBytes,
    streamOffset,
    streamDroppedBytes,
    streamSkippedBytes,
    streamEncoding,
    scrollTarget: largeFileScrollTarget,
    scrollRequest: largeFileScrollRequest,
  });

  onMount(() => {
    restoreSidebarWidth();
    restoreAgentPanelWidth();
    restoreTerminalHeight();

    const handleKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && downloadPanelOpen) {
        downloadPanelOpen = false;
        return;
      }

      if (isTerminalToggleShortcut(event)) {
        event.preventDefault();
        event.stopPropagation();
        toggleTerminalPanel();
        return;
      }

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        requestActiveSave();
      }
    };
    const handleWindowPointerDown = (event: PointerEvent) => {
      if (!downloadPanelOpen || !downloadsMenuElement) {
        return;
      }

      if (event.target instanceof Node && downloadsMenuElement.contains(event.target)) {
        return;
      }

      downloadPanelOpen = false;
    };
    let alive = true;
    let unlistenClose: (() => void) | undefined;
    let unlistenDeleteTaskProgress: (() => void) | undefined;
    let unlistenDownloadTaskProgress: (() => void) | undefined;
    let unlistenTerminalExit: (() => void) | undefined;
    let unlistenAgentExit: (() => void) | undefined;

    window.addEventListener("keydown", handleKeydown, true);
    window.addEventListener("pointerdown", handleWindowPointerDown, true);
    void listen<DeleteTaskSnapshot>("delete_task_progress", (event) => {
      void handleDeleteTaskProgress(event.payload);
    })
      .then((unlisten) => {
        if (!alive) {
          unlisten();
          return;
        }

        unlistenDeleteTaskProgress = unlisten;
      })
      .catch(() => {});
    void listen<DownloadTaskSnapshot>("download_task_progress", (event) => {
      void handleDownloadTaskProgress(event.payload);
    })
      .then((unlisten) => {
        if (!alive) {
          unlisten();
          return;
        }

        unlistenDownloadTaskProgress = unlisten;
      })
      .catch(() => {});
    void listen<TerminalExit>("terminal_exit", (event) => {
      handleTerminalExit(event.payload);
    })
      .then((unlisten) => {
        if (!alive) {
          unlisten();
          return;
        }

        unlistenTerminalExit = unlisten;
      })
      .catch(() => {});
    void listen<AgentExit>("agent_exit", (event) => {
      void handleAgentExit(event.payload);
    })
      .then((unlisten) => {
        if (!alive) {
          unlisten();
          return;
        }

        unlistenAgentExit = unlisten;
      })
      .catch(() => {});

    try {
      const appWindow = getCurrentWindow();
      void appWindow
        .onCloseRequested(async (event) => {
          syncActiveEditorLiveText();
          if (closingWindow || !hasDirtySessions(fileSessionRegistry)) {
            return;
          }

          event.preventDefault();
          const shouldClose = await resolveAllDirtyBefore("closing the window");
          if (!shouldClose) {
            return;
          }

          closingWindow = true;
          await appWindow.destroy();
        })
        .then((unlisten) => {
          if (!alive) {
            unlisten();
            return;
          }

          unlistenClose = unlisten;
        })
        .catch((error) => {
          status = errorMessage(error);
        });
    } catch {
      // Browser preview does not expose the Tauri window close event.
    }

    void initialize();

    return () => {
      alive = false;
      window.removeEventListener("keydown", handleKeydown, true);
      window.removeEventListener("pointerdown", handleWindowPointerDown, true);
      unlistenClose?.();
      unlistenDeleteTaskProgress?.();
      unlistenDownloadTaskProgress?.();
      unlistenTerminalExit?.();
      unlistenAgentExit?.();
      stopDeleteTaskPoll();
      stopDownloadTaskPoll();
      terminalController.stopAllRecovery();
    };
  });

  function restoreSidebarWidth() {
    try {
      sidebarWidth = parseStoredSidebarWidth(
        window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY),
        workspaceWidth(),
      );
    } catch {
      sidebarWidth = DEFAULT_SIDEBAR_WIDTH;
    }
  }

  function persistSidebarWidth() {
    try {
      window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(sidebarWidth));
    } catch {
      // Keeping the resized width for the current session is still useful.
    }
  }

  function startSidebarResize(event: PointerEvent) {
    if (event.button !== 0) {
      return;
    }

    event.preventDefault();
    resizingSidebar = true;
    sidebarWidth = sidebarWidthFromClientX(event.clientX);

    const target = event.currentTarget as HTMLElement;
    const pointerId = event.pointerId;
    target.setPointerCapture(pointerId);

    const handlePointerMove = (moveEvent: PointerEvent) => {
      sidebarWidth = sidebarWidthFromClientX(moveEvent.clientX);
    };
    const stopResize = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", stopResize);
      window.removeEventListener("pointercancel", stopResize);
      if (target.hasPointerCapture(pointerId)) {
        target.releasePointerCapture(pointerId);
      }
      resizingSidebar = false;
      persistSidebarWidth();
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", stopResize);
    window.addEventListener("pointercancel", stopResize);
  }

  function handleSidebarResizeKeydown(event: KeyboardEvent) {
    const nextWidth = sidebarWidthForKey(event.key, sidebarWidth, sidebarResizeSpaceWidth());

    if (nextWidth === null) {
      return;
    }

    event.preventDefault();
    sidebarWidth = clampSidebarWidth(nextWidth);
    persistSidebarWidth();
  }

  function sidebarWidthFromClientX(clientX: number) {
    const left = workspaceElement?.getBoundingClientRect().left ?? 0;
    return sidebarWidthFromClientPoint(clientX, left, sidebarResizeSpaceWidth());
  }

  function clampSidebarWidth(width: number) {
    return clampSidebarWidthValue(width, sidebarResizeSpaceWidth());
  }

  function sidebarWidthBounds() {
    return createSidebarWidthBounds(sidebarResizeSpaceWidth());
  }

  function workspaceWidth() {
    return workspaceElement?.getBoundingClientRect().width ?? window.innerWidth;
  }

  function sidebarResizeSpaceWidth() {
    const agentAllowance = agentWorkspace.visible ? agentPanelWidth + 6 : 0;
    return Math.max(0, workspaceWidth() - agentAllowance);
  }

  function agentPanelResizeSpaceWidth() {
    return Math.max(0, workspaceWidth() - sidebarWidth - 12);
  }

  function restoreAgentPanelWidth() {
    try {
      agentPanelWidth = parseStoredAgentPanelWidth(
        window.localStorage.getItem(AGENT_PANEL_WIDTH_STORAGE_KEY),
        agentPanelResizeSpaceWidth(),
      );
    } catch {
      agentPanelWidth = DEFAULT_AGENT_PANEL_WIDTH;
    }
  }

  function persistAgentPanelWidth() {
    try {
      window.localStorage.setItem(AGENT_PANEL_WIDTH_STORAGE_KEY, String(agentPanelWidth));
    } catch {
      // Keeping the resized width for the current session is still useful.
    }
  }

  function startAgentPanelResize(event: PointerEvent) {
    if (event.button !== 0) {
      return;
    }

    event.preventDefault();
    resizingAgentPanel = true;
    agentPanelWidth = agentPanelWidthFromClientX(event.clientX);

    const target = event.currentTarget as HTMLElement;
    const pointerId = event.pointerId;
    target.setPointerCapture(pointerId);

    const handlePointerMove = (moveEvent: PointerEvent) => {
      agentPanelWidth = agentPanelWidthFromClientX(moveEvent.clientX);
    };
    const stopResize = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", stopResize);
      window.removeEventListener("pointercancel", stopResize);
      if (target.hasPointerCapture(pointerId)) {
        target.releasePointerCapture(pointerId);
      }
      resizingAgentPanel = false;
      persistAgentPanelWidth();
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", stopResize);
    window.addEventListener("pointercancel", stopResize);
  }

  function handleAgentPanelResizeKeydown(event: KeyboardEvent) {
    const nextWidth = agentPanelWidthForKey(event.key, agentPanelWidth, agentPanelResizeSpaceWidth());

    if (nextWidth === null) {
      return;
    }

    event.preventDefault();
    agentPanelWidth = clampAgentPanelWidth(nextWidth);
    persistAgentPanelWidth();
  }

  function agentPanelWidthFromClientX(clientX: number) {
    const rect = workspaceElement?.getBoundingClientRect();
    const right = rect?.right ?? window.innerWidth;
    return agentPanelWidthFromClientPoint(clientX, right, agentPanelResizeSpaceWidth());
  }

  function clampAgentPanelWidth(width: number) {
    return clampAgentPanelWidthValue(width, agentPanelResizeSpaceWidth());
  }

  function agentPanelWidthBounds() {
    return createAgentPanelWidthBounds(agentPanelResizeSpaceWidth());
  }

  function restoreTerminalHeight() {
    try {
      terminalHeight = parseStoredTerminalHeight(
        window.localStorage.getItem(TERMINAL_HEIGHT_STORAGE_KEY),
        editorPaneHeight(),
      );
    } catch {
      terminalHeight = DEFAULT_TERMINAL_HEIGHT;
    }
  }

  function persistTerminalHeight() {
    try {
      window.localStorage.setItem(TERMINAL_HEIGHT_STORAGE_KEY, String(terminalHeight));
    } catch {
      // Keeping the resized height for the current session is still useful.
    }
  }

  function startTerminalResize(event: PointerEvent) {
    if (event.button !== 0) {
      return;
    }

    event.preventDefault();
    resizingTerminal = true;
    terminalHeight = terminalHeightFromClientY(event.clientY);

    const target = event.currentTarget as HTMLElement;
    const pointerId = event.pointerId;
    target.setPointerCapture(pointerId);

    const handlePointerMove = (moveEvent: PointerEvent) => {
      terminalHeight = terminalHeightFromClientY(moveEvent.clientY);
    };
    const stopResize = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", stopResize);
      window.removeEventListener("pointercancel", stopResize);
      if (target.hasPointerCapture(pointerId)) {
        target.releasePointerCapture(pointerId);
      }
      resizingTerminal = false;
      persistTerminalHeight();
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", stopResize);
    window.addEventListener("pointercancel", stopResize);
  }

  function handleTerminalResizeKeydown(event: KeyboardEvent) {
    const nextHeight = terminalHeightForKey(event.key, terminalHeight, editorPaneHeight());

    if (nextHeight === null) {
      return;
    }

    event.preventDefault();
    terminalHeight = clampTerminalHeight(nextHeight);
    persistTerminalHeight();
  }

  function terminalHeightFromClientY(clientY: number) {
    const rect = editorPaneElement?.getBoundingClientRect();
    const bottom = rect?.bottom ?? window.innerHeight;
    return terminalHeightFromClientPoint(clientY, bottom, editorPaneHeight());
  }

  function clampTerminalHeight(height: number) {
    return clampTerminalHeightValue(height, editorPaneHeight());
  }

  function terminalHeightBounds() {
    return createTerminalHeightBounds(editorPaneHeight());
  }

  function editorPaneHeight() {
    return editorPaneElement?.getBoundingClientRect().height ?? window.innerHeight;
  }

  async function initialize() {
    try {
      appInfo = await getAppInfo();
      hosts = await listSshHosts();
      selectedHost = hosts[0]?.alias ?? "";
      status = hosts.length > 0 ? "Ready" : "No SSH hosts";
    } catch (error) {
      status = error instanceof Error ? error.message : String(error);
    }
  }

  async function connectSelectedHost() {
    if (!selectedHost || busy) {
      return;
    }

    if (!(await resolveAllDirtyBefore("connecting to another host"))) {
      return;
    }

    const transition = beginConnectionTransition(
      connectionWorkflow,
      connectionId,
      connectedHostAlias,
      selectedHost,
    );
    if (transition.kind === "missingHost") {
      return;
    }

    const connect = transition.request.connect;
    let activeRequest: ConnectStartRequest | ConnectRunRequest = connect;
    const disconnect = transition.request.disconnect;
    const operation = startOperation(
      disconnect ? "disconnecting" : "connecting",
      disconnect
        ? `disconnecting from ${disconnect.hostAlias}`
        : `connecting to ${connect.hostAlias}`,
    );
    if (!operation) {
      return;
    }

    connectionOperationToken = operation;
    connectionWorkflow = transition.state;

    try {
      if (disconnect) {
        status = `Disconnecting from ${disconnect.hostAlias}`;
        await disconnectHost(disconnect.connectionId);
        resetConnection();

        const connectingOperation = replaceOperation(
          connectionOperationToken,
          "connecting",
          `connecting to ${connect.hostAlias}`,
        );
        if (!connectingOperation) {
          throw new Error("Connection switch was interrupted");
        }
        connectionOperationToken = connectingOperation;
      }

      status = `Connecting to ${connect.hostAlias}`;
      const result = await startConnectHost(connect.hostAlias);
      const started = applyConnectAttemptStarted(
        connectionWorkflow,
        connect,
        result.attemptId,
      );
      if (started.kind === "stale") {
        return;
      }

      connectionWorkflow = started.state;
      activeRequest = started.request;
      status = `Connecting to ${started.request.hostAlias}`;

      const outcome = await runConnectHost(started.request.attemptId);
      await handleConnectAttemptFinished(outcome, started.request);
    } catch (error) {
      const failure = resolveConnectAttemptFailure(connectionWorkflow, activeRequest);
      if (failure.kind === "stale") {
        return;
      }

      connectionWorkflow = failure.state;
      finishOperation(connectionOperationToken);
      connectionOperationToken = null;
      status = errorMessage(error);
    }
  }

  async function stopConnecting() {
    const stop = beginStopConnect(connectionWorkflow);
    if (stop.kind === "notConnecting") {
      return;
    }

    if (stop.kind === "alreadyStopping") {
      status = "Connection stop already in progress";
      return;
    }

    const hostAlias = stop.request.hostAlias || selectedHost;
    const operation = replaceOperation(
      connectionOperationToken,
      "stoppingConnection",
      `stopping connection to ${hostAlias}`,
    );
    if (!operation) {
      return;
    }

    connectionOperationToken = operation;
    connectionWorkflow = stop.state;
    status = `Stopping connection to ${hostAlias}`;

    try {
      const canceled = await cancelConnectHost(stop.request.attemptId);
      const outcome = resolveStopConnect(connectionWorkflow, stop.request, canceled);
      if (outcome.kind === "stale") {
        return;
      }

      connectionWorkflow = outcome.state;
      if (outcome.kind === "stopped") {
        finishOperation(connectionOperationToken);
        connectionOperationToken = null;
        status = `Stopped connecting to ${outcome.hostAlias}`;
        return;
      }

      const finishingOperation = replaceOperation(
        connectionOperationToken,
        "finishingConnection",
        `finishing connection to ${outcome.hostAlias}`,
      );
      if (finishingOperation) {
        connectionOperationToken = finishingOperation;
      }
      status = `Connection to ${outcome.hostAlias} already finished; waiting for result`;
    } catch (error) {
      const failure = resolveStopConnectFailure(connectionWorkflow, stop.request);
      if (failure.kind === "stale") {
        return;
      }

      connectionWorkflow = failure.state;
      const connectingOperation = replaceOperation(
        connectionOperationToken,
        "connecting",
        `connecting to ${hostAlias}`,
      );
      if (connectingOperation) {
        connectionOperationToken = connectingOperation;
      }
      status = errorMessage(error);
    }
  }

  async function disconnectCurrentHost() {
    if (!connectionId || busy) {
      return;
    }

    if (!(await resolveAllDirtyBefore("disconnecting"))) {
      return;
    }

    const disconnect = beginDisconnect(connectionId, connectedHostAlias || selectedHost);
    if (disconnect.kind === "notConnected") {
      return;
    }

    const operation = startOperation(
      "disconnecting",
      `disconnecting from ${disconnect.request.hostAlias}`,
    );
    if (!operation) {
      return;
    }

    status = `Disconnecting from ${disconnect.request.hostAlias}`;

    try {
      await disconnectHost(disconnect.request.connectionId);
      resetConnection();
      status = `Disconnected from ${disconnect.request.hostAlias}`;
    } catch (error) {
      status = errorMessage(error);
    } finally {
      finishOperation(operation);
    }
  }

  async function handleConnectAttemptFinished(
    payload: ConnectAttemptFinished,
    request: ConnectRunRequest,
  ) {
    const outcome = resolveConnectAttemptFinished(connectionWorkflow, request, payload);
    if (outcome.kind === "stale") {
      return;
    }

    connectionWorkflow = outcome.state;
    finishOperation(connectionOperationToken);
    connectionOperationToken = null;

    if (outcome.kind === "connected") {
      connectedHostAlias = outcome.hostAlias;
      applyDirectorySession(
        connectDirectorySession(directorySession, outcome.connectionId, outcome.rootPath),
      );
      syncTerminalConnection();
      clearActiveFile("");
      status = `Connected to ${outcome.hostAlias}`;
      await loadDirectory(outcome.rootPath);
      return;
    }

    if (outcome.kind === "canceled") {
      status = outcome.hostAlias ? `Stopped connecting to ${outcome.hostAlias}` : "Connection stopped";
      return;
    }

    status = outcome.message;
  }

  async function loadDirectory(path: string) {
    const load = beginDirectoryLoad(directorySession, path);
    if (load.kind === "notConnected") {
      status = "Not connected";
      return false;
    }

    const operation = startOperation("loadingDirectory", `loading ${path}`);
    if (!operation) {
      return false;
    }

    applyDirectorySession(load.session);
    status = `Loading ${path}`;

    try {
      const nextEntries = await listDir(load.request.connectionId, load.request.path);
      const result = applyDirectoryLoadSuccess(directorySession, load.request, nextEntries);
      if (result.kind === "stale") {
        return false;
      }

      applyDirectorySession(result.session);
      status = `${nextEntries.length} entries`;
      return true;
    } catch (error) {
      if (resolveDirectoryLoadFailure(directorySession, load.request).kind === "stale") {
        return false;
      }

      status = errorMessage(error);
      return false;
    } finally {
      finishOperation(operation);
    }
  }

  async function refreshDirectory() {
    await loadDirectory(currentPath);
  }

  async function openCreateEntryPrompt(kind: CreateEntryKind, parentPath = currentPath) {
    if (!connectionId || busy) {
      return;
    }

    createEntryKind = kind;
    createEntryParentPath = parentPath || currentPath || ".";
    createEntryError = "";
  }

  function closeCreateEntryPrompt() {
    if (busy) {
      return;
    }

    createEntryKind = null;
    createEntryParentPath = "";
    createEntryError = "";
  }

  async function submitCreateEntry(name: string) {
    if (!connectionId || !createEntryKind || busy) {
      return;
    }

    const parent = createEntryParentPath || currentPath || ".";
    const nameError = validateCreateEntryName({
      name,
      existingEntries: parent === currentPath ? entries : [],
    });
    if (nameError) {
      createEntryError = nameError;
      return;
    }

    const kind = createEntryKind;
    const operation = startOperation(
      "creatingEntry",
      `creating ${kind === "file" ? "file" : "directory"} ${name}`,
    );
    if (!operation) {
      return;
    }

    createEntryError = "";
    status = `Creating ${kind === "file" ? "file" : "directory"} ${name}`;

    try {
      if (kind === "file") {
        const entry = await createFile(connectionId, parent, name);
        await refreshDirectoryAfterMutation({ kind: "create", parentPath: parent });
        const request = beginRemoteOpenRequest("editorOpen", entry.path);
        if (request) {
          const openResult = await readEditorFileForRequest(request);
          if (openResult.kind === "loaded") {
            status = `Created ${entry.name}`;
          } else if (openResult.kind === "failed") {
            status = `Created ${entry.name}; open failed: ${openResult.message}`;
          }
        } else {
          status = `Created ${entry.name}`;
        }
      } else {
        const entry = await createDir(connectionId, parent, name);
        await refreshDirectoryAfterMutation({ kind: "create", parentPath: parent });
        status = `Created ${entry.name}`;
      }

      createEntryKind = null;
      createEntryParentPath = "";
    } catch (error) {
      createEntryError = errorMessage(error);
      status = createEntryError;
    } finally {
      finishOperation(operation);
    }
  }

  async function openRenameEntryPrompt(entry: RemoteEntry) {
    if (!connectionId || busy) {
      return;
    }

    if (!(await resolveDirtyBeforeRenaming(entry))) {
      return;
    }

    renameEntryTarget = entry;
    renameEntryError = "";
  }

  function closeRenameEntryPrompt() {
    if (busy) {
      return;
    }

    renameEntryTarget = null;
    renameEntryError = "";
  }

  async function submitRenameEntry(newName: string) {
    if (!connectionId || !renameEntryTarget || busy) {
      return;
    }

    const targetParent = parentRemotePath(renameEntryTarget.path);
    const nameError = validateRenameEntryName({
      name: newName,
      targetEntry: renameEntryTarget,
      existingEntries: targetParent === currentPath ? entries : [],
    });
    if (nameError) {
      renameEntryError = nameError;
      return;
    }

    const target = renameEntryTarget;
    const oldPath = target.path;

    if (!(await resolveDirtyBeforeRenaming(target))) {
      return;
    }

    const operation = startOperation("renamingEntry", `renaming ${target.name}`);
    if (!operation) {
      return;
    }

    renameEntryError = "";
    status = `Renaming ${target.name}`;

    try {
      const renamed = await renameEntry(connectionId, oldPath, newName);
      await refreshDirectoryAfterMutation({ kind: "rename", path: oldPath });
      applyRenamedActivePath(oldPath, renamed);
      renameEntryTarget = null;
      status = `Renamed ${target.name} to ${renamed.name}`;
    } catch (error) {
      renameEntryError = errorMessage(error);
      status = renameEntryError;
    } finally {
      finishOperation(operation);
    }
  }

  async function openDeleteEntryPrompt(entry: RemoteEntry) {
    if (!connectionId || busy) {
      return;
    }

    const intent = createDeleteEntryIntent(entry);
    if (intent.kind === "blocked") {
      status = intent.reason;
      return;
    }

    if (!(await resolveDirtyBeforeDeleting(entry, intent.prompt.actionLabel))) {
      return;
    }

    deleteEntryTarget = entry;
    deleteEntryPrompt = intent.prompt;
    deleteEntryError = "";
    deleteTaskSnapshot = null;
    deleteTaskTerminalHandledTaskId = "";
    stopDeleteTaskPoll();
  }

  async function closeDeleteEntryPrompt() {
    if (busy && !deleteTaskSnapshot) {
      return;
    }

    if (deleteTaskSnapshot && !isDeleteTaskTerminal(deleteTaskSnapshot)) {
      if (deleteTaskSnapshot.phase === "readyToDelete") {
        await cancelActiveDeleteTask();
        return;
      }

      status = "Cancel the delete task before closing";
      return;
    }

    const taskId = deleteTaskSnapshot?.taskId ?? "";
    await dismissDeleteTaskSafely(taskId);

    deleteEntryTarget = null;
    deleteEntryPrompt = null;
    deleteEntryError = "";
    deleteTaskSnapshot = null;
    deleteTaskTerminalHandledTaskId = "";
    stopDeleteTaskPoll();
  }

  async function submitDeleteEntry() {
    if (!connectionId || !deleteEntryTarget || !deleteEntryPrompt || busy) {
      return;
    }

    const target = deleteEntryTarget;
    const prompt = deleteEntryPrompt;
    const intent = createDeleteEntryIntent(target);
    if (intent.kind === "blocked") {
      deleteEntryError = intent.reason;
      status = intent.reason;
      return;
    }

    if (!(await resolveDirtyBeforeDeleting(target, prompt.actionLabel))) {
      return;
    }

    const operation = startOperation("deletingEntry", `deleting ${target.name}`);
    if (!operation) {
      return;
    }

    deleteEntryError = "";
    status = shouldUseDeleteTask(target) ? `Scanning ${target.name}` : `Deleting ${target.name}`;

    try {
      if (shouldUseDeleteTask(target)) {
        const started = await startDeleteEntry(connectionId, target.path);
        deleteTaskSnapshot = started.snapshot;
        deleteTaskTerminalHandledTaskId = "";
        status = deleteTaskProgressLabel(started.snapshot);
        await handleDeleteTaskProgress(started.snapshot);
        await syncDeleteTaskSnapshot(started.taskId);
      } else {
        const deleted = await deleteEntry(connectionId, target.path);
        await refreshDirectoryAfterMutation({ kind: "delete", path: deleted.path });
        applyDeletedActivePath(deleted.path);
        deleteEntryTarget = null;
        deleteEntryPrompt = null;
        deleteEntryError = "";
        deleteTaskSnapshot = null;
        deleteTaskTerminalHandledTaskId = "";
        stopDeleteTaskPoll();
        status = `Deleted ${deleted.name}`;
      }
    } catch (error) {
      deleteEntryError = errorMessage(error);
      status = deleteEntryError;
    } finally {
      finishOperation(operation);
    }
  }

  async function downloadRemoteEntry(entry: RemoteEntry) {
    if (!connectionId || busy) {
      return;
    }

    if (downloadTaskSnapshot && !isDownloadTaskTerminal(downloadTaskSnapshot)) {
      status = "A download is already running";
      return;
    }

    if (entry.metadata.kind !== "file" && entry.metadata.kind !== "directory") {
      status = "Only files and folders can be downloaded";
      return;
    }

    status = `Downloading ${entry.name}`;

    try {
      const started = await startDownloadEntry(connectionId, entry.path);
      downloadTaskSnapshot = started.snapshot;
      downloadTaskTerminalHandledTaskId = "";
      recordDownloadSnapshot(started.snapshot);
      status = downloadTaskProgressLabel(started.snapshot);
      await handleDownloadTaskProgress(started.snapshot);
      await syncDownloadTaskSnapshot(started.taskId);
    } catch (error) {
      status = errorMessage(error);
    }
  }

  async function cancelActiveDeleteTask() {
    if (!deleteTaskSnapshot || (!deleteTaskCanStop && !deleteTaskReady)) {
      return;
    }

    const wasReady = deleteTaskSnapshot.phase === "readyToDelete";

    try {
      const snapshot = await cancelDeleteTask(deleteTaskSnapshot.taskId);
      await handleDeleteTaskProgress(snapshot);
      if (wasReady) {
        await dismissDeleteTaskSafely(snapshot.taskId);
        deleteEntryTarget = null;
        deleteEntryPrompt = null;
        deleteEntryError = "";
        deleteTaskSnapshot = null;
        deleteTaskTerminalHandledTaskId = "";
        stopDeleteTaskPoll();
        status = `Canceled delete for ${basenameRemotePath(snapshot.rootPath)}`;
      }
    } catch (error) {
      deleteEntryError = errorMessage(error);
      status = deleteEntryError;
    }
  }

  async function confirmActiveDeleteTask() {
    if (!deleteTaskSnapshot || !deleteTaskCanConfirm || busy) {
      return;
    }

    const taskId = deleteTaskSnapshot.taskId;
    const operation = startOperation(
      "deletingEntry",
      `deleting ${basenameRemotePath(deleteTaskSnapshot.rootPath)}`,
    );
    if (!operation) {
      return;
    }

    deleteEntryError = "";
    status = `Deleting ${basenameRemotePath(deleteTaskSnapshot.rootPath)}`;

    try {
      const snapshot = await confirmDeleteTask(taskId);
      await handleDeleteTaskProgress(snapshot);
    } catch (error) {
      deleteEntryError = errorMessage(error);
      status = deleteEntryError;
    } finally {
      finishOperation(operation);
    }
  }

  async function syncDeleteTaskSnapshot(taskId: string) {
    try {
      const snapshot = await getDeleteTask(taskId);
      await handleDeleteTaskProgress(snapshot);
    } catch (error) {
      if (deleteTaskSnapshot?.taskId === taskId) {
        const message = errorMessage(error);
        deleteEntryError = message;
        status = message;
      }
    }
  }

  function scheduleDeleteTaskPoll(taskId: string, delay = DELETE_TASK_POLL_MS) {
    if (deleteTaskPollTimer !== null) {
      return;
    }

    deleteTaskPollTimer = window.setTimeout(() => {
      deleteTaskPollTimer = null;
      void pollDeleteTaskSnapshot(taskId);
    }, delay);
  }

  function stopDeleteTaskPoll() {
    if (deleteTaskPollTimer !== null) {
      window.clearTimeout(deleteTaskPollTimer);
      deleteTaskPollTimer = null;
    }
  }

  async function pollDeleteTaskSnapshot(taskId: string) {
    if (
      !deleteTaskSnapshot
      || deleteTaskSnapshot.taskId !== taskId
      || isDeleteTaskTerminal(deleteTaskSnapshot)
    ) {
      return;
    }

    try {
      const snapshot = await getDeleteTask(taskId);
      await handleDeleteTaskProgress(snapshot);
    } catch (error) {
      if (deleteTaskSnapshot?.taskId === taskId) {
        deleteEntryError = errorMessage(error);
        status = deleteEntryError;
        scheduleDeleteTaskPoll(taskId, DELETE_TASK_POLL_MS * 2);
      }
    }
  }

  async function handleDeleteTaskProgress(snapshot: DeleteTaskSnapshot) {
    if (!deleteTaskSnapshot || snapshot.taskId !== deleteTaskSnapshot.taskId) {
      return;
    }

    deleteTaskSnapshot = snapshot;
    deleteEntryError = snapshot.phase === "failed" ? (snapshot.error ?? "Delete failed") : "";
    status = deleteTaskProgressLabel(snapshot);

    if (snapshot.phase === "readyToDelete") {
      stopDeleteTaskPoll();
      return;
    }

    if (!isDeleteTaskTerminal(snapshot)) {
      scheduleDeleteTaskPoll(snapshot.taskId, deleteTaskPollDelay(snapshot));
      return;
    }

    stopDeleteTaskPoll();

    if (deleteTaskTerminalHandledTaskId === snapshot.taskId) {
      return;
    }

    deleteTaskTerminalHandledTaskId = snapshot.taskId;

    try {
      await refreshDirectoryAfterMutation({ kind: "delete", path: snapshot.rootPath });
    } catch (error) {
      status = errorMessage(error);
    }

    if (snapshot.phase === "completed") {
      await dismissDeleteTaskSafely(snapshot.taskId);
      applyDeletedActivePath(snapshot.rootPath);
      deleteEntryTarget = null;
      deleteEntryPrompt = null;
      deleteEntryError = "";
      deleteTaskSnapshot = null;
      deleteTaskTerminalHandledTaskId = "";
      stopDeleteTaskPoll();
      status = `Deleted ${basenameRemotePath(snapshot.rootPath)}`;
      return;
    }

    if (snapshot.phase === "canceled") {
      status = `Canceled delete for ${basenameRemotePath(snapshot.rootPath)}`;
      return;
    }

    if (snapshot.phase === "failed") {
      status = deleteEntryError || "Delete failed";
    }
  }

  async function dismissDeleteTaskSafely(taskId: string) {
    if (!taskId) {
      return;
    }

    try {
      await dismissDeleteTask(taskId);
    } catch {
      // Terminal delete tasks are best-effort to dismiss.
    }
  }

  function deleteTaskPollDelay(snapshot: DeleteTaskSnapshot) {
    return snapshot.phase === "queued" || snapshot.progress.scannedEntries === 0
      ? DELETE_TASK_INITIAL_POLL_MS
      : DELETE_TASK_POLL_MS;
  }

  async function cancelActiveDownloadTask() {
    if (!downloadTaskSnapshot || !downloadTaskCanStop) {
      return;
    }

    try {
      const snapshot = await cancelDownloadTask(downloadTaskSnapshot.taskId);
      await handleDownloadTaskProgress(snapshot);
    } catch (error) {
      status = errorMessage(error);
    }
  }

  async function syncDownloadTaskSnapshot(taskId: string) {
    try {
      const snapshot = await getDownloadTask(taskId);
      await handleDownloadTaskProgress(snapshot);
    } catch (error) {
      if (downloadTaskSnapshot?.taskId === taskId) {
        status = errorMessage(error);
      }
    }
  }

  function scheduleDownloadTaskPoll(taskId: string, delay = DOWNLOAD_TASK_POLL_MS) {
    if (downloadTaskPollTimer !== null) {
      return;
    }

    downloadTaskPollTimer = window.setTimeout(() => {
      downloadTaskPollTimer = null;
      void pollDownloadTaskSnapshot(taskId);
    }, delay);
  }

  function stopDownloadTaskPoll() {
    if (downloadTaskPollTimer !== null) {
      window.clearTimeout(downloadTaskPollTimer);
      downloadTaskPollTimer = null;
    }
  }

  async function pollDownloadTaskSnapshot(taskId: string) {
    if (
      !downloadTaskSnapshot
      || downloadTaskSnapshot.taskId !== taskId
      || isDownloadTaskTerminal(downloadTaskSnapshot)
    ) {
      return;
    }

    try {
      const snapshot = await getDownloadTask(taskId);
      await handleDownloadTaskProgress(snapshot);
    } catch (error) {
      if (downloadTaskSnapshot?.taskId === taskId) {
        status = errorMessage(error);
        scheduleDownloadTaskPoll(taskId, DOWNLOAD_TASK_POLL_MS * 2);
      }
    }
  }

  async function handleDownloadTaskProgress(snapshot: DownloadTaskSnapshot) {
    if (!downloadTaskSnapshot || snapshot.taskId !== downloadTaskSnapshot.taskId) {
      return;
    }

    downloadTaskSnapshot = snapshot;
    recordDownloadSnapshot(snapshot);
    status = downloadTaskProgressLabel(snapshot);

    if (!isDownloadTaskTerminal(snapshot)) {
      scheduleDownloadTaskPoll(snapshot.taskId, downloadTaskPollDelay(snapshot));
      return;
    }

    stopDownloadTaskPoll();

    if (downloadTaskTerminalHandledTaskId === snapshot.taskId) {
      return;
    }

    downloadTaskTerminalHandledTaskId = snapshot.taskId;
    status = downloadTaskCompletionLabel(snapshot);
    await dismissDownloadTaskSafely(snapshot.taskId);
    downloadTaskSnapshot = null;
    downloadTaskTerminalHandledTaskId = "";
  }

  function recordDownloadSnapshot(snapshot: DownloadTaskSnapshot) {
    const isNewDownload = !downloadHistory.some((record) => record.taskId === snapshot.taskId);
    downloadHistory = upsertDownloadRecord(downloadHistory, snapshot);
    if (isNewDownload && !downloadPanelOpen) {
      downloadUnreadCount += 1;
    }
  }

  function canceledDownloadSnapshot(snapshot: DownloadTaskSnapshot): DownloadTaskSnapshot {
    return {
      ...snapshot,
      phase: "canceled",
      cancelRequested: true,
      progress: {
        ...snapshot.progress,
        currentPath: null,
      },
    };
  }

  function toggleDownloadsPanel() {
    downloadPanelOpen = !downloadPanelOpen;
    if (downloadPanelOpen) {
      downloadUnreadCount = 0;
    }
  }

  function closeDownloadsPanel() {
    downloadPanelOpen = false;
  }

  async function openDownloadedFolder(record: DownloadRecord) {
    if (!record.localPath) {
      status = "Download has no local folder yet";
      return;
    }

    try {
      await openDownloadFolder(record.localPath);
      status = `Opened ${record.localPath}`;
    } catch (error) {
      status = errorMessage(error);
    }
  }

  async function dismissDownloadTaskSafely(taskId: string) {
    if (!taskId) {
      return;
    }

    try {
      await dismissDownloadTask(taskId);
    } catch {
      // Download task cleanup is best-effort after the final status is shown.
    }
  }

  function downloadTaskPollDelay(snapshot: DownloadTaskSnapshot) {
    return snapshot.phase === "queued" || snapshot.progress.downloadedBytes === 0
      ? DOWNLOAD_TASK_INITIAL_POLL_MS
      : DOWNLOAD_TASK_POLL_MS;
  }

  async function loadParentDirectory() {
    if (!canGoUp) {
      return;
    }

    await loadDirectory(parentRemotePath(currentPath));
  }

  async function loadRemoteChildren(path: string) {
    const requestConnectionId = connectionId;
    if (!requestConnectionId) {
      throw new Error("Not connected");
    }

    const children = await listDir(requestConnectionId, path);
    if (connectionId !== requestConnectionId) {
      throw new Error(`Connection changed while loading ${path}`);
    }

    return children;
  }

  function updateStatus(message: string) {
    status = message;
  }

  function terminalConnectionSnapshot() {
    return {
      connectionId,
      hostAlias: connectedHostAlias || selectedHost,
    };
  }

  function syncTerminalConnection() {
    terminalController.syncConnection();
  }

  function toggleTerminalPanel() {
    terminalController.toggleVisibilityOrCreate();
  }

  function hideTerminalPanel() {
    terminalController.hidePanel();
  }

  function createNewTerminal() {
    terminalController.createTerminal();
  }

  function openTerminalAt(path: string) {
    terminalController.createTerminal(path);
  }

  function toggleCodexPanel() {
    if (agentWorkspace.visible) {
      hideCodexPanel();
      return;
    }

    if (agentWorkspace.sessionOrder.length > 0) {
      void showExistingCodexPanel();
      return;
    }

    void openCodexAt(currentPath || ".");
  }

  function hideCodexPanel() {
    agentWorkspace = hideAgentWorkspace(agentWorkspace);
    status = "Codex hidden";
  }

  function currentCodexThreadSettings(): CodexThreadStartSettings {
    return codexThreadStartSettingsForProfile(codexApprovalProfile, {
      model: codexModel,
      reasoningEffort: codexReasoningEffort,
    });
  }

  function updateCodexApprovalProfile(profile: CodexApprovalProfile) {
    codexApprovalProfile = profile;
    status = `Codex approval: ${profile}`;
  }

  function updateCodexReasoningEffort(effort: CodexReasoningEffort) {
    codexReasoningEffort = effort;
    status = `Codex reasoning: ${effort}`;
  }

  function updateCodexModel(model: string) {
    codexModel = model;
    status = `Codex model: ${model || "default"}`;
  }

  async function openCodexAt(path: string) {
    if (agentWorkspace.sessionOrder.length > 0) {
      await showExistingCodexPanel();
      return;
    }

    if (!connectionId) {
      status = "Not connected";
      return;
    }

    const result = createAgentWorkspaceSession(
      agentWorkspace,
      agentConnectionSnapshot(),
      path || ".",
      currentCodexThreadSettings(),
    );
    agentWorkspace = result.state;
    status = `Codex session: ${result.session.cwd}`;
    if (await detectCodexIfNeeded()) {
      await startCodexAppServer(result.session.sessionId);
    }
  }

  async function showExistingCodexPanel() {
    agentWorkspace = showAgentWorkspace(agentWorkspace);
    status = "Codex shown";

    const sessionId = agentWorkspace.activeSessionId;
    if (!sessionId) {
      return false;
    }

    const ready = await ensureCodexSessionStarted(sessionId);
    if (ready) {
      refreshCodexHistoryIfIdle(sessionId);
      refreshCodexModelsIfIdle(sessionId);
    }

    return ready;
  }

  async function ensureCodexSessionStarted(sessionId: string) {
    const session = agentWorkspace.sessionsById[sessionId];
    if (!session) {
      return false;
    }

    if (session.status === "starting" || session.status === "running") {
      return true;
    }

    if (!await detectCodexIfNeeded()) {
      return false;
    }

    return startCodexAppServer(sessionId);
  }

  async function detectCodex(force = false) {
    const ready = await detectCodexIfNeeded(force);
    if (ready && agentWorkspace.activeSessionId) {
      await ensureCodexSessionStarted(agentWorkspace.activeSessionId);
    }
  }

  async function detectCodexIfNeeded(force = false) {
    const connection = agentConnectionSnapshot();
    if (!connection.connectionId) {
      status = "Not connected";
      return false;
    }

    if (!force && !shouldDetectAgentProvider(agentWorkspace, connection)) {
      return agentWorkspace.discovery.status === "ready";
    }

    const discovery = beginAgentDiscovery(agentWorkspace, connection);
    agentWorkspace = discovery.state;
    status = "Detecting remote Codex";

    try {
      const detection = await detectRemoteCodex(discovery.request.connectionId);
      agentWorkspace = resolveAgentDiscoverySuccess(
        agentWorkspace,
        discovery.request,
        detection,
      );
      status = agentWorkspace.discovery.message;
      return agentWorkspace.discovery.status === "ready"
        && agentWorkspace.discovery.requestId === discovery.request.requestId
        && agentWorkspace.discovery.connectionId === discovery.request.connectionId;
    } catch (error) {
      agentWorkspace = resolveAgentDiscoveryFailure(
        agentWorkspace,
        discovery.request,
        errorMessage(error),
      );
      status = agentWorkspace.discovery.message;
      return false;
    }
  }

  async function startCodexAppServer(sessionId: string) {
    const session = agentWorkspace.sessionsById[sessionId];
    if (!session) {
      return false;
    }

    if (session.status === "starting" || session.status === "running") {
      status = session.message;
      return true;
    }

    agentWorkspace = beginAgentSessionStart(agentWorkspace, sessionId);
    status = "Starting Codex app-server";

    const outputChannel = new Channel<AgentOutput>((payload) => {
      applyAgentOutput(payload);
    });

    try {
      const started = await startAgentSession(
        session.connectionId,
        session.cwd,
        outputChannel,
      );
      agentWorkspace = resolveAgentSessionStarted(
        agentWorkspace,
        sessionId,
        started.snapshot,
      );
      await drainCodexOutput(started.agentId);
      const bootstrapped = await bootstrapCodexProtocol(sessionId, started.agentId);
      status = agentWorkspace.sessionsById[sessionId]?.protocol.message
        ?? (bootstrapped ? "Starting Codex thread" : started.snapshot.message);
      return true;
    } catch (error) {
      const message = errorMessage(error);
      agentWorkspace = resolveAgentSessionStartFailure(agentWorkspace, sessionId, message);
      status = message;
      return false;
    }
  }

  async function bootstrapCodexProtocol(sessionId: string, backendAgentId: string) {
    if (!backendAgentId) {
      return false;
    }

    const initializeId = reserveCodexRequestId(sessionId);
    if (!initializeId) {
      return false;
    }

    agentWorkspace = beginAgentProtocolBootstrap(agentWorkspace, sessionId, initializeId);
    status = "Initializing Codex app-server";

    const initialize = createCodexInitializeRequest(initializeId, appInfo.version);
    if (!await sendCodexRpcMessage(sessionId, backendAgentId, initialize)) {
      return false;
    }

    status = agentWorkspace.sessionsById[sessionId]?.protocol.message
      ?? "Initializing Codex app-server";
    return true;
  }

  async function continueCodexProtocolAfterInitialize(sessionId: string) {
    const session = agentWorkspace.sessionsById[sessionId];
    if (!session || session.protocol.status !== "initialized" || !session.backendAgentId) {
      return false;
    }

    const threadStartId = reserveCodexRequestId(sessionId);
    if (!threadStartId) {
      return false;
    }

    agentWorkspace = markAgentProtocolThreadStarting(
      agentWorkspace,
      sessionId,
      threadStartId,
    );
    if (!await sendCodexRpcMessage(
      sessionId,
      session.backendAgentId,
      createCodexInitializedNotification(),
    )) {
      return false;
    }

    if (!await sendCodexRpcMessage(
      sessionId,
      session.backendAgentId,
      createCodexThreadStartRequest(
        threadStartId,
        agentWorkspace.sessionsById[sessionId]?.cwd ?? ".",
        agentWorkspace.sessionsById[sessionId]?.protocol.requestedThreadSettings
          ?? currentCodexThreadSettings(),
      ),
    )) {
      return false;
    }

    status = "Starting Codex thread";
    return true;
  }

  function reserveCodexRequestId(sessionId: string) {
    const reserved = reserveAgentProtocolRequestId(agentWorkspace, sessionId);
    agentWorkspace = reserved.state;
    return reserved.requestId;
  }

  async function sendCodexRpcMessage(
    sessionId: string,
    backendAgentId: string,
    message: CodexRpcOutboundMessage,
  ) {
    try {
      const line = encodeCodexRpcMessage(message);
      await writeAgentSession(backendAgentId, line);
      agentWorkspace = appendAgentProtocolOutbound(agentWorkspace, sessionId, message);
      return true;
    } catch (error) {
      const message = errorMessage(error);
      agentWorkspace = resolveAgentProtocolFailure(agentWorkspace, sessionId, message);
      status = message;
      return false;
    }
  }

  async function sendCodexPrompt(sessionId: string, text: string) {
    const session = agentWorkspace.sessionsById[sessionId];
    if (!session || !session.backendAgentId || !session.protocol.threadId) {
      status = "Codex thread is not ready";
      return;
    }
    if (session.protocol.status !== "threadReady") {
      status = session.protocol.message;
      return;
    }

    const selectedHistory = session.protocol.remoteHistory.selected;
    const selectedHistoryThreadId = selectedHistory.status === "ready"
      ? selectedHistory.threadId
      : "";
    if (selectedHistory.status !== "idle" && selectedHistory.status !== "ready") {
      status = selectedHistory.message || "Remote Codex thread is not ready";
      return;
    }

    if (selectedHistoryThreadId && selectedHistoryThreadId !== session.protocol.threadId) {
      const resumeRequestId = reserveCodexRequestId(sessionId);
      if (!resumeRequestId) {
        return;
      }

      agentWorkspace = beginAgentHistoryThreadResume(
        agentWorkspace,
        sessionId,
        selectedHistoryThreadId,
        text,
        resumeRequestId,
      );
      status = "Resuming Codex thread";
      await sendCodexRpcMessage(
        sessionId,
        session.backendAgentId,
        createCodexThreadResumeRequest(
          resumeRequestId,
          selectedHistoryThreadId,
          currentCodexThreadSettings(),
        ),
      );
      return;
    }

    const turnStartId = reserveCodexRequestId(sessionId);
    if (!turnStartId) {
      return;
    }

    const targetThreadId = selectedHistoryThreadId || session.protocol.threadId;
    agentWorkspace = selectedHistoryThreadId
      ? beginAgentHistoryThreadTurn(
        agentWorkspace,
        sessionId,
        selectedHistoryThreadId,
        text,
        turnStartId,
      )
      : beginAgentTurn(agentWorkspace, sessionId, text, turnStartId);
    status = "Codex is responding";
    await sendCodexRpcMessage(
      sessionId,
      session.backendAgentId,
      createCodexTurnStartRequest(
        turnStartId,
        targetThreadId,
        text,
        currentCodexThreadSettings(),
      ),
    );
  }

  async function sendReadyCodexResumePrompt(sessionId: string) {
    const session = agentWorkspace.sessionsById[sessionId];
    const pending = session?.protocol.pendingResumeTurn ?? null;
    if (
      !session
      || !session.backendAgentId
      || !pending
      || pending.status !== "readyToSend"
    ) {
      return;
    }

    const turnStartId = reserveCodexRequestId(sessionId);
    if (!turnStartId) {
      return;
    }

    agentWorkspace = beginAgentPendingResumeTurn(agentWorkspace, sessionId, turnStartId);
    status = "Codex is responding";
    await sendCodexRpcMessage(
      sessionId,
      session.backendAgentId,
      createCodexTurnStartRequest(
        turnStartId,
        pending.threadId,
        pending.text,
        currentCodexThreadSettings(),
      ),
    );
  }

  async function refreshCodexHistory(sessionId: string) {
    const session = agentWorkspace.sessionsById[sessionId];
    if (!session || !session.backendAgentId) {
      status = "Codex app-server is not ready";
      return;
    }
    if (!session.protocol.threadId) {
      status = "Codex thread is not ready";
      return;
    }

    const listRequestId = reserveCodexRequestId(sessionId);
    if (!listRequestId) {
      return;
    }

    agentWorkspace = beginAgentRemoteHistoryList(agentWorkspace, sessionId, listRequestId);
    status = "Loading remote Codex history";
    await sendCodexRpcMessage(
      sessionId,
      session.backendAgentId,
      createCodexThreadListRequest(listRequestId),
    );
  }

  function refreshCodexHistoryIfIdle(sessionId: string) {
    const session = agentWorkspace.sessionsById[sessionId];
    if (
      !session
      || session.status !== "running"
      || !session.backendAgentId
      || !session.protocol.threadId
      || session.protocol.remoteHistory.status !== "idle"
    ) {
      return;
    }

    void refreshCodexHistory(sessionId);
  }

  async function refreshCodexModels(sessionId: string) {
    const session = agentWorkspace.sessionsById[sessionId];
    if (!session || !session.backendAgentId) {
      status = "Codex app-server is not ready";
      return;
    }

    const requestId = reserveCodexRequestId(sessionId);
    if (!requestId) {
      return;
    }

    agentWorkspace = beginAgentModelList(agentWorkspace, sessionId, requestId);
    status = "Loading Codex models";
    await sendCodexRpcMessage(
      sessionId,
      session.backendAgentId,
      createCodexModelListRequest(requestId),
    );
  }

  function refreshCodexModelsIfIdle(sessionId: string) {
    const session = agentWorkspace.sessionsById[sessionId];
    if (
      !session
      || session.status !== "running"
      || !session.backendAgentId
      || session.protocol.modelList.status !== "idle"
    ) {
      return;
    }

    void refreshCodexModels(sessionId);
  }

  function refreshActiveCodexHistoryIfIdle() {
    if (!agentWorkspace.activeSessionId) {
      return;
    }

    refreshCodexHistoryIfIdle(agentWorkspace.activeSessionId);
  }

  async function readCodexHistoryThread(sessionId: string, threadId: string) {
    const session = agentWorkspace.sessionsById[sessionId];
    if (!session || !session.backendAgentId) {
      status = "Codex app-server is not ready";
      return;
    }
    if (!threadId) {
      status = "No remote Codex thread selected";
      return;
    }

    const readRequestId = reserveCodexRequestId(sessionId);
    if (!readRequestId) {
      return;
    }

    const sortDirection = "desc";
    agentWorkspace = beginAgentRemoteHistoryTurnsList(
      agentWorkspace,
      sessionId,
      threadId,
      readRequestId,
      sortDirection,
    );
    status = "Loading remote Codex thread";
    await sendCodexRpcMessage(
      sessionId,
      session.backendAgentId,
      createCodexThreadTurnsListRequest(readRequestId, threadId, {
        sortDirection,
        itemsView: "full",
      }),
    );
  }

  function closeCodexHistoryThread(sessionId: string) {
    agentWorkspace = showAgentHistoryList(agentWorkspace, sessionId);
  }

  function openCodexLiveConversation(sessionId: string) {
    agentWorkspace = openAgentLiveConversation(agentWorkspace, sessionId);
  }

  async function respondToCodexApproval(
    sessionId: string,
    requestId: string,
    decision: CodexApprovalDecision,
  ) {
    const session = agentWorkspace.sessionsById[sessionId];
    if (!session || !session.backendAgentId) {
      status = "Codex app-server is not ready";
      return;
    }

    const approval = session.protocol.pendingApprovals.find(
      (approval) => approval.requestId === requestId,
    );
    if (!approval) {
      status = "Approval request is no longer pending";
      return;
    }

    const response = createCodexApprovalResponse(approval, decision);
    if (await sendCodexRpcMessage(sessionId, session.backendAgentId, response)) {
      agentWorkspace = resolveAgentApprovalRequest(agentWorkspace, sessionId, requestId);
      status = decision === "deny" ? "Codex approval denied" : "Codex approval sent";
    }
  }

  async function handleAgentExit(exit: AgentExit) {
    const sessionId = agentWorkspaceSessionIdForBackend(agentWorkspace, exit.agentId);
    if (!sessionId) {
      return;
    }

    await drainCodexOutput(exit.agentId);
    agentWorkspace = resolveAgentSessionExit(agentWorkspace, exit);
    status = exit.message;
  }

  async function drainCodexOutput(agentId: string) {
    const sessionId = agentWorkspaceSessionIdForBackend(agentWorkspace, agentId);
    const afterSerial = sessionId
      ? agentWorkspace.sessionsById[sessionId]?.lastOutputSerial ?? 0
      : 0;

    try {
      const drain = await drainAgentOutput(agentId, afterSerial);
      for (const output of drain.outputs) {
        applyAgentOutput(output);
      }
    } catch {
      // Output recovery is best-effort; channel delivery is the main path.
    }
  }

  function applyAgentOutput(output: AgentOutput) {
    const sessionId = agentWorkspaceSessionIdForBackend(agentWorkspace, output.agentId);
    const previousCompletedTurnCount = sessionId
      ? agentWorkspace.sessionsById[sessionId]?.protocol.completedTurnCount ?? 0
      : 0;
    agentWorkspace = appendAgentSessionOutput(agentWorkspace, output);
    if (sessionId) {
      const nextSession = agentWorkspace.sessionsById[sessionId];
      if (nextSession?.protocol.pendingResumeTurn?.status === "readyToSend") {
        void sendReadyCodexResumePrompt(sessionId);
      }
      if (nextSession?.protocol.status === "threadReady") {
        refreshCodexModelsIfIdle(sessionId);
      }
    }
    if (!sessionId || sessionId !== agentWorkspace.activeSessionId) {
      return;
    }

    const session = agentWorkspace.sessionsById[sessionId];
    if (session?.protocol.status === "initialized") {
      void continueCodexProtocolAfterInitialize(sessionId);
      status = session.protocol.message;
      return;
    }
    if (
      session?.protocol.status === "threadReady"
      || session?.protocol.status === "turnRunning"
      || session?.protocol.status === "failed"
    ) {
      status = session.protocol.message;
      if (session.protocol.status === "threadReady") {
        if (
          session.protocol.completedTurnCount > previousCompletedTurnCount
          && session.protocol.remoteHistory.status !== "loading"
        ) {
          void refreshCodexHistory(sessionId);
        } else {
          refreshCodexHistoryIfIdle(sessionId);
        }
      }
    }
  }

  function agentConnectionSnapshot() {
    return {
      connectionId,
      hostAlias: connectedHostAlias || selectedHost,
    };
  }

  async function killTerminal(sessionId: string) {
    await terminalController.killTerminal(sessionId);
  }

  function activateTerminal(sessionId: string) {
    terminalController.activateTerminal(sessionId);
  }

  async function handleTerminalReady(sessionId: string, cols: number, rows: number) {
    await terminalController.handleReady(sessionId, cols, rows);
  }

  function writeTerminalData(sessionId: string, data: string) {
    terminalController.writeData(sessionId, data);
  }

  async function resizeTerminalView(sessionId: string, cols: number, rows: number) {
    await terminalController.resizeView(sessionId, cols, rows);
  }

  function handleTerminalProcessTitle(sessionId: string, title: string) {
    terminalController.handleProcessTitle(sessionId, title);
  }

  function handleTerminalExit(payload: TerminalExit) {
    terminalController.handleExit(payload);
  }

  function handleTerminalPanelError(sessionId: string, message: string) {
    terminalController.handlePanelError(sessionId, message);
  }

  function applyAppOperation(nextOperation: AppOperationState) {
    appOperation = nextOperation;
    busy = isAppOperationBusy(nextOperation);
  }

  function startOperation(kind: AppOperationKind, label = "") {
    const operation = beginAppOperation(appOperation, kind, label);
    if (operation.kind === "busy") {
      status = appOperationBusyMessage(operation.state) || "Wait for the current operation";
      return null;
    }

    applyAppOperation(operation.state);
    return operation.token;
  }

  function replaceOperation(
    token: AppOperationToken | null,
    kind: AppOperationKind,
    label = "",
  ) {
    if (!token) {
      return null;
    }

    const operation = replaceAppOperation(appOperation, token, kind, label);
    if (operation.kind === "stale") {
      return null;
    }

    applyAppOperation(operation.state);
    return operation.token;
  }

  function finishOperation(token: AppOperationToken | null) {
    if (!token) {
      return false;
    }

    const operation = finishAppOperationState(appOperation, token);
    if (operation.kind === "stale") {
      return false;
    }

    applyAppOperation(operation.state);
    return true;
  }

  function applyDirectorySession(nextSession: DirectorySession) {
    directorySession = nextSession;
    connectionId = nextSession.connectionId;
    currentPath = nextSession.currentPath;
    entries = nextSession.entries;
    directoryChange = nextSession.directoryChange;
  }

  function applyFileSessionRegistry(
    nextRegistry: FileSessionRegistryState,
    options: { syncLargeView?: boolean } = {},
  ) {
    editorLiveTextState = retainEditorLiveText(
      editorLiveTextState,
      nextRegistry.sessionOrder,
    );
    fileSessionFeedbackState = retainFileSessionFeedback(
      fileSessionFeedbackState,
      nextRegistry.sessionOrder,
    );
    fileSessionRegistry = nextRegistry;
    fileSession = activeFileSession(nextRegistry);
    applyActiveFileFeedbackMirror(getFileSessionFeedback(
      fileSessionFeedbackState,
      nextRegistry.activeSessionId,
    ));

    if (options.syncLargeView !== false) {
      syncLargeViewStateToActiveSession();
    }
  }

  function replaceActiveFileSession(nextSession: FileSession) {
    const activeSessionId = fileSessionRegistry.activeSessionId;

    if (!nextSession.path || nextSession.mode === "empty") {
      applyFileSessionRegistry(clearFileSessionRegistry(fileSessionRegistry));
      editorLiveTextState = createEditorLiveTextState();
      fileSession = nextSession;
      applyActiveFileFeedbackMirror(createFileSessionFeedback());
      return;
    }

    if (!activeSessionId) {
      fileSession = nextSession;
      return;
    }

    const result = updateFileSessionInRegistry(
      fileSessionRegistry,
      activeSessionId,
      () => nextSession,
    );

    if (result.kind === "missing") {
      fileSession = nextSession;
      return;
    }

    applyFileSessionRegistry(result.state, { syncLargeView: false });
  }

  function syncLargeViewStateToActiveSession() {
    if (fileSession.mode !== "largeView") {
      stopLargeFileStream("reset");
      largeViewMode = "page";
      largeFileWindow = null;
      largeFilePageIndex = 1;
      largeFileScrollTarget = "none";
      resetLargeFileCache(null, { clearAutoFill: true });
      return;
    }

    if (!largeFileWindow || largeFileWindow.path !== fileSession.path) {
      stopLargeFileStream("reset");
      largeViewMode = "page";
      largeFileWindow = null;
      largeFilePageIndex = 1;
      largeFileScrollTarget = "none";
      resetLargeFileCache(fileSession.metadata, { clearAutoFill: true });
    }
  }

  function updateActiveFileSession(update: (session: FileSession) => FileSession) {
    const activeSessionId = fileSessionRegistry.activeSessionId;

    if (!activeSessionId) {
      replaceActiveFileSession(update(fileSession));
      return;
    }

    const result = updateFileSessionInRegistry(
      fileSessionRegistry,
      activeSessionId,
      update,
    );

    if (result.kind === "missing") {
      replaceActiveFileSession(update(fileSession));
      return;
    }

    applyFileSessionRegistry(result.state, { syncLargeView: false });
  }

  function replaceFileSession(sessionId: FileSessionId, nextSession: FileSession) {
    if (!sessionId || sessionId === fileSessionRegistry.activeSessionId) {
      replaceActiveFileSession(nextSession);
      return;
    }

    const result = updateFileSessionInRegistry(
      fileSessionRegistry,
      sessionId,
      () => nextSession,
    );

    if (result.kind === "missing") {
      return;
    }

    applyFileSessionRegistry(result.state, { syncLargeView: false });
  }

  function updateFileSessionById(
    sessionId: FileSessionId,
    update: (session: FileSession) => FileSession,
  ) {
    if (!sessionId || sessionId === fileSessionRegistry.activeSessionId) {
      updateActiveFileSession(update);
      return;
    }

    const result = updateFileSessionInRegistry(fileSessionRegistry, sessionId, update);
    if (result.kind === "missing") {
      return;
    }

    applyFileSessionRegistry(result.state, { syncLargeView: false });
  }

  function applyActiveFileFeedback(nextFeedback: FileSessionFeedback) {
    const activeSessionId = fileSessionRegistry.activeSessionId;

    if (activeSessionId) {
      fileSessionFeedbackState = setFileSessionFeedback(
        fileSessionFeedbackState,
        activeSessionId,
        nextFeedback,
      );
    }

    applyActiveFileFeedbackMirror(nextFeedback);
  }

  function updateActiveFileFeedback(
    update: (feedback: FileSessionFeedback) => FileSessionFeedback,
  ) {
    const activeSessionId = fileSessionRegistry.activeSessionId;
    const result = updateFileSessionFeedback(
      fileSessionFeedbackState,
      activeSessionId,
      update,
    );
    fileSessionFeedbackState = result.state;
    applyActiveFileFeedbackMirror(result.feedback);
  }

  function setFileSessionFeedbackForSession(
    sessionId: FileSessionId,
    nextFeedback: FileSessionFeedback,
  ) {
    if (!sessionId || sessionId === fileSessionRegistry.activeSessionId) {
      applyActiveFileFeedback(nextFeedback);
      return;
    }

    fileSessionFeedbackState = setFileSessionFeedback(
      fileSessionFeedbackState,
      sessionId,
      nextFeedback,
    );
  }

  function updateFileSessionFeedbackForSession(
    sessionId: FileSessionId,
    update: (feedback: FileSessionFeedback) => FileSessionFeedback,
  ) {
    if (!sessionId || sessionId === fileSessionRegistry.activeSessionId) {
      updateActiveFileFeedback(update);
      return;
    }

    const result = updateFileSessionFeedback(
      fileSessionFeedbackState,
      sessionId,
      update,
    );
    fileSessionFeedbackState = result.state;
  }

  function applyActiveFileFeedbackMirror(nextFeedback: FileSessionFeedback) {
    remoteChangeNotice = nextFeedback.remoteChangeNotice;
    lastSaveFailure = nextFeedback.lastSaveFailure;
  }

  function beginRemoteOpenRequest(kind: OpenFileRequestKind, path: string) {
    const result = beginOpenFileRequest({
      state: openFileWorkflow,
      kind,
      connectionId,
      path,
    });

    openFileWorkflow = result.state;

    if (result.kind === "notConnected") {
      status = "Not connected";
      return null;
    }

    if (result.kind === "missingPath") {
      status = "No file to open";
      return null;
    }

    return result.request;
  }

  async function readEditorFileForRequest(request: OpenFileRequest) {
    try {
      const result = await openFile(request.connectionId, request.path);
      const outcome = resolveEditorOpenSuccess(
        openFileWorkflow,
        request,
        connectionId,
        result,
      );
      openFileWorkflow = outcome.state;

      if (outcome.kind === "stale") {
        return { kind: "stale" as const };
      }

      if (request.kind === "editorReload") {
        applyEditorReloadResult(outcome.result);
      } else {
        applyOpenFileResult(outcome.result);
      }
      return { kind: "loaded" as const, result: outcome.result };
    } catch (error) {
      const failure = resolveOpenFileFailure(openFileWorkflow, request, connectionId);
      openFileWorkflow = failure.state;

      if (failure.kind === "stale") {
        return { kind: "stale" as const };
      }

      return { kind: "failed" as const, message: openFileErrorMessage(error) };
    }
  }

  async function refreshDirectoryAfterMutation(mutation: DirectoryMutation) {
    const plan = beginDirectoryRefreshAfterMutation(directorySession, mutation);
    await applyDirectoryRefreshPlan(plan);
  }

  async function applyDirectoryRefreshPlan(
    plan: ReturnType<typeof beginDirectoryRefreshAfterMutation>,
  ) {
    if (plan.kind === "notConnected") {
      throw new Error("Not connected");
    }

    if (plan.kind === "markChanged") {
      applyDirectorySession(plan.session);
      return;
    }

    applyDirectorySession(plan.session);
    const nextEntries = await listDir(plan.request.connectionId, plan.request.path);
    const result = applyDirectoryLoadSuccess(directorySession, plan.request, nextEntries);
    if (result.kind === "loaded") {
      applyDirectorySession(result.session);
    }
  }

  async function selectFile(entry: RemoteEntry) {
    if (!connectionId || busy) {
      return;
    }

    await executeFileOpenIntent(
      resolveFileSelectionIntent({
        entry,
        state: fileOpenIntentState(),
      }),
      "opening another file",
    );
  }

  async function openFileWithViewer(entry: RemoteEntry) {
    if (!connectionId || busy) {
      return;
    }

    await executeFileOpenIntent(
      resolveOpenWithViewerIntent({
        entry,
        state: fileOpenIntentState(),
      }),
      "opening the file viewer",
    );
  }

  async function openAgentFileLink(path: string) {
    if (!connectionId || busy) {
      status = connectionId ? "Busy" : "Not connected";
      return;
    }

    const trimmedPath = path.trim();
    if (!trimmedPath.startsWith("/")) {
      status = "Codex file links must be absolute paths";
      return;
    }

    try {
      status = `Opening ${trimmedPath}`;
      const metadata = await statPath(connectionId, trimmedPath);
      await executeFileOpenIntent(
        resolveFileSelectionIntent({
          entry: {
            path: trimmedPath,
            name: remotePathName(trimmedPath),
            metadata,
          },
          state: fileOpenIntentState(),
        }),
        "opening linked file",
      );
    } catch (error) {
      status = openFileErrorMessage(error);
    }
  }

  async function executeFileOpenIntent(
    action: FileOpenIntentAction,
    dirtyReason: string,
  ) {
    syncActiveEditorLiveText();
    await executeFileOpenCommand(
      createFileOpenCommand({
        action,
        state: { dirty, preserveDirtyTabs: true },
        dirtyReason,
      }),
    );
  }

  async function executeFileOpenCommand(command: FileOpenCommand) {
    switch (command.kind) {
      case "cancel":
        if (command.status) {
          status = command.status;
        }
        return;
      case "promptLargeFile": {
        const choice = await requestLargeFileChoice(command.prompt);
        await executeFileOpenIntent(
          resolveLargeFilePromptIntent(command.entry, choice),
          command.dirtyReason,
        );
        return;
      }
      case "confirmDirty": {
        const confirmed = await resolveDirtyBefore(command.reason);
        await executeFileOpenCommand(
          resumeFileOpenAfterDirtyChoice({
            action: command.action,
            confirmed,
          }),
        );
        return;
      }
      case "openEditor":
      case "openViewer":
        await executeFileOpenAction(command);
        return;
    }
  }

  async function executeFileOpenAction(action: FileOpenExecutableAction) {
    switch (action.kind) {
      case "openEditor":
        await openFileInEditor(action.path);
        return;
      case "openViewer":
        await loadLargeFilePage(
          action.entry.path,
          largeFileTotalPages(action.entry.metadata),
          "bottom",
          action.entry.metadata,
          "bottom",
        );
        return;
    }
  }

  function fileOpenIntentState() {
    return {
      activePath,
      activeMode,
      dirty,
    };
  }

  function remotePathName(path: string) {
    return path.split("/").filter(Boolean).at(-1) || path;
  }

  async function openFileInEditor(path: string) {
    if (!connectionId || busy) {
      return false;
    }

    const operation = startOperation("openingFile", `opening ${path}`);
    if (!operation) {
      return false;
    }

    const request = beginRemoteOpenRequest("editorOpen", path);
    if (!request) {
      finishOperation(operation);
      return false;
    }

    status = `Opening ${path}`;

    try {
      const result = await readEditorFileForRequest(request);
      if (result.kind === "stale") {
        return false;
      }

      if (result.kind === "failed") {
        status = result.message;
        return false;
      }

      status = `Opened ${formatBytes(result.result.metadata.size)}`;
      return true;
    } finally {
      finishOperation(operation);
    }
  }

  async function saveActiveFile(options: SaveActiveFileOptions = {}) {
    return saveFileSession(fileSessionRegistry.activeSessionId, options);
  }

  async function saveFileSession(
    sessionId: FileSessionId,
    options: SaveActiveFileOptions = {},
  ) {
    syncActiveEditorLiveText();
    const session = fileSessionRegistry.sessionsById[sessionId];
    if (!session) {
      status = "File tab no longer exists";
      return false;
    }

    const feedback = getFileSessionFeedback(fileSessionFeedbackState, sessionId);
    const text = sessionId === fileSessionRegistry.activeSessionId
      ? currentEditorText()
      : getEditorLiveText(editorLiveTextState, sessionId, session.editorText);

    if (session.mode !== "editor") {
      status = session.mode === "largeView" ? "Large file view is read-only" : "No file to save";
      return false;
    }

    if (!connectionId || busy) {
      return false;
    }

    if (checkingRemoteChange) {
      status = "Wait for remote check";
      return false;
    }

    const prepared = beginSaveWorkflow({
      session,
      text,
      options,
      remoteChangeNotice: feedback.remoteChangeNotice,
    });

    if (prepared.kind === "missingActiveFile") {
      status = "No file to save";
      return false;
    }

    if (prepared.kind === "pathMismatch") {
      status = `Save canceled; ${prepared.expectedPath} is no longer active`;
      return false;
    }

    if (prepared.kind === "knownConflict") {
      status = "Remote file changed";
      return resolveSaveConflict(prepared.path, prepared.details, sessionId);
    }

    if (prepared.kind !== "ready") {
      return false;
    }

    const operation = startOperation("savingFile", `saving ${prepared.snapshot.path}`);
    if (!operation) {
      return false;
    }

    status = `Saving ${prepared.snapshot.path}`;
    let saveFailure: SaveFailureWorkflowOutcome | null = null;

    try {
      const result = await saveFile(connectionId, prepared.request);
      syncActiveEditorLiveText();
      const liveTextBeforeSaveResult = getEditorLiveText(
        editorLiveTextState,
        sessionId,
        session.editorText,
      );
      const latestSession = fileSessionRegistry.sessionsById[sessionId];
      const saveApplication = resolveSaveSuccessApplication({
        latestSession,
        snapshot: prepared.snapshot,
        result,
        liveTextBeforeSaveResult,
      });

      if (saveApplication.kind === "tabClosed") {
        status = saveApplication.status;
        return true;
      }

      replaceFileSession(sessionId, saveApplication.session);
      applySaveEditorLiveTextEffect(sessionId, saveApplication.editorLiveTextEffect);
      setFileSessionFeedbackForSession(sessionId, saveApplication.feedback);
      status = saveApplication.status;
    } catch (error) {
      saveFailure = resolveSaveFailureWorkflow({
        snapshot: prepared.snapshot,
        isConflict: isConflictError(error),
        details: commandErrorDetails(error),
        message: errorMessage(error),
      });
    } finally {
      finishOperation(operation);
    }

    const failureApplication = saveFailure
      ? resolveSaveFailureApplication({
        failure: saveFailure,
        session,
        snapshot: prepared.snapshot,
        feedback: getFileSessionFeedback(fileSessionFeedbackState, sessionId),
      })
      : null;

    if (failureApplication?.kind === "conflict") {
      setFileSessionFeedbackForSession(sessionId, failureApplication.feedback);
      status = failureApplication.status;
      return resolveSaveConflict(
        failureApplication.path,
        failureApplication.details,
        sessionId,
      );
    }

    if (failureApplication?.kind === "failed") {
      setFileSessionFeedbackForSession(sessionId, failureApplication.feedback);
      status = failureApplication.status;
      return false;
    }

    return true;
  }

  function applySaveEditorLiveTextEffect(
    sessionId: FileSessionId,
    effect: SaveEditorLiveTextEffect,
  ) {
    switch (effect.kind) {
      case "clear":
        editorLiveTextState = clearEditorLiveText(editorLiveTextState, sessionId);
        return;
      case "set":
        editorLiveTextState = setEditorLiveText(
          editorLiveTextState,
          sessionId,
          effect.text,
        );
        return;
      case "unchanged":
        return;
    }
  }

  async function checkActiveRemoteChange() {
    if (busy || checkingRemoteChange) {
      status = "Wait for the current operation";
      return false;
    }

    const check = beginRemoteChangeCheck({
      state: remoteChangeWorkflow,
      session: fileSession,
      connectionId,
    });
    remoteChangeWorkflow = check.state;

    switch (check.kind) {
      case "notConnected":
        status = "Not connected";
        return false;
      case "notEditor":
        status = activeMode === "largeView" ? "Large file view is read-only" : "No file to check";
        return false;
      case "missingActiveFile":
        status = "No file to check";
        return false;
      case "ready":
        break;
    }

    const request = check.request;
    checkingRemoteChange = true;
    status = `Checking ${request.path}`;

    try {
      const metadata = await statPath(request.connectionId, request.path);
      const result = resolveRemoteChangeCheckSuccess(
        remoteChangeWorkflow,
        request,
        connectionId,
        fileSession,
        metadata,
      );
      remoteChangeWorkflow = result.state;

      switch (result.kind) {
        case "unchanged":
          updateActiveFileFeedback((feedback) =>
            setRemoteChangeNotice(feedback, result.notice),
          );
          status = "Remote unchanged";
          return true;
        case "changed":
          updateActiveFileFeedback((feedback) =>
            setRemoteChangeNotice(feedback, result.notice),
          );
          status = "Remote file changed";
          return false;
        case "stale":
          return false;
        case "missingActiveFile":
          status = "No file to check";
          return false;
        case "notEditor":
          status = "Only editor files can be checked";
          return false;
      }
    } catch (error) {
      const result = resolveRemoteChangeCheckFailure(
        remoteChangeWorkflow,
        request,
        connectionId,
        fileSession,
        errorMessage(error),
      );
      remoteChangeWorkflow = result.state;

      if (result.kind === "failed") {
        updateActiveFileFeedback((feedback) =>
          setRemoteChangeNotice(feedback, result.notice),
        );
        status = result.notice.message;
      }
      return false;
    } finally {
      checkingRemoteChange = false;
    }
  }

  async function reloadActiveFile(expectedPath = activePath) {
    if (!connectionId || !activePath || busy) {
      return false;
    }

    if (expectedPath && activePath !== expectedPath) {
      status = `Reload canceled; ${expectedPath} is no longer active`;
      return false;
    }

    if (activeMode === "largeView" && largeViewMode === "stream") {
      return startLargeFileStream();
    }

    if (activeMode === "largeView" && largeFileWindow) {
      return loadLargeFilePage(
        activePath,
        largeFilePageIndex,
        largeFilePageIndex === largeFileTotalPages(largeFileWindow.metadata) ? "bottom" : "top",
        largeFileWindow.metadata,
        largeFilePageIndex === largeFileTotalPages(largeFileWindow.metadata) ? "bottom" : "top",
      );
    }

    const path = activePath;
    const operation = startOperation("reloadingFile", `reloading ${path}`);
    if (!operation) {
      return false;
    }

    const request = beginRemoteOpenRequest("editorReload", path);
    if (!request) {
      finishOperation(operation);
      return false;
    }

    status = `Reloading ${path}`;

    try {
      const result = await readEditorFileForRequest(request);
      if (result.kind === "stale") {
        return false;
      }

      if (result.kind === "failed") {
        status = result.message;
        return false;
      }

      status = `Reloaded ${formatBytes(result.result.metadata.size)}`;
      return true;
    } finally {
      finishOperation(operation);
    }
  }

  async function loadLargeFilePage(
    path: string,
    requestedPageIndex: number,
    scrollTarget: LargeFileScrollTarget,
    metadata: RemoteMetadata | null,
    firstPaint: LargeFileFirstPaint = "top",
  ) {
    if (!connectionId || busy || !metadata) {
      return false;
    }

    const plan = createLargeFilePageLoadPlan({
      requestedPageIndex,
      metadata,
      firstPaint,
    });

    if (!plan.hasPageContent) {
      status = "No page content to load";
      return false;
    }

    const operation = startOperation("loadingLargeFile", `loading page ${plan.pageIndex}`);
    if (!operation) {
      return false;
    }

    const pageLoad = beginLargeFilePageLoad({
      connectionId,
      path,
      openFileWorkflow,
      largeFileCache,
    });
    openFileWorkflow = pageLoad.openFileWorkflow;
    largeFileCache = pageLoad.largeFileCache;

    if (pageLoad.kind === "notConnected") {
      status = "Not connected";
      finishOperation(operation);
      return false;
    }

    if (pageLoad.kind === "missingPath") {
      status = "No file to open";
      finishOperation(operation);
      return false;
    }

    status = `Loading page ${plan.pageIndex}`;

    try {
      const outcome = await loadLargeFilePageWindow({
        request: pageLoad.request,
        plan,
        getCachedWindow: cachedLargeFileWindow,
        readRange: (readConnectionId, readPath, startOffset, endOffset) =>
          readLargeFileRangeForConnection(
            readConnectionId,
            readPath,
            startOffset,
            endOffset,
            { cache: false },
          ),
        getOpenFileWorkflow: () => openFileWorkflow,
        getCurrentConnectionId: () => connectionId,
      });
      openFileWorkflow = outcome.openFileWorkflow;

      if (outcome.kind === "stale") {
        return false;
      }

      if (outcome.kind === "failed") {
        status = openFileErrorMessage(outcome.error);
        return false;
      }

      applyLargeFileWindowResult(outcome.result, outcome.pageIndex);
      if (outcome.source === "remote") {
        cacheLargeFileWindow(outcome.result);
      }
      requestLargeFileScroll(scrollTarget);
      status = `Loaded page ${largeFilePageIndex}/${largeFileTotalPages(outcome.result.metadata)}`;

      if (outcome.source === "cache") {
        scheduleLargeFilePrefetch(outcome.result, outcome.pageIndex);
        return true;
      }

      scheduleLargeFileAutoFill(outcome.result, plan.fillDirection, outcome.pageIndex);
      return true;
    } finally {
      finishOperation(operation);
    }
  }

  async function completeLargeFilePage(
    path: string,
    snapshot: string,
    generation: number,
    direction: LargeFileFillDirection,
    pageIndex: number,
  ) {
    if (!connectionId) {
      return;
    }

    const autoFill = startLargeFileAutoFill(largeFileCache, snapshot, path, pageIndex);
    if (!autoFill.started) {
      return;
    }

    const fillKey = autoFill.key;
    largeFileCache = autoFill.state;

    try {
      while (
        connectionId &&
        activeMode === "largeView" &&
        largeFileCache.generation === generation &&
        largeFileCache.snapshot === snapshot &&
        largeFileWindow &&
        largeFileWindow.path === path &&
        largeFilePageIndex === pageIndex
      ) {
        const current = largeFileWindow;
        const bytesToRead = nextLargeFileFillBytes(current, direction, pageIndex);
        if (bytesToRead <= 0) {
          break;
        }

        const chunk = direction === "before"
          ? await readLargeFileRange(current.path, current.startOffset - bytesToRead, current.startOffset)
          : await readLargeFileRange(current.path, current.endOffset, current.endOffset + bytesToRead);

        if (!largeFileWindow || !sameLargeFileRange(largeFileWindow, current)) {
          return;
        }

        const merged = mergeLargeFileWindows(chunk, current, direction);
        if (!merged) {
          status = "Large file changed; refresh the view";
          return;
        }

        largeFileWindow = merged;
        updateActiveFileSession((session) => updateFileSessionMetadata(session, merged.metadata));
        cacheLargeFileWindow(merged);
        requestLargeFileScroll(direction === "before" ? "preserve" : "none");
      }

      if (
        largeFileWindow &&
        largeFileWindow.path === path &&
        largeFileSnapshotKey(largeFileWindow.metadata) === snapshot
      ) {
        scheduleLargeFilePrefetch(largeFileWindow, pageIndex);
        status = `Loaded page ${largeFilePageIndex}/${largeFileTotalPages(largeFileWindow.metadata)}`;
      }
    } catch (error) {
      status = openFileErrorMessage(error);
    } finally {
      largeFileCache = finishLargeFileAutoFill(largeFileCache, fillKey);
    }
  }

  async function loadLargeFileHead() {
    if (!largeFileWindow) {
      return;
    }

    await loadLargeFilePage(largeFileWindow.path, 1, "top", largeFileWindow.metadata, "top");
  }

  async function loadLargeFilePrevious() {
    if (!largeFileWindow) {
      return;
    }

    await loadLargeFilePage(
      largeFileWindow.path,
      largeFilePageIndex - 1,
      "top",
      largeFileWindow.metadata,
      "top",
    );
  }

  async function loadLargeFileNext() {
    if (!largeFileWindow) {
      return;
    }

    await loadLargeFilePage(
      largeFileWindow.path,
      largeFilePageIndex + 1,
      "top",
      largeFileWindow.metadata,
      "top",
    );
  }

  async function loadLargeFileTail() {
    if (!largeFileWindow) {
      return;
    }

    await loadLargeFilePage(
      largeFileWindow.path,
      largeFileTotalPages(largeFileWindow.metadata),
      "bottom",
      largeFileWindow.metadata,
      "bottom",
    );
  }

  async function refreshLargeFileWindow() {
    if (!largeFileWindow) {
      return;
    }

    const isTailPage = largeFilePageIndex === largeFileTotalPages(largeFileWindow.metadata);
    await loadLargeFilePage(
      largeFileWindow.path,
      largeFilePageIndex,
      isTailPage ? "bottom" : "top",
      largeFileWindow.metadata,
      isTailPage ? "bottom" : "top",
    );
  }

  async function goToLargeFilePage(pageIndex: number) {
    if (!largeFileWindow) {
      return;
    }

    await loadLargeFilePage(
      largeFileWindow.path,
      pageIndex,
      "top",
      largeFileWindow.metadata,
      "top",
    );
  }

  async function editLargeFileAnyway() {
    if (!activePath || busy) {
      return;
    }

    stopLargeFileStream("pause");
    await openFileInEditor(activePath);
  }

  function applyLargeFileStreamState(nextState: LargeFileStreamState) {
    streamState = nextState;
    streamChunks = nextState.chunks;
    streamMetadata = nextState.metadata;
    streamOffset = nextState.offset;
    streamBufferBytes = nextState.bufferBytes;
    streamDroppedBytes = nextState.droppedBytes;
    streamSkippedBytes = nextState.skippedBytes;
    streamRunning = nextState.running;
    streamFollow = nextState.follow;
    streamPolling = nextState.polling;
    streamGeneration = nextState.generation;
    streamEncoding = nextState.encoding;
  }

  async function startLargeFileStream() {
    if (!connectionId || !activePath || busy) {
      return false;
    }

    const path = activePath;
    const operation = startOperation("startingLargeFileStream", `starting stream ${path}`);
    if (!operation) {
      return false;
    }

    stopLargeFileStream("reset");
    largeViewMode = "stream";
    applyLargeFileStreamState(startLargeFileStreamState(streamState));
    status = `Starting stream ${path}`;

    try {
      const outcome = await startLargeFileStreamRun({
        connectionId,
        path,
        generation: streamGeneration,
        statPath,
        readFileWindow,
        isCurrent: streamIsCurrent,
      });

      switch (outcome.kind) {
        case "stale":
          return false;
        case "failed":
          applyLargeFileStreamState(setLargeFileStreamRunning(streamState, false));
          status = openFileErrorMessage(outcome.error);
          return false;
        case "empty":
          applyLargeFileStreamState(setLargeFileStreamMetadata(streamState, outcome.metadata));
          updateActiveFileSession((session) => updateFileSessionMetadata(session, outcome.metadata));
          applyLargeFileStreamState(resetLargeFileStreamBuffer(streamState));
          break;
        case "loaded":
          applyLargeFileStreamState(setLargeFileStreamMetadata(streamState, outcome.metadata));
          updateActiveFileSession((session) => updateFileSessionMetadata(session, outcome.metadata));
          applyLargeFileStreamState(resetLargeFileStreamBuffer(streamState));
          applyLargeFileStreamState(appendLargeFileStreamResult(streamState, outcome.result));
          updateActiveFileSession((session) => updateFileSessionMetadata(session, outcome.result.metadata));
          break;
      }

      requestLargeFileScroll("bottom");
      scheduleStreamPoll(streamGeneration);
      status = "Stream running";
      return true;
    } finally {
      finishOperation(operation);
    }
  }

  function pauseLargeFileStream() {
    if (largeViewMode !== "stream") {
      return;
    }

    stopLargeFileStream("pause");
    status = "Stream paused";
  }

  function resumeLargeFileStream() {
    if (largeViewMode !== "stream" || streamRunning) {
      return;
    }

    applyLargeFileStreamState(resumeLargeFileStreamState(streamState));
    status = "Stream running";
    scheduleStreamPoll(streamGeneration);
  }

  function setLargeFileStreamFollow(nextFollow: boolean) {
    applyLargeFileStreamState(setLargeFileStreamFollowState(streamState, nextFollow));
    if (streamFollow) {
      requestLargeFileScroll("bottom");
    }
  }

  async function backToLargeFilePage() {
    if (!activePath) {
      return;
    }

    const metadata = streamMetadata ?? activeMetadata ?? largeFileWindow?.metadata ?? null;
    stopLargeFileStream("pause");
    largeViewMode = "page";

    if (!metadata) {
      return;
    }

    await loadLargeFilePage(
      activePath,
      largeFileTotalPages(metadata),
      "bottom",
      metadata,
      "bottom",
    );
  }

  function stopLargeFileStream(mode: LargeFileStreamStopMode) {
    clearStreamTimer();
    applyLargeFileStreamState(stopLargeFileStreamState(streamState, mode));
  }

  function clearStreamTimer() {
    if (streamTimer !== null) {
      window.clearTimeout(streamTimer);
      streamTimer = null;
    }
  }

  function scheduleStreamPoll(generation: number, delay = STREAM_POLL_MS) {
    clearStreamTimer();
    if (!streamRunning || largeViewMode !== "stream") {
      return;
    }

    streamTimer = window.setTimeout(() => {
      streamTimer = null;
      void pollLargeFileStream(generation);
    }, delay);
  }

  async function pollLargeFileStream(generation: number) {
    if (
      streamPolling ||
      !connectionId ||
      !activePath ||
      !streamRunning ||
      largeViewMode !== "stream" ||
      generation !== streamGeneration
    ) {
      return;
    }

    const path = activePath;
    applyLargeFileStreamState(setLargeFileStreamPolling(streamState, true));

    try {
      const outcome = await pollLargeFileStreamRun({
        connectionId,
        path,
        generation,
        offset: streamOffset,
        statPath,
        readFileWindow,
        isCurrent: streamIsCurrent,
      });
      applyLargeFileStreamPollOutcome(outcome);
    } finally {
      applyLargeFileStreamState(setLargeFileStreamPolling(streamState, false));
      if (streamIsCurrent(generation, path) && streamRunning) {
        scheduleStreamPoll(generation);
      }
    }
  }

  function applyLargeFileStreamPollOutcome(outcome: LargeFileStreamPollResult) {
    switch (outcome.kind) {
      case "stale":
        return;
      case "failed":
        status = openFileErrorMessage(outcome.error);
        return;
      case "idle":
        applyLargeFileStreamState(setLargeFileStreamMetadata(streamState, outcome.metadata));
        updateActiveFileSession((session) => updateFileSessionMetadata(session, outcome.metadata));
        return;
      case "read":
        applyLargeFileStreamState(setLargeFileStreamMetadata(streamState, outcome.metadata));
        updateActiveFileSession((session) => updateFileSessionMetadata(session, outcome.metadata));
        if (outcome.skippedBytes > 0) {
          applyLargeFileStreamState(
            addLargeFileStreamSkippedBytes(streamState, outcome.skippedBytes),
          );
        }
        applyLargeFileStreamState(appendLargeFileStreamResult(streamState, outcome.result));
        updateActiveFileSession((session) => updateFileSessionMetadata(session, outcome.result.metadata));
        status = `Stream read ${formatBytes(outcome.result.endOffset - outcome.result.startOffset)}`;
        if (streamFollow) {
          requestLargeFileScroll("bottom");
        }
        return;
      case "truncated":
        applyLargeFileStreamState(resetLargeFileStreamForTruncate(streamState, outcome.metadata));
        updateActiveFileSession((session) => updateFileSessionMetadata(session, outcome.metadata));
        if (outcome.result) {
          applyLargeFileStreamState(appendLargeFileStreamResult(streamState, outcome.result));
          updateActiveFileSession((session) => updateFileSessionMetadata(session, outcome.result.metadata));
        }
        status = "Stream reset after remote truncation";
        if (streamFollow) {
          requestLargeFileScroll("bottom");
        }
        return;
    }
  }

  function streamIsCurrent(generation: number, path: string) {
    return isLargeFileStreamCurrent(
      {
        connectionId,
        activePath,
        activeMode,
        largeViewMode,
        streamRunning,
        streamGeneration,
      },
      generation,
      path,
    );
  }

  async function resolveSaveConflict(
    filePath: string,
    details: SaveConflictDetails | null,
    sessionId = fileSessionRegistry.activeSessionId,
  ) {
    if (sessionId && sessionId !== fileSessionRegistry.activeSessionId) {
      const activated = await activateFileTab(sessionId);
      if (!activated) {
        return false;
      }
    }

    const prompt = createSaveConflictWorkflowPrompt(filePath, details);
    const choice = await requestSaveConflictChoice(prompt);
    const outcome = resolveSaveConflictWorkflow({
      activePath,
      prompt,
      choice,
    });

    switch (outcome.kind) {
      case "cancel":
        status = outcome.status;
        return false;
      case "stale":
        status = outcome.status;
        return false;
      case "reload":
        await reloadActiveFile(outcome.filePath);
        return false;
      case "overwrite":
        return saveFileSession(sessionId, outcome.saveOptions);
    }
  }

  function markDirty() {
    updateActiveFileSession(markFileSessionDirty);
    updateActiveFileFeedback(clearUnchangedRemoteChangeNotice);
  }

  function currentEditorText() {
    return editorComponent?.getText() ?? editorText;
  }

  function syncActiveEditorLiveText() {
    const sessionId = fileSessionRegistry.activeSessionId;
    if (!sessionId || fileSession.mode !== "editor" || !fileSession.dirty) {
      return;
    }

    editorLiveTextState = setEditorLiveText(
      editorLiveTextState,
      sessionId,
      currentEditorText(),
    );
  }

  function requestLargeFileScroll(target: LargeFileScrollTarget) {
    largeFileScrollTarget = target;
    if (target !== "none") {
      largeFileScrollRequest += 1;
    }
  }

  async function readLargeFileRange(path: string, startOffset: number, endOffset: number) {
    if (!connectionId) {
      throw new Error("No large file range to read");
    }

    return readLargeFileRangeForConnection(connectionId, path, startOffset, endOffset);
  }

  async function readLargeFileRangeForConnection(
    readConnectionId: string,
    path: string,
    startOffset: number,
    endOffset: number,
    options: { cache?: boolean } = {},
  ) {
    return readLargeFileRangeForConnectionController({
      connectionId: readConnectionId,
      path,
      startOffset,
      endOffset,
      readFileWindow,
      getCachedWindow: cachedLargeFileWindow,
      cacheWindow: options.cache === false ? undefined : cacheLargeFileWindow,
    });
  }

  function cachedLargeFileWindow(path: string, startOffset: number, endOffset: number) {
    return getCachedLargeFileWindow(largeFileCache, path, startOffset, endOffset);
  }

  function cacheLargeFileWindow(result: FileWindowResult) {
    largeFileCache = cacheLargeFileWindowResult(largeFileCache, result);
  }

  function resetLargeFileCache(
    metadata: RemoteMetadata | null = null,
    options: { clearAutoFill?: boolean } = {},
  ) {
    largeFileCache = resetLargeFileCacheState(largeFileCache, metadata, options);
  }

  function scheduleLargeFileAutoFill(
    result: FileWindowResult,
    direction: LargeFileFillDirection,
    pageIndex = largeFilePageIndex,
  ) {
    if (nextLargeFileFillBytes(result, direction, pageIndex) <= 0) {
      scheduleLargeFilePrefetch(result);
      return;
    }

    const generation = largeFileCache.generation;
    const snapshot = largeFileSnapshotKey(result.metadata);
    window.setTimeout(() => {
      void completeLargeFilePage(
        result.path,
        snapshot,
        generation,
        direction,
        pageIndex,
      );
    }, 60);
  }

  function scheduleLargeFilePrefetch(result: FileWindowResult, pageIndex = largeFilePageIndex) {
    const generation = largeFileCache.generation;
    const path = result.path;
    const snapshot = largeFileSnapshotKey(result.metadata);
    const fileSize = result.metadata.size;

    window.setTimeout(() => {
      void prefetchLargeFileNeighbors(path, pageIndex, fileSize, snapshot, generation);
    }, 80);
  }

  async function prefetchLargeFileNeighbors(
    path: string,
    pageIndex: number,
    fileSize: number,
    snapshot: string,
    generation: number,
  ) {
    if (
      !connectionId ||
      activeMode !== "largeView" ||
      largeFileCache.generation !== generation ||
      largeFileCache.snapshot !== snapshot ||
      !largeFileWindow ||
      largeFileWindow.path !== path
    ) {
      return;
    }

    const ranges = adjacentLargeFilePageRanges(pageIndex, fileSize);

    for (const range of ranges) {
      if (
        !connectionId ||
        activeMode !== "largeView" ||
        largeFileCache.generation !== generation ||
        largeFileCache.snapshot !== snapshot ||
        !largeFileWindow ||
        largeFileWindow.path !== path
      ) {
        return;
      }

      await prefetchLargeFileRange(path, range.startOffset, range.endOffset, snapshot, generation);
    }
  }

  async function prefetchLargeFileRange(
    path: string,
    startOffset: number,
    endOffset: number,
    snapshot: string,
    generation: number,
  ) {
    if (!connectionId) {
      return;
    }

    const prefetch = startLargeFilePrefetch(
      largeFileCache,
      snapshot,
      path,
      startOffset,
      endOffset,
    );
    if (!prefetch.started) {
      return;
    }

    const key = prefetch.key;
    const prefetchConnectionId = connectionId;
    largeFileCache = prefetch.state;

    try {
      const result = await readFileWindow(prefetchConnectionId, {
        path: { raw: path },
        anchor: "offset",
        offset: startOffset,
        maxBytes: endOffset - startOffset,
      });

      if (
        connectionId !== prefetchConnectionId ||
        largeFileCache.generation !== generation ||
        largeFileCache.snapshot !== snapshot ||
        largeFileSnapshotKey(result.metadata) !== snapshot ||
        result.startOffset !== startOffset ||
        result.endOffset !== endOffset
      ) {
        return;
      }

      largeFileCache = completeLargeFilePrefetch(largeFileCache, key, result, {
        snapshot,
        startOffset,
        endOffset,
      });
    } catch {
      // Prefetch is opportunistic; foreground reads will report failures.
    } finally {
      largeFileCache = finishLargeFilePrefetch(largeFileCache, key);
    }
  }

  async function resolveDirtyBefore(actionLabel: string) {
    return resolveDirtySessionBefore(
      fileSessionRegistry.activeSessionId,
      actionLabel,
    );
  }

  async function resolveDirtySessionBefore(
    sessionId: FileSessionId,
    actionLabel: string,
  ) {
    syncActiveEditorLiveText();
    const session = fileSessionRegistry.sessionsById[sessionId];
    if (!session) {
      return true;
    }

    const filePath = session.path;
    if (!session.dirty || !filePath) {
      return true;
    }

    if (busy) {
      status = "Wait for the current operation";
      return false;
    }

    const prompt = createDirtyActionPrompt(filePath, actionLabel);
    const choice = await requestDirtyChoice(prompt);
    const outcome = resolveDirtyActionWorkflow({
      activePath: session.path,
      prompt,
      choice,
    });

    switch (outcome.kind) {
      case "cancel":
        status = outcome.status;
        return false;
      case "stale":
        status = outcome.status;
        return false;
      case "discard":
        updateFileSessionById(sessionId, discardFileSessionChanges);
        editorLiveTextState = clearEditorLiveText(editorLiveTextState, sessionId);
        updateFileSessionFeedbackForSession(sessionId, clearLastSaveFailure);
        return true;
      case "save":
        return (await saveFileSession(sessionId, outcome.saveOptions)) &&
          !(fileSessionRegistry.sessionsById[sessionId] ?? fileSession).dirty;
    }
  }

  async function resolveAllDirtyBefore(actionLabel: string) {
    syncActiveEditorLiveText();

    while (true) {
      const dirtySessionId = firstDirtySessionId(fileSessionRegistry);
      if (!dirtySessionId) {
        return true;
      }

      if (dirtySessionId !== fileSessionRegistry.activeSessionId) {
        const activated = await activateFileTab(dirtySessionId);
        if (!activated) {
          return false;
        }
      }

      const resolved = await resolveDirtySessionBefore(dirtySessionId, actionLabel);
      if (!resolved) {
        return false;
      }
    }
  }

  async function resolveDirtyBeforeRenaming(entry: RemoteEntry) {
    syncActiveEditorLiveText();
    const filePath = entry.path;
    let sessionId = findFileSessionId(fileSessionRegistry, filePath, "editor");
    let session = sessionId ? fileSessionRegistry.sessionsById[sessionId] : null;

    if (!session || !session.dirty) {
      return true;
    }

    if (busy) {
      status = "Wait for the current operation";
      return false;
    }

    if (sessionId !== fileSessionRegistry.activeSessionId) {
      const activated = await activateFileTab(sessionId);
      if (!activated) {
        return false;
      }
      sessionId = fileSessionRegistry.activeSessionId;
      session = fileSessionRegistry.sessionsById[sessionId] ?? null;
      if (!session || !session.dirty || session.path !== filePath) {
        return true;
      }
    }

    const prompt = createRenameDirtyActionPrompt(filePath);
    const choice = await requestDirtyChoice(prompt);
    const outcome = resolveRenameDirtyActionWorkflow({
      activePath,
      prompt,
      choice,
    });

    switch (outcome.kind) {
      case "cancel":
        status = outcome.status;
        return false;
      case "stale":
        status = outcome.status;
        return false;
      case "reload":
        return reloadActiveFile(outcome.filePath);
      case "save":
        return saveFileSession(sessionId, outcome.saveOptions);
    }
  }

  async function resolveDirtyBeforeDeleting(entry: RemoteEntry, actionLabel: string) {
    syncActiveEditorLiveText();

    while (true) {
      const removal = removeFileSessionsUnderPath(fileSessionRegistry, entry.path);
      if (removal.kind !== "dirty") {
        return true;
      }

      if (busy) {
        status = "Wait for the current operation";
        return false;
      }

      const dirtySessionId = removal.dirtySessionIds[0];
      if (!dirtySessionId) {
        return true;
      }

      if (dirtySessionId !== fileSessionRegistry.activeSessionId) {
        const activated = await activateFileTab(dirtySessionId);
        if (!activated) {
          return false;
        }
      }

      const resolved = await resolveDirtySessionBefore(dirtySessionId, actionLabel);
      if (!resolved) {
        return false;
      }
    }
  }

  function requestDirtyChoice(prompt: DirtyPromptState) {
    if (dirtyPromptPromise) {
      return dirtyPromptPromise;
    }

    dirtyPromptPromise = new Promise<DirtyChoice>((resolve) => {
      dirtyPrompt = {
        ...prompt,
        resolve: (choice) => {
          dirtyPromptPromise = null;
          resolve(choice);
        },
      };
    });

    return dirtyPromptPromise;
  }

  function answerDirtyPrompt(choice: DirtyChoice) {
    if (!dirtyPrompt) {
      return;
    }

    const prompt = dirtyPrompt;
    dirtyPrompt = null;
    prompt.resolve(choice);
  }

  function requestSaveConflictChoice(
    prompt: SaveConflictPromptState,
  ) {
    if (saveConflictPromptPromise) {
      return saveConflictPromptPromise;
    }

    saveConflictPromptPromise = new Promise<SaveConflictChoice>((resolve) => {
      saveConflictPrompt = {
        ...prompt,
        resolve: (choice) => {
          saveConflictPromptPromise = null;
          resolve(choice);
        },
      };
    });

    return saveConflictPromptPromise;
  }

  function answerSaveConflictPrompt(choice: SaveConflictChoice) {
    if (!saveConflictPrompt) {
      return;
    }

    const prompt = saveConflictPrompt;
    saveConflictPrompt = null;
    prompt.resolve(choice);
  }

  function requestActiveSave() {
    void saveActiveFile();
  }

  function requestRemoteChangeCheck() {
    void checkActiveRemoteChange();
  }

  async function activateFileTab(sessionId: FileSessionId) {
    if (!sessionId || sessionId === fileSessionRegistry.activeSessionId || busy) {
      return false;
    }

    syncActiveEditorLiveText();
    const result = activateFileSession(fileSessionRegistry, sessionId);
    if (result.kind === "missing") {
      status = "File tab no longer exists";
      return false;
    }

    applyFileSessionRegistry(result.state);
    await tick();
    status = `Activated ${result.session.path}`;
    await ensureActiveLargeViewLoaded();
    return true;
  }

  async function closeFileTab(sessionId = fileSessionRegistry.activeSessionId) {
    if (!sessionId || busy) {
      return;
    }

    syncActiveEditorLiveText();
    const target = fileSessionRegistry.sessionsById[sessionId];
    if (!target) {
      status = "File tab no longer exists";
      return;
    }

    if (sessionId !== fileSessionRegistry.activeSessionId) {
      if (!target.dirty) {
        const closed = closeFileSession(fileSessionRegistry, sessionId, { force: true });
        if (closed.kind !== "closed") {
          status = "File tab no longer exists";
          return;
        }

        fileSessionFeedbackState = clearFileSessionFeedback(
          fileSessionFeedbackState,
          closed.closedSessionId,
        );
        editorLiveTextState = clearEditorLiveText(
          editorLiveTextState,
          closed.closedSessionId,
        );
        applyFileSessionRegistry(closed.state, { syncLargeView: false });
        status = "File closed";
        return;
      }

      if (!(await activateFileTab(sessionId))) {
        return;
      }

      if (!(await resolveDirtySessionBefore(sessionId, "closing the file"))) {
        return;
      }
    } else if (!(await resolveDirtySessionBefore(sessionId, "closing the file"))) {
      return;
    }

    const closed = closeFileSession(fileSessionRegistry, sessionId, { force: true });
    if (closed.kind !== "closed") {
      status = "File tab no longer exists";
      return;
    }

    fileSessionFeedbackState = clearFileSessionFeedback(
      fileSessionFeedbackState,
      closed.closedSessionId,
    );
    editorLiveTextState = clearEditorLiveText(
      editorLiveTextState,
      closed.closedSessionId,
    );
    applyFileSessionRegistry(closed.state);
    status = "File closed";
    await ensureActiveLargeViewLoaded();
  }

  async function ensureActiveLargeViewLoaded() {
    if (
      fileSession.mode !== "largeView" ||
      !fileSession.path ||
      !fileSession.metadata ||
      largeFileWindow?.path === fileSession.path
    ) {
      return;
    }

    await loadLargeFilePage(
      fileSession.path,
      largeFileTotalPages(fileSession.metadata),
      "bottom",
      fileSession.metadata,
      "bottom",
    );
  }

  function retryLastSaveFailure() {
    if (!canRetrySaveFailure(fileSession, lastSaveFailure)) {
      updateActiveFileFeedback(clearLastSaveFailure);
      status = "No failed save to retry";
      return;
    }

    void saveActiveFile({ expectedPath: lastSaveFailure.path });
  }

  function requestLargeFileChoice(prompt: LargeFilePromptState) {
    if (largeFilePromptPromise) {
      return largeFilePromptPromise;
    }

    largeFilePromptPromise = new Promise<LargeFileChoice>((resolve) => {
      largeFilePrompt = {
        ...prompt,
        resolve: (choice) => {
          largeFilePromptPromise = null;
          resolve(choice);
        },
      };
    });

    return largeFilePromptPromise;
  }

  function answerLargeFilePrompt(choice: LargeFileChoice) {
    if (!largeFilePrompt) {
      return;
    }

    const prompt = largeFilePrompt;
    largeFilePrompt = null;
    prompt.resolve(choice);
  }

  function clearActiveFile(nextStatus: string) {
    applyActiveFileEffects([
      { kind: "invalidateOpenFileRequests" },
      { kind: "invalidateRemoteChangeChecks" },
      { kind: "resetLargeFileStream" },
      { kind: "resetLargeFileCache", metadata: null, clearAutoFill: true },
    ]);
    applyFileSessionRegistry(clearFileSessionRegistry(fileSessionRegistry));
    editorLiveTextState = createEditorLiveTextState();
    fileSessionFeedbackState = createFileSessionFeedbackState();
    fileSession = createFileSession();
    applyActiveFileFeedbackMirror(createFileSessionFeedback());
    largeViewMode = "page";
    largeFileWindow = null;
    largeFilePageIndex = 1;
    largeFileScrollTarget = "none";
    if (nextStatus) {
      status = nextStatus;
    }
  }

  function applyOpenFileResult(result: OpenFileResult) {
    syncActiveEditorLiveText();
    applyActiveFileEffects([
      { kind: "invalidateRemoteChangeChecks" },
      { kind: "resetLargeFileStream" },
      { kind: "resetLargeFileCache", metadata: null, clearAutoFill: true },
    ]);
    const opened = openEditorFileInRegistry(fileSessionRegistry, result);
    applyFileSessionRegistry(opened.state, { syncLargeView: false });
    if (opened.kind === "created" || !opened.session.dirty) {
      editorLiveTextState = clearEditorLiveText(editorLiveTextState, opened.sessionId);
    }
    if (opened.kind === "created") {
      applyActiveFileFeedback(createFileSessionFeedback());
    }
    largeViewMode = "page";
    largeFileWindow = null;
    largeFilePageIndex = 1;
    largeFileScrollTarget = "none";
  }

  function applyEditorReloadResult(result: OpenFileResult) {
    applyActiveFileEffects([
      { kind: "invalidateRemoteChangeChecks" },
      { kind: "resetLargeFileStream" },
      { kind: "resetLargeFileCache", metadata: null, clearAutoFill: true },
    ]);
    const reloadSessionId = fileSessionRegistry.activeSessionId;
    replaceActiveFileSession(openEditorFileSession(fileSession, result));
    editorLiveTextState = clearEditorLiveText(editorLiveTextState, reloadSessionId);
    applyActiveFileFeedback(createFileSessionFeedback());
    largeViewMode = "page";
    largeFileWindow = null;
    largeFilePageIndex = 1;
    largeFileScrollTarget = "none";
  }

  function applyLargeFileWindowResult(
    result: FileWindowResult,
    pageIndex = largeFilePageIndexFromResult(result),
  ) {
    syncActiveEditorLiveText();
    const previousPath = fileSession.path;
    const effects: ActiveFileEffect[] = [
      { kind: "invalidateRemoteChangeChecks" },
      { kind: "resetLargeFileStream" },
    ];

    if (
      previousPath !== result.path ||
      largeFileCache.snapshot !== largeFileSnapshotKey(result.metadata)
    ) {
      effects.push({
        kind: "resetLargeFileCache",
        metadata: result.metadata,
        clearAutoFill: false,
      });
    }

    applyActiveFileEffects(effects);
    const opened = openLargeFileInRegistry(fileSessionRegistry, result);
    applyFileSessionRegistry(opened.state, { syncLargeView: false });
    if (opened.kind === "created") {
      applyActiveFileFeedback(createFileSessionFeedback());
    }
    largeViewMode = "page";
    largeFileWindow = result;
    largeFilePageIndex = pageIndex;
    largeFileScrollTarget = "none";
  }

  function applyRenamedActivePath(oldPath: string, renamed: RemoteEntry) {
    const renamedSessions = renameFileSessionsInRegistry(
      fileSessionRegistry,
      oldPath,
      renamed,
    );
    if (renamedSessions.kind === "unchanged") {
      return;
    }

    applyActiveFileEffects([{ kind: "invalidateRemoteChangeChecks" }]);
    if (largeFileWindow) {
      if (largeFileWindow.path === oldPath) {
        largeFileWindow = {
          ...largeFileWindow,
          path: renamed.path,
          metadata: renamed.metadata,
        };
      } else if (isRemotePathInside(largeFileWindow.path, oldPath)) {
        largeFileWindow = {
          ...largeFileWindow,
          path: `${renamed.path}${largeFileWindow.path.slice(oldPath.length)}`,
        };
      }
    }
    applyFileSessionRegistry(renamedSessions.state, { syncLargeView: false });
    applyActiveFileFeedback(createFileSessionFeedback());
  }

  function applyDeletedActivePath(path: string) {
    applyActiveFileEffects([
      { kind: "invalidateOpenFileRequests" },
      { kind: "invalidateRemoteChangeChecks" },
    ]);

    const removedSessions = removeFileSessionsUnderPath(
      fileSessionRegistry,
      path,
      { force: true },
    );

    if (removedSessions.kind !== "removed") {
      return;
    }

    applyFileSessionRegistry(removedSessions.state);
  }

  function applyActiveFileEffects(effects: ActiveFileEffect[]) {
    for (const effect of effects) {
      switch (effect.kind) {
        case "invalidateOpenFileRequests":
          openFileWorkflow = invalidateOpenFileRequests(openFileWorkflow);
          break;
        case "invalidateRemoteChangeChecks":
          remoteChangeWorkflow = invalidateRemoteChangeChecks(remoteChangeWorkflow);
          break;
        case "resetLargeFileStream":
          stopLargeFileStream("reset");
          break;
        case "resetLargeFileCache":
          resetLargeFileCache(effect.metadata, { clearAutoFill: effect.clearAutoFill });
          break;
      }
    }
  }

  function resetConnection() {
    applyDirectorySession(resetDirectorySession(directorySession));
    connectedHostAlias = "";
    if (downloadTaskSnapshot && !isDownloadTaskTerminal(downloadTaskSnapshot)) {
      recordDownloadSnapshot(canceledDownloadSnapshot(downloadTaskSnapshot));
    }
    downloadTaskSnapshot = null;
    downloadTaskTerminalHandledTaskId = "";
    stopDownloadTaskPoll();
    terminalController.resetWorkspace();
    agentWorkspace = resetAgentWorkspace(agentWorkspace);
    clearActiveFile("");
  }

  function hasDirtySessions(registry: FileSessionRegistryState) {
    return registry.sessionOrder.some((sessionId) => registry.sessionsById[sessionId]?.dirty);
  }

  function firstDirtySessionId(registry: FileSessionRegistryState) {
    return registry.sessionOrder.find((sessionId) => registry.sessionsById[sessionId]?.dirty) ?? "";
  }

  function errorMessage(error: unknown) {
    if (typeof error === "string") {
      return error;
    }

    if (error && typeof error === "object" && "message" in error) {
      return String((error as { message: unknown }).message);
    }

    return error instanceof Error ? error.message : String(error);
  }

  function openFileErrorMessage(error: unknown) {
    const message = errorMessage(error);

    switch (commandErrorKind(error)) {
      case "binaryFile":
        return `Binary file blocked: ${message}`;
      case "unsupportedEncoding":
        return `Unsupported encoding: ${message}`;
      default:
        return message;
    }
  }

  function commandErrorKind(error: unknown) {
    if (error && typeof error === "object" && "kind" in error) {
      return String((error as { kind: unknown }).kind);
    }

    return "";
  }

  function commandErrorDetails(error: unknown): SaveConflictDetails | null {
    if (!error || typeof error !== "object" || !("details" in error)) {
      return null;
    }

    return isSaveConflictDetails(error.details) ? error.details : null;
  }

  function isSaveConflictDetails(value: unknown): value is SaveConflictDetails {
    if (!value || typeof value !== "object") {
      return false;
    }

    const details = value as Partial<SaveConflictDetails>;
    return isRemoteMetadata(details.expectedMetadata) && isRemoteMetadata(details.currentMetadata);
  }

  function isRemoteMetadata(value: unknown): value is RemoteMetadata {
    if (!value || typeof value !== "object") {
      return false;
    }

    const metadata = value as Partial<RemoteMetadata>;
    return isRemoteFileKind(metadata.kind)
      && typeof metadata.size === "number"
      && Number.isFinite(metadata.size)
      && (
        metadata.mtimeMs === null
        || (typeof metadata.mtimeMs === "number" && Number.isFinite(metadata.mtimeMs))
      );
  }

  function isRemoteFileKind(value: unknown): value is RemoteMetadata["kind"] {
    return value === "file" || value === "directory" || value === "symlink" || value === "other";
  }

  function isConflictError(error: unknown) {
    return commandErrorKind(error) === "conflict";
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
      <select bind:value={selectedHost}>
        {#if hosts.length === 0}
          <option value="">No hosts found</option>
        {:else}
          {#each hosts as host}
            <option value={host.alias}>{host.alias}</option>
          {/each}
        {/if}
      </select>
    </label>

    <button class="connect-button" type="button" disabled={!selectedHost || busy} onclick={connectSelectedHost}>
      Connect
    </button>
    <button class="stop-button" type="button" disabled={!canStopConnection} onclick={stopConnecting}>
      <Square size={12} />
      <span>Stop</span>
    </button>
    <button class="disconnect-button" type="button" disabled={!connectionId || busy} onclick={disconnectCurrentHost}>
      <Power size={14} />
      <span>Disconnect</span>
    </button>
    <button class="icon-button" type="button" title="Refresh" disabled={!connectionId || busy} onclick={refreshDirectory}>
      <RefreshCw size={16} />
    </button>
    <div
      bind:this={downloadsMenuElement}
      class="downloads-toolbar-anchor"
    >
      <button
        class="icon-button downloads-toolbar-button"
        class:active={downloadPanelOpen}
        class:downloading={downloadsActive}
        type="button"
        title="Downloads"
        aria-haspopup="dialog"
        aria-expanded={downloadPanelOpen}
        onclick={toggleDownloadsPanel}
      >
        <DownloadIcon size={16} />
        {#if downloadUnreadCount > 0}
          <span class="downloads-badge">
            {downloadUnreadCount > 9 ? "9+" : downloadUnreadCount}
          </span>
        {/if}
      </button>
      {#if downloadPanelOpen}
        <DownloadsPanel
          records={downloadHistory}
          canCancel={downloadTaskCanStop}
          onCancel={cancelActiveDownloadTask}
          onClose={closeDownloadsPanel}
          onOpenFolder={openDownloadedFolder}
        />
      {/if}
    </div>
    <button class="icon-button" type="button" title="Codex" disabled={!connectionId} onclick={toggleCodexPanel}>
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
      {busy}
      canNavigateUp={canGoUp}
      onNavigateUp={loadParentDirectory}
      onLoadChildren={loadRemoteChildren}
      onOpenFile={selectFile}
      onOpenWithViewer={openFileWithViewer}
      onEnterDirectory={(entry) => loadDirectory(entry.path)}
      onRename={openRenameEntryPrompt}
      onDelete={openDeleteEntryPrompt}
      onDownload={downloadRemoteEntry}
      onCreate={openCreateEntryPrompt}
      onOpenTerminal={openTerminalAt}
      onOpenCodex={openCodexAt}
      onRefresh={refreshDirectory}
      onStatus={updateStatus}
    />

    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class="workspace-resizer"
      role="separator"
      aria-label="Resize file tree"
      aria-orientation="vertical"
      aria-valuemin={sidebarWidthBounds().min}
      aria-valuemax={sidebarWidthBounds().max}
      aria-valuenow={sidebarWidth}
      tabindex="0"
      onpointerdown={startSidebarResize}
      onkeydown={handleSidebarResizeKeydown}
    ></div>

    <section
      bind:this={editorPaneElement}
      class="editor-pane"
      class:resizing-terminal={resizingTerminal}
    >
      <EditorToolbar
        state={editorToolbarState}
        onClose={closeFileTab}
        onActivateTab={activateFileTab}
        onSave={requestActiveSave}
        onCheckRemoteChange={requestRemoteChangeCheck}
        onRetrySave={retryLastSaveFailure}
      />
      <div class="editor-content">
        <div class="editor-layer" class:hidden-pane={activeMode === "largeView"}>
          <Editor
            bind:this={editorComponent}
            value={activeEditorText}
            path={activeEditorPath}
            documentKey={activeEditorSessionId}
            documentKeys={editorSessionIds}
            documentVersion={activeEditorDocumentVersion}
            placeholder="Select a file"
            readOnly={!activeEditorPath || activeMode !== "editor"}
            onChange={markDirty}
            onSave={requestActiveSave}
          />
        </div>
        {#if activeMode === "largeView"}
          <div class="viewer-layer">
            <LargeFileViewer
              state={largeFileViewerState}
              onHead={loadLargeFileHead}
              onPrevious={loadLargeFilePrevious}
              onNext={loadLargeFileNext}
              onTail={loadLargeFileTail}
              onRefresh={refreshLargeFileWindow}
              onEdit={editLargeFileAnyway}
              onGoPage={goToLargeFilePage}
              onStream={startLargeFileStream}
              onPauseStream={pauseLargeFileStream}
              onResumeStream={resumeLargeFileStream}
              onSetStreamFollow={setLargeFileStreamFollow}
              onBackToPage={backToLargeFilePage}
            />
          </div>
        {/if}
      </div>
      <TerminalPanel
        workspace={terminalWorkspace}
        height={terminalHeight}
        resizing={resizingTerminal}
        minHeight={terminalHeightBounds().min}
        maxHeight={terminalHeightBounds().max}
        onHide={hideTerminalPanel}
        onNew={createNewTerminal}
        onKill={killTerminal}
        onActivate={activateTerminal}
        onReady={handleTerminalReady}
        onInput={writeTerminalData}
        onResize={resizeTerminalView}
        onResizeStart={startTerminalResize}
        onResizeKeydown={handleTerminalResizeKeydown}
        onProcessTitle={handleTerminalProcessTitle}
        onError={handleTerminalPanelError}
      />
    </section>
    {#if agentWorkspace.visible}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
      <div
        class="agent-panel-resizer"
        role="separator"
        aria-label="Resize Codex panel"
        aria-orientation="vertical"
        aria-valuemin={agentPanelWidthBounds().min}
        aria-valuemax={agentPanelWidthBounds().max}
        aria-valuenow={agentPanelWidth}
        tabindex="0"
        onpointerdown={startAgentPanelResize}
        onkeydown={handleAgentPanelResizeKeydown}
      ></div>
      <AgentPanel
        workspace={agentWorkspace}
        connected={Boolean(connectionId)}
        onHide={hideCodexPanel}
        onDetect={() => detectCodex(true)}
        onSend={sendCodexPrompt}
        approvalProfile={codexApprovalProfile}
        reasoningEffort={codexReasoningEffort}
        model={codexModel}
        onApprovalProfileChange={updateCodexApprovalProfile}
        onReasoningEffortChange={updateCodexReasoningEffort}
        onModelChange={updateCodexModel}
        onResolveApproval={respondToCodexApproval}
        onRefreshHistory={refreshCodexHistory}
        onReadHistoryThread={readCodexHistoryThread}
        onOpenLiveConversation={openCodexLiveConversation}
        onCloseHistoryThread={closeCodexHistoryThread}
        onOpenFileLink={openAgentFileLink}
      />
    {/if}
  </section>

  <StatusBar
    state={statusBarState}
    canCancelDownload={downloadTaskCanStop}
    onCancelDownload={cancelActiveDownloadTask}
  />

  {#if dirtyPrompt}
    <DirtyChangesDialog
      filePath={dirtyPrompt.filePath}
      actionLabel={dirtyPrompt.actionLabel}
      onAnswer={answerDirtyPrompt}
    />
  {/if}

  {#if saveConflictPrompt}
    <SaveConflictDialog
      filePath={saveConflictPrompt.filePath}
      details={saveConflictPrompt.details}
      onAnswer={answerSaveConflictPrompt}
    />
  {/if}

  {#if largeFilePrompt}
    <LargeFileDialog
      filePath={largeFilePrompt.filePath}
      sizeLabel={formatBytes(largeFilePrompt.size)}
      onAnswer={answerLargeFilePrompt}
    />
  {/if}

  {#if createEntryKind}
    <CreateEntryDialog
      kind={createEntryKind}
      parentPath={createEntryParentPath}
      error={createEntryError}
      {busy}
      onCancel={closeCreateEntryPrompt}
      onSubmit={submitCreateEntry}
    />
  {/if}

  {#if renameEntryTarget}
    <RenameEntryDialog
      target={renameEntryTarget}
      error={renameEntryError}
      {busy}
      onCancel={closeRenameEntryPrompt}
      onSubmit={submitRenameEntry}
    />
  {/if}

  {#if deleteEntryPrompt}
    <DeleteEntryDialog
      prompt={deleteEntryPrompt}
      error={deleteEntryError}
      taskSnapshot={deleteTaskSnapshot}
      progressLabel={deleteTaskProgressText}
      taskRunning={deleteTaskRunning}
      taskReady={deleteTaskReady}
      canConfirmTask={deleteTaskCanConfirm}
      canStopTask={deleteTaskCanStop}
      {busy}
      onCancel={closeDeleteEntryPrompt}
      onConfirm={submitDeleteEntry}
      onCancelTask={cancelActiveDeleteTask}
      onConfirmTask={confirmActiveDeleteTask}
    />
  {/if}
</main>
