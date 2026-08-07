import type { FileSession } from "../active-file/fileSession";
import type {
  FileSessionId,
  FileSessionRegistryState,
} from "../active-file/fileSessionRegistry";
import { canRetrySaveFailure, type SaveRetryState } from "../save/saveWorkflow";
import { noticeMatchesSession, type RemoteChangeNotice } from "../save/remoteChange";

export type EditorToolbarTabState = {
  id: FileSessionId;
  label: string;
  title: string;
  active: boolean;
  dirty: boolean;
  closeDisabled: boolean;
};

export type EditorToolbarNotice = {
  text: string;
  title: string;
  changed: boolean;
};

export type EditorToolbarState = {
  tabLabel: string;
  tabTitle: string;
  tabs: EditorToolbarTabState[];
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
  registry?: FileSessionRegistryState;
  connected: boolean;
  busy: boolean;
  checkingRemoteChange: boolean;
  remoteChangeNotice: RemoteChangeNotice;
  lastSaveFailure: SaveRetryState | null;
};

export function createEditorToolbarState({
  session,
  registry,
  connected,
  busy,
  checkingRemoteChange,
  remoteChangeNotice,
  lastSaveFailure,
}: EditorToolbarStateOptions): EditorToolbarState {
  const hasActiveFile = Boolean(session.path);
  const hasRetryableSaveFailure = canRetrySaveFailure(session, lastSaveFailure);
  const tabLabel = hasActiveFile
    ? sessionTabLabel(session)
    : "No file";
  const tabTitle = session.path || "No file";

  return {
    tabLabel,
    tabTitle,
    tabs: createEditorToolbarTabs({
      registry,
      fallbackSession: session,
      busy,
    }),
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

export function createEditorToolbarTabs({
  registry,
  fallbackSession,
  busy,
}: {
  registry: FileSessionRegistryState | undefined;
  fallbackSession: FileSession;
  busy: boolean;
}): EditorToolbarTabState[] {
  if (!registry || registry.sessionOrder.length === 0) {
    if (!fallbackSession.path) {
      return [];
    }

    return [{
      id: "active",
      label: sessionTabLabel(fallbackSession),
      title: fallbackSession.path,
      active: true,
      dirty: fallbackSession.dirty,
      closeDisabled: busy,
    }];
  }

  return registry.sessionOrder.flatMap((sessionId) => {
    const session = registry.sessionsById[sessionId];
    if (!session) {
      return [];
    }

    return [{
      id: sessionId,
      label: sessionTabLabel(session),
      title: session.path,
      active: sessionId === registry.activeSessionId,
      dirty: session.dirty,
      closeDisabled: busy,
    }];
  });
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

function sessionTabLabel(session: FileSession) {
  const suffix = session.mode === "largeView"
    ? " (view)"
    : session.mode === "preview"
      ? " (preview)"
      : "";
  return `${remoteBaseName(session.path)}${suffix}`;
}
