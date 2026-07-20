import type { SaveConflictDetails } from "../api/api";
import type { SaveConflictChoice } from "../dialogs/types";
import type { SaveActiveFileOptions } from "../active-file/fileSession";
import {
  createSaveConflictPrompt,
  resolveSaveConflictPromptAnswer,
  type SaveConflictPromptState,
} from "./promptWorkflow";

export type SaveConflictWorkflowOutcome =
  | { kind: "cancel"; status: string }
  | { kind: "stale"; filePath: string; status: string }
  | { kind: "reload"; filePath: string }
  | { kind: "overwrite"; filePath: string; saveOptions: SaveActiveFileOptions };

export function createSaveConflictWorkflowPrompt(
  filePath: string,
  details: SaveConflictDetails | null,
): SaveConflictPromptState {
  return createSaveConflictPrompt(filePath, details);
}

export function resolveSaveConflictWorkflow({
  activePath,
  prompt,
  choice,
}: {
  activePath: string | null | undefined;
  prompt: SaveConflictPromptState;
  choice: SaveConflictChoice;
}): SaveConflictWorkflowOutcome {
  const outcome = resolveSaveConflictPromptAnswer(activePath, prompt, choice);

  switch (outcome.kind) {
    case "cancel":
      return {
        kind: "cancel",
        status: "Local changes kept",
      };
    case "stale":
      return {
        kind: "stale",
        filePath: outcome.filePath,
        status: `Save conflict canceled; ${outcome.filePath} is no longer active`,
      };
    case "reload":
      return {
        kind: "reload",
        filePath: outcome.filePath,
      };
    case "overwrite":
      return {
        kind: "overwrite",
        filePath: outcome.filePath,
        saveOptions: {
          conflictPolicy: "overwrite",
          expectedPath: outcome.filePath,
        },
      };
  }
}
