import {
  STREAM_POLL_MS,
  type FileWindowRequest,
  type FileWindowResult,
  type RemoteMetadata,
} from "../api/api";
import type { FileSession } from "../active-file/fileSession";
import type { OpenFileWorkflowState } from "../open-file/openFileWorkflow";
import { formatBytes } from "../shared/format";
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
} from "./largeFileCacheModel";
import {
  beginLargeFilePageLoad,
  loadLargeFilePageWindow,
  readLargeFileRangeForConnection,
} from "./largeFilePageController";
import {
  createLargeFilePageLoadPlan,
  type LargeFileFirstPaint,
} from "./largeFileLoadPlan";
import {
  adjacentLargeFilePageRanges,
  largeFilePageIndexFromResult,
  largeFileSnapshotKey,
  largeFileTotalPages,
  mergeLargeFileWindows,
  nextLargeFileFillBytes,
  sameLargeFileRange,
} from "./largeFileModel";
import { isLargeFileStreamCurrent } from "./largeFileStreamController";
import {
  addLargeFileStreamSkippedBytes,
  appendLargeFileStreamResult,
  createLargeFileStreamState,
  resetLargeFileStreamBuffer,
  resetLargeFileStreamForTruncate,
  resumeLargeFileStreamState,
  setLargeFileStreamFollow,
  setLargeFileStreamMetadata,
  setLargeFileStreamPolling,
  setLargeFileStreamRunning,
  startLargeFileStreamState,
  stopLargeFileStreamState,
  type LargeFileStreamState,
  type LargeFileStreamStopMode,
} from "./largeFileStreamModel";
import {
  pollLargeFileStreamRun,
  startLargeFileStreamRun,
  type LargeFileStreamPollResult,
} from "./largeFileStreamRunner";
import type {
  ActiveMode,
  LargeFileFillDirection,
  LargeFileScrollTarget,
  LargeViewMode,
} from "./largeFileTypes";

export type LargeFileWorkspaceState = {
  mode: LargeViewMode;
  window: FileWindowResult | null;
  pageIndex: number;
  scrollTarget: LargeFileScrollTarget;
  scrollRequest: number;
  operationGeneration: number;
  operation: LargeFileWorkspaceOperation | null;
  cache: LargeFileCacheState;
  stream: LargeFileStreamState;
};

export type LargeFileWorkspaceOperation = {
  kind: "loadingPage" | "startingStream";
  generation: number;
};

export type LargeFileWorkspaceContext = {
  connectionId: string;
  activePath: string;
  activeMode: ActiveMode;
  activeMetadata: RemoteMetadata | null;
  busy: boolean;
};

export type LargeFileWorkspaceControllerOptions = {
  getWorkspace: () => LargeFileWorkspaceState;
  setWorkspace: (workspace: LargeFileWorkspaceState) => void;
  getContext: () => LargeFileWorkspaceContext;
  getOpenRequests: () => OpenFileWorkflowState;
  replaceOpenRequests: (state: OpenFileWorkflowState) => void;
  statPath: (connectionId: string, path: string) => Promise<RemoteMetadata>;
  readFileWindow: (
    connectionId: string,
    request: FileWindowRequest,
    priority?: "interactive" | "background",
  ) => Promise<FileWindowResult>;
  onWindowResult: (result: FileWindowResult) => void;
  updateActiveMetadata: (metadata: RemoteMetadata) => void;
  setStatus: (message: string) => void;
  errorMessage: (error: unknown) => string;
  setTimeout: (callback: () => void, delayMs: number) => number;
  clearTimeout: (timerId: number) => void;
};

export type LargeFilePageLoadOptions = {
  path: string;
  requestedPageIndex: number;
  scrollTarget: LargeFileScrollTarget;
  metadata: RemoteMetadata | null;
  firstPaint?: LargeFileFirstPaint;
};

export function createLargeFileWorkspaceState(): LargeFileWorkspaceState {
  return {
    mode: "page",
    window: null,
    pageIndex: 1,
    scrollTarget: "none",
    scrollRequest: 0,
    operationGeneration: 0,
    operation: null,
    cache: createLargeFileCacheState(),
    stream: createLargeFileStreamState(),
  };
}

export function largeFileWorkspaceBusy(state: LargeFileWorkspaceState) {
  return state.operation !== null;
}

export function createLargeFileWorkspaceController(
  options: LargeFileWorkspaceControllerOptions,
) {
  let streamTimer: number | null = null;

  function getWorkspace() {
    return options.getWorkspace();
  }

  function setWorkspace(workspace: LargeFileWorkspaceState) {
    options.setWorkspace(workspace);
  }

  function updateWorkspace(
    update: (workspace: LargeFileWorkspaceState) => LargeFileWorkspaceState,
  ) {
    setWorkspace(update(getWorkspace()));
  }

  function beginOperation(kind: LargeFileWorkspaceOperation["kind"]) {
    const workspace = getWorkspace();
    if (workspace.operation) {
      options.setStatus("Wait for the current Viewer operation");
      return null;
    }

    const operation = {
      kind,
      generation: workspace.operationGeneration + 1,
    };
    setWorkspace({
      ...workspace,
      operationGeneration: operation.generation,
      operation,
    });
    return operation;
  }

  function finishOperation(operation: LargeFileWorkspaceOperation | null) {
    const workspace = getWorkspace();
    if (
      !operation
      || workspace.operation?.kind !== operation.kind
      || workspace.operationGeneration !== operation.generation
    ) {
      return false;
    }

    setWorkspace({ ...workspace, operation: null });
    return true;
  }

  function requestScroll(target: LargeFileScrollTarget) {
    updateWorkspace((workspace) => ({
      ...workspace,
      scrollTarget: target,
      scrollRequest: target === "none"
        ? workspace.scrollRequest
        : workspace.scrollRequest + 1,
    }));
  }

  function clearStreamTimer() {
    if (streamTimer === null) {
      return;
    }
    options.clearTimeout(streamTimer);
    streamTimer = null;
  }

  function stopStream(mode: LargeFileStreamStopMode) {
    clearStreamTimer();
    updateWorkspace((workspace) => ({
      ...workspace,
      stream: stopLargeFileStreamState(workspace.stream, mode),
    }));
  }

  function reset(metadata: RemoteMetadata | null = null) {
    clearStreamTimer();
    updateWorkspace((workspace) => ({
      ...workspace,
      mode: "page",
      window: null,
      pageIndex: 1,
      scrollTarget: "none",
      operationGeneration: workspace.operationGeneration + 1,
      operation: null,
      cache: resetLargeFileCacheState(workspace.cache, metadata, {
        clearAutoFill: true,
      }),
      stream: stopLargeFileStreamState(workspace.stream, "reset"),
    }));
  }

  function syncActiveSession(session: FileSession) {
    const workspace = getWorkspace();
    if (session.mode !== "largeView") {
      reset(null);
      return;
    }

    if (!workspace.window || workspace.window.path !== session.path) {
      reset(session.metadata);
    }
  }

  function applyWindowResult(
    result: FileWindowResult,
    pageIndex = largeFilePageIndexFromResult(result),
  ) {
    clearStreamTimer();
    const current = getWorkspace();
    const resetCacheForResult = (
      current.window?.path !== result.path
      || current.cache.snapshot !== largeFileSnapshotKey(result.metadata)
    );
    setWorkspace({
      ...current,
      mode: "page",
      window: result,
      pageIndex,
      scrollTarget: "none",
      cache: resetCacheForResult
        ? resetLargeFileCacheState(current.cache, result.metadata)
        : current.cache,
      stream: stopLargeFileStreamState(current.stream, "reset"),
    });
    options.onWindowResult(result);
  }

  function renamePath(oldPath: string, newPath: string, metadata: RemoteMetadata) {
    const current = getWorkspace();
    const result = current.window;
    if (!result) {
      return;
    }

    if (result.path === oldPath) {
      setWorkspace({
        ...current,
        window: { ...result, path: newPath, metadata },
      });
      return;
    }

    if (result.path.startsWith(`${oldPath}/`)) {
      setWorkspace({
        ...current,
        window: {
          ...result,
          path: `${newPath}${result.path.slice(oldPath.length)}`,
        },
      });
    }
  }

  function cachedWindow(path: string, startOffset: number, endOffset: number) {
    return getCachedLargeFileWindow(getWorkspace().cache, path, startOffset, endOffset);
  }

  function cacheWindow(result: FileWindowResult) {
    updateWorkspace((workspace) => ({
      ...workspace,
      cache: cacheLargeFileWindowResult(workspace.cache, result),
    }));
  }

  function readRangeForConnection(
    connectionId: string,
    path: string,
    startOffset: number,
    endOffset: number,
    readOptions: { cache?: boolean; priority?: "interactive" | "background" } = {},
  ) {
    return readLargeFileRangeForConnection({
      connectionId,
      path,
      startOffset,
      endOffset,
      readFileWindow: options.readFileWindow,
      getCachedWindow: cachedWindow,
      cacheWindow: readOptions.cache === false ? undefined : cacheWindow,
      priority: readOptions.priority,
    });
  }

  async function loadPage({
    path,
    requestedPageIndex,
    scrollTarget,
    metadata,
    firstPaint = "top",
  }: LargeFilePageLoadOptions) {
    const context = options.getContext();
    if (!context.connectionId || context.busy || !metadata) {
      return false;
    }

    const plan = createLargeFilePageLoadPlan({
      requestedPageIndex,
      metadata,
      firstPaint,
    });
    if (!plan.hasPageContent) {
      options.setStatus("No page content to load");
      return false;
    }

    const operation = beginOperation("loadingPage");
    if (!operation) {
      return false;
    }

    const pageLoad = beginLargeFilePageLoad({
      connectionId: context.connectionId,
      path,
      openFileWorkflow: options.getOpenRequests(),
      largeFileCache: getWorkspace().cache,
    });
    options.replaceOpenRequests(pageLoad.openFileWorkflow);
    updateWorkspace((workspace) => ({
      ...workspace,
      cache: pageLoad.largeFileCache,
    }));

    if (pageLoad.kind !== "ready") {
      options.setStatus(
        pageLoad.kind === "notConnected" ? "Not connected" : "No file to open",
      );
      finishOperation(operation);
      return false;
    }

    options.setStatus(`Loading page ${plan.pageIndex}`);
    try {
      const outcome = await loadLargeFilePageWindow({
        request: pageLoad.request,
        plan,
        getCachedWindow: cachedWindow,
        readRange: (connectionId, readPath, startOffset, endOffset) =>
          readRangeForConnection(connectionId, readPath, startOffset, endOffset, {
            cache: false,
          }),
        getOpenFileWorkflow: options.getOpenRequests,
        getCurrentConnectionId: () => options.getContext().connectionId,
      });
      options.replaceOpenRequests(outcome.openFileWorkflow);

      if (outcome.kind === "stale") {
        return false;
      }
      if (outcome.kind === "failed") {
        options.setStatus(options.errorMessage(outcome.error));
        return false;
      }

      applyWindowResult(outcome.result, outcome.pageIndex);
      if (outcome.source === "remote") {
        cacheWindow(outcome.result);
      }
      requestScroll(scrollTarget);
      options.setStatus(
        `Loaded page ${outcome.pageIndex}/${largeFileTotalPages(outcome.result.metadata)}`,
      );

      if (outcome.source === "cache") {
        schedulePrefetch(outcome.result, outcome.pageIndex);
      } else {
        scheduleAutoFill(outcome.result, plan.fillDirection, outcome.pageIndex);
      }
      return true;
    } finally {
      finishOperation(operation);
    }
  }

  function pageIsCurrent(
    connectionId: string,
    path: string,
    snapshot: string,
    generation: number,
    pageIndex: number,
  ) {
    const context = options.getContext();
    const workspace = getWorkspace();
    return (
      context.connectionId === connectionId
      && context.activeMode === "largeView"
      && workspace.cache.generation === generation
      && workspace.cache.snapshot === snapshot
      && workspace.window?.path === path
      && workspace.pageIndex === pageIndex
    );
  }

  function scheduleAutoFill(
    result: FileWindowResult,
    direction: LargeFileFillDirection,
    pageIndex = getWorkspace().pageIndex,
  ) {
    if (nextLargeFileFillBytes(result, direction, pageIndex) <= 0) {
      schedulePrefetch(result, pageIndex);
      return;
    }
    const workspace = getWorkspace();
    const generation = workspace.cache.generation;
    const snapshot = largeFileSnapshotKey(result.metadata);
    options.setTimeout(() => {
      void completePage(result.path, snapshot, generation, direction, pageIndex);
    }, 60);
  }

  async function completePage(
    path: string,
    snapshot: string,
    generation: number,
    direction: LargeFileFillDirection,
    pageIndex: number,
  ) {
    const context = options.getContext();
    if (!context.connectionId) {
      return;
    }
    const autoFill = startLargeFileAutoFill(getWorkspace().cache, snapshot, path, pageIndex);
    if (!autoFill.started) {
      return;
    }
    const fillKey = autoFill.key;
    updateWorkspace((workspace) => ({ ...workspace, cache: autoFill.state }));

    try {
      while (pageIsCurrent(context.connectionId, path, snapshot, generation, pageIndex)) {
        const current = getWorkspace().window;
        if (!current) {
          break;
        }
        const bytesToRead = nextLargeFileFillBytes(current, direction, pageIndex);
        if (bytesToRead <= 0) {
          break;
        }
        const chunk = direction === "before"
          ? await readRangeForConnection(
            context.connectionId,
            current.path,
            current.startOffset - bytesToRead,
            current.startOffset,
            { priority: "background" },
          )
          : await readRangeForConnection(
            context.connectionId,
            current.path,
            current.endOffset,
            current.endOffset + bytesToRead,
            { priority: "background" },
          );

        const latest = getWorkspace().window;
        if (!latest || !sameLargeFileRange(latest, current)) {
          return;
        }
        const merged = mergeLargeFileWindows(chunk, current, direction);
        if (!merged) {
          options.setStatus("Large file changed; refresh the view");
          return;
        }
        updateWorkspace((workspace) => ({
          ...workspace,
          window: merged,
          cache: cacheLargeFileWindowResult(workspace.cache, merged),
        }));
        options.updateActiveMetadata(merged.metadata);
        requestScroll(direction === "before" ? "preserve" : "none");
      }

      const workspace = getWorkspace();
      if (
        workspace.window?.path === path
        && largeFileSnapshotKey(workspace.window.metadata) === snapshot
      ) {
        schedulePrefetch(workspace.window, pageIndex);
        options.setStatus(
          `Loaded page ${workspace.pageIndex}/${largeFileTotalPages(workspace.window.metadata)}`,
        );
      }
    } catch (error) {
      options.setStatus(options.errorMessage(error));
    } finally {
      updateWorkspace((workspace) => ({
        ...workspace,
        cache: finishLargeFileAutoFill(workspace.cache, fillKey),
      }));
    }
  }

  function schedulePrefetch(
    result: FileWindowResult,
    pageIndex = getWorkspace().pageIndex,
  ) {
    const workspace = getWorkspace();
    const generation = workspace.cache.generation;
    const snapshot = largeFileSnapshotKey(result.metadata);
    options.setTimeout(() => {
      void prefetchNeighbors(
        result.path,
        pageIndex,
        result.metadata.size,
        snapshot,
        generation,
      );
    }, 80);
  }

  async function prefetchNeighbors(
    path: string,
    pageIndex: number,
    fileSize: number,
    snapshot: string,
    generation: number,
  ) {
    const connectionId = options.getContext().connectionId;
    if (!pageIsCurrent(connectionId, path, snapshot, generation, pageIndex)) {
      return;
    }

    for (const range of adjacentLargeFilePageRanges(pageIndex, fileSize)) {
      if (!pageIsCurrent(connectionId, path, snapshot, generation, pageIndex)) {
        return;
      }
      await prefetchRange(
        connectionId,
        path,
        range.startOffset,
        range.endOffset,
        snapshot,
        generation,
      );
    }
  }

  async function prefetchRange(
    connectionId: string,
    path: string,
    startOffset: number,
    endOffset: number,
    snapshot: string,
    generation: number,
  ) {
    const prefetch = startLargeFilePrefetch(
      getWorkspace().cache,
      snapshot,
      path,
      startOffset,
      endOffset,
    );
    if (!prefetch.started) {
      return;
    }
    const key = prefetch.key;
    updateWorkspace((workspace) => ({ ...workspace, cache: prefetch.state }));

    try {
      const result = await options.readFileWindow(connectionId, {
        path: { raw: path },
        anchor: "offset",
        offset: startOffset,
        maxBytes: endOffset - startOffset,
      }, "background");
      const context = options.getContext();
      const workspace = getWorkspace();
      if (
        context.connectionId !== connectionId
        || workspace.cache.generation !== generation
        || workspace.cache.snapshot !== snapshot
        || largeFileSnapshotKey(result.metadata) !== snapshot
        || result.startOffset !== startOffset
        || result.endOffset !== endOffset
      ) {
        return;
      }
      updateWorkspace((current) => ({
        ...current,
        cache: completeLargeFilePrefetch(current.cache, key, result, {
          snapshot,
          startOffset,
          endOffset,
        }),
      }));
    } catch {
      // Prefetch is opportunistic; foreground reads report their own failures.
    } finally {
      updateWorkspace((workspace) => ({
        ...workspace,
        cache: finishLargeFilePrefetch(workspace.cache, key),
      }));
    }
  }

  function loadRelativePage(target: "head" | "previous" | "next" | "tail" | "refresh") {
    const workspace = getWorkspace();
    const result = workspace.window;
    if (!result) {
      return Promise.resolve(false);
    }
    const totalPages = largeFileTotalPages(result.metadata);
    const pageIndex = target === "head"
      ? 1
      : target === "previous"
        ? workspace.pageIndex - 1
        : target === "next"
          ? workspace.pageIndex + 1
          : target === "tail"
            ? totalPages
            : workspace.pageIndex;
    const tailPaint = target === "tail"
      || (target === "refresh" && pageIndex === totalPages);
    return loadPage({
      path: result.path,
      requestedPageIndex: pageIndex,
      scrollTarget: tailPaint ? "bottom" : "top",
      metadata: result.metadata,
      firstPaint: tailPaint ? "bottom" : "top",
    });
  }

  function goToPage(pageIndex: number) {
    const result = getWorkspace().window;
    if (!result) {
      return Promise.resolve(false);
    }
    return loadPage({
      path: result.path,
      requestedPageIndex: pageIndex,
      scrollTarget: "top",
      metadata: result.metadata,
      firstPaint: "top",
    });
  }

  function streamIsCurrent(generation: number, path: string) {
    const context = options.getContext();
    const workspace = getWorkspace();
    return isLargeFileStreamCurrent({
      connectionId: context.connectionId,
      activePath: context.activePath,
      activeMode: context.activeMode,
      largeViewMode: workspace.mode,
      streamRunning: workspace.stream.running,
      streamGeneration: workspace.stream.generation,
    }, generation, path);
  }

  async function startStream() {
    const context = options.getContext();
    if (
      !context.connectionId
      || !context.activePath
      || context.activeMode !== "largeView"
      || context.busy
    ) {
      return false;
    }
    const operation = beginOperation("startingStream");
    if (!operation) {
      return false;
    }

    clearStreamTimer();
    updateWorkspace((workspace) => ({
      ...workspace,
      mode: "stream",
      stream: startLargeFileStreamState(
        stopLargeFileStreamState(workspace.stream, "reset"),
      ),
    }));
    const generation = getWorkspace().stream.generation;
    options.setStatus(`Starting stream ${context.activePath}`);

    try {
      const outcome = await startLargeFileStreamRun({
        connectionId: context.connectionId,
        path: context.activePath,
        generation,
        statPath: options.statPath,
        readFileWindow: options.readFileWindow,
        isCurrent: streamIsCurrent,
      });
      if (outcome.kind === "stale") {
        return false;
      }
      if (outcome.kind === "failed") {
        updateStream((stream) => setLargeFileStreamRunning(stream, false));
        options.setStatus(options.errorMessage(outcome.error));
        return false;
      }

      updateStream((stream) => {
        let next = setLargeFileStreamMetadata(stream, outcome.metadata);
        next = resetLargeFileStreamBuffer(next);
        return outcome.kind === "loaded"
          ? appendLargeFileStreamResult(next, outcome.result)
          : next;
      });
      options.updateActiveMetadata(
        outcome.kind === "loaded" ? outcome.result.metadata : outcome.metadata,
      );
      requestScroll("bottom");
      scheduleStreamPoll(generation);
      options.setStatus("Stream running");
      return true;
    } finally {
      finishOperation(operation);
    }
  }

  function updateStream(update: (stream: LargeFileStreamState) => LargeFileStreamState) {
    updateWorkspace((workspace) => ({
      ...workspace,
      stream: update(workspace.stream),
    }));
  }

  function pauseStream() {
    if (getWorkspace().mode !== "stream") {
      return;
    }
    stopStream("pause");
    options.setStatus("Stream paused");
  }

  function resumeStream() {
    const workspace = getWorkspace();
    if (workspace.mode !== "stream" || workspace.stream.running) {
      return;
    }
    updateStream(resumeLargeFileStreamState);
    const generation = getWorkspace().stream.generation;
    options.setStatus("Stream running");
    scheduleStreamPoll(generation);
  }

  function setStreamFollow(follow: boolean) {
    updateStream((stream) => setLargeFileStreamFollow(stream, follow));
    if (follow) {
      requestScroll("bottom");
    }
  }

  async function backToPage() {
    const context = options.getContext();
    if (!context.activePath) {
      return false;
    }
    const workspace = getWorkspace();
    const metadata = workspace.stream.metadata
      ?? context.activeMetadata
      ?? workspace.window?.metadata
      ?? null;
    stopStream("pause");
    updateWorkspace((current) => ({ ...current, mode: "page" }));
    if (!metadata) {
      return false;
    }
    return loadPage({
      path: context.activePath,
      requestedPageIndex: largeFileTotalPages(metadata),
      scrollTarget: "bottom",
      metadata,
      firstPaint: "bottom",
    });
  }

  function scheduleStreamPoll(generation: number, delay = STREAM_POLL_MS) {
    clearStreamTimer();
    const workspace = getWorkspace();
    if (!workspace.stream.running || workspace.mode !== "stream") {
      return;
    }
    streamTimer = options.setTimeout(() => {
      streamTimer = null;
      void pollStream(generation);
    }, delay);
  }

  async function pollStream(generation: number) {
    const context = options.getContext();
    const workspace = getWorkspace();
    if (
      workspace.stream.polling
      || !context.connectionId
      || !context.activePath
      || !workspace.stream.running
      || workspace.mode !== "stream"
      || generation !== workspace.stream.generation
    ) {
      return;
    }

    const path = context.activePath;
    updateStream((stream) => setLargeFileStreamPolling(stream, true));
    try {
      const outcome = await pollLargeFileStreamRun({
        connectionId: context.connectionId,
        path,
        generation,
        offset: getWorkspace().stream.offset,
        statPath: options.statPath,
        readFileWindow: options.readFileWindow,
        isCurrent: streamIsCurrent,
      });
      applyStreamPollOutcome(outcome);
    } finally {
      if (streamIsCurrent(generation, path)) {
        updateStream((stream) => setLargeFileStreamPolling(stream, false));
        if (getWorkspace().stream.running) {
          scheduleStreamPoll(generation);
        }
      }
    }
  }

  function applyStreamPollOutcome(outcome: LargeFileStreamPollResult) {
    if (outcome.kind === "stale") {
      return;
    }
    if (outcome.kind === "failed") {
      options.setStatus(options.errorMessage(outcome.error));
      return;
    }
    if (outcome.kind === "idle") {
      updateStream((stream) => setLargeFileStreamMetadata(stream, outcome.metadata));
      options.updateActiveMetadata(outcome.metadata);
      return;
    }
    if (outcome.kind === "read") {
      updateStream((stream) => {
        let next = setLargeFileStreamMetadata(stream, outcome.metadata);
        if (outcome.skippedBytes > 0) {
          next = addLargeFileStreamSkippedBytes(next, outcome.skippedBytes);
        }
        return appendLargeFileStreamResult(next, outcome.result);
      });
      options.updateActiveMetadata(outcome.result.metadata);
      options.setStatus(
        `Stream read ${formatBytes(outcome.result.endOffset - outcome.result.startOffset)}`,
      );
      if (getWorkspace().stream.follow) {
        requestScroll("bottom");
      }
      return;
    }

    updateStream((stream) => {
      const reset = resetLargeFileStreamForTruncate(stream, outcome.metadata);
      return outcome.result ? appendLargeFileStreamResult(reset, outcome.result) : reset;
    });
    options.updateActiveMetadata(outcome.result?.metadata ?? outcome.metadata);
    options.setStatus("Stream reset after remote truncation");
    if (getWorkspace().stream.follow) {
      requestScroll("bottom");
    }
  }

  return {
    reset,
    stopStream,
    syncActiveSession,
    applyWindowResult,
    renamePath,
    loadPage,
    loadHead: () => loadRelativePage("head"),
    loadPrevious: () => loadRelativePage("previous"),
    loadNext: () => loadRelativePage("next"),
    loadTail: () => loadRelativePage("tail"),
    refresh: () => loadRelativePage("refresh"),
    goToPage,
    startStream,
    pauseStream,
    resumeStream,
    setStreamFollow,
    backToPage,
  };
}
