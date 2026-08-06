import type {
  DeleteTaskSnapshot,
  DeleteTaskStarted,
  RemoteEntry,
} from "../api/api";
import { basenameRemotePath } from "../shared/remotePath";
import {
  createDeleteEntryIntent,
  shouldUseDeleteTask,
  type DeleteEntryPromptState,
} from "./deleteEntryModel";
import {
  canConfirmDeleteTask,
  canStopDeleteTask,
  deleteTaskProgressLabel,
  isDeleteTaskTerminal,
} from "./deleteTaskProgressModel";
import type { FileMutationOperationToken } from "./fileMutationOperation";

const DELETE_TASK_INITIAL_POLL_MS = 100;
const DELETE_TASK_POLL_MS = 400;

export type DeleteWorkspaceState = {
  target: RemoteEntry | null;
  prompt: DeleteEntryPromptState | null;
  error: string;
  snapshot: DeleteTaskSnapshot | null;
  handledTerminalTaskId: string;
};

export type DeleteWorkspaceContext = {
  connectionId: string;
  busy: boolean;
};

export type DeleteWorkspaceViewState = {
  progressLabel: string;
  taskRunning: boolean;
  taskReady: boolean;
  canConfirmTask: boolean;
  canStopTask: boolean;
};

export type DeleteWorkspaceControllerOptions = {
  getWorkspace: () => DeleteWorkspaceState;
  setWorkspace: (workspace: DeleteWorkspaceState) => void;
  getContext: () => DeleteWorkspaceContext;
  resolveDirtyBeforeDeleting: (
    entry: RemoteEntry,
    actionLabel: string,
  ) => Promise<boolean>;
  startOperation: (label: string) => FileMutationOperationToken | null;
  finishOperation: (token: FileMutationOperationToken | null) => boolean;
  deleteEntry: (connectionId: string, path: string) => Promise<RemoteEntry>;
  startDeleteEntry: (connectionId: string, path: string) => Promise<DeleteTaskStarted>;
  confirmDeleteTask: (taskId: string) => Promise<DeleteTaskSnapshot>;
  getDeleteTask: (taskId: string) => Promise<DeleteTaskSnapshot>;
  cancelDeleteTask: (taskId: string) => Promise<DeleteTaskSnapshot>;
  dismissDeleteTask: (taskId: string) => Promise<boolean>;
  refreshAfterDelete: (path: string) => Promise<void>;
  applyDeletedPath: (path: string) => void;
  setStatus: (message: string) => void;
  errorMessage: (error: unknown) => string;
  setTimeout: (callback: () => void, delayMs: number) => number;
  clearTimeout: (timerId: number) => void;
};

export function createDeleteWorkspaceState(): DeleteWorkspaceState {
  return {
    target: null,
    prompt: null,
    error: "",
    snapshot: null,
    handledTerminalTaskId: "",
  };
}

export function createDeleteWorkspaceViewState(
  state: DeleteWorkspaceState,
): DeleteWorkspaceViewState {
  const snapshot = state.snapshot;
  const taskReady = snapshot?.phase === "readyToDelete";
  return {
    progressLabel: deleteTaskProgressLabel(snapshot),
    taskRunning: Boolean(snapshot && !taskReady && !isDeleteTaskTerminal(snapshot)),
    taskReady,
    canConfirmTask: canConfirmDeleteTask(snapshot),
    canStopTask: canStopDeleteTask(snapshot),
  };
}

export function createDeleteWorkspaceController(
  options: DeleteWorkspaceControllerOptions,
) {
  let pollTimer: number | null = null;
  let lifecycleGeneration = 0;
  let openRequestGeneration = 0;
  let taskOperation: FileMutationOperationToken | null = null;

  function getWorkspace() {
    return options.getWorkspace();
  }

  function setWorkspace(workspace: DeleteWorkspaceState) {
    options.setWorkspace(workspace);
  }

  function updateWorkspace(
    update: (workspace: DeleteWorkspaceState) => DeleteWorkspaceState,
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

  function finishTaskOperation() {
    const operation = taskOperation;
    taskOperation = null;
    if (!operation) {
      return false;
    }
    return options.finishOperation(operation);
  }

  function clearWorkspace() {
    lifecycleGeneration += 1;
    openRequestGeneration += 1;
    clearPollTimer();
    finishTaskOperation();
    setWorkspace(createDeleteWorkspaceState());
  }

  function reset() {
    clearWorkspace();
  }

  async function openPrompt(entry: RemoteEntry) {
    const context = options.getContext();
    if (!context.connectionId || context.busy) {
      return false;
    }

    const intent = createDeleteEntryIntent(entry);
    if (intent.kind === "blocked") {
      options.setStatus(intent.reason);
      return false;
    }

    const openGeneration = openRequestGeneration + 1;
    openRequestGeneration = openGeneration;

    if (!(await options.resolveDirtyBeforeDeleting(entry, intent.prompt.actionLabel))) {
      return false;
    }

    const latestContext = options.getContext();
    if (
      openRequestGeneration !== openGeneration
      || latestContext.connectionId !== context.connectionId
      || latestContext.busy
    ) {
      return false;
    }

    lifecycleGeneration += 1;
    clearPollTimer();
    setWorkspace({
      target: entry,
      prompt: intent.prompt,
      error: "",
      snapshot: null,
      handledTerminalTaskId: "",
    });
    return true;
  }

  async function closePrompt() {
    const workspace = getWorkspace();
    if (options.getContext().busy && !workspace.snapshot) {
      return false;
    }

    if (workspace.snapshot && !isDeleteTaskTerminal(workspace.snapshot)) {
      if (workspace.snapshot.phase === "readyToDelete") {
        await cancelActiveTask();
        return true;
      }
      options.setStatus("Cancel the delete task before closing");
      return false;
    }

    const taskId = workspace.snapshot?.taskId ?? "";
    const generation = lifecycleGeneration;
    await dismissTaskSafely(taskId);
    if (
      generation === lifecycleGeneration
      && getWorkspace().snapshot?.taskId === workspace.snapshot?.taskId
    ) {
      clearWorkspace();
    }
    return true;
  }

  async function submit() {
    const context = options.getContext();
    const workspace = getWorkspace();
    if (!context.connectionId || !workspace.target || !workspace.prompt || context.busy) {
      return false;
    }

    const target = workspace.target;
    const connectionId = context.connectionId;
    const generation = lifecycleGeneration;
    const intent = createDeleteEntryIntent(target);
    if (intent.kind === "blocked") {
      updateWorkspace((current) => ({ ...current, error: intent.reason }));
      options.setStatus(intent.reason);
      return false;
    }

    if (!(await options.resolveDirtyBeforeDeleting(target, workspace.prompt.actionLabel))) {
      return false;
    }

    if (!isCurrentTarget(generation, connectionId, target.path)) {
      return false;
    }

    const operation = options.startOperation(`deleting ${target.name}`);
    if (!operation) {
      return false;
    }

    updateWorkspace((current) => ({ ...current, error: "" }));
    options.setStatus(
      shouldUseDeleteTask(target) ? `Scanning ${target.name}` : `Deleting ${target.name}`,
    );

    let operationTransferred = false;
    try {
      if (shouldUseDeleteTask(target)) {
        const started = await options.startDeleteEntry(connectionId, target.path);
        if (!isCurrentTarget(generation, connectionId, target.path)) {
          return false;
        }
        if (
          started.snapshot.taskId !== started.taskId
          || started.snapshot.connectionId !== connectionId
          || started.snapshot.rootPath !== target.path
        ) {
          throw new Error("Delete task did not match the current target");
        }
        const latest = getWorkspace();
        setWorkspace({
          ...latest,
          snapshot: started.snapshot,
          handledTerminalTaskId: "",
        });
        taskOperation = operation;
        operationTransferred = true;
        options.setStatus(deleteTaskProgressLabel(started.snapshot));
        schedulePoll(started.taskId, pollDelay(started.snapshot));
        await syncSnapshot(started.taskId);
        return true;
      }

      const deleted = await options.deleteEntry(connectionId, target.path);
      if (!isCurrentTarget(generation, connectionId, target.path)) {
        return false;
      }
      await options.refreshAfterDelete(deleted.path);
      if (!isCurrentTarget(generation, connectionId, target.path)) {
        return false;
      }
      options.applyDeletedPath(deleted.path);
      clearWorkspace();
      options.setStatus(`Deleted ${deleted.name}`);
      return true;
    } catch (error) {
      if (!isCurrentTarget(generation, connectionId, target.path)) {
        return false;
      }
      const message = options.errorMessage(error);
      updateWorkspace((current) => ({ ...current, error: message }));
      options.setStatus(message);
      return false;
    } finally {
      if (!operationTransferred) {
        options.finishOperation(operation);
      }
    }
  }

  async function cancelActiveTask() {
    const workspace = getWorkspace();
    const snapshot = workspace.snapshot;
    if (!snapshot || (!canStopDeleteTask(snapshot) && !canConfirmDeleteTask(snapshot))) {
      return false;
    }

    const wasReady = snapshot.phase === "readyToDelete";
    const generation = lifecycleGeneration;
    try {
      const canceled = await options.cancelDeleteTask(snapshot.taskId);
      await handleProgress(canceled);
      if (wasReady && getWorkspace().snapshot?.taskId === snapshot.taskId) {
        await dismissTaskSafely(snapshot.taskId);
        if (
          lifecycleGeneration === generation
          && getWorkspace().snapshot?.taskId === snapshot.taskId
        ) {
          clearWorkspace();
          options.setStatus(`Canceled delete for ${basenameRemotePath(snapshot.rootPath)}`);
        }
      }
      return true;
    } catch (error) {
      if (getWorkspace().snapshot?.taskId === snapshot.taskId) {
        setError(error);
      }
      return false;
    }
  }

  async function confirmActiveTask() {
    const workspace = getWorkspace();
    const snapshot = workspace.snapshot;
    if (
      !canConfirmDeleteTask(snapshot)
      || !snapshot
      || (options.getContext().busy && !taskOperation)
    ) {
      return false;
    }

    if (!taskOperation) {
      taskOperation = options.startOperation(
        `deleting ${basenameRemotePath(snapshot.rootPath)}`,
      );
      if (!taskOperation) {
        return false;
      }
    }
    updateWorkspace((current) => ({ ...current, error: "" }));
    options.setStatus(`Deleting ${basenameRemotePath(snapshot.rootPath)}`);

    try {
      const next = await options.confirmDeleteTask(snapshot.taskId);
      await handleProgress(next);
      return true;
    } catch (error) {
      if (getWorkspace().snapshot?.taskId === snapshot.taskId) {
        setError(error);
      }
      return false;
    }
  }

  async function syncSnapshot(taskId: string) {
    try {
      const snapshot = await options.getDeleteTask(taskId);
      await handleProgress(snapshot);
    } catch (error) {
      if (getWorkspace().snapshot?.taskId === taskId) {
        setError(error);
      }
    }
  }

  function schedulePoll(taskId: string, delay = DELETE_TASK_POLL_MS) {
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
    if (!snapshot || snapshot.taskId !== taskId || isDeleteTaskTerminal(snapshot)) {
      return;
    }

    try {
      await handleProgress(await options.getDeleteTask(taskId));
    } catch (error) {
      if (getWorkspace().snapshot?.taskId === taskId) {
        setError(error);
        schedulePoll(taskId, DELETE_TASK_POLL_MS * 2);
      }
    }
  }

  async function handleProgress(snapshot: DeleteTaskSnapshot) {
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

    setWorkspace({
      ...workspace,
      snapshot,
      error: snapshot.phase === "failed" ? (snapshot.error ?? "Delete failed") : "",
    });
    options.setStatus(deleteTaskProgressLabel(snapshot));

    if (snapshot.phase === "readyToDelete") {
      clearPollTimer();
      return true;
    }
    if (!isDeleteTaskTerminal(snapshot)) {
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

    try {
      await options.refreshAfterDelete(snapshot.rootPath);
    } catch (error) {
      options.setStatus(options.errorMessage(error));
    }

    const latest = getWorkspace();
    if (
      latest.snapshot?.taskId !== snapshot.taskId
      || latest.snapshot.connectionId !== snapshot.connectionId
      || latest.handledTerminalTaskId !== snapshot.taskId
    ) {
      return false;
    }

    // The remote mutation is finished at this point. Keep refresh and task
    // cleanup above the release so another tree action cannot race them.
    finishTaskOperation();

    if (snapshot.phase === "completed") {
      await dismissTaskSafely(snapshot.taskId);
      const current = getWorkspace();
      if (
        current.snapshot?.taskId !== snapshot.taskId
        || current.snapshot.connectionId !== snapshot.connectionId
        || current.handledTerminalTaskId !== snapshot.taskId
      ) {
        return false;
      }
      options.applyDeletedPath(snapshot.rootPath);
      clearWorkspace();
      options.setStatus(`Deleted ${basenameRemotePath(snapshot.rootPath)}`);
      return true;
    }
    if (snapshot.phase === "canceled") {
      options.setStatus(`Canceled delete for ${basenameRemotePath(snapshot.rootPath)}`);
      return true;
    }

    options.setStatus(getWorkspace().error || "Delete failed");
    return true;
  }

  function setError(error: unknown) {
    const message = options.errorMessage(error);
    updateWorkspace((workspace) => ({ ...workspace, error: message }));
    options.setStatus(message);
  }

  async function dismissTaskSafely(taskId: string) {
    if (!taskId) {
      return;
    }
    try {
      await options.dismissDeleteTask(taskId);
    } catch {
      // Terminal task cleanup is best-effort after its status has been handled.
    }
  }

  function pollDelay(snapshot: DeleteTaskSnapshot) {
    return snapshot.phase === "queued" || snapshot.progress.scannedEntries === 0
      ? DELETE_TASK_INITIAL_POLL_MS
      : DELETE_TASK_POLL_MS;
  }

  function isCurrentTarget(generation: number, connectionId: string, path: string) {
    return (
      lifecycleGeneration === generation
      && options.getContext().connectionId === connectionId
      && getWorkspace().target?.path === path
    );
  }

  return {
    dispose: () => {
      clearPollTimer();
      finishTaskOperation();
    },
    reset,
    openPrompt,
    closePrompt,
    submit,
    cancelActiveTask,
    confirmActiveTask,
    syncSnapshot,
    handleProgress,
  };
}

function shouldAcceptSnapshot(
  current: DeleteTaskSnapshot,
  incoming: DeleteTaskSnapshot,
) {
  if (isDeleteTaskTerminal(current)) {
    return current.phase === incoming.phase;
  }

  const currentRank = deleteTaskPhaseRank(current.phase);
  const incomingRank = deleteTaskPhaseRank(incoming.phase);
  if (incomingRank !== currentRank) {
    return incomingRank > currentRank;
  }

  return (
    incoming.progress.scannedEntries >= current.progress.scannedEntries
    && incoming.progress.deletedFiles >= current.progress.deletedFiles
    && incoming.progress.deletedDirectories >= current.progress.deletedDirectories
  );
}

function deleteTaskPhaseRank(phase: DeleteTaskSnapshot["phase"]) {
  switch (phase) {
    case "queued":
      return 0;
    case "scanning":
      return 1;
    case "readyToDelete":
      return 2;
    case "deleting":
      return 3;
    case "canceling":
      return 4;
    case "completed":
    case "canceled":
    case "failed":
      return 5;
  }
}
