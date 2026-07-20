import type { RemoteMetadata, SaveConflictDetails } from "../api/api";
import type { FileSession, SaveActiveFileOptions } from "../active-file/fileSession";

export type RemoteChangeCheckResult =
  | { kind: "unchanged"; path: string; metadata: RemoteMetadata }
  | { kind: "changed"; path: string; details: SaveConflictDetails }
  | { kind: "notEditor" }
  | { kind: "missingActiveFile" }
  | { kind: "staleActiveFile"; expectedPath: string };

export type RemoteChangeNotice =
  | { kind: "unknown" }
  | { kind: "unchanged"; path: string; metadata: RemoteMetadata }
  | { kind: "changed"; path: string; details: SaveConflictDetails }
  | { kind: "unavailable"; path: string; message: string };

export function checkRemoteMetadataChange(
  session: FileSession,
  currentMetadata: RemoteMetadata,
  expectedPath = session.path,
): RemoteChangeCheckResult {
  if (session.mode !== "editor") {
    return { kind: "notEditor" };
  }

  if (!session.path || !session.metadata) {
    return { kind: "missingActiveFile" };
  }

  if (expectedPath && session.path !== expectedPath) {
    return { kind: "staleActiveFile", expectedPath };
  }

  if (metadataChangedForSave(currentMetadata, session.metadata)) {
    return {
      kind: "changed",
      path: session.path,
      details: {
        expectedMetadata: session.metadata,
        currentMetadata,
      },
    };
  }

  return {
    kind: "unchanged",
    path: session.path,
    metadata: currentMetadata,
  };
}

export function noticeMatchesSession(session: FileSession, notice: RemoteChangeNotice) {
  return (
    notice.kind !== "unknown" &&
    session.mode === "editor" &&
    Boolean(session.path) &&
    notice.path === session.path
  );
}

export function knownRemoteChangeConflict(
  session: FileSession,
  notice: RemoteChangeNotice,
  options: SaveActiveFileOptions = {},
): { kind: "conflict"; path: string; details: SaveConflictDetails } | { kind: "none" } {
  if (options.conflictPolicy === "overwrite" || options.expectedPath) {
    return { kind: "none" };
  }

  if (notice.kind !== "changed" || !noticeMatchesSession(session, notice)) {
    return { kind: "none" };
  }

  return {
    kind: "conflict",
    path: notice.path,
    details: notice.details,
  };
}

export function metadataChangedForSave(
  current: RemoteMetadata,
  expected: RemoteMetadata,
) {
  return current.size !== expected.size
    || (
      expected.mtimeMs !== null
      && current.mtimeMs !== expected.mtimeMs
    );
}
