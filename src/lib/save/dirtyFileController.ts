import type { RemoteEntry } from "../api/api";
import {
  discardFileSessionChanges,
  type FileSession,
  type SaveActiveFileOptions,
} from "../active-file/fileSession";
import {
  findFileSessionId,
  removeFileSessionsUnderPath,
  type FileSessionId,
} from "../active-file/fileSessionRegistry";
import {
  type FileWorkspaceController,
  type FileWorkspaceState,
  fileWorkspaceActiveSession,
} from "../active-file/fileWorkspaceController";
import { clearLastSaveFailure } from "../active-file/fileSessionFeedback";
import type { DirtyChoice } from "../dialogs/types";
import {
  createDirtyActionPrompt,
  createRenameDirtyActionPrompt,
  resolveDirtyActionWorkflow,
  resolveRenameDirtyActionWorkflow,
} from "./dirtyActionWorkflow";
import type { DirtyPromptState } from "./promptWorkflow";

export type DirtyFileState = {
  generation: number;
  prompt: DirtyPromptState | null;
};

type DirtyFileWorkspaceController = Pick<
  FileWorkspaceController,
  "updateSession" | "clearLiveText" | "updateFeedback" | "closeSession"
>;

export type DirtyFileControllerOptions = {
  getState: () => DirtyFileState;
  setState: (state: DirtyFileState) => void;
  getWorkspace: () => FileWorkspaceState;
  fileController: DirtyFileWorkspaceController;
  getBusy: () => boolean;
  syncActiveEditorLiveText: () => void;
  activateSession: (sessionId: FileSessionId) => Promise<boolean>;
  saveFileSession: (
    sessionId: FileSessionId,
    options: SaveActiveFileOptions,
  ) => Promise<boolean>;
  reloadActiveFile: (expectedPath: string) => Promise<boolean>;
  ensureActiveLargeViewLoaded: (session: FileSession) => Promise<void>;
  setStatus: (message: string) => void;
};

type PendingDirtyChoice = {
  resolve: (choice: DirtyChoice) => void;
};

export function createDirtyFileState(): DirtyFileState {
  return {
    generation: 0,
    prompt: null,
  };
}

export function createDirtyFileController(options: DirtyFileControllerOptions) {
  let pendingChoice: PendingDirtyChoice | null = null;

  function getState() {
    return options.getState();
  }

  function setState(state: DirtyFileState) {
    options.setState(state);
  }

  function getWorkspace() {
    return options.getWorkspace();
  }

  async function resolveBefore(actionLabel: string) {
    return resolveSessionBefore(
      getWorkspace().registry.activeSessionId,
      actionLabel,
    );
  }

  async function resolveSessionBefore(
    sessionId: FileSessionId,
    actionLabel: string,
  ): Promise<boolean> {
    options.syncActiveEditorLiveText();
    let session = getWorkspace().registry.sessionsById[sessionId];
    if (!session || !session.dirty || !session.path) {
      return true;
    }
    if (!canStartDecision()) {
      return false;
    }

    if (sessionId !== getWorkspace().registry.activeSessionId) {
      if (!await options.activateSession(sessionId)) {
        return false;
      }
      session = getWorkspace().registry.sessionsById[sessionId];
      if (!session || !session.dirty || !session.path) {
        return true;
      }
    }

    const generation = getState().generation;
    const prompt = createDirtyActionPrompt(session.path, actionLabel);
    const choice = await requestChoice(prompt);
    if (getState().generation !== generation) {
      return false;
    }
    const workspace = getWorkspace();
    const currentSession = workspace.registry.sessionsById[sessionId];
    const outcome = resolveDirtyActionWorkflow({
      activePath: workspace.registry.activeSessionId === sessionId
        ? currentSession?.path
        : "",
      prompt,
      choice,
    });

    switch (outcome.kind) {
      case "cancel":
      case "stale":
        options.setStatus(outcome.status);
        return false;
      case "discard":
        options.fileController.updateSession(sessionId, discardFileSessionChanges);
        options.fileController.clearLiveText(sessionId);
        options.fileController.updateFeedback(sessionId, clearLastSaveFailure);
        return true;
      case "save": {
        const saved = await options.saveFileSession(sessionId, outcome.saveOptions);
        return saved && !Boolean(getWorkspace().registry.sessionsById[sessionId]?.dirty);
      }
    }
  }

  async function resolveAllBefore(actionLabel: string) {
    options.syncActiveEditorLiveText();
    while (true) {
      const sessionId = firstDirtySessionId(getWorkspace());
      if (!sessionId) {
        return true;
      }
      if (!await resolveSessionBefore(sessionId, actionLabel)) {
        return false;
      }
    }
  }

  async function resolveBeforeRename(entry: RemoteEntry) {
    options.syncActiveEditorLiveText();
    const filePath = entry.path;
    let sessionId = findFileSessionId(getWorkspace().registry, filePath, "editor");
    let session = sessionId
      ? getWorkspace().registry.sessionsById[sessionId]
      : null;
    if (!session || !session.dirty) {
      return true;
    }
    if (!canStartDecision()) {
      return false;
    }

    if (sessionId !== getWorkspace().registry.activeSessionId) {
      if (!await options.activateSession(sessionId)) {
        return false;
      }
      sessionId = getWorkspace().registry.activeSessionId;
      session = getWorkspace().registry.sessionsById[sessionId] ?? null;
      if (!session || !session.dirty || session.path !== filePath) {
        return true;
      }
    }

    const generation = getState().generation;
    const prompt = createRenameDirtyActionPrompt(filePath);
    const choice = await requestChoice(prompt);
    if (getState().generation !== generation) {
      return false;
    }
    const outcome = resolveRenameDirtyActionWorkflow({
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
        return options.reloadActiveFile(outcome.filePath);
      case "save":
        return options.saveFileSession(sessionId, outcome.saveOptions);
    }
  }

  async function resolveBeforeDelete(entry: RemoteEntry, actionLabel: string) {
    options.syncActiveEditorLiveText();
    while (true) {
      const removal = removeFileSessionsUnderPath(getWorkspace().registry, entry.path);
      if (removal.kind !== "dirty") {
        return true;
      }
      const sessionId = removal.dirtySessionIds[0];
      if (!sessionId) {
        return true;
      }
      if (!await resolveSessionBefore(sessionId, actionLabel)) {
        return false;
      }
    }
  }

  async function closeSession(
    sessionId = getWorkspace().registry.activeSessionId,
  ) {
    if (!sessionId || options.getBusy()) {
      return false;
    }

    options.syncActiveEditorLiveText();
    const target = getWorkspace().registry.sessionsById[sessionId];
    if (!target) {
      options.setStatus("File tab no longer exists");
      return false;
    }

    if (
      target.dirty &&
      !(await resolveSessionBefore(sessionId, "closing the file"))
    ) {
      return false;
    }
    const activeChanged = sessionId === getWorkspace().registry.activeSessionId;
    const closed = options.fileController.closeSession(sessionId, true);
    if (closed.kind !== "closed") {
      options.setStatus("File tab no longer exists");
      return false;
    }
    options.setStatus("File closed");
    if (activeChanged) {
      await options.ensureActiveLargeViewLoaded(fileWorkspaceActiveSession(getWorkspace()));
    }
    return true;
  }

  function hasDirtySessions() {
    return Boolean(firstDirtySessionId(getWorkspace()));
  }

  function answerPrompt(choice: DirtyChoice) {
    const pending = pendingChoice;
    if (!pending) {
      return false;
    }
    pendingChoice = null;
    setState({ ...getState(), prompt: null });
    pending.resolve(choice);
    return true;
  }

  function reset() {
    const pending = pendingChoice;
    pendingChoice = null;
    setState({
      generation: getState().generation + 1,
      prompt: null,
    });
    pending?.resolve("cancel");
  }

  function canStartDecision() {
    if (options.getBusy()) {
      options.setStatus("Wait for the current operation");
      return false;
    }
    if (pendingChoice) {
      options.setStatus("Resolve the unsaved changes prompt first");
      return false;
    }
    return true;
  }

  function requestChoice(prompt: DirtyPromptState) {
    let resolveChoice!: (choice: DirtyChoice) => void;
    const promise = new Promise<DirtyChoice>((resolve) => {
      resolveChoice = resolve;
    });
    pendingChoice = { resolve: resolveChoice };
    setState({ ...getState(), prompt });
    return promise;
  }

  return {
    resolveBefore,
    resolveSessionBefore,
    resolveAllBefore,
    resolveBeforeRename,
    resolveBeforeDelete,
    closeSession,
    hasDirtySessions,
    answerPrompt,
    reset,
  };
}

function firstDirtySessionId(workspace: FileWorkspaceState) {
  return workspace.registry.sessionOrder.find(
    (sessionId) => workspace.registry.sessionsById[sessionId]?.dirty,
  ) ?? "";
}
