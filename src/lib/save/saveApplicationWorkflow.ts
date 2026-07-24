import type { SaveConflictDetails, SaveResult } from "../api/api";
import type { FileSession, SaveSnapshot } from "../active-file/fileSession";
import {
  createFileSessionFeedback,
  setLastSaveFailure,
  type FileSessionFeedback,
} from "../active-file/fileSessionFeedback";
import { formatBytes } from "../shared/format";
import {
  rememberSaveFailure,
  resolveSaveSuccessWorkflow,
  type SaveFailureWorkflowOutcome,
  type SaveSuccessWorkflowOutcome,
} from "./saveWorkflow";

export type SaveEditorLiveTextEffect =
  | { kind: "unchanged" }
  | { kind: "clear" }
  | { kind: "set"; text: string };

export type SaveSuccessApplicationOutcome =
  | { kind: "tabClosed"; status: string }
  | {
    kind: "applied";
    saveKind: "saved" | "overwritten" | "localEditsRemain" | "staleActiveFile";
    session: FileSession;
    editorLiveTextEffect: SaveEditorLiveTextEffect;
    feedback: FileSessionFeedback;
    status: string;
  };

type AppliedSaveKind = Extract<
  SaveSuccessApplicationOutcome,
  { kind: "applied" }
>["saveKind"];

export type SaveFailureApplicationOutcome =
  | {
    kind: "conflict";
    path: string;
    details: SaveConflictDetails | null;
    feedback: FileSessionFeedback;
    status: string;
  }
  | {
    kind: "failed";
    message: string;
    feedback: FileSessionFeedback;
    status: string;
  };

export function resolveSaveSuccessApplication({
  latestSession,
  snapshot,
  result,
  liveTextBeforeSaveResult,
}: {
  latestSession: FileSession | null;
  snapshot: SaveSnapshot;
  result: SaveResult;
  liveTextBeforeSaveResult: string;
}): SaveSuccessApplicationOutcome {
  if (!latestSession) {
    return {
      kind: "tabClosed",
      status: `Saved ${snapshot.path}; file tab closed`,
    };
  }

  const saveOutcome = resolveSaveSuccessWorkflow(latestSession, snapshot, result);

  return {
    kind: "applied",
    saveKind: saveOutcome.kind,
    session: saveOutcome.session,
    editorLiveTextEffect: editorLiveTextEffectForSaveSuccess(
      saveOutcome.kind,
      liveTextBeforeSaveResult,
      snapshot.text,
    ),
    feedback: createFileSessionFeedback(),
    status: saveSuccessStatus(saveOutcome),
  };
}

export function resolveSaveFailureApplication({
  failure,
  session,
  snapshot,
  feedback,
}: {
  failure: SaveFailureWorkflowOutcome;
  session: FileSession;
  snapshot: SaveSnapshot;
  feedback: FileSessionFeedback;
}): SaveFailureApplicationOutcome {
  if (failure.kind === "conflict") {
    return {
      kind: "conflict",
      path: failure.path,
      details: failure.details,
      feedback: {
        remoteChangeNotice: failure.details
          ? {
            kind: "changed",
            path: failure.path,
            details: failure.details,
          }
          : feedback.remoteChangeNotice,
        lastSaveFailure: null,
      },
      status: "Remote file changed",
    };
  }

  return {
    kind: "failed",
    message: failure.message,
    feedback: setLastSaveFailure(
      feedback,
      rememberSaveFailure(session, snapshot.path, failure.message),
    ),
    status: failure.message,
  };
}

function editorLiveTextEffectForSaveSuccess(
  saveKind: AppliedSaveKind,
  liveTextBeforeSaveResult: string,
  snapshotText: string,
): SaveEditorLiveTextEffect {
  switch (saveKind) {
    case "saved":
    case "overwritten":
      return { kind: "clear" };
    case "localEditsRemain":
      return liveTextBeforeSaveResult !== snapshotText
        ? { kind: "set", text: liveTextBeforeSaveResult }
        : { kind: "unchanged" };
    case "staleActiveFile":
      return { kind: "unchanged" };
  }
}

function saveSuccessStatus(
  saveOutcome: SaveSuccessWorkflowOutcome,
) {
  if (saveOutcome.kind === "staleActiveFile") {
    return `Saved ${saveOutcome.path}; active file changed`;
  }

  const savedStatus = saveOutcome.kind === "overwritten"
    ? `Overwrote remote file (${formatBytes(saveOutcome.metadata.size)})`
    : `Saved ${formatBytes(saveOutcome.metadata.size)}`;

  return saveOutcome.kind === "localEditsRemain"
    ? `${savedStatus}; local edits remain`
    : savedStatus;
}
