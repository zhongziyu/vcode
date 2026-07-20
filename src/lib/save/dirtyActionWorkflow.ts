import type { DirtyChoice } from "../dialogs/types";
import type { SaveActiveFileOptions } from "../active-file/fileSession";
import {
  createDirtyPrompt,
  resolveDirtyPromptAnswer,
  resolveRenameDirtyPromptAnswer,
  type DirtyPromptState,
} from "./promptWorkflow";

export type DirtyActionWorkflowOutcome =
  | { kind: "cancel"; status: string }
  | { kind: "stale"; filePath: string; status: string }
  | { kind: "discard"; filePath: string }
  | { kind: "save"; filePath: string; saveOptions: SaveActiveFileOptions };

export type RenameDirtyActionWorkflowOutcome =
  | { kind: "cancel"; status: string }
  | { kind: "stale"; filePath: string; status: string }
  | { kind: "reload"; filePath: string }
  | { kind: "save"; filePath: string; saveOptions: SaveActiveFileOptions };

export function createDirtyActionPrompt(
  filePath: string,
  actionLabel: string,
): DirtyPromptState {
  return createDirtyPrompt(filePath, actionLabel);
}

export function createRenameDirtyActionPrompt(filePath: string): DirtyPromptState {
  return createDirtyPrompt(filePath, "renaming the file");
}

export function resolveDirtyActionWorkflow({
  activePath,
  prompt,
  choice,
}: {
  activePath: string | null | undefined;
  prompt: DirtyPromptState;
  choice: DirtyChoice;
}): DirtyActionWorkflowOutcome {
  const outcome = resolveDirtyPromptAnswer(activePath, prompt, choice);

  switch (outcome.kind) {
    case "cancel":
      return {
        kind: "cancel",
        status: "Unsaved changes kept",
      };
    case "stale":
      return {
        kind: "stale",
        filePath: outcome.filePath,
        status: `Action canceled; ${outcome.filePath} is no longer active`,
      };
    case "discard":
      return {
        kind: "discard",
        filePath: outcome.filePath,
      };
    case "save":
      return {
        kind: "save",
        filePath: outcome.filePath,
        saveOptions: {
          expectedPath: outcome.filePath,
        },
      };
  }
}

export function resolveRenameDirtyActionWorkflow({
  activePath,
  prompt,
  choice,
}: {
  activePath: string | null | undefined;
  prompt: DirtyPromptState;
  choice: DirtyChoice;
}): RenameDirtyActionWorkflowOutcome {
  const outcome = resolveRenameDirtyPromptAnswer(activePath, prompt, choice);

  switch (outcome.kind) {
    case "cancel":
      return {
        kind: "cancel",
        status: "Unsaved changes kept",
      };
    case "stale":
      return {
        kind: "stale",
        filePath: outcome.filePath,
        status: `Rename canceled; ${outcome.filePath} is no longer active`,
      };
    case "reload":
      return {
        kind: "reload",
        filePath: outcome.filePath,
      };
    case "save":
      return {
        kind: "save",
        filePath: outcome.filePath,
        saveOptions: {
          expectedPath: outcome.filePath,
        },
      };
  }
}
