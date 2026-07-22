import type { RemoteEntry } from "../api/api";

export type DeleteEntryPromptState = {
  entry: RemoteEntry;
  title: string;
  question: string;
  detail: string;
  actionLabel: string;
  confirmLabel: string;
};

export type DeleteEntryIntent =
  | { kind: "allowed"; prompt: DeleteEntryPromptState }
  | { kind: "blocked"; reason: string };

export function createDeleteEntryIntent(entry: RemoteEntry): DeleteEntryIntent {
  if (!canDeleteEntryPath(entry.path)) {
    return { kind: "blocked", reason: "Cannot delete this path" };
  }

  if (entry.metadata.kind === "other") {
    return { kind: "blocked", reason: "Cannot delete unsupported entry type" };
  }

  const entryLabel = deleteEntryLabel(entry);

  return {
    kind: "allowed",
    prompt: {
      entry,
      title: `Delete ${entryLabel}`,
      question: `Delete ${entryLabel} ${entry.name}?`,
      detail: entry.path,
      actionLabel: `deleting ${entryLabel}`,
      confirmLabel: "Delete",
    },
  };
}

export function canDeleteEntry(entry: RemoteEntry) {
  return createDeleteEntryIntent(entry).kind === "allowed";
}

function canDeleteEntryPath(path: string) {
  const normalized = path.trim().replace(/\/+$/, "");
  return Boolean(normalized && normalized !== "." && normalized !== "/");
}

function deleteEntryLabel(entry: RemoteEntry) {
  switch (entry.metadata.kind) {
    case "directory":
      return "folder";
    case "file":
      return "file";
    case "symlink":
      return "symlink";
    case "other":
      return "entry";
  }
}
