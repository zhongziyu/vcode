import type {
  FileWindowResult,
  RemoteEntry,
  RemoteMetadata,
} from "../api/api";
import type {
  createLargeFileWorkspaceController,
  LargeFileWorkspaceState,
} from "../large-file/largeFileWorkspaceController";
import { largeFileTotalPages } from "../large-file/largeFileModel";
import { clearUnchangedRemoteChangeNotice } from "./fileSessionFeedback";
import {
  markFileSessionDirty,
  updateFileSessionMetadata,
  type FileSession,
} from "./fileSession";
import type { FileSessionId } from "./fileSessionRegistry";
import {
  fileWorkspaceActiveSession,
  fileWorkspaceEditorText,
  type FileWorkspaceController,
  type FileWorkspaceState,
} from "./fileWorkspaceController";

type LargeFileController = Pick<
  ReturnType<typeof createLargeFileWorkspaceController>,
  | "loadPage"
  | "renamePath"
  | "startStream"
  | "stopStream"
  | "syncActiveSession"
>;

type PreviewController = {
  renamePath: (oldPath: string, newPath: string) => boolean;
};

export type FileViewCoordinatorOptions = {
  getWorkspace: () => FileWorkspaceState;
  fileController: FileWorkspaceController;
  getLargeFileWorkspace: () => LargeFileWorkspaceState;
  largeFileController: LargeFileController;
  previewController: PreviewController;
  readEditorText: () => string | null;
  afterSessionActivated: () => Promise<void>;
  openEditor: (path: string) => Promise<boolean>;
  isBusy: () => boolean;
  setStatus: (message: string) => void;
};

export function createFileViewCoordinator(options: FileViewCoordinatorOptions) {
  function getWorkspace() {
    return options.getWorkspace();
  }

  function currentEditorText() {
    return options.readEditorText() ?? fileWorkspaceEditorText(getWorkspace());
  }

  function syncActiveEditorLiveText() {
    const workspace = getWorkspace();
    const sessionId = workspace.registry.activeSessionId;
    const session = fileWorkspaceActiveSession(workspace);
    if (!sessionId || session.mode !== "editor" || !session.dirty) {
      return false;
    }

    options.fileController.setLiveText(sessionId, currentEditorText());
    return true;
  }

  function markDirty() {
    const sessionId = getWorkspace().registry.activeSessionId;
    options.fileController.updateActiveSession(markFileSessionDirty);
    options.fileController.updateFeedback(
      sessionId,
      clearUnchangedRemoteChangeNotice,
    );
  }

  function syncActiveSession(session: FileSession) {
    options.largeFileController.syncActiveSession(session);
  }

  async function activateSession(sessionId: FileSessionId) {
    const workspace = getWorkspace();
    if (
      !sessionId
      || sessionId === workspace.registry.activeSessionId
      || options.isBusy()
    ) {
      return false;
    }

    syncActiveEditorLiveText();
    const result = options.fileController.activateSession(sessionId);
    if (result.kind === "missing") {
      options.setStatus("File tab no longer exists");
      return false;
    }

    await options.afterSessionActivated();
    if (getWorkspace().registry.activeSessionId !== sessionId) {
      return false;
    }
    options.setStatus(`Activated ${result.session.path}`);
    await ensureActiveLargeViewLoaded(fileWorkspaceActiveSession(getWorkspace()));
    return true;
  }

  async function ensureActiveLargeViewLoaded(
    session = fileWorkspaceActiveSession(getWorkspace()),
  ) {
    if (
      session.mode !== "largeView"
      || !session.path
      || !session.metadata
      || options.getLargeFileWorkspace().window?.path === session.path
    ) {
      return;
    }

    await loadPageAtTail(session.path, session.metadata);
  }

  function openLargeFile(entry: RemoteEntry) {
    return loadPageAtTail(entry.path, entry.metadata);
  }

  async function reloadLargeFile(session: FileSession) {
    const largeFileWorkspace = options.getLargeFileWorkspace();
    if (largeFileWorkspace.mode === "stream") {
      return options.largeFileController.startStream();
    }

    const windowForPath = largeFileWorkspace.window?.path === session.path
      ? largeFileWorkspace.window
      : null;
    const metadata = windowForPath?.metadata ?? session.metadata;
    if (!metadata) {
      return false;
    }
    const pageIndex = windowForPath
      ? largeFileWorkspace.pageIndex
      : largeFileTotalPages(metadata);
    const atTail = pageIndex === largeFileTotalPages(metadata);
    return options.largeFileController.loadPage({
      path: session.path,
      requestedPageIndex: pageIndex,
      scrollTarget: atTail ? "bottom" : "top",
      metadata,
      firstPaint: atTail ? "bottom" : "top",
    });
  }

  async function editLargeFile() {
    const session = fileWorkspaceActiveSession(getWorkspace());
    if (session.mode !== "largeView" || !session.path || options.isBusy()) {
      return false;
    }

    options.largeFileController.stopStream("pause");
    return options.openEditor(session.path);
  }

  function handleLargeFileWindowResult(result: FileWindowResult) {
    syncActiveEditorLiveText();
    options.fileController.invalidateRemoteChangeRequests();
    options.fileController.openLargeFileResult(result);
    updateActiveMetadata(result.metadata);
  }

  function updateActiveMetadata(metadata: RemoteMetadata) {
    options.fileController.updateActiveSession((session) =>
      updateFileSessionMetadata(session, metadata));
  }

  function applyRenamedPath(oldPath: string, renamed: RemoteEntry) {
    const renamedSessions = options.fileController.renameSessions(
      oldPath,
      renamed,
    );
    if (renamedSessions.kind === "unchanged") {
      return false;
    }

    options.fileController.invalidateRemoteChangeRequests();
    options.largeFileController.renamePath(
      oldPath,
      renamed.path,
      renamed.metadata,
    );
    options.previewController.renamePath(oldPath, renamed.path);
    return true;
  }

  function applyDeletedPath(path: string) {
    options.fileController.invalidateOpenRequests();
    options.fileController.invalidateRemoteChangeRequests();
    return options.fileController.removeSessions(path, { force: true }).kind
      === "removed";
  }

  function clear(nextStatus = "") {
    options.fileController.clear();
    if (nextStatus) {
      options.setStatus(nextStatus);
    }
  }

  function loadPageAtTail(path: string, metadata: RemoteMetadata) {
    return options.largeFileController.loadPage({
      path,
      requestedPageIndex: largeFileTotalPages(metadata),
      scrollTarget: "bottom",
      metadata,
      firstPaint: "bottom",
    });
  }

  return {
    currentEditorText,
    syncActiveEditorLiveText,
    markDirty,
    syncActiveSession,
    activateSession,
    ensureActiveLargeViewLoaded,
    openLargeFile,
    reloadLargeFile,
    editLargeFile,
    handleLargeFileWindowResult,
    updateActiveMetadata,
    applyRenamedPath,
    applyDeletedPath,
    clear,
  };
}
