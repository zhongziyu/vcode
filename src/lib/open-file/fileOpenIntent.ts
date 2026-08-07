import {
  LARGE_FILE_WARN_BYTES,
  type RemoteEntry,
} from "../api/api";
import type { LargeFileChoice } from "../dialogs/types";
import { previewKindForEntry } from "../documents/documentRouter";
import type { ActiveMode, FileOpenMode } from "../large-file/largeFileTypes";
import type { PreviewKind } from "../preview/previewTypes";
import {
  createLargeFilePrompt,
  resolveFileOpenModeFromLargeFileChoice,
  type LargeFilePromptState,
} from "../save/promptWorkflow";

export type FileOpenIntentState = {
  activePath: string;
  activeMode: ActiveMode;
  dirty: boolean;
};

export type FileOpenIntentAction =
  | { kind: "openEditor"; path: string }
  | { kind: "openViewer"; entry: RemoteEntry }
  | { kind: "openPreview"; entry: RemoteEntry; previewKind: PreviewKind }
  | { kind: "promptLargeFile"; entry: RemoteEntry; prompt: LargeFilePromptState }
  | { kind: "cancel"; status?: string };

export function resolveFileSelectionIntent({
  entry,
  state,
  warnBytes = LARGE_FILE_WARN_BYTES,
}: {
  entry: RemoteEntry;
  state: FileOpenIntentState;
  warnBytes?: number;
}): FileOpenIntentAction {
  if (state.activePath === entry.path) {
    return {
      kind: "cancel",
      status: state.dirty
        ? "File has unsaved changes"
        : state.activeMode === "largeView"
          ? "File view already open"
          : state.activeMode === "preview"
            ? "File preview already open"
            : "File already open",
    };
  }

  const regularFile = requireRegularFile(entry);
  if (regularFile) {
    return regularFile;
  }

  const previewKind = previewKindForEntry(entry);
  if (previewKind) {
    return { kind: "openPreview", entry, previewKind };
  }

  if (entry.metadata.size <= warnBytes) {
    return { kind: "openEditor", path: entry.path };
  }

  return {
    kind: "promptLargeFile",
    entry,
    prompt: createLargeFilePrompt(entry),
  };
}

export function resolveOpenWithViewerIntent({
  entry,
  state,
}: {
  entry: RemoteEntry;
  state: FileOpenIntentState;
}): FileOpenIntentAction {
  const regularFile = requireRegularFile(entry);
  if (regularFile) {
    return regularFile;
  }

  const previewKind = previewKindForEntry(entry);
  if (previewKind) {
    if (state.activePath === entry.path && state.activeMode === "preview") {
      return { kind: "cancel", status: "File preview already open" };
    }
    return { kind: "openPreview", entry, previewKind };
  }

  if (state.activePath === entry.path && state.activeMode === "largeView") {
    return { kind: "cancel", status: "File view already open" };
  }

  return { kind: "openViewer", entry };
}

export function resolveLargeFilePromptIntent(
  entry: RemoteEntry,
  choice: LargeFileChoice,
): FileOpenIntentAction {
  return actionFromOpenMode(entry, resolveFileOpenModeFromLargeFileChoice(choice));
}

export function actionFromOpenMode(
  entry: RemoteEntry,
  openMode: FileOpenMode,
): FileOpenIntentAction {
  switch (openMode) {
    case "editor":
      return { kind: "openEditor", path: entry.path };
    case "largeView":
      return { kind: "openViewer", entry };
    case "cancel":
      return { kind: "cancel", status: "Open canceled" };
  }
}

function requireRegularFile(entry: RemoteEntry): FileOpenIntentAction | null {
  return entry.metadata.kind === "file"
    ? null
    : { kind: "cancel", status: `${entry.path} is not a regular file` };
}
