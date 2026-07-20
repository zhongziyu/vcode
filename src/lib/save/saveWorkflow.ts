import type {
  RemoteMetadata,
  SaveConflictDetails,
  SaveRequest,
  SaveResult,
} from "../api/api";
import {
  applySaveSuccess,
  createSaveSnapshot,
  type FileSession,
  type SaveActiveFileOptions,
  type SaveSnapshot,
} from "../active-file/fileSession";
import {
  knownRemoteChangeConflict,
  type RemoteChangeNotice,
} from "./remoteChange";

export type SavePrepareOutcome =
  | { kind: "ready"; snapshot: SaveSnapshot; request: SaveRequest }
  | { kind: "notEditor" }
  | { kind: "missingActiveFile" }
  | { kind: "pathMismatch"; expectedPath: string };

export type BeginSaveWorkflowOutcome =
  | SavePrepareOutcome
  | { kind: "knownConflict"; path: string; details: SaveConflictDetails };

export type SaveSuccessWorkflowOutcome =
  | { kind: "saved"; session: FileSession; metadata: RemoteMetadata }
  | { kind: "overwritten"; session: FileSession; metadata: RemoteMetadata }
  | { kind: "localEditsRemain"; session: FileSession; metadata: RemoteMetadata }
  | { kind: "staleActiveFile"; session: FileSession; path: string };

export type SaveFailureWorkflowOutcome =
  | { kind: "conflict"; path: string; details: SaveConflictDetails | null }
  | { kind: "failed"; message: string };

export type SaveRetryState = {
  path: string;
  editorDocumentVersion: number;
  message: string;
};

export function beginSaveWorkflow({
  session,
  text,
  options = {},
  remoteChangeNotice,
}: {
  session: FileSession;
  text: string;
  options?: SaveActiveFileOptions;
  remoteChangeNotice: RemoteChangeNotice;
}): BeginSaveWorkflowOutcome {
  const prepared = prepareSaveWorkflow(session, text, options);

  if (prepared.kind !== "ready") {
    return prepared;
  }

  const knownConflict = knownRemoteChangeConflict(session, remoteChangeNotice, options);
  if (knownConflict.kind === "conflict") {
    return {
      kind: "knownConflict",
      path: knownConflict.path,
      details: knownConflict.details,
    };
  }

  return prepared;
}

export function prepareSaveWorkflow(
  session: FileSession,
  text: string,
  options: SaveActiveFileOptions = {},
): SavePrepareOutcome {
  const snapshotResult = createSaveSnapshot(session, text, options);

  if (!snapshotResult.ok) {
    if (snapshotResult.reason === "pathMismatch") {
      return {
        kind: "pathMismatch",
        expectedPath: snapshotResult.expectedPath ?? options.expectedPath ?? "",
      };
    }

    return { kind: snapshotResult.reason };
  }

  const { snapshot } = snapshotResult;
  return {
    kind: "ready",
    snapshot,
    request: saveRequestFromSnapshot(snapshot),
  };
}

export function saveRequestFromSnapshot(snapshot: SaveSnapshot): SaveRequest {
  return {
    path: { raw: snapshot.path },
    text: snapshot.text,
    expectedMetadata: snapshot.expectedMetadata,
    encoding: snapshot.encoding,
    lineEnding: snapshot.lineEnding,
    conflictPolicy: snapshot.conflictPolicy,
  };
}

export function resolveSaveSuccessWorkflow(
  session: FileSession,
  snapshot: SaveSnapshot,
  result: SaveResult,
): SaveSuccessWorkflowOutcome {
  const saveOutcome = applySaveSuccess(session, snapshot, result.metadata);

  if (saveOutcome.kind === "staleActiveFile") {
    return {
      kind: "staleActiveFile",
      session: saveOutcome.session,
      path: snapshot.path,
    };
  }

  if (saveOutcome.kind === "localEditsRemain") {
    return {
      kind: "localEditsRemain",
      session: saveOutcome.session,
      metadata: result.metadata,
    };
  }

  return {
    kind: snapshot.conflictPolicy === "overwrite" ? "overwritten" : "saved",
    session: saveOutcome.session,
    metadata: result.metadata,
  };
}

export function resolveSaveFailureWorkflow({
  snapshot,
  isConflict,
  details,
  message,
}: {
  snapshot: SaveSnapshot;
  isConflict: boolean;
  details: SaveConflictDetails | null;
  message: string;
}): SaveFailureWorkflowOutcome {
  if (snapshot.conflictPolicy === "stop" && isConflict) {
    return {
      kind: "conflict",
      path: snapshot.path,
      details,
    };
  }

  return {
    kind: "failed",
    message,
  };
}

export function rememberSaveFailure(
  session: FileSession,
  path: string,
  message: string,
): SaveRetryState | null {
  if (session.mode !== "editor" || session.path !== path) {
    return null;
  }

  return {
    path,
    editorDocumentVersion: session.editorDocumentVersion,
    message,
  };
}

export function canRetrySaveFailure(
  session: FileSession,
  failure: SaveRetryState | null,
) {
  return Boolean(
    failure &&
      session.mode === "editor" &&
      session.path === failure.path &&
      session.editorDocumentVersion === failure.editorDocumentVersion,
  );
}
