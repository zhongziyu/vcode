import type {
  ConflictPolicy,
  FileWindowResult,
  LineEnding,
  OpenFileResult,
  RemoteMetadata,
  TextEncoding,
} from "../api/api";
import type { ActiveMode } from "../large-file/largeFileTypes";
import { isRemotePathInside as sharedIsRemotePathInside } from "../shared/remotePath";

export type FileSession = {
  path: string;
  metadata: RemoteMetadata | null;
  encoding: TextEncoding;
  lineEnding: LineEnding;
  mode: ActiveMode;
  editorText: string;
  editorDocumentVersion: number;
  editorChangeVersion: number;
  dirty: boolean;
};

export type SaveActiveFileOptions = {
  conflictPolicy?: ConflictPolicy;
  expectedPath?: string;
};

export type SaveSnapshot = {
  path: string;
  text: string;
  expectedMetadata: RemoteMetadata;
  encoding: TextEncoding;
  lineEnding: LineEnding;
  conflictPolicy: ConflictPolicy;
  changeVersion: number;
};

export type SaveSnapshotFailureReason = "notEditor" | "missingActiveFile" | "pathMismatch";

export type SaveSnapshotResult =
  | { ok: true; snapshot: SaveSnapshot }
  | { ok: false; reason: SaveSnapshotFailureReason; expectedPath?: string };

export type SaveSuccessOutcome =
  | { kind: "saved"; session: FileSession }
  | { kind: "localEditsRemain"; session: FileSession }
  | { kind: "staleActiveFile"; session: FileSession };

export function createFileSession(): FileSession {
  return {
    path: "",
    metadata: null,
    encoding: "utf8",
    lineEnding: "lf",
    mode: "empty",
    editorText: "",
    editorDocumentVersion: 0,
    editorChangeVersion: 0,
    dirty: false,
  };
}

export function clearFileSession(session: FileSession): FileSession {
  return {
    ...createFileSession(),
    editorDocumentVersion: session.editorDocumentVersion + 1,
  };
}

export function openEditorFileSession(
  session: FileSession,
  result: OpenFileResult,
): FileSession {
  return {
    ...session,
    path: result.path,
    metadata: result.metadata,
    encoding: result.encoding,
    lineEnding: result.lineEnding,
    mode: "editor",
    editorText: result.text,
    editorDocumentVersion: session.editorDocumentVersion + 1,
    editorChangeVersion: 0,
    dirty: false,
  };
}

export function openLargeFileSession(
  session: FileSession,
  result: FileWindowResult,
): FileSession {
  return {
    ...session,
    path: result.path,
    metadata: result.metadata,
    encoding: "utf8",
    lineEnding: "lf",
    mode: "largeView",
    editorText: "",
    editorChangeVersion: 0,
    dirty: false,
  };
}

export function openPreviewFileSession(
  session: FileSession,
  entry: { path: string; metadata: RemoteMetadata },
): FileSession {
  return {
    ...session,
    path: entry.path,
    metadata: entry.metadata,
    encoding: "utf8",
    lineEnding: "lf",
    mode: "preview",
    editorText: "",
    editorChangeVersion: 0,
    dirty: false,
  };
}

export function markFileSessionDirty(session: FileSession): FileSession {
  if (!session.path || session.mode !== "editor") {
    return session;
  }

  return {
    ...session,
    editorChangeVersion: session.editorChangeVersion + 1,
    dirty: true,
  };
}

export function discardFileSessionChanges(session: FileSession): FileSession {
  if (!session.path || session.mode !== "editor" || !session.dirty) {
    return session;
  }

  return {
    ...session,
    editorDocumentVersion: session.editorDocumentVersion + 1,
    editorChangeVersion: 0,
    dirty: false,
  };
}

export function updateFileSessionMetadata(
  session: FileSession,
  metadata: RemoteMetadata,
): FileSession {
  if (!session.path) {
    return session;
  }

  return {
    ...session,
    metadata,
  };
}

export function renameFileSessionPath(
  session: FileSession,
  oldPath: string,
  newPath: string,
  metadata: RemoteMetadata,
): FileSession {
  if (!session.path) {
    return session;
  }

  if (session.path === oldPath) {
    return {
      ...session,
      path: newPath,
      metadata,
    };
  }

  if (isRemotePathInside(session.path, oldPath)) {
    return {
      ...session,
      path: `${newPath}${session.path.slice(oldPath.length)}`,
    };
  }

  return session;
}

export function createSaveSnapshot(
  session: FileSession,
  text: string,
  options: SaveActiveFileOptions = {},
): SaveSnapshotResult {
  const conflictPolicy = options.conflictPolicy ?? "stop";
  const expectedPath = options.expectedPath ?? session.path;

  if (session.mode !== "editor") {
    return { ok: false, reason: "notEditor" };
  }

  if (!session.path || !session.metadata) {
    return { ok: false, reason: "missingActiveFile" };
  }

  if (expectedPath && session.path !== expectedPath) {
    return { ok: false, reason: "pathMismatch", expectedPath };
  }

  return {
    ok: true,
    snapshot: {
      path: session.path,
      text,
      expectedMetadata: session.metadata,
      encoding: session.encoding,
      lineEnding: session.lineEnding,
      conflictPolicy,
      changeVersion: session.editorChangeVersion,
    },
  };
}

export function applySaveSuccess(
  session: FileSession,
  snapshot: SaveSnapshot,
  metadata: RemoteMetadata,
): SaveSuccessOutcome {
  if (session.path !== snapshot.path || session.mode !== "editor") {
    return { kind: "staleActiveFile", session };
  }

  if (session.editorChangeVersion !== snapshot.changeVersion) {
    return {
      kind: "localEditsRemain",
      session: {
        ...session,
        metadata,
        dirty: true,
      },
    };
  }

  return {
    kind: "saved",
    session: {
      ...session,
      metadata,
      editorText: snapshot.text,
      editorChangeVersion: 0,
      dirty: false,
    },
  };
}

function isRemotePathInside(path: string, possibleParent: string) {
  return sharedIsRemotePathInside(path, possibleParent);
}
