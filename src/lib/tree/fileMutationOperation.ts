export type FileMutationKind =
  | "creatingEntry"
  | "renamingEntry"
  | "deletingEntry";

export type FileMutationOperation = {
  kind: FileMutationKind;
  generation: number;
  label: string;
};

export type FileMutationOperationToken = Pick<
  FileMutationOperation,
  "kind" | "generation"
>;

export type FileMutationOperationState = {
  generation: number;
  current: FileMutationOperation | null;
};

export function createFileMutationOperationState(): FileMutationOperationState {
  return {
    generation: 0,
    current: null,
  };
}

export function beginFileMutationOperation(
  state: FileMutationOperationState,
  kind: FileMutationKind,
  label: string,
) {
  if (state.current) {
    return {
      kind: "busy" as const,
      state,
      active: state.current,
    };
  }

  const generation = state.generation + 1;
  const operation = { kind, generation, label };
  return {
    kind: "started" as const,
    state: { generation, current: operation },
    token: { kind, generation } satisfies FileMutationOperationToken,
  };
}

export function finishFileMutationOperation(
  state: FileMutationOperationState,
  token: FileMutationOperationToken,
) {
  if (
    state.current?.kind !== token.kind
    || state.generation !== token.generation
  ) {
    return { kind: "stale" as const, state };
  }

  return {
    kind: "finished" as const,
    state: { ...state, current: null },
  };
}

export function resetFileMutationOperation(
  state: FileMutationOperationState,
): FileMutationOperationState {
  return {
    generation: state.generation + 1,
    current: null,
  };
}

export function fileMutationOperationBusy(state: FileMutationOperationState) {
  return state.current !== null;
}
