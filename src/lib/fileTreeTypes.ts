import type { RemoteEntry } from "./api";

export type CreateEntryKind = "file" | "directory";

export type TreeRow = {
  entry: RemoteEntry;
  depth: number;
};

export type ContextMenuItem = {
  id: string;
  label: string;
  separatorBefore?: boolean;
  disabled?: boolean;
  danger?: boolean;
};
