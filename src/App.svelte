<script lang="ts">
  import { onMount } from "svelte";
  import { getCurrentWindow } from "@tauri-apps/api/window";
  import {
    Power,
    RefreshCw,
    Save,
    Server,
    Settings,
    Square,
    X,
  } from "lucide-svelte";
  import Editor from "./lib/Editor.svelte";
  import FileTree from "./lib/FileTree.svelte";
  import LargeFileViewer from "./lib/LargeFileViewer.svelte";
  import CreateEntryDialog from "./lib/dialogs/CreateEntryDialog.svelte";
  import DirtyChangesDialog from "./lib/dialogs/DirtyChangesDialog.svelte";
  import LargeFileDialog from "./lib/dialogs/LargeFileDialog.svelte";
  import RenameEntryDialog from "./lib/dialogs/RenameEntryDialog.svelte";
  import SaveConflictDialog from "./lib/dialogs/SaveConflictDialog.svelte";
  import type { DirtyChoice, LargeFileChoice, SaveConflictChoice } from "./lib/dialogs/types";
  import {
    LARGE_FILE_INITIAL_WINDOW_BYTES,
    LARGE_FILE_WARN_BYTES,
    STREAM_POLL_MS,
    STREAM_READ_LIMIT_BYTES,
    cancelConnectHost,
    createDir,
    createFile,
    disconnectHost,
    getAppInfo,
    listDir,
    listSshHosts,
    openFile,
    readFileWindow,
    renameEntry,
    runConnectHost,
    saveFile,
    statPath,
    startConnectHost,
    type AppInfo,
    type ConnectAttemptFinished,
    type FileWindowEncoding,
    type FileWindowResult,
    type LineEnding,
    type OpenFileResult,
    type RemoteEntry,
    type RemoteMetadata,
    type SaveConflictDetails,
    type SshHost,
    type TextEncoding,
  } from "./lib/api";
  import type { CreateEntryKind, DirectoryChange } from "./lib/fileTreeTypes";
  import {
    adjacentLargeFilePageRanges,
    appendStreamChunk,
    clampLargeFilePageIndex,
    largeFilePageBounds,
    largeFilePageCacheKey,
    largeFilePageIndexFromResult,
    largeFileRangeKey,
    largeFileSnapshotKey,
    largeFileTotalPages,
    mergeLargeFileWindows,
    nextLargeFileFillBytes,
    sameLargeFileRange,
  } from "./lib/largeFileModel";
  import type {
    FileOpenMode,
    LargeFileFillDirection,
    LargeFileScrollTarget,
    LargeViewMode,
    StreamBufferChunk,
  } from "./lib/largeFileTypes";
  import { formatBytes } from "./lib/format";
  import {
    clearFileSession,
    createFileSession,
    markFileSessionDirty,
    openEditorFileSession,
    openLargeFileSession,
    renameFileSessionPath,
    updateFileSessionMetadata,
    type FileSession,
    type SaveActiveFileOptions,
  } from "./lib/fileSession";
  import {
    canRetrySaveFailure,
    prepareSaveWorkflow,
    rememberSaveFailure,
    resolveSaveFailureWorkflow,
    resolveSaveSuccessWorkflow,
    type SaveRetryState,
  } from "./lib/saveWorkflow";
  import {
    checkRemoteMetadataChange,
    knownRemoteChangeConflict,
    noticeMatchesSession,
    type RemoteChangeNotice,
  } from "./lib/remoteChange";

  type DirtyPrompt = {
    filePath: string;
    actionLabel: string;
    resolve: (choice: DirtyChoice) => void;
  };
  type SaveConflictPrompt = {
    filePath: string;
    details: SaveConflictDetails | null;
    resolve: (choice: SaveConflictChoice) => void;
  };
  type LargeFilePrompt = {
    filePath: string;
    size: number;
    resolve: (choice: LargeFileChoice) => void;
  };
  let appInfo: AppInfo = { name: "vcode", version: "0.1.0" };
  let hosts: SshHost[] = [];
  let selectedHost = "";
  let connectionId = "";
  let currentPath = ".";
  let canGoUp = false;
  let status = "Idle";
  let activeTabText = "No file";
  let fileMetaText = "0 entries";
  let hasRetryableSaveFailure = false;
  let canRetryLastSave = false;
  let remoteChangeNoticeText = "";
  let remoteChangeNoticeTitle = "";
  let hasRemoteChangedNotice = false;
  let canCheckRemoteChange = false;
  let fileSession: FileSession = createFileSession();
  let editorText = fileSession.editorText;
  let activePath = fileSession.path;
  let activeMetadata = fileSession.metadata;
  let activeEncoding = fileSession.encoding;
  let activeLineEnding = fileSession.lineEnding;
  let activeMode = fileSession.mode;
  let largeViewMode: LargeViewMode = "page";
  let largeFileWindow: FileWindowResult | null = null;
  let largeFilePageIndex = 1;
  let largeFileScrollTarget: LargeFileScrollTarget = "none";
  let largeFileScrollRequest = 0;
  let largeFileAutoFillKey = "";
  let largeFileCacheSnapshot = "";
  let largeFileGeneration = 0;
  const largeFileWindowCache = new Map<string, FileWindowResult>();
  const largeFilePrefetchKeys = new Set<string>();
  let streamChunks: StreamBufferChunk[] = [];
  let streamMetadata: RemoteMetadata | null = null;
  let streamOffset = 0;
  let streamBufferBytes = 0;
  let streamDroppedBytes = 0;
  let streamSkippedBytes = 0;
  let streamRunning = false;
  let streamFollow = true;
  let streamPolling = false;
  let streamGeneration = 0;
  let streamTimer: ReturnType<typeof window.setTimeout> | null = null;
  let streamEncoding: FileWindowEncoding = "utf8";
  let dirty = fileSession.dirty;
  let entries: RemoteEntry[] = [];
  let busy = false;
  let closingWindow = false;
  let connectAttemptId = "";
  let connectingHost = "";
  let dirtyPrompt: DirtyPrompt | null = null;
  let dirtyPromptPromise: Promise<DirtyChoice> | null = null;
  let saveConflictPrompt: SaveConflictPrompt | null = null;
  let saveConflictPromptPromise: Promise<SaveConflictChoice> | null = null;
  let lastSaveFailure: SaveRetryState | null = null;
  let remoteChangeNotice: RemoteChangeNotice = { kind: "unknown" };
  let checkingRemoteChange = false;
  let largeFilePrompt: LargeFilePrompt | null = null;
  let largeFilePromptPromise: Promise<LargeFileChoice> | null = null;
  let createEntryKind: CreateEntryKind | null = null;
  let createEntryParentPath = "";
  let createEntryError = "";
  let renameEntryTarget: RemoteEntry | null = null;
  let renameEntryError = "";
  let directoryChange: DirectoryChange | null = null;
  let directoryChangeVersion = 0;
  let editorComponent: { getText: () => string } | null = null;
  let editorDocumentVersion = fileSession.editorDocumentVersion;

  $: editorText = fileSession.editorText;
  $: activePath = fileSession.path;
  $: activeMetadata = fileSession.metadata;
  $: activeEncoding = fileSession.encoding;
  $: activeLineEnding = fileSession.lineEnding;
  $: activeMode = fileSession.mode;
  $: dirty = fileSession.dirty;
  $: editorDocumentVersion = fileSession.editorDocumentVersion;
  $: canGoUp = Boolean(connectionId) && currentPath !== "/" && currentPath !== "";
  $: hasRetryableSaveFailure = canRetrySaveFailure(fileSession, lastSaveFailure);
  $: canRetryLastSave = Boolean(connectionId)
    && !busy
    && !checkingRemoteChange
    && hasRetryableSaveFailure;
  $: hasRemoteChangedNotice = noticeMatchesSession(fileSession, remoteChangeNotice)
    && remoteChangeNotice.kind === "changed";
  $: canCheckRemoteChange = Boolean(connectionId)
    && activeMode === "editor"
    && Boolean(activePath)
    && !busy
    && !checkingRemoteChange;
  $: remoteChangeNoticeText = remoteChangeNoticeLabel(fileSession, remoteChangeNotice);
  $: remoteChangeNoticeTitle = remoteChangeNoticeTooltip(fileSession, remoteChangeNotice);
  $: activeTabText = activePath
    ? `${remoteBaseName(activePath)}${activeMode === "largeView" ? " (view)" : ""}`
    : "No file";
  $: {
    if (!activePath || !activeMetadata) {
      fileMetaText = `${entries.length} entries`;
    } else if (activeMode === "largeView" && largeFileWindow) {
      fileMetaText = largeViewMode === "stream"
        ? `Stream | ${formatBytes(streamOffset)} | buffer ${formatBytes(streamBufferBytes)}`
        : `View ${largeFilePageIndex}/${largeFileTotalPages(activeMetadata)} | ${formatBytes(activeMetadata.size)}`;
    } else {
      fileMetaText = `${formatEncoding(activeEncoding)} | ${formatLineEnding(activeLineEnding)} | ${formatBytes(activeMetadata.size)}`;
    }
  }

  onMount(() => {
    const handleKeydown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        requestActiveSave();
      }
    };
    let alive = true;
    let unlistenClose: (() => void) | undefined;

    window.addEventListener("keydown", handleKeydown);
    if ("__TAURI_INTERNALS__" in window) {
      const appWindow = getCurrentWindow();
      void appWindow
        .onCloseRequested(async (event) => {
          if (closingWindow || !dirty || !activePath) {
            return;
          }

          event.preventDefault();
          const shouldClose = await resolveDirtyBefore("closing the window");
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
    }
    void initialize();

    return () => {
      alive = false;
      window.removeEventListener("keydown", handleKeydown);
      unlistenClose?.();
    };
  });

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

    if (!(await resolveDirtyBefore("connecting to another host"))) {
      return;
    }

    const hostAlias = selectedHost;
    busy = true;
    connectingHost = hostAlias;
    status = `Connecting to ${hostAlias}`;

    try {
      const result = await startConnectHost(hostAlias);
      connectAttemptId = result.attemptId;
      status = `Connecting to ${hostAlias}`;
      const outcome = await runConnectHost(result.attemptId);
      await handleConnectAttemptFinished(outcome);
    } catch (error) {
      connectingHost = "";
      connectAttemptId = "";
      busy = false;
      status = errorMessage(error);
    }
  }

  async function stopConnecting() {
    if (!connectAttemptId) {
      return;
    }

    const attemptId = connectAttemptId;
    const hostAlias = connectingHost || selectedHost;
    status = `Stopping connection to ${hostAlias}`;

    try {
      const canceled = await cancelConnectHost(attemptId);
      if (connectAttemptId !== attemptId) {
        return;
      }

      connectAttemptId = "";
      connectingHost = "";
      busy = false;
      status = canceled ? `Stopped connecting to ${hostAlias}` : "Connection already finished";
    } catch (error) {
      status = errorMessage(error);
    }
  }

  async function disconnectCurrentHost() {
    if (!connectionId || busy) {
      return;
    }

    if (!(await resolveDirtyBefore("disconnecting"))) {
      return;
    }

    const nextConnectionId = connectionId;
    const hostAlias = selectedHost || "host";
    busy = true;
    status = `Disconnecting from ${hostAlias}`;

    try {
      await disconnectHost(nextConnectionId);
      resetConnection();
      status = `Disconnected from ${hostAlias}`;
    } catch (error) {
      status = errorMessage(error);
    } finally {
      busy = false;
    }
  }

  async function handleConnectAttemptFinished(payload: ConnectAttemptFinished) {
    if (payload.attemptId !== connectAttemptId) {
      return;
    }

    connectAttemptId = "";
    connectingHost = "";
    busy = false;

    if (payload.status === "connected" && payload.connectionId && payload.rootPath) {
      connectionId = payload.connectionId;
      currentPath = payload.rootPath;
      clearActiveFile("");
      status = `Connected to ${payload.hostAlias}`;
      await loadDirectory(currentPath);
      return;
    }

    if (payload.status === "canceled") {
      status = payload.hostAlias ? `Stopped connecting to ${payload.hostAlias}` : "Connection stopped";
      return;
    }

    status = payload.error ? `Connection failed: ${payload.error}` : "Connection failed";
  }

  async function loadDirectory(path: string) {
    if (!connectionId) {
      status = "Not connected";
      return;
    }

    busy = true;
    status = `Loading ${path}`;

    try {
      entries = await listDir(connectionId, path);
      currentPath = path;
      status = `${entries.length} entries`;
    } catch (error) {
      status = errorMessage(error);
    } finally {
      busy = false;
    }
  }

  async function refreshDirectory() {
    await loadDirectory(currentPath);
  }

  async function openCreateEntryPrompt(kind: CreateEntryKind, parentPath = currentPath) {
    if (!connectionId || busy) {
      return;
    }

    if (kind === "file" && !(await resolveDirtyBefore("opening a new file"))) {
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

    const nameError = validateEntryName(name);
    if (nameError) {
      createEntryError = nameError;
      return;
    }

    const parent = createEntryParentPath || currentPath || ".";
    const kind = createEntryKind;
    busy = true;
    createEntryError = "";
    status = `Creating ${kind === "file" ? "file" : "directory"} ${name}`;

    try {
      if (kind === "file") {
        const entry = await createFile(connectionId, parent, name);
        await refreshDirectoryAfterChange(parent);
        const result = await openFile(connectionId, entry.path);
        applyOpenFileResult(result);
        status = `Created ${entry.name}`;
      } else {
        const entry = await createDir(connectionId, parent, name);
        await refreshDirectoryAfterChange(parent);
        status = `Created ${entry.name}`;
      }

      createEntryKind = null;
      createEntryParentPath = "";
    } catch (error) {
      createEntryError = errorMessage(error);
      status = createEntryError;
    } finally {
      busy = false;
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

    const nameError = validateEntryName(newName);
    if (nameError) {
      renameEntryError = nameError;
      return;
    }

    if (newName === renameEntryTarget.name) {
      renameEntryError = "Name is unchanged";
      return;
    }

    const target = renameEntryTarget;
    const oldPath = target.path;

    if (!(await resolveDirtyBeforeRenaming(target))) {
      return;
    }

    busy = true;
    renameEntryError = "";
    status = `Renaming ${target.name}`;

    try {
      const renamed = await renameEntry(connectionId, oldPath, newName);
      entries = await listDir(connectionId, currentPath);
      markDirectoryChanged(parentRemotePath(oldPath));
      applyRenamedActivePath(oldPath, renamed);
      renameEntryTarget = null;
      status = `Renamed ${target.name} to ${renamed.name}`;
    } catch (error) {
      renameEntryError = errorMessage(error);
      status = renameEntryError;
    } finally {
      busy = false;
    }
  }

  async function loadParentDirectory() {
    if (!canGoUp) {
      return;
    }

    await loadDirectory(parentRemotePath(currentPath));
  }

  async function loadRemoteChildren(path: string) {
    if (!connectionId) {
      throw new Error("Not connected");
    }

    return listDir(connectionId, path);
  }

  function updateStatus(message: string) {
    status = message;
  }

  async function refreshDirectoryAfterChange(path: string) {
    if (path === currentPath) {
      entries = await listDir(connectionId, path);
      return;
    }

    markDirectoryChanged(path);
  }

  function markDirectoryChanged(path: string) {
    directoryChangeVersion += 1;
    directoryChange = { path, version: directoryChangeVersion };
  }

  async function selectFile(entry: RemoteEntry) {
    if (!connectionId || busy) {
      return;
    }

    const path = entry.path;
    if (activePath === path) {
      status = dirty
        ? "File has unsaved changes"
        : activeMode === "largeView"
          ? "File view already open"
          : "File already open";
      return;
    }

    const openMode = await resolveFileOpenMode(entry);
    if (openMode === "cancel") {
      return;
    }

    if (!(await resolveDirtyBefore("opening another file"))) {
      return;
    }

    if (openMode === "largeView") {
      await loadLargeFilePage(
        path,
        largeFileTotalPages(entry.metadata),
        "bottom",
        entry.metadata,
        "bottom",
      );
      return;
    }

    await openFileInEditor(path);
  }

  async function openFileWithViewer(entry: RemoteEntry) {
    if (!connectionId || busy) {
      return;
    }

    if (entry.metadata.kind !== "file") {
      status = `${entry.path} is not a regular file`;
      return;
    }

    const path = entry.path;
    if (activePath === path && activeMode === "largeView") {
      status = "File view already open";
      return;
    }

    if (!(await resolveDirtyBefore("opening the file viewer"))) {
      return;
    }

    await loadLargeFilePage(
      path,
      largeFileTotalPages(entry.metadata),
      "bottom",
      entry.metadata,
      "bottom",
    );
  }

  async function openFileInEditor(path: string) {
    if (!connectionId || busy) {
      return false;
    }

    busy = true;
    status = `Opening ${path}`;

    try {
      const result = await openFile(connectionId, path);
      applyOpenFileResult(result);
      status = `Opened ${formatBytes(result.metadata.size)}`;
      return true;
    } catch (error) {
      status = openFileErrorMessage(error);
      return false;
    } finally {
      busy = false;
    }
  }

  async function saveActiveFile(options: SaveActiveFileOptions = {}) {
    if (activeMode !== "editor") {
      status = activeMode === "largeView" ? "Large file view is read-only" : "No file to save";
      return false;
    }

    if (!connectionId || busy) {
      return false;
    }

    if (checkingRemoteChange) {
      status = "Wait for remote check";
      return false;
    }

    const prepared = prepareSaveWorkflow(fileSession, currentEditorText(), options);

    if (prepared.kind === "missingActiveFile") {
      status = "No file to save";
      return false;
    }

    if (prepared.kind === "pathMismatch") {
      status = `Save canceled; ${prepared.expectedPath} is no longer active`;
      return false;
    }

    if (prepared.kind !== "ready") {
      return false;
    }

    const knownConflict = knownRemoteChangeConflict(fileSession, remoteChangeNotice, options);
    if (knownConflict.kind === "conflict") {
      status = "Remote file changed";
      return resolveSaveConflict(knownConflict.path, knownConflict.details);
    }

    busy = true;
    status = `Saving ${prepared.snapshot.path}`;
    let conflictPath = "";
    let conflictDetails: SaveConflictDetails | null = null;
    let failureMessage = "";

    try {
      const result = await saveFile(connectionId, prepared.request);
      const saveOutcome = resolveSaveSuccessWorkflow(fileSession, prepared.snapshot, result);
      fileSession = saveOutcome.session;
      lastSaveFailure = null;
      remoteChangeNotice = { kind: "unknown" };

      if (saveOutcome.kind === "staleActiveFile") {
        status = `Saved ${saveOutcome.path}; active file changed`;
        return true;
      }

      const savedStatus = saveOutcome.kind === "overwritten"
        ? `Overwrote remote file (${formatBytes(saveOutcome.metadata.size)})`
        : `Saved ${formatBytes(saveOutcome.metadata.size)}`;

      if (saveOutcome.kind === "localEditsRemain") {
        status = `${savedStatus}; local edits remain`;
      } else {
        status = savedStatus;
      }
    } catch (error) {
      const failure = resolveSaveFailureWorkflow({
        snapshot: prepared.snapshot,
        isConflict: isConflictError(error),
        details: commandErrorDetails(error),
        message: errorMessage(error),
      });

      if (failure.kind === "conflict") {
        conflictPath = failure.path;
        conflictDetails = failure.details;
      } else {
        failureMessage = failure.message;
      }
    } finally {
      busy = false;
    }

    if (conflictPath) {
      lastSaveFailure = null;
      if (conflictDetails) {
        remoteChangeNotice = {
          kind: "changed",
          path: conflictPath,
          details: conflictDetails,
        };
      }
      status = "Remote file changed";
      return resolveSaveConflict(conflictPath, conflictDetails);
    }

    if (failureMessage) {
      lastSaveFailure = rememberSaveFailure(fileSession, prepared.snapshot.path, failureMessage);
      status = failureMessage;
      return false;
    }

    return true;
  }

  async function checkActiveRemoteChange() {
    if (!connectionId || activeMode !== "editor" || !activePath || !activeMetadata) {
      status = activeMode === "largeView" ? "Large file view is read-only" : "No file to check";
      return false;
    }

    if (busy || checkingRemoteChange) {
      status = "Wait for the current operation";
      return false;
    }

    const checkConnectionId = connectionId;
    const checkPath = activePath;
    const checkMetadata = activeMetadata;
    const checkDocumentVersion = editorDocumentVersion;
    checkingRemoteChange = true;
    status = `Checking ${checkPath}`;

    try {
      const metadata = await statPath(checkConnectionId, checkPath);
      if (
        connectionId !== checkConnectionId ||
        activePath !== checkPath ||
        editorDocumentVersion !== checkDocumentVersion ||
        fileSession.metadata !== checkMetadata
      ) {
        return false;
      }

      const result = checkRemoteMetadataChange(fileSession, metadata, checkPath);
      switch (result.kind) {
        case "unchanged":
          remoteChangeNotice = {
            kind: "unchanged",
            path: result.path,
            metadata: result.metadata,
          };
          status = "Remote unchanged";
          return true;
        case "changed":
          remoteChangeNotice = {
            kind: "changed",
            path: result.path,
            details: result.details,
          };
          status = "Remote file changed";
          return false;
        case "staleActiveFile":
          status = `Check canceled; ${result.expectedPath} is no longer active`;
          return false;
        case "missingActiveFile":
          status = "No file to check";
          return false;
        case "notEditor":
          status = "Only editor files can be checked";
          return false;
      }
    } catch (error) {
      if (activePath === checkPath && connectionId === checkConnectionId) {
        const message = errorMessage(error);
        remoteChangeNotice = {
          kind: "unavailable",
          path: checkPath,
          message,
        };
        status = message;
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
    busy = true;
    status = `Reloading ${path}`;

    try {
      const result = await openFile(connectionId, path);
      applyOpenFileResult(result);
      status = `Reloaded ${formatBytes(result.metadata.size)}`;
      return true;
    } catch (error) {
      status = openFileErrorMessage(error);
      return false;
    } finally {
      busy = false;
    }
  }

  async function loadLargeFilePage(
    path: string,
    requestedPageIndex: number,
    scrollTarget: LargeFileScrollTarget,
    metadata: RemoteMetadata | null,
    firstPaint: "top" | "bottom" = "top",
  ) {
    if (!connectionId || busy || !metadata) {
      return false;
    }

    const pageIndex = clampLargeFilePageIndex(requestedPageIndex, metadata);
    const bounds = largeFilePageBounds(pageIndex, metadata.size);
    const startOffset = firstPaint === "bottom"
      ? Math.max(bounds.startOffset, bounds.endOffset - LARGE_FILE_INITIAL_WINDOW_BYTES)
      : bounds.startOffset;
    const endOffset = firstPaint === "bottom"
      ? bounds.endOffset
      : Math.min(bounds.endOffset, bounds.startOffset + LARGE_FILE_INITIAL_WINDOW_BYTES);
    const readEndOffset = endOffset > startOffset ? endOffset : startOffset + 1;

    if (metadata.size > 0 && endOffset <= startOffset) {
      status = "No page content to load";
      return false;
    }

    busy = true;
    beginLargeFileViewOperation();
    status = `Loading page ${pageIndex}`;

    try {
      const cachedPage = cachedLargeFileWindow(path, bounds.startOffset, bounds.endOffset);
      if (cachedPage) {
        applyLargeFileWindowResult(cachedPage, pageIndex);
        requestLargeFileScroll(scrollTarget);
        scheduleLargeFilePrefetch(cachedPage, pageIndex);
        status = `Loaded page ${largeFilePageIndex}/${largeFileTotalPages(cachedPage.metadata)}`;
        return true;
      }

      const result = await readLargeFileRange(path, startOffset, readEndOffset);
      applyLargeFileWindowResult(result, pageIndex);
      requestLargeFileScroll(scrollTarget);
      scheduleLargeFileAutoFill(result, firstPaint === "bottom" ? "before" : "after", pageIndex);
      status = `Loaded page ${largeFilePageIndex}/${largeFileTotalPages(result.metadata)}`;
      return true;
    } catch (error) {
      status = openFileErrorMessage(error);
      return false;
    } finally {
      busy = false;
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

    const fillKey = largeFilePageCacheKey(snapshot, path, pageIndex);
    if (largeFileAutoFillKey && largeFileAutoFillKey !== fillKey) {
      return;
    }

    largeFileAutoFillKey = fillKey;

    try {
      while (
        connectionId &&
        activeMode === "largeView" &&
        largeFileGeneration === generation &&
        largeFileCacheSnapshot === snapshot &&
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
        fileSession = updateFileSessionMetadata(fileSession, merged.metadata);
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
      if (largeFileAutoFillKey === fillKey) {
        largeFileAutoFillKey = "";
      }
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

  async function startLargeFileStream() {
    if (!connectionId || !activePath || busy) {
      return false;
    }

    const path = activePath;
    busy = true;
    stopLargeFileStream("reset");
    largeViewMode = "stream";
    streamRunning = true;
    streamFollow = true;
    status = `Starting stream ${path}`;

    try {
      const metadata = await statPath(connectionId, path);
      streamMetadata = metadata;
      fileSession = updateFileSessionMetadata(fileSession, metadata);

      if (metadata.size <= 0) {
        resetStreamBuffer();
        streamOffset = 0;
        streamEncoding = "utf8";
      } else {
        const startOffset = Math.max(0, metadata.size - LARGE_FILE_INITIAL_WINDOW_BYTES);
        const result = await readLargeFileStreamRange(path, startOffset, metadata.size);
        resetStreamBuffer();
        appendStreamText(result.text, result.endOffset - result.startOffset);
        streamOffset = result.endOffset;
        streamMetadata = result.metadata;
        fileSession = updateFileSessionMetadata(fileSession, result.metadata);
        streamEncoding = result.encoding;
      }

      requestLargeFileScroll("bottom");
      scheduleStreamPoll(streamGeneration);
      status = "Stream running";
      return true;
    } catch (error) {
      streamRunning = false;
      status = openFileErrorMessage(error);
      return false;
    } finally {
      busy = false;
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

    streamRunning = true;
    status = "Stream running";
    scheduleStreamPoll(streamGeneration);
  }

  function setLargeFileStreamFollow(nextFollow: boolean) {
    streamFollow = nextFollow;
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

  function stopLargeFileStream(mode: "pause" | "reset") {
    clearStreamTimer();
    streamRunning = false;
    streamPolling = false;
    streamGeneration += 1;

    if (mode === "reset") {
      resetStreamBuffer();
      streamMetadata = null;
      streamOffset = 0;
      streamEncoding = "utf8";
      streamFollow = true;
    }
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
    streamPolling = true;

    try {
      const metadata = await statPath(connectionId, path);
      if (!streamIsCurrent(generation, path)) {
        return;
      }

      streamMetadata = metadata;
      fileSession = updateFileSessionMetadata(fileSession, metadata);

      if (metadata.size < streamOffset) {
        await resetLargeFileStreamAfterTruncate(path, metadata, generation);
        return;
      }

      if (metadata.size > streamOffset) {
        const pendingBytes = metadata.size - streamOffset;
        const readStart = pendingBytes > STREAM_READ_LIMIT_BYTES
          ? metadata.size - STREAM_READ_LIMIT_BYTES
          : streamOffset;

        if (readStart > streamOffset) {
          streamSkippedBytes += readStart - streamOffset;
        }

        const result = await readLargeFileStreamRange(path, readStart, metadata.size);
        if (!streamIsCurrent(generation, path)) {
          return;
        }

        appendStreamText(result.text, result.endOffset - result.startOffset);
        streamOffset = result.endOffset;
        streamMetadata = result.metadata;
        fileSession = updateFileSessionMetadata(fileSession, result.metadata);
        streamEncoding = result.encoding === "utf8Lossy" || streamEncoding === "utf8Lossy"
          ? "utf8Lossy"
          : "utf8";
        status = `Stream read ${formatBytes(result.endOffset - result.startOffset)}`;
        if (streamFollow) {
          requestLargeFileScroll("bottom");
        }
      }
    } catch (error) {
      status = openFileErrorMessage(error);
    } finally {
      streamPolling = false;
      if (streamIsCurrent(generation, path) && streamRunning) {
        scheduleStreamPoll(generation);
      }
    }
  }

  async function resetLargeFileStreamAfterTruncate(
    path: string,
    metadata: RemoteMetadata,
    generation: number,
  ) {
    resetStreamBuffer();
    streamOffset = 0;
    streamMetadata = metadata;
    fileSession = updateFileSessionMetadata(fileSession, metadata);
    streamEncoding = "utf8";

    if (metadata.size > 0) {
      const startOffset = Math.max(0, metadata.size - LARGE_FILE_INITIAL_WINDOW_BYTES);
      const result = await readLargeFileStreamRange(path, startOffset, metadata.size);
      if (!streamIsCurrent(generation, path)) {
        return;
      }

      appendStreamText(result.text, result.endOffset - result.startOffset);
      streamOffset = result.endOffset;
      streamMetadata = result.metadata;
      fileSession = updateFileSessionMetadata(fileSession, result.metadata);
      streamEncoding = result.encoding;
    }

    status = "Stream reset after remote truncation";
    if (streamFollow) {
      requestLargeFileScroll("bottom");
    }
  }

  function streamIsCurrent(generation: number, path: string) {
    return (
      connectionId &&
      activePath === path &&
      activeMode === "largeView" &&
      largeViewMode === "stream" &&
      streamRunning &&
      generation === streamGeneration
    );
  }

  async function readLargeFileStreamRange(path: string, startOffset: number, endOffset: number) {
    const maxBytes = Math.max(0, endOffset - startOffset);
    if (!connectionId || maxBytes <= 0) {
      throw new Error("No stream range to read");
    }

    const result = await readFileWindow(connectionId, {
      path: { raw: path },
      anchor: "offset",
      offset: startOffset,
      maxBytes,
    });

    if (result.startOffset !== startOffset || result.endOffset !== endOffset) {
      throw new Error("Remote file changed while reading stream output");
    }

    return result;
  }

  function resetStreamBuffer() {
    streamChunks = [];
    streamBufferBytes = 0;
    streamDroppedBytes = 0;
    streamSkippedBytes = 0;
  }

  function appendStreamText(text: string, byteLength: number) {
    const nextBuffer = appendStreamChunk(
      {
        chunks: streamChunks,
        bufferBytes: streamBufferBytes,
        droppedBytes: streamDroppedBytes,
      },
      text,
      byteLength,
    );
    streamChunks = nextBuffer.chunks;
    streamBufferBytes = nextBuffer.bufferBytes;
    streamDroppedBytes = nextBuffer.droppedBytes;
  }

  async function resolveSaveConflict(
    filePath: string,
    details: SaveConflictDetails | null,
  ) {
    const choice = await requestSaveConflictChoice(filePath, details);
    if (choice === "cancel") {
      status = "Local changes kept";
      return false;
    }

    if (activePath !== filePath) {
      status = `Save conflict canceled; ${filePath} is no longer active`;
      return false;
    }

    if (choice === "reload") {
      await reloadActiveFile(filePath);
      return false;
    }

    return saveActiveFile({ conflictPolicy: "overwrite", expectedPath: filePath });
  }

  async function closeActiveFile() {
    if (!activePath || busy) {
      return;
    }

    if (!(await resolveDirtyBefore("closing the file"))) {
      return;
    }

    clearActiveFile("File closed");
  }

  function markDirty() {
    fileSession = markFileSessionDirty(fileSession);
    if (remoteChangeNotice.kind === "unchanged") {
      remoteChangeNotice = { kind: "unknown" };
    }
  }

  function currentEditorText() {
    return editorComponent?.getText() ?? editorText;
  }

  function requestLargeFileScroll(target: LargeFileScrollTarget) {
    largeFileScrollTarget = target;
    if (target !== "none") {
      largeFileScrollRequest += 1;
    }
  }

  async function readLargeFileRange(path: string, startOffset: number, endOffset: number) {
    const maxBytes = Math.max(0, endOffset - startOffset);
    if (!connectionId || maxBytes <= 0) {
      throw new Error("No large file range to read");
    }

    const cached = cachedLargeFileWindow(path, startOffset, endOffset);
    if (cached) {
      return cached;
    }

    const result = await readFileWindow(connectionId, {
      path: { raw: path },
      anchor: "offset",
      offset: startOffset,
      maxBytes,
    });

    const expectedEndOffset = Math.min(endOffset, result.metadata.size);
    if (result.startOffset !== startOffset || result.endOffset !== expectedEndOffset) {
      throw new Error("Remote file changed while reading the view window");
    }

    cacheLargeFileWindow(result);
    return result;
  }

  function cachedLargeFileWindow(path: string, startOffset: number, endOffset: number) {
    const cached = largeFileWindowCache.get(
      largeFileRangeKey(largeFileCacheSnapshot, path, startOffset, endOffset),
    );
    if (!cached || largeFileSnapshotKey(cached.metadata) !== largeFileCacheSnapshot) {
      return null;
    }

    return cached;
  }

  function cacheLargeFileWindow(result: FileWindowResult) {
    const snapshot = largeFileSnapshotKey(result.metadata);
    if (!largeFileCacheSnapshot) {
      largeFileCacheSnapshot = snapshot;
    }

    if (largeFileCacheSnapshot !== snapshot) {
      resetLargeFileCache(result.metadata);
    }

    largeFileWindowCache.set(
      largeFileRangeKey(snapshot, result.path, result.startOffset, result.endOffset),
      result,
    );
  }

  function resetLargeFileCache(metadata: RemoteMetadata | null = null) {
    largeFileWindowCache.clear();
    largeFilePrefetchKeys.clear();
    largeFileCacheSnapshot = metadata ? largeFileSnapshotKey(metadata) : "";
    largeFileGeneration += 1;
  }

  function beginLargeFileViewOperation() {
    largeFileAutoFillKey = "";
    largeFileGeneration += 1;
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

    const generation = largeFileGeneration;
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
    const generation = largeFileGeneration;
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
      largeFileGeneration !== generation ||
      largeFileCacheSnapshot !== snapshot ||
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
        largeFileGeneration !== generation ||
        largeFileCacheSnapshot !== snapshot ||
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
    const key = largeFileRangeKey(snapshot, path, startOffset, endOffset);
    if (
      largeFileWindowCache.has(key) ||
      largeFilePrefetchKeys.has(key) ||
      !connectionId ||
      endOffset <= startOffset
    ) {
      return;
    }

    const prefetchConnectionId = connectionId;
    largeFilePrefetchKeys.add(key);

    try {
      const result = await readFileWindow(prefetchConnectionId, {
        path: { raw: path },
        anchor: "offset",
        offset: startOffset,
        maxBytes: endOffset - startOffset,
      });

      if (
        connectionId !== prefetchConnectionId ||
        largeFileGeneration !== generation ||
        largeFileCacheSnapshot !== snapshot ||
        largeFileSnapshotKey(result.metadata) !== snapshot ||
        result.startOffset !== startOffset ||
        result.endOffset !== endOffset
      ) {
        return;
      }

      largeFileWindowCache.set(key, result);
    } catch {
      // Prefetch is opportunistic; foreground reads will report failures.
    } finally {
      largeFilePrefetchKeys.delete(key);
    }
  }

  async function resolveDirtyBefore(actionLabel: string) {
    const filePath = activePath;
    if (!dirty || !filePath) {
      return true;
    }

    if (busy) {
      status = "Wait for the current operation";
      return false;
    }

    const choice = await requestDirtyChoice(filePath, actionLabel);
    if (choice === "cancel") {
      status = "Unsaved changes kept";
      return false;
    }

    if (activePath !== filePath) {
      status = `Action canceled; ${filePath} is no longer active`;
      return false;
    }

    if (choice === "discard") {
      return true;
    }

    return saveActiveFile({ expectedPath: filePath });
  }

  async function resolveDirtyBeforeRenaming(entry: RemoteEntry) {
    const filePath = entry.path;
    if (!dirty || filePath !== activePath) {
      return true;
    }

    if (busy) {
      status = "Wait for the current operation";
      return false;
    }

    const choice = await requestDirtyChoice(filePath, "renaming the file");
    if (choice === "cancel") {
      status = "Unsaved changes kept";
      return false;
    }

    if (activePath !== filePath) {
      status = `Rename canceled; ${filePath} is no longer active`;
      return false;
    }

    if (choice === "discard") {
      return reloadActiveFile(filePath);
    }

    return saveActiveFile({ expectedPath: filePath });
  }

  function requestDirtyChoice(filePath: string, actionLabel: string) {
    if (dirtyPromptPromise) {
      return dirtyPromptPromise;
    }

    dirtyPromptPromise = new Promise<DirtyChoice>((resolve) => {
      dirtyPrompt = {
        filePath,
        actionLabel,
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
    filePath: string,
    details: SaveConflictDetails | null,
  ) {
    if (saveConflictPromptPromise) {
      return saveConflictPromptPromise;
    }

    saveConflictPromptPromise = new Promise<SaveConflictChoice>((resolve) => {
      saveConflictPrompt = {
        filePath,
        details,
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

  function retryLastSaveFailure() {
    if (!canRetrySaveFailure(fileSession, lastSaveFailure)) {
      lastSaveFailure = null;
      status = "No failed save to retry";
      return;
    }

    void saveActiveFile({ expectedPath: lastSaveFailure.path });
  }

  async function resolveFileOpenMode(entry: RemoteEntry): Promise<FileOpenMode> {
    if (entry.metadata.kind !== "file") {
      status = `${entry.path} is not a regular file`;
      return "cancel";
    }

    if (entry.metadata.size <= LARGE_FILE_WARN_BYTES) {
      return "editor";
    }

    const choice = await requestLargeFileChoice(entry);
    if (choice === "view") {
      return "largeView";
    }

    if (choice === "edit") {
      return "editor";
    }

    status = "Open canceled";
    return "cancel";
  }

  function requestLargeFileChoice(entry: RemoteEntry) {
    if (largeFilePromptPromise) {
      return largeFilePromptPromise;
    }

    largeFilePromptPromise = new Promise<LargeFileChoice>((resolve) => {
      largeFilePrompt = {
        filePath: entry.path,
        size: entry.metadata.size,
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
    stopLargeFileStream("reset");
    fileSession = clearFileSession(fileSession);
    largeViewMode = "page";
    largeFileWindow = null;
    largeFilePageIndex = 1;
    largeFileScrollTarget = "none";
    largeFileAutoFillKey = "";
    resetLargeFileCache();
    remoteChangeNotice = { kind: "unknown" };
    lastSaveFailure = null;
    if (nextStatus) {
      status = nextStatus;
    }
  }

  function applyOpenFileResult(result: OpenFileResult) {
    stopLargeFileStream("reset");
    fileSession = openEditorFileSession(fileSession, result);
    largeViewMode = "page";
    largeFileWindow = null;
    largeFilePageIndex = 1;
    largeFileScrollTarget = "none";
    largeFileAutoFillKey = "";
    resetLargeFileCache();
    remoteChangeNotice = { kind: "unknown" };
    lastSaveFailure = null;
  }

  function applyLargeFileWindowResult(
    result: FileWindowResult,
    pageIndex = largeFilePageIndexFromResult(result),
  ) {
    stopLargeFileStream("reset");
    if (activePath !== result.path || largeFileCacheSnapshot !== largeFileSnapshotKey(result.metadata)) {
      resetLargeFileCache(result.metadata);
    }

    fileSession = openLargeFileSession(fileSession, result);
    largeFilePageIndex = clampLargeFilePageIndex(pageIndex, result.metadata);
    largeViewMode = "page";
    largeFileWindow = result;
    remoteChangeNotice = { kind: "unknown" };
    lastSaveFailure = null;
  }

  function applyRenamedActivePath(oldPath: string, renamed: RemoteEntry) {
    if (!activePath) {
      return;
    }

    const previousPath = activePath;
    fileSession = renameFileSessionPath(fileSession, oldPath, renamed.path, renamed.metadata);
    remoteChangeNotice = { kind: "unknown" };
    lastSaveFailure = null;

    if (previousPath === oldPath) {
      if (largeFileWindow) {
        largeFileWindow = {
          ...largeFileWindow,
          path: renamed.path,
          metadata: renamed.metadata,
        };
      }
      return;
    }

    if (isRemotePathInside(previousPath, oldPath)) {
      if (largeFileWindow) {
        largeFileWindow = {
          ...largeFileWindow,
          path: `${renamed.path}${largeFileWindow.path.slice(oldPath.length)}`,
        };
      }
    }
  }

  function resetConnection() {
    connectionId = "";
    currentPath = ".";
    entries = [];
    clearActiveFile("");
  }

  function parentRemotePath(path: string) {
    if (!path || path === "/") {
      return "/";
    }

    if (path === ".") {
      return "/";
    }

    const normalized = path.replace(/\/+$/, "");
    const slashIndex = normalized.lastIndexOf("/");

    if (slashIndex < 0) {
      return ".";
    }

    if (slashIndex === 0) {
      return "/";
    }

    return normalized.slice(0, slashIndex);
  }

  function remoteBaseName(path: string) {
    const normalized = path.replace(/\/+$/, "");
    const slashIndex = normalized.lastIndexOf("/");

    if (slashIndex < 0) {
      return normalized || path;
    }

    return normalized.slice(slashIndex + 1) || normalized;
  }

  function isRemotePathInside(path: string, possibleParent: string) {
    const parent = possibleParent.endsWith("/") ? possibleParent : `${possibleParent}/`;
    return path.startsWith(parent);
  }

  function formatEncoding(encoding: TextEncoding) {
    if (encoding === "utf8") {
      return "UTF-8";
    }

    if (encoding === "utf8Bom") {
      return "UTF-8 BOM";
    }

    return encoding.other.label;
  }

  function formatLineEnding(lineEnding: LineEnding) {
    switch (lineEnding) {
      case "lf":
        return "LF";
      case "crlf":
        return "CRLF";
      case "cr":
        return "CR";
      case "mixed":
        return "Mixed";
    }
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

  function remoteChangeNoticeLabel(session: FileSession, notice: RemoteChangeNotice) {
    if (!noticeMatchesSession(session, notice)) {
      return "";
    }

    switch (notice.kind) {
      case "changed":
        return "Remote changed";
      case "unchanged":
        return "Remote unchanged";
      case "unavailable":
        return "Check failed";
      case "unknown":
        return "";
    }
  }

  function remoteChangeNoticeTooltip(session: FileSession, notice: RemoteChangeNotice) {
    if (!noticeMatchesSession(session, notice)) {
      return "";
    }

    if (notice.kind === "unavailable") {
      return notice.message;
    }

    return remoteChangeNoticeLabel(session, notice);
  }

  function validateEntryName(name: string) {
    if (!name) {
      return "Name is required";
    }

    if (name.trim() !== name) {
      return "Name cannot start or end with whitespace";
    }

    if (name === "." || name === "..") {
      return `${name} is not a valid name`;
    }

    if (name.includes("/") || name.includes("\0")) {
      return "Name cannot contain / or NUL characters";
    }

    return "";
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
    <button class="stop-button" type="button" disabled={!connectAttemptId} onclick={stopConnecting}>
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
    <button class="icon-button" type="button" title="Settings">
      <Settings size={16} />
    </button>
  </header>

  <section class="workspace">
    <FileTree
      connected={Boolean(connectionId)}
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
      onCreate={openCreateEntryPrompt}
      onRefresh={refreshDirectory}
      onStatus={updateStatus}
    />

    <section class="editor-pane">
      <div class="tabs">
        <div class="tab" class:empty={!activePath} title={activePath || "No file"}>
          <span class="tab-label">{activeTabText}</span>
          {#if activePath}
            <button
              class="tab-close-button"
              type="button"
              title="Close file"
              aria-label="Close file"
              disabled={busy}
              onclick={closeActiveFile}
            >
              <X size={13} />
            </button>
          {/if}
        </div>
        <button
          class="save-button"
          type="button"
          title="Save"
          disabled={!activePath || activeMode !== "editor" || !dirty || busy || checkingRemoteChange}
          onclick={requestActiveSave}
        >
          <Save size={15} />
          <span>Save</span>
        </button>
        <button
          class="save-button check-remote-button"
          type="button"
          title="Check remote changes"
          disabled={!canCheckRemoteChange}
          onclick={requestRemoteChangeCheck}
        >
          <span class="check-remote-icon" class:spin={checkingRemoteChange}>
            <RefreshCw size={15} />
          </span>
          <span>Check</span>
        </button>
        {#if remoteChangeNoticeText}
          <span
            class="remote-change-notice"
            class:changed={hasRemoteChangedNotice}
            title={remoteChangeNoticeTitle}
          >
            {remoteChangeNoticeText}
          </span>
        {/if}
        {#if hasRetryableSaveFailure}
          <button
            class="save-button retry-save-button"
            type="button"
            title={lastSaveFailure?.message ?? "Retry save"}
            disabled={!canRetryLastSave}
            onclick={retryLastSaveFailure}
          >
            <RefreshCw size={15} />
            <span>Retry</span>
          </button>
        {/if}
      </div>
      {#if activeMode === "largeView"}
        <LargeFileViewer
          result={largeFileWindow}
          {busy}
          mode={largeViewMode}
          pageIndex={largeFilePageIndex}
          totalPages={largeFileTotalPages(largeFileWindow?.metadata ?? activeMetadata)}
          {streamChunks}
          {streamRunning}
          {streamFollow}
          {streamPolling}
          {streamBufferBytes}
          {streamOffset}
          {streamDroppedBytes}
          {streamSkippedBytes}
          {streamEncoding}
          scrollTarget={largeFileScrollTarget}
          scrollRequest={largeFileScrollRequest}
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
      {:else}
        <Editor
          bind:this={editorComponent}
          value={editorText}
          path={activePath}
          documentVersion={editorDocumentVersion}
          placeholder="Select a file"
          readOnly={!activePath || activeMode !== "editor"}
          onChange={markDirty}
          onSave={requestActiveSave}
        />
      {/if}
    </section>
  </section>

  <footer class="statusbar">
    <span>{selectedHost || "Disconnected"}</span>
    <span>{activePath ? `${dirty ? "* " : ""}${activePath}` : currentPath || "-"}</span>
    <span>{fileMetaText}</span>
    <span>{status}</span>
  </footer>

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
</main>
