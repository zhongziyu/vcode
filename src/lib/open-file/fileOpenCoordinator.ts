import type { RemoteEntry } from "../api/api";
import type { LargeFilePromptState } from "../save/promptWorkflow";
import type { FileOpenIntentAction } from "./fileOpenIntent";

export type FileOpenExecutionState = {
  dirty: boolean;
  preserveDirtyTabs?: boolean;
};

export type FileOpenCommand =
  | { kind: "cancel"; status?: string }
  | {
    kind: "promptLargeFile";
    entry: RemoteEntry;
    prompt: LargeFilePromptState;
    dirtyReason: string;
  }
  | { kind: "confirmDirty"; action: FileOpenExecutableAction; reason: string }
  | FileOpenExecutableAction;

export type FileOpenExecutableAction =
  | { kind: "openEditor"; path: string }
  | { kind: "openViewer"; entry: RemoteEntry }
  | Extract<FileOpenIntentAction, { kind: "openPreview" }>;

export function createFileOpenCommand({
  action,
  state,
  dirtyReason,
}: {
  action: FileOpenIntentAction;
  state: FileOpenExecutionState;
  dirtyReason: string;
}): FileOpenCommand {
  switch (action.kind) {
    case "cancel":
      return action;
    case "promptLargeFile":
      return { ...action, dirtyReason };
    case "openEditor":
    case "openViewer":
    case "openPreview":
      return state.dirty && !state.preserveDirtyTabs
        ? { kind: "confirmDirty", action, reason: dirtyReason }
        : action;
  }
}

export function resumeFileOpenAfterDirtyChoice({
  action,
  confirmed,
}: {
  action: FileOpenExecutableAction;
  confirmed: boolean;
}): FileOpenCommand {
  return confirmed ? action : { kind: "cancel" };
}
