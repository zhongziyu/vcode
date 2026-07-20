import type { FileSessionId } from "../active-file/fileSessionRegistry";

export type EditorLiveTextState = {
  textBySessionId: Record<FileSessionId, string>;
};

export function createEditorLiveTextState(): EditorLiveTextState {
  return {
    textBySessionId: {},
  };
}

export function getEditorLiveText(
  state: EditorLiveTextState,
  sessionId: FileSessionId,
  fallbackText = "",
) {
  if (!sessionId) {
    return fallbackText;
  }

  return state.textBySessionId[sessionId] ?? fallbackText;
}

export function setEditorLiveText(
  state: EditorLiveTextState,
  sessionId: FileSessionId,
  text: string,
): EditorLiveTextState {
  if (!sessionId || state.textBySessionId[sessionId] === text) {
    return state;
  }

  return {
    ...state,
    textBySessionId: {
      ...state.textBySessionId,
      [sessionId]: text,
    },
  };
}

export function clearEditorLiveText(
  state: EditorLiveTextState,
  sessionId: FileSessionId,
): EditorLiveTextState {
  if (!sessionId || !(sessionId in state.textBySessionId)) {
    return state;
  }

  const textBySessionId = { ...state.textBySessionId };
  delete textBySessionId[sessionId];

  return {
    ...state,
    textBySessionId,
  };
}

export function retainEditorLiveText(
  state: EditorLiveTextState,
  sessionIds: FileSessionId[],
): EditorLiveTextState {
  const retainedIds = new Set(sessionIds);
  const textBySessionId: Record<FileSessionId, string> = {};
  let changed = false;

  for (const [sessionId, text] of Object.entries(state.textBySessionId)) {
    if (retainedIds.has(sessionId)) {
      textBySessionId[sessionId] = text;
    } else {
      changed = true;
    }
  }

  if (!changed) {
    return state;
  }

  return {
    ...state,
    textBySessionId,
  };
}
