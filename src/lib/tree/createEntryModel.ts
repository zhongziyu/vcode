import type { RemoteEntry, RemoteFileKind } from "../api/api";

export type ValidateCreateEntryNameOptions = {
  name: string;
  existingEntries?: RemoteEntry[];
};

export function validateEntryNameSyntax(name: string) {
  if (!name) {
    return "Name is required";
  }

  if (name.trim() !== name) {
    return "Name cannot start or end with whitespace";
  }

  if (name === "." || name === "..") {
    return `${name} is not a valid name`;
  }

  if (name.includes("/") || name.includes("\0")) {
    return "Name cannot contain / or NUL characters";
  }

  return "";
}

export function validateCreateEntryName({
  name,
  existingEntries = [],
}: ValidateCreateEntryNameOptions) {
  const syntaxError = validateEntryNameSyntax(name);
  if (syntaxError) {
    return syntaxError;
  }

  const conflict = findCreateEntryNameConflict(name, existingEntries);
  if (!conflict) {
    return "";
  }

  return `${name} already exists as a ${entryKindLabel(conflict.metadata.kind)}`;
}

export function findCreateEntryNameConflict(name: string, existingEntries: RemoteEntry[]) {
  return existingEntries.find((entry) => entry.name === name) ?? null;
}

export function entryKindLabel(kind: RemoteFileKind) {
  switch (kind) {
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
