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
    LARGE_FILE_INCREMENT_BYTES,
    LARGE_FILE_INITIAL_WINDOW_BYTES,
    LARGE_FILE_PREFETCH_PAGES,
    LARGE_FILE_WARN_BYTES,
    LARGE_FILE_WINDOW_BYTES,
    STREAM_BUFFER_LIMIT_BYTES,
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
    type ConflictPolicy,
    type FileWindowEncoding,
    type FileWindowResult,
    type LineEnding,
    type OpenFileResult,
    type RemoteEntry,
    type RemoteMetadata,
    type SshHost,
    type TextEncoding,
  } from "./lib/api";
  import type { CreateEntryKind, DirectoryChange } from "./lib/fileTreeTypes";

  type DirtyPrompt = {
    filePath: string;
    actionLabel: string;
    resolve: (choice: DirtyChoice) => void;
  };
  type SaveConflictPrompt = {
    filePath: string;
    message: string;
    resolve: (choice: SaveConflictChoice) => void;
  };
  type LargeFilePrompt = {
    filePath: string;
    size: number;
    resolve: (choice: LargeFileChoice) => void;
  };
  type ActiveMode = "empty" | "editor" | "largeView";
  type FileOpenMode = "editor" | "largeView" | "cancel";
  type LargeViewMode = "page" | "stream";
  type LargeFileScrollTarget = "none" | "top" | "bottom" | "preserve";
  let appInfo: AppInfo = { name: "vcode", version: "0.1.0" };
  let hosts: SshHost[] = [];
  let selectedHost = "";
  let connectionId = "";
  let currentPath = ".";
  let status = "Idle";
  let editorText = "";
  let activePath = "";
  let activeMetadata: RemoteMetadata | null = null;
  let activeEncoding: TextEncoding = "utf8";
  let activeLineEnding: LineEnding = "lf";
  let activeMode: ActiveMode = "empty";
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
  let streamText = "";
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
  const streamTextEncoder = new TextEncoder();
  let dirty = false;
  let entries: RemoteEntry[] = [];
  let busy = false;
  let closingWindow = false;
  let connectAttemptId = "";
  let connectingHost = "";
  let dirtyPrompt: DirtyPrompt | null = null;
  let dirtyPromptPromise: Promise<DirtyChoice> | null = null;
  let saveConflictPrompt: SaveConflictPrompt | null = null;
  let saveConflictPromptPromise: Promise<SaveConflictChoice> | null = null;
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
  let editorDocumentVersion = 0;
  let editorChangeVersion = 0;

  onMount(() => {
    const handleKeydown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void saveActiveFile();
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
    if (!canNavigateUp()) {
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

  async function saveActiveFile(conflictPolicy: ConflictPolicy = "stop") {
    if (activeMode !== "editor") {
      status = activeMode === "largeView" ? "Large file view is read-only" : "No file to save";
      return false;
    }

    if (!connectionId || !activePath || !activeMetadata || busy) {
      return false;
    }

    const text = currentEditorText();
    const saveChangeVersion = editorChangeVersion;

    busy = true;
    status = `Saving ${activePath}`;
    let conflictMessage = "";
    let failureMessage = "";

    try {
      const result = await saveFile(connectionId, {
        path: { raw: activePath },
        text,
        expectedMetadata: activeMetadata,
        encoding: activeEncoding,
        lineEnding: activeLineEnding,
        conflictPolicy,
      });

      activeMetadata = result.metadata;
      const savedStatus = conflictPolicy === "overwrite"
        ? `Overwrote remote file (${formatBytes(result.metadata.size)})`
        : `Saved ${formatBytes(result.metadata.size)}`;
      if (editorChangeVersion === saveChangeVersion) {
        editorText = text;
        editorChangeVersion = 0;
        dirty = false;
        status = savedStatus;
      } else {
        dirty = true;
        status = `${savedStatus}; local edits remain`;
      }
    } catch (error) {
      if (conflictPolicy === "stop" && isConflictError(error)) {
        conflictMessage = errorMessage(error);
      } else {
        failureMessage = errorMessage(error);
      }
    } finally {
      busy = false;
    }

    if (conflictMessage) {
      return resolveSaveConflict(conflictMessage);
    }

    if (failureMessage) {
      status = failureMessage;
      return false;
    }

    return true;
  }

  async function reloadActiveFile() {
    if (!connectionId || !activePath || busy) {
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
    direction: "before" | "after",
    pageIndex: number,
  ) {
    if (!connectionId) {
      return;
    }

    const fillKey = largeFilePageCacheKey(path, pageIndex);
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
        largeFilePageIndex === pageIndex &&
        largeFileWindowByteLength(largeFileWindow) < LARGE_FILE_WINDOW_BYTES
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
        activeMetadata = merged.metadata;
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
      activeMetadata = metadata;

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
        activeMetadata = result.metadata;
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
      activeMetadata = metadata;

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
        activeMetadata = result.metadata;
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
    activeMetadata = metadata;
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
      activeMetadata = result.metadata;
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
    streamText = "";
    streamBufferBytes = 0;
    streamDroppedBytes = 0;
    streamSkippedBytes = 0;
  }

  function appendStreamText(text: string, byteLength: number) {
    streamText += text;
    streamBufferBytes += Math.max(0, byteLength);
    trimStreamBuffer();
  }

  function trimStreamBuffer() {
    if (streamBufferBytes <= STREAM_BUFFER_LIMIT_BYTES || streamText.length === 0) {
      return;
    }

    const excessBytes = streamBufferBytes - STREAM_BUFFER_LIMIT_BYTES;
    const estimatedChars = Math.ceil(excessBytes * streamText.length / streamBufferBytes);
    let removeChars = Math.min(streamText.length, Math.max(1, estimatedChars));
    const newlineIndex = streamText.indexOf("\n", removeChars);
    if (newlineIndex >= 0) {
      removeChars = newlineIndex + 1;
    }

    const removed = streamText.slice(0, removeChars);
    const removedBytes = streamTextEncoder.encode(removed).byteLength;
    streamText = streamText.slice(removeChars);
    streamBufferBytes = Math.max(0, streamBufferBytes - removedBytes);
    streamDroppedBytes += removedBytes;
  }

  async function resolveSaveConflict(message: string) {
    const choice = await requestSaveConflictChoice(message);
    if (choice === "cancel") {
      status = "Local changes kept";
      return false;
    }

    if (choice === "reload") {
      return reloadActiveFile();
    }

    return saveActiveFile("overwrite");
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
    if (activePath && activeMode === "editor") {
      editorChangeVersion += 1;
      dirty = true;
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

  function largeFileTotalPages(metadata: RemoteMetadata | null) {
    if (!metadata) {
      return 1;
    }

    return Math.max(1, Math.ceil(metadata.size / LARGE_FILE_WINDOW_BYTES));
  }

  function clampLargeFilePageIndex(pageIndex: number, metadata: RemoteMetadata) {
    const totalPages = largeFileTotalPages(metadata);
    if (!Number.isFinite(pageIndex)) {
      return 1;
    }

    return Math.min(totalPages, Math.max(1, Math.trunc(pageIndex)));
  }

  function largeFilePageBounds(pageIndex: number, fileSize: number) {
    const startOffset = Math.max(0, (pageIndex - 1) * LARGE_FILE_WINDOW_BYTES);
    const endOffset = Math.min(fileSize, startOffset + LARGE_FILE_WINDOW_BYTES);
    return { startOffset, endOffset };
  }

  function largeFilePageIndexFromResult(result: FileWindowResult) {
    const pageIndex = result.endOffset > 0
      ? Math.ceil(result.endOffset / LARGE_FILE_WINDOW_BYTES)
      : 1;
    return clampLargeFilePageIndex(pageIndex, result.metadata);
  }

  function largeFileWindowByteLength(result: FileWindowResult | null) {
    if (!result) {
      return 0;
    }

    return Math.max(0, result.endOffset - result.startOffset);
  }

  function nextLargeFileFillBytes(
    result: FileWindowResult,
    direction: "before" | "after",
    pageIndex = largeFilePageIndex,
  ) {
    const remainingPageBytes = LARGE_FILE_WINDOW_BYTES - largeFileWindowByteLength(result);
    if (remainingPageBytes <= 0) {
      return 0;
    }

    const bounds = largeFilePageBounds(pageIndex, result.metadata.size);
    const remainingFileBytes = direction === "before"
      ? result.startOffset - bounds.startOffset
      : bounds.endOffset - result.endOffset;

    return Math.min(LARGE_FILE_INCREMENT_BYTES, remainingPageBytes, remainingFileBytes);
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
    const cached = largeFileWindowCache.get(largeFileRangeKey(path, startOffset, endOffset));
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
      largeFileRangeKey(result.path, result.startOffset, result.endOffset),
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

  function largeFileSnapshotKey(metadata: RemoteMetadata) {
    return `${metadata.size}:${metadata.mtimeMs ?? ""}`;
  }

  function largeFileRangeKey(path: string, startOffset: number, endOffset: number) {
    return `${largeFileCacheSnapshot}\0${path}\0${startOffset}\0${endOffset}`;
  }

  function largeFilePageCacheKey(path: string, pageIndex: number) {
    return `${largeFileCacheSnapshot}\0${path}\0page\0${pageIndex}`;
  }

  function sameLargeFileRange(left: FileWindowResult, right: FileWindowResult) {
    return (
      left.path === right.path &&
      left.startOffset === right.startOffset &&
      left.endOffset === right.endOffset &&
      largeFileSnapshotKey(left.metadata) === largeFileSnapshotKey(right.metadata)
    );
  }

  function mergeLargeFileWindows(
    chunk: FileWindowResult,
    current: FileWindowResult,
    direction: "before" | "after",
  ): FileWindowResult | null {
    if (
      chunk.path !== current.path ||
      largeFileSnapshotKey(chunk.metadata) !== largeFileSnapshotKey(current.metadata)
    ) {
      return null;
    }

    if (direction === "before") {
      if (chunk.endOffset !== current.startOffset) {
        return null;
      }

      return {
        ...current,
        text: `${chunk.text}${current.text}`,
        startOffset: chunk.startOffset,
        encoding: chunk.encoding === "utf8Lossy" || current.encoding === "utf8Lossy"
          ? "utf8Lossy"
          : "utf8",
        hasPrevious: chunk.hasPrevious,
      };
    }

    if (chunk.startOffset !== current.endOffset) {
      return null;
    }

    return {
      ...current,
      text: `${current.text}${chunk.text}`,
      endOffset: chunk.endOffset,
      encoding: chunk.encoding === "utf8Lossy" || current.encoding === "utf8Lossy"
        ? "utf8Lossy"
        : "utf8",
      hasNext: chunk.hasNext,
    };
  }

  function scheduleLargeFileAutoFill(
    result: FileWindowResult,
    direction: "before" | "after",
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

  function adjacentLargeFilePageRanges(pageIndex: number, fileSize: number) {
    const ranges: Array<{ startOffset: number; endOffset: number }> = [];
    const totalPages = Math.max(1, Math.ceil(fileSize / LARGE_FILE_WINDOW_BYTES));

    for (let page = 1; page <= LARGE_FILE_PREFETCH_PAGES; page += 1) {
      const beforePage = pageIndex - page;
      if (beforePage >= 1) {
        ranges.push(largeFilePageBounds(beforePage, fileSize));
      }

      const afterPage = pageIndex + page;
      if (afterPage <= totalPages) {
        ranges.push(largeFilePageBounds(afterPage, fileSize));
      }
    }

    return ranges;
  }

  async function prefetchLargeFileRange(
    path: string,
    startOffset: number,
    endOffset: number,
    snapshot: string,
    generation: number,
  ) {
    const key = largeFileRangeKey(path, startOffset, endOffset);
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
    if (!dirty || !activePath) {
      return true;
    }

    if (busy) {
      status = "Wait for the current operation";
      return false;
    }

    const choice = await requestDirtyChoice(actionLabel);
    if (choice === "cancel") {
      status = "Unsaved changes kept";
      return false;
    }

    if (choice === "discard") {
      return true;
    }

    return saveActiveFile();
  }

  async function resolveDirtyBeforeRenaming(entry: RemoteEntry) {
    if (!dirty || entry.path !== activePath) {
      return true;
    }

    if (busy) {
      status = "Wait for the current operation";
      return false;
    }

    const choice = await requestDirtyChoice("renaming the file");
    if (choice === "cancel") {
      status = "Unsaved changes kept";
      return false;
    }

    if (choice === "discard") {
      return reloadActiveFile();
    }

    return saveActiveFile();
  }

  function requestDirtyChoice(actionLabel: string) {
    if (dirtyPromptPromise) {
      return dirtyPromptPromise;
    }

    dirtyPromptPromise = new Promise<DirtyChoice>((resolve) => {
      dirtyPrompt = {
        filePath: activePath,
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

  function requestSaveConflictChoice(message: string) {
    if (saveConflictPromptPromise) {
      return saveConflictPromptPromise;
    }

    saveConflictPromptPromise = new Promise<SaveConflictChoice>((resolve) => {
      saveConflictPrompt = {
        filePath: activePath,
        message,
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
    activePath = "";
    activeMetadata = null;
    activeEncoding = "utf8";
    activeLineEnding = "lf";
    activeMode = "empty";
    largeViewMode = "page";
    largeFileWindow = null;
    largeFilePageIndex = 1;
    largeFileScrollTarget = "none";
    largeFileAutoFillKey = "";
    resetLargeFileCache();
    editorText = "";
    editorDocumentVersion += 1;
    editorChangeVersion = 0;
    dirty = false;
    if (nextStatus) {
      status = nextStatus;
    }
  }

  function applyOpenFileResult(result: OpenFileResult) {
    stopLargeFileStream("reset");
    activePath = result.path;
    activeMetadata = result.metadata;
    activeEncoding = result.encoding;
    activeLineEnding = result.lineEnding;
    editorText = result.text;
    editorDocumentVersion += 1;
    editorChangeVersion = 0;
    activeMode = "editor";
    largeViewMode = "page";
    largeFileWindow = null;
    largeFilePageIndex = 1;
    largeFileScrollTarget = "none";
    largeFileAutoFillKey = "";
    resetLargeFileCache();
    dirty = false;
  }

  function applyLargeFileWindowResult(
    result: FileWindowResult,
    pageIndex = largeFilePageIndexFromResult(result),
  ) {
    stopLargeFileStream("reset");
    if (activePath !== result.path || largeFileCacheSnapshot !== largeFileSnapshotKey(result.metadata)) {
      resetLargeFileCache(result.metadata);
    }

    activePath = result.path;
    activeMetadata = result.metadata;
    largeFilePageIndex = clampLargeFilePageIndex(pageIndex, result.metadata);
    activeEncoding = "utf8";
    activeLineEnding = "lf";
    activeMode = "largeView";
    largeViewMode = "page";
    largeFileWindow = result;
    editorText = "";
    editorChangeVersion = 0;
    dirty = false;
  }

  function applyRenamedActivePath(oldPath: string, renamed: RemoteEntry) {
    if (!activePath) {
      return;
    }

    if (activePath === oldPath) {
      activePath = renamed.path;
      activeMetadata = renamed.metadata;
      if (largeFileWindow) {
        largeFileWindow = {
          ...largeFileWindow,
          path: renamed.path,
          metadata: renamed.metadata,
        };
      }
      dirty = false;
      return;
    }

    if (isRemotePathInside(activePath, oldPath)) {
      activePath = `${renamed.path}${activePath.slice(oldPath.length)}`;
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

  function formatBytes(bytes: number) {
    if (bytes < 1024) {
      return `${bytes} B`;
    }

    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(1)} KiB`;
    }

    return `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
  }

  function canNavigateUp() {
    return Boolean(connectionId) && currentPath !== "/" && currentPath !== "";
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

  function activeTabLabel() {
    if (!activePath) {
      return "No file";
    }

    const suffix = activeMode === "largeView" ? " (view)" : "";
    return `${remoteBaseName(activePath)}${suffix}`;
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

  function fileMetaStatus() {
    if (!activePath || !activeMetadata) {
      return `${entries.length} entries`;
    }

    if (activeMode === "largeView" && largeFileWindow) {
      if (largeViewMode === "stream") {
        return `Stream | ${formatBytes(streamOffset)} | buffer ${formatBytes(streamBufferBytes)}`;
      }

      return `View ${largeFilePageIndex}/${largeFileTotalPages(activeMetadata)} | ${formatBytes(activeMetadata.size)}`;
    }

    return `${formatEncoding(activeEncoding)} | ${formatLineEnding(activeLineEnding)} | ${formatBytes(activeMetadata.size)}`;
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

  function isConflictError(error: unknown) {
    return commandErrorKind(error) === "conflict";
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
      canNavigateUp={canNavigateUp()}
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
          <span class="tab-label">{activeTabLabel()}</span>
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
          disabled={!activePath || activeMode !== "editor" || !dirty || busy}
          onclick={saveActiveFile}
        >
          <Save size={15} />
          <span>Save</span>
        </button>
      </div>
      {#if activeMode === "largeView"}
        <LargeFileViewer
          result={largeFileWindow}
          {busy}
          mode={largeViewMode}
          pageIndex={largeFilePageIndex}
          totalPages={largeFileTotalPages(largeFileWindow?.metadata ?? activeMetadata)}
          {streamText}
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
          onSave={saveActiveFile}
        />
      {/if}
    </section>
  </section>

  <footer class="statusbar">
    <span>{selectedHost || "Disconnected"}</span>
    <span>{activePath ? `${dirty ? "* " : ""}${activePath}` : currentPath || "-"}</span>
    <span>{fileMetaStatus()}</span>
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
      message={saveConflictPrompt.message}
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
