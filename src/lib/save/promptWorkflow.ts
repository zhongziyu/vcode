import type { RemoteEntry, SaveConflictDetails } from "../api/api";
import type { DirtyChoice, LargeFileChoice, SaveConflictChoice } from "../dialogs/types";
import type { FileOpenMode } from "../large-file/largeFileTypes";

export type DirtyPromptState = {
  filePath: string;
  actionLabel: string;
};

export type SaveConflictPromptState = {
  filePath: string;
  details: SaveConflictDetails | null;
};

export type LargeFilePromptState = {
  filePath: string;
  size: number;
};

export type DirtyPromptAnswer =
  | { kind: "cancel" }
  | { kind: "stale"; filePath: string }
  | { kind: "discard"; filePath: string }
  | { kind: "save"; filePath: string };

export type RenameDirtyPromptAnswer =
  | { kind: "cancel" }
  | { kind: "stale"; filePath: string }
  | { kind: "reload"; filePath: string }
  | { kind: "save"; filePath: string };

export type SaveConflictPromptAnswer =
  | { kind: "cancel" }
  | { kind: "stale"; filePath: string }
  | { kind: "reload"; filePath: string }
  | { kind: "overwrite"; filePath: string };

export function createDirtyPrompt(filePath: string, actionLabel: string): DirtyPromptState {
  return { filePath, actionLabel };
}

export function resolveDirtyPromptAnswer(
  activePath: string | null | undefined,
  prompt: DirtyPromptState,
  choice: DirtyChoice,
): DirtyPromptAnswer {
  if (choice === "cancel") {
    return { kind: "cancel" };
  }

  if (activePath !== prompt.filePath) {
    return { kind: "stale", filePath: prompt.filePath };
  }

  if (choice === "discard") {
    return { kind: "discard", filePath: prompt.filePath };
  }

  return { kind: "save", filePath: prompt.filePath };
}

export function resolveRenameDirtyPromptAnswer(
  activePath: string | null | undefined,
  prompt: DirtyPromptState,
  choice: DirtyChoice,
): RenameDirtyPromptAnswer {
  const answer = resolveDirtyPromptAnswer(activePath, prompt, choice);

  if (answer.kind === "discard") {
    return { kind: "reload", filePath: answer.filePath };
  }

  return answer;
}

export function createSaveConflictPrompt(
  filePath: string,
  details: SaveConflictDetails | null,
): SaveConflictPromptState {
  return { filePath, details };
}

export function resolveSaveConflictPromptAnswer(
  activePath: string | null | undefined,
  prompt: SaveConflictPromptState,
  choice: SaveConflictChoice,
): SaveConflictPromptAnswer {
  if (choice === "cancel") {
    return { kind: "cancel" };
  }

  if (activePath !== prompt.filePath) {
    return { kind: "stale", filePath: prompt.filePath };
  }

  if (choice === "reload") {
    return { kind: "reload", filePath: prompt.filePath };
  }

  return { kind: "overwrite", filePath: prompt.filePath };
}

export function createLargeFilePrompt(entry: RemoteEntry): LargeFilePromptState {
  return {
    filePath: entry.path,
    size: entry.metadata.size,
  };
}

export function resolveFileOpenModeFromLargeFileChoice(choice: LargeFileChoice): FileOpenMode {
  switch (choice) {
    case "view":
      return "largeView";
    case "edit":
      return "editor";
    case "cancel":
      return "cancel";
  }
}
