import type {
  DownloadTaskPhase,
  DownloadTaskSnapshot,
  DownloadTaskStarted,
  RemoteEntry,
} from "../api/api";
import {
  hasActiveDownload,
  upsertDownloadRecord,
  type DownloadRecord,
} from "./downloadHistoryModel";
import {
  canStopDownloadTask,
  downloadTaskCompletionLabel,
  downloadTaskProgressLabel,
  isDownloadTaskTerminal,
} from "../tree/downloadTaskProgressModel";

const DOWNLOAD_TASK_INITIAL_POLL_MS = 100;
const DOWNLOAD_TASK_POLL_MS = 400;

export type DownloadWorkspaceState = {
  starting: boolean;
  snapshot: DownloadTaskSnapshot | null;
  handledTerminalTaskId: string;
  history: DownloadRecord[];
  unreadCount: number;
  panelOpen: boolean;
};

export type DownloadWorkspaceContext = {
  connectionId: string;
  busy: boolean;
};

export type DownloadWorkspaceViewState = {
  canCancel: boolean;
  active: boolean;
};

export type DownloadWorkspaceControllerOptions = {
  getWorkspace: () => DownloadWorkspaceState;
  setWorkspace: (workspace: DownloadWorkspaceState) => void;
  getContext: () => DownloadWorkspaceContext;
  startDownloadEntry: (
    connectionId: string,
    path: string,
  ) => Promise<DownloadTaskStarted>;
  getDownloadTask: (taskId: string) => Promise<DownloadTaskSnapshot>;
  cancelDownloadTask: (taskId: string) => Promise<DownloadTaskSnapshot>;
  dismissDownloadTask: (taskId: string) => Promise<boolean>;
  openDownloadFolder: (localPath: string) => Promise<boolean>;
  setStatus: (message: string) => void;
  errorMessage: (error: unknown) => string;
  now: () => number;
  setTimeout: (callback: () => void, delayMs: number) => number;
  clearTimeout: (timerId: number) => void;
};

export function createDownloadWorkspaceState(): DownloadWorkspaceState {
  return {
    starting: false,
    snapshot: null,
    handledTerminalTaskId: "",
    history: [],
    unreadCount: 0,
    panelOpen: false,
  };
}

export function createDownloadWorkspaceViewState(
  state: DownloadWorkspaceState,
): DownloadWorkspaceViewState {
  return {
    canCancel: canStopDownloadTask(state.snapshot),
    active: state.starting || hasActiveDownload(state.history),
  };
}

export function createDownloadWorkspaceController(
  options: DownloadWorkspaceControllerOptions,
) {
  let pollTimer: number | null = null;
  let lifecycleGeneration = 0;

  function getWorkspace() {
    return options.getWorkspace();
  }

  function setWorkspace(workspace: DownloadWorkspaceState) {
    options.setWorkspace(workspace);
  }

  function updateWorkspace(
    update: (workspace: DownloadWorkspaceState) => DownloadWorkspaceState,
  ) {
    setWorkspace(update(getWorkspace()));
  }

  function clearPollTimer() {
    if (pollTimer === null) {
      return;
    }
    options.clearTimeout(pollTimer);
    pollTimer = null;
  }

  function togglePanel() {
    updateWorkspace((workspace) => ({
      ...workspace,
      panelOpen: !workspace.panelOpen,
      unreadCount: workspace.panelOpen ? workspace.unreadCount : 0,
    }));
  }

  function closePanel() {
    updateWorkspace((workspace) => ({ ...workspace, panelOpen: false }));
  }

  async function start(entry: RemoteEntry) {
    const context = options.getContext();
    const workspace = getWorkspace();
    if (!context.connectionId || context.busy || workspace.starting) {
      return false;
    }
    if (workspace.snapshot && !isDownloadTaskTerminal(workspace.snapshot)) {
      options.setStatus("A download is already running");
      return false;
    }
    if (entry.metadata.kind !== "file" && entry.metadata.kind !== "directory") {
      options.setStatus("Only files and folders can be downloaded");
      return false;
    }

    const generation = lifecycleGeneration + 1;
    lifecycleGeneration = generation;
    const connectionId = context.connectionId;
    updateWorkspace((current) => ({ ...current, starting: true }));
    options.setStatus(`Downloading ${entry.name}`);

    try {
      const started = await options.startDownloadEntry(connectionId, entry.path);
      if (!isCurrentStart(generation, connectionId)) {
        return false;
      }
      if (
        started.snapshot.taskId !== started.taskId
        || started.snapshot.connectionId !== connectionId
        || started.snapshot.rootPath !== entry.path
      ) {
        throw new Error("Download task did not match the current target");
      }

      const next = recordSnapshot(
        {
          ...getWorkspace(),
          starting: false,
          snapshot: started.snapshot,
          handledTerminalTaskId: "",
        },
        started.snapshot,
      );
      setWorkspace(next);
      options.setStatus(downloadTaskProgressLabel(started.snapshot));
      schedulePoll(started.taskId, pollDelay(started.snapshot));
      await syncSnapshot(started.taskId);
      return true;
    } catch (error) {
      if (!isCurrentStart(generation, connectionId)) {
        return false;
      }
      updateWorkspace((current) => ({ ...current, starting: false }));
      options.setStatus(options.errorMessage(error));
      return false;
    }
  }

  async function cancelActive() {
    const snapshot = getWorkspace().snapshot;
    if (!canStopDownloadTask(snapshot) || !snapshot) {
      return false;
    }

    try {
      const canceled = await options.cancelDownloadTask(snapshot.taskId);
      await handleProgress(canceled);
      return true;
    } catch (error) {
      if (getWorkspace().snapshot?.taskId === snapshot.taskId) {
        options.setStatus(options.errorMessage(error));
      }
      return false;
    }
  }

  async function syncSnapshot(taskId: string) {
    try {
      await handleProgress(await options.getDownloadTask(taskId));
    } catch (error) {
      if (getWorkspace().snapshot?.taskId === taskId) {
        options.setStatus(options.errorMessage(error));
      }
    }
  }

  function schedulePoll(taskId: string, delay = DOWNLOAD_TASK_POLL_MS) {
    if (pollTimer !== null) {
      return;
    }
    pollTimer = options.setTimeout(() => {
      pollTimer = null;
      void pollSnapshot(taskId);
    }, delay);
  }

  async function pollSnapshot(taskId: string) {
    const snapshot = getWorkspace().snapshot;
    if (!snapshot || snapshot.taskId !== taskId || isDownloadTaskTerminal(snapshot)) {
      return;
    }

    try {
      await handleProgress(await options.getDownloadTask(taskId));
    } catch (error) {
      if (getWorkspace().snapshot?.taskId === taskId) {
        options.setStatus(options.errorMessage(error));
        schedulePoll(taskId, DOWNLOAD_TASK_POLL_MS * 2);
      }
    }
  }

  async function handleProgress(snapshot: DownloadTaskSnapshot) {
    const workspace = getWorkspace();
    if (
      !workspace.snapshot
      || snapshot.taskId !== workspace.snapshot.taskId
      || snapshot.connectionId !== workspace.snapshot.connectionId
      || snapshot.rootPath !== workspace.snapshot.rootPath
      || snapshot.connectionId !== options.getContext().connectionId
      || !shouldAcceptSnapshot(workspace.snapshot, snapshot)
    ) {
      return false;
    }

    setWorkspace(recordSnapshot({ ...workspace, snapshot }, snapshot));
    options.setStatus(downloadTaskProgressLabel(snapshot));

    if (!isDownloadTaskTerminal(snapshot)) {
      schedulePoll(snapshot.taskId, pollDelay(snapshot));
      return true;
    }

    clearPollTimer();
    if (getWorkspace().handledTerminalTaskId === snapshot.taskId) {
      return true;
    }
    updateWorkspace((current) => ({
      ...current,
      handledTerminalTaskId: snapshot.taskId,
    }));
    options.setStatus(downloadTaskCompletionLabel(snapshot));
    await dismissTaskSafely(snapshot.taskId);

    const latest = getWorkspace();
    if (
      latest.snapshot?.taskId !== snapshot.taskId
      || latest.snapshot.connectionId !== snapshot.connectionId
      || latest.handledTerminalTaskId !== snapshot.taskId
    ) {
      return false;
    }
    setWorkspace({
      ...latest,
      snapshot: null,
      handledTerminalTaskId: "",
    });
    return true;
  }

  async function openFolder(record: DownloadRecord) {
    if (!record.localPath) {
      options.setStatus("Download has no local folder yet");
      return false;
    }

    try {
      await options.openDownloadFolder(record.localPath);
      options.setStatus(`Opened ${record.localPath}`);
      return true;
    } catch (error) {
      options.setStatus(options.errorMessage(error));
      return false;
    }
  }

  function resetConnection() {
    lifecycleGeneration += 1;
    clearPollTimer();
    const workspace = getWorkspace();
    const history = workspace.snapshot && !isDownloadTaskTerminal(workspace.snapshot)
      ? recordSnapshot(workspace, canceledSnapshot(workspace.snapshot)).history
      : workspace.history;
    setWorkspace({
      ...workspace,
      starting: false,
      snapshot: null,
      handledTerminalTaskId: "",
      history,
    });
  }

  function recordSnapshot(
    workspace: DownloadWorkspaceState,
    snapshot: DownloadTaskSnapshot,
  ): DownloadWorkspaceState {
    const isNewDownload = !workspace.history.some((record) => record.taskId === snapshot.taskId);
    return {
      ...workspace,
      history: upsertDownloadRecord(workspace.history, snapshot, options.now()),
      unreadCount: isNewDownload && !workspace.panelOpen
        ? workspace.unreadCount + 1
        : workspace.unreadCount,
    };
  }

  async function dismissTaskSafely(taskId: string) {
    try {
      await options.dismissDownloadTask(taskId);
    } catch {
      // Terminal task cleanup is best-effort after its result is recorded.
    }
  }

  function pollDelay(snapshot: DownloadTaskSnapshot) {
    return snapshot.phase === "queued" || snapshot.progress.downloadedBytes === 0
      ? DOWNLOAD_TASK_INITIAL_POLL_MS
      : DOWNLOAD_TASK_POLL_MS;
  }

  function isCurrentStart(generation: number, connectionId: string) {
    return (
      lifecycleGeneration === generation
      && getWorkspace().starting
      && options.getContext().connectionId === connectionId
    );
  }

  return {
    dispose: clearPollTimer,
    togglePanel,
    closePanel,
    start,
    cancelActive,
    syncSnapshot,
    handleProgress,
    openFolder,
    resetConnection,
  };
}

function canceledSnapshot(snapshot: DownloadTaskSnapshot): DownloadTaskSnapshot {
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

function shouldAcceptSnapshot(
  current: DownloadTaskSnapshot,
  incoming: DownloadTaskSnapshot,
) {
  if (isDownloadTaskTerminal(current)) {
    return current.phase === incoming.phase;
  }

  const currentRank = downloadTaskPhaseRank(current.phase);
  const incomingRank = downloadTaskPhaseRank(incoming.phase);
  if (incomingRank !== currentRank) {
    return incomingRank > currentRank;
  }

  return (
    incoming.progress.downloadedBytes >= current.progress.downloadedBytes
    && incoming.progress.downloadedFiles >= current.progress.downloadedFiles
    && incoming.progress.downloadedDirectories >= current.progress.downloadedDirectories
    && incoming.progress.skippedSymlinks >= current.progress.skippedSymlinks
  );
}

function downloadTaskPhaseRank(phase: DownloadTaskPhase) {
  switch (phase) {
    case "queued":
      return 0;
    case "downloading":
      return 1;
    case "canceling":
      return 2;
    case "completed":
    case "canceled":
    case "failed":
      return 3;
  }
}
