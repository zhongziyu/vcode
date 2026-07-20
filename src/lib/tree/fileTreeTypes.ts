import type { RemoteEntry } from "../api/api";

export type CreateEntryKind = "file" | "directory";

export type DirectoryChange = {
  path: string;
  version: number;
};

export type TreeRow =
  | {
      kind: "parent";
      depth: number;
    }
  | {
      kind: "entry";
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
