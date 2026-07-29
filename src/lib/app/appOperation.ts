export type AppOperationKind =
  | "connecting"
  | "stoppingConnection"
  | "finishingConnection"
  | "disconnecting"
  | "loadingDirectory"
  | "creatingEntry"
  | "renamingEntry"
  | "deletingEntry"
  | "downloadingEntry"
  | "openingFile"
  | "savingFile"
  | "reloadingFile"
  | "loadingLargeFile"
  | "startingLargeFileStream";

export type AppOperationDetails = {
  kind: AppOperationKind;
  label: string;
};

export type AppOperationState = {
  generation: number;
  current: AppOperationDetails | null;
};

export type AppOperationToken = {
  kind: AppOperationKind;
  generation: number;
};

export type BeginAppOperationResult =
  | { kind: "started"; state: AppOperationState; token: AppOperationToken }
  | { kind: "busy"; state: AppOperationState; active: AppOperationDetails };

export type ReplaceAppOperationResult =
  | { kind: "replaced"; state: AppOperationState; token: AppOperationToken }
  | { kind: "stale"; state: AppOperationState };

export type FinishAppOperationResult =
  | { kind: "finished"; state: AppOperationState }
  | { kind: "stale"; state: AppOperationState };

export function createAppOperationState(): AppOperationState {
  return {
    generation: 0,
    current: null,
  };
}

export function beginAppOperation(
  state: AppOperationState,
  kind: AppOperationKind,
  label = "",
): BeginAppOperationResult {
  if (state.current) {
    return {
      kind: "busy",
      state,
      active: state.current,
    };
  }

  const generation = state.generation + 1;
  const nextState = {
    generation,
    current: {
      kind,
      label,
    },
  };

  return {
    kind: "started",
    state: nextState,
    token: {
      kind,
      generation,
    },
  };
}

export function replaceAppOperation(
  state: AppOperationState,
  token: AppOperationToken,
  kind: AppOperationKind,
  label = "",
): ReplaceAppOperationResult {
  if (!isAppOperationCurrent(state, token)) {
    return { kind: "stale", state };
  }

  const generation = state.generation + 1;
  const nextState = {
    generation,
    current: {
      kind,
      label,
    },
  };

  return {
    kind: "replaced",
    state: nextState,
    token: {
      kind,
      generation,
    },
  };
}

export function finishAppOperation(
  state: AppOperationState,
  token: AppOperationToken,
): FinishAppOperationResult {
  if (!isAppOperationCurrent(state, token)) {
    return { kind: "stale", state };
  }

  return {
    kind: "finished",
    state: {
      ...state,
      current: null,
    },
  };
}

export function isAppOperationBusy(state: AppOperationState) {
  return Boolean(state.current);
}

export function isAppOperationCurrent(
  state: AppOperationState,
  token: AppOperationToken,
) {
  return (
    state.current?.kind === token.kind
    && state.generation === token.generation
  );
}

export function appOperationBusyMessage(state: AppOperationState) {
  if (!state.current) {
    return "";
  }

  return state.current.label
    ? `Wait for ${state.current.label}`
    : "Wait for the current operation";
}
