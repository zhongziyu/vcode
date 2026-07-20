import type { RemoteChangeNotice } from "../save/remoteChange";
import type { SaveRetryState } from "../save/saveWorkflow";
import type { FileSessionId } from "./fileSessionRegistry";

export type FileSessionFeedback = {
  remoteChangeNotice: RemoteChangeNotice;
  lastSaveFailure: SaveRetryState | null;
};

export type FileSessionFeedbackState = {
  feedbackBySessionId: Record<FileSessionId, FileSessionFeedback>;
};

export type UpdateFileSessionFeedbackResult = {
  state: FileSessionFeedbackState;
  feedback: FileSessionFeedback;
};

export function createFileSessionFeedback(): FileSessionFeedback {
  return {
    remoteChangeNotice: { kind: "unknown" },
    lastSaveFailure: null,
  };
}

export function createFileSessionFeedbackState(): FileSessionFeedbackState {
  return {
    feedbackBySessionId: {},
  };
}

export function getFileSessionFeedback(
  state: FileSessionFeedbackState,
  sessionId: FileSessionId,
): FileSessionFeedback {
  if (!sessionId) {
    return createFileSessionFeedback();
  }

  return state.feedbackBySessionId[sessionId] ?? createFileSessionFeedback();
}

export function setFileSessionFeedback(
  state: FileSessionFeedbackState,
  sessionId: FileSessionId,
  feedback: FileSessionFeedback,
): FileSessionFeedbackState {
  if (!sessionId) {
    return state;
  }

  if (state.feedbackBySessionId[sessionId] === feedback) {
    return state;
  }

  return {
    ...state,
    feedbackBySessionId: {
      ...state.feedbackBySessionId,
      [sessionId]: feedback,
    },
  };
}

export function updateFileSessionFeedback(
  state: FileSessionFeedbackState,
  sessionId: FileSessionId,
  update: (feedback: FileSessionFeedback) => FileSessionFeedback,
): UpdateFileSessionFeedbackResult {
  const current = getFileSessionFeedback(state, sessionId);
  const feedback = update(current);

  if (!sessionId || feedback === current) {
    return { state, feedback };
  }

  return {
    state: setFileSessionFeedback(state, sessionId, feedback),
    feedback,
  };
}

export function clearFileSessionFeedback(
  state: FileSessionFeedbackState,
  sessionId: FileSessionId,
): FileSessionFeedbackState {
  if (!sessionId || !(sessionId in state.feedbackBySessionId)) {
    return state;
  }

  const feedbackBySessionId = { ...state.feedbackBySessionId };
  delete feedbackBySessionId[sessionId];

  return {
    ...state,
    feedbackBySessionId,
  };
}

export function retainFileSessionFeedback(
  state: FileSessionFeedbackState,
  sessionIds: FileSessionId[],
): FileSessionFeedbackState {
  const retainedIds = new Set(sessionIds);
  const nextFeedbackBySessionId: Record<FileSessionId, FileSessionFeedback> = {};
  let changed = false;

  for (const [sessionId, feedback] of Object.entries(state.feedbackBySessionId)) {
    if (retainedIds.has(sessionId)) {
      nextFeedbackBySessionId[sessionId] = feedback;
    } else {
      changed = true;
    }
  }

  if (!changed) {
    return state;
  }

  return {
    ...state,
    feedbackBySessionId: nextFeedbackBySessionId,
  };
}

export function setRemoteChangeNotice(
  feedback: FileSessionFeedback,
  remoteChangeNotice: RemoteChangeNotice,
): FileSessionFeedback {
  if (feedback.remoteChangeNotice === remoteChangeNotice) {
    return feedback;
  }

  return {
    ...feedback,
    remoteChangeNotice,
  };
}

export function setLastSaveFailure(
  feedback: FileSessionFeedback,
  lastSaveFailure: SaveRetryState | null,
): FileSessionFeedback {
  if (feedback.lastSaveFailure === lastSaveFailure) {
    return feedback;
  }

  return {
    ...feedback,
    lastSaveFailure,
  };
}

export function clearLastSaveFailure(feedback: FileSessionFeedback): FileSessionFeedback {
  return setLastSaveFailure(feedback, null);
}

export function clearUnchangedRemoteChangeNotice(
  feedback: FileSessionFeedback,
): FileSessionFeedback {
  if (feedback.remoteChangeNotice.kind !== "unchanged") {
    return feedback;
  }

  return setRemoteChangeNotice(feedback, { kind: "unknown" });
}
