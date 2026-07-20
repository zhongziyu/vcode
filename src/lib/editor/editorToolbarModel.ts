import type { FileSession } from "../active-file/fileSession";
import { canRetrySaveFailure, type SaveRetryState } from "../save/saveWorkflow";
import { noticeMatchesSession, type RemoteChangeNotice } from "../save/remoteChange";

export type EditorToolbarNotice = {
  text: string;
  title: string;
  changed: boolean;
};

export type EditorToolbarState = {
  tabLabel: string;
  tabTitle: string;
  hasActiveFile: boolean;
  closeDisabled: boolean;
  saveDisabled: boolean;
  checkDisabled: boolean;
  checkingRemoteChange: boolean;
  retry: {
    title: string;
    disabled: boolean;
  } | null;
  notice: EditorToolbarNotice | null;
};

export type EditorToolbarStateOptions = {
  session: FileSession;
  connected: boolean;
  busy: boolean;
  checkingRemoteChange: boolean;
  remoteChangeNotice: RemoteChangeNotice;
  lastSaveFailure: SaveRetryState | null;
};

export function createEditorToolbarState({
  session,
  connected,
  busy,
  checkingRemoteChange,
  remoteChangeNotice,
  lastSaveFailure,
}: EditorToolbarStateOptions): EditorToolbarState {
  const hasActiveFile = Boolean(session.path);
  const hasRetryableSaveFailure = canRetrySaveFailure(session, lastSaveFailure);

  return {
    tabLabel: hasActiveFile
      ? `${remoteBaseName(session.path)}${session.mode === "largeView" ? " (view)" : ""}`
      : "No file",
    tabTitle: session.path || "No file",
    hasActiveFile,
    closeDisabled: busy,
    saveDisabled: !hasActiveFile || session.mode !== "editor" || !session.dirty || busy || checkingRemoteChange,
    checkDisabled: !connected || session.mode !== "editor" || !hasActiveFile || busy || checkingRemoteChange,
    checkingRemoteChange,
    retry: hasRetryableSaveFailure
      ? {
          title: lastSaveFailure?.message ?? "Retry save",
          disabled: !connected || busy || checkingRemoteChange,
        }
      : null,
    notice: editorToolbarNotice(session, remoteChangeNotice),
  };
}

export function editorToolbarNotice(
  session: FileSession,
  notice: RemoteChangeNotice,
): EditorToolbarNotice | null {
  if (!noticeMatchesSession(session, notice)) {
    return null;
  }

  switch (notice.kind) {
    case "changed":
      return {
        text: "Remote changed",
        title: "Remote changed",
        changed: true,
      };
    case "unchanged":
      return {
        text: "Remote unchanged",
        title: "Remote unchanged",
        changed: false,
      };
    case "unavailable":
      return {
        text: "Check failed",
        title: notice.message,
        changed: false,
      };
    case "unknown":
      return null;
  }
}

export function remoteBaseName(path: string) {
  const normalized = path.replace(/\/+$/, "");
  const slashIndex = normalized.lastIndexOf("/");

  if (slashIndex < 0) {
    return normalized || path;
  }

  return normalized.slice(slashIndex + 1) || normalized;
}
