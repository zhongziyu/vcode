import type { RemoteEntry, RemoteMetadata, RemoteSnapshotRequest } from "../api/api";
import { commandErrorMessage } from "../api/commandError";
import { updateFileSessionMetadata, type FileSession } from "../active-file/fileSession";
import type { FileSessionId } from "../active-file/fileSessionRegistry";
import type { FileWorkspaceController } from "../active-file/fileWorkspaceController";
import { detectImageMimeType } from "./image/imageMime";
import type {
  ImageMimeType,
  PreviewRecord,
  PreviewWorkspaceState,
} from "./previewTypes";

export const MAX_IMAGE_PREVIEW_BYTES = 64 * 1024 * 1024;

type PreviewFileController = Pick<
  FileWorkspaceController,
  "openPreviewEntry" | "updateSession"
>;

export type PreviewWorkspaceControllerOptions = {
  getWorkspace: () => PreviewWorkspaceState;
  setWorkspace: (workspace: PreviewWorkspaceState) => void;
  getConnection: () => { connectionId: string; busy: boolean };
  getSession: (sessionId: FileSessionId) => FileSession | null;
  getActiveSessionId: () => FileSessionId;
  fileController: PreviewFileController;
  statPath: (connectionId: string, path: string) => Promise<RemoteMetadata>;
  readRemoteSnapshot: (
    connectionId: string,
    request: RemoteSnapshotRequest,
  ) => Promise<Uint8Array>;
  createObjectUrl: (bytes: Uint8Array, mimeType: ImageMimeType) => string;
  revokeObjectUrl: (objectUrl: string) => void;
  setStatus: (message: string) => void;
  errorMessage?: (error: unknown) => string;
};

export function createPreviewWorkspaceState(): PreviewWorkspaceState {
  return {
    generation: 0,
    recordsBySessionId: {},
  };
}

export function activePreviewRecord(
  state: PreviewWorkspaceState,
  activeSessionId: FileSessionId,
): PreviewRecord | null {
  return state.recordsBySessionId[activeSessionId] ?? null;
}

export function createPreviewWorkspaceController(
  options: PreviewWorkspaceControllerOptions,
) {
  function getWorkspace() {
    return options.getWorkspace();
  }

  function setWorkspace(workspace: PreviewWorkspaceState) {
    options.setWorkspace(workspace);
  }

  async function openImage(entry: RemoteEntry) {
    const connection = options.getConnection();
    if (!connection.connectionId || connection.busy) {
      options.setStatus(connection.connectionId ? "Busy" : "Not connected");
      return false;
    }

    const opened = options.fileController.openPreviewEntry(entry);
    const existing = getWorkspace().recordsBySessionId[opened.sessionId];
    if (existing?.path === entry.path && existing.phase !== "failed") {
      options.setStatus(existing.phase === "ready"
        ? `Previewing ${entry.name}`
        : `Loading ${entry.name}`);
      return true;
    }

    return loadImage(opened.sessionId, connection.connectionId, entry.path, entry.metadata);
  }

  async function reload(sessionId = options.getActiveSessionId()) {
    const session = options.getSession(sessionId);
    const connection = options.getConnection();
    if (
      !session
      || session.mode !== "preview"
      || !session.path
      || !session.metadata
      || !connection.connectionId
      || connection.busy
    ) {
      if (connection.connectionId && connection.busy) {
        options.setStatus("Busy");
      }
      return false;
    }
    return loadImage(sessionId, connection.connectionId, session.path, session.metadata);
  }

  function renamePath(oldPath: string, newPath: string) {
    const current = getWorkspace();
    let changed = false;
    const recordsBySessionId = Object.fromEntries(
      Object.entries(current.recordsBySessionId).map(([sessionId, record]) => {
        const path = renamedPath(record.path, oldPath, newPath);
        if (path === record.path) {
          return [sessionId, record];
        }
        changed = true;
        return [sessionId, {
          ...record,
          path,
          ...(record.phase === "loading"
            ? { phase: "failed" as const, error: "File was renamed; reload the preview" }
            : {}),
          requestGeneration: current.generation + 1,
        }];
      }),
    );
    if (!changed) {
      return false;
    }
    setWorkspace({
      generation: current.generation + 1,
      recordsBySessionId,
    });
    return true;
  }

  async function loadImage(
    sessionId: FileSessionId,
    connectionId: string,
    path: string,
    initialMetadata: RemoteMetadata,
  ) {
    const generation = getWorkspace().generation + 1;
    replaceRecord(sessionId, {
      kind: "image",
      sessionId,
      path,
      metadata: initialMetadata,
      phase: "loading",
      requestGeneration: generation,
      mimeType: null,
      objectUrl: "",
      error: "",
    }, generation);
    setActiveStatus(sessionId, `Loading ${path}`);

    try {
      const metadata = await options.statPath(connectionId, path);
      if (!isRequestCurrent(sessionId, connectionId, path, generation)) {
        return false;
      }
      if (metadata.size > MAX_IMAGE_PREVIEW_BYTES) {
        throw new Error("Image preview is limited to 64 MiB");
      }
      options.fileController.updateSession(sessionId, (session) =>
        updateFileSessionMetadata(session, metadata));
      updateRecord(sessionId, generation, (record) => ({ ...record, metadata }));

      const bytes = await options.readRemoteSnapshot(connectionId, {
        path: { raw: path },
        expectedSize: metadata.size,
        expectedMtimeMs: metadata.mtimeMs,
        maxBytes: MAX_IMAGE_PREVIEW_BYTES,
      });
      if (!isRequestCurrent(sessionId, connectionId, path, generation)) {
        return false;
      }

      const mimeType = detectImageMimeType(bytes);
      if (!mimeType) {
        throw new Error("The file does not contain a supported PNG, JPEG, GIF, or WebP image");
      }
      const objectUrl = options.createObjectUrl(bytes, mimeType);
      if (!isRequestCurrent(sessionId, connectionId, path, generation)) {
        options.revokeObjectUrl(objectUrl);
        return false;
      }

      updateRecord(sessionId, generation, (record) => ({
        ...record,
        phase: "ready",
        mimeType,
        objectUrl,
      }));
      setActiveStatus(sessionId, `Previewing ${path}`);
      return true;
    } catch (error) {
      if (!isRequestCurrent(sessionId, connectionId, path, generation)) {
        return false;
      }
      const message = (options.errorMessage ?? commandErrorMessage)(error);
      updateRecord(sessionId, generation, (record) => ({
        ...record,
        phase: "failed",
        error: message,
      }));
      setActiveStatus(sessionId, message);
      return false;
    }
  }

  function removeSessions(sessionIds: FileSessionId[]) {
    if (sessionIds.length === 0) {
      return;
    }
    const ids = new Set(sessionIds);
    const current = getWorkspace();
    const recordsBySessionId = { ...current.recordsBySessionId };
    for (const sessionId of ids) {
      revokeRecord(recordsBySessionId[sessionId]);
      delete recordsBySessionId[sessionId];
    }
    setWorkspace({
      generation: current.generation + 1,
      recordsBySessionId,
    });
  }

  function reset() {
    for (const record of Object.values(getWorkspace().recordsBySessionId)) {
      revokeRecord(record);
    }
    setWorkspace({
      generation: getWorkspace().generation + 1,
      recordsBySessionId: {},
    });
  }

  function replaceRecord(
    sessionId: FileSessionId,
    record: PreviewRecord,
    generation: number,
  ) {
    const current = getWorkspace();
    revokeRecord(current.recordsBySessionId[sessionId]);
    setWorkspace({
      generation,
      recordsBySessionId: {
        ...current.recordsBySessionId,
        [sessionId]: record,
      },
    });
  }

  function updateRecord(
    sessionId: FileSessionId,
    generation: number,
    update: (record: PreviewRecord) => PreviewRecord,
  ) {
    const current = getWorkspace();
    const record = current.recordsBySessionId[sessionId];
    if (!record || record.requestGeneration !== generation) {
      return false;
    }
    setWorkspace({
      ...current,
      recordsBySessionId: {
        ...current.recordsBySessionId,
        [sessionId]: update(record),
      },
    });
    return true;
  }

  function isRequestCurrent(
    sessionId: FileSessionId,
    connectionId: string,
    path: string,
    generation: number,
  ) {
    const connection = options.getConnection();
    const session = options.getSession(sessionId);
    const record = getWorkspace().recordsBySessionId[sessionId];
    return connection.connectionId === connectionId
      && session?.mode === "preview"
      && session.path === path
      && record?.requestGeneration === generation;
  }

  function revokeRecord(record: PreviewRecord | undefined) {
    if (record?.objectUrl) {
      options.revokeObjectUrl(record.objectUrl);
    }
  }

  function setActiveStatus(sessionId: FileSessionId, message: string) {
    if (options.getActiveSessionId() === sessionId) {
      options.setStatus(message);
    }
  }

  return {
    openImage,
    reload,
    renamePath,
    removeSessions,
    reset,
  };
}

function renamedPath(path: string, oldPath: string, newPath: string) {
  if (path === oldPath) {
    return newPath;
  }
  const prefix = oldPath === "/" ? "/" : `${oldPath}/`;
  return path.startsWith(prefix) ? `${newPath}${path.slice(oldPath.length)}` : path;
}
