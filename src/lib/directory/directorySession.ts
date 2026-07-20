import type { RemoteEntry } from "../api/api";
import type { DirectoryChange } from "../tree/fileTreeTypes";

export type DirectorySession = {
  connectionId: string;
  currentPath: string;
  entries: RemoteEntry[];
  loadGeneration: number;
  directoryChange: DirectoryChange | null;
  directoryChangeVersion: number;
};

export type DirectoryLoadRequest = {
  connectionId: string;
  path: string;
  generation: number;
};

export type BeginDirectoryLoadResult =
  | { kind: "notConnected"; session: DirectorySession }
  | { kind: "ready"; session: DirectorySession; request: DirectoryLoadRequest };

export type ApplyDirectoryLoadResult =
  | { kind: "loaded"; session: DirectorySession }
  | { kind: "stale"; session: DirectorySession };

export type DirectoryLoadFailureResult =
  | { kind: "failed"; session: DirectorySession }
  | { kind: "stale"; session: DirectorySession };

export type DirectoryChangeRefreshPlan =
  | { kind: "notConnected"; session: DirectorySession }
  | { kind: "refreshCurrent"; session: DirectorySession; request: DirectoryLoadRequest }
  | { kind: "markChanged"; session: DirectorySession };

export function createDirectorySession(): DirectorySession {
  return {
    connectionId: "",
    currentPath: ".",
    entries: [],
    loadGeneration: 0,
    directoryChange: null,
    directoryChangeVersion: 0,
  };
}

export function connectDirectorySession(
  session: DirectorySession,
  connectionId: string,
  rootPath: string,
): DirectorySession {
  return {
    ...session,
    connectionId,
    currentPath: rootPath,
    entries: [],
    loadGeneration: session.loadGeneration + 1,
    directoryChange: null,
  };
}

export function resetDirectorySession(session: DirectorySession): DirectorySession {
  return {
    ...createDirectorySession(),
    loadGeneration: session.loadGeneration + 1,
  };
}

export function beginDirectoryLoad(
  session: DirectorySession,
  path: string,
): BeginDirectoryLoadResult {
  if (!session.connectionId) {
    return { kind: "notConnected", session };
  }

  const nextSession = {
    ...session,
    loadGeneration: session.loadGeneration + 1,
  };

  return {
    kind: "ready",
    session: nextSession,
    request: {
      connectionId: session.connectionId,
      path,
      generation: nextSession.loadGeneration,
    },
  };
}

export function applyDirectoryLoadSuccess(
  session: DirectorySession,
  request: DirectoryLoadRequest,
  entries: RemoteEntry[],
): ApplyDirectoryLoadResult {
  if (!isCurrentDirectoryLoadRequest(session, request)) {
    return { kind: "stale", session };
  }

  return {
    kind: "loaded",
    session: {
      ...session,
      currentPath: request.path,
      entries,
    },
  };
}

export function resolveDirectoryLoadFailure(
  session: DirectorySession,
  request: DirectoryLoadRequest,
): DirectoryLoadFailureResult {
  return isCurrentDirectoryLoadRequest(session, request)
    ? { kind: "failed", session }
    : { kind: "stale", session };
}

export function beginDirectoryRefreshAfterChange(
  session: DirectorySession,
  path: string,
): DirectoryChangeRefreshPlan {
  if (!session.connectionId) {
    return { kind: "notConnected", session };
  }

  if (path === session.currentPath) {
    const load = beginDirectoryLoad(session, path);
    return load.kind === "ready"
      ? { kind: "refreshCurrent", session: load.session, request: load.request }
      : { kind: "notConnected", session: load.session };
  }

  return {
    kind: "markChanged",
    session: markDirectoryChanged(session, path),
  };
}

export function markDirectoryChanged(
  session: DirectorySession,
  path: string,
): DirectorySession {
  const nextVersion = session.directoryChangeVersion + 1;

  return {
    ...session,
    directoryChangeVersion: nextVersion,
    directoryChange: {
      path,
      version: nextVersion,
    },
  };
}

export function isCurrentDirectoryLoadRequest(
  session: DirectorySession,
  request: DirectoryLoadRequest,
) {
  return (
    session.connectionId === request.connectionId
    && session.loadGeneration === request.generation
  );
}
