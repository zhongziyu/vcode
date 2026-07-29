import type { RemoteEntry } from "../api/api";
import { canDeleteEntry } from "./deleteEntryModel";
import type { ContextMenuItem } from "./fileTreeTypes";

export type EntryTreeContextMenuOptions = {
  entry: RemoteEntry;
  expanded: boolean;
  loaded: boolean;
  loading: boolean;
};

export function createBlankTreeContextMenuItems(): ContextMenuItem[] {
  return [
    { id: "newFile", label: "New File" },
    { id: "newDirectory", label: "New Folder" },
    { id: "openCodex", label: "Open Codex Here", separatorBefore: true },
    { id: "refresh", label: "Refresh", separatorBefore: true },
  ];
}

export function createEntryTreeContextMenuItems({
  entry,
  expanded,
  loaded,
  loading,
}: EntryTreeContextMenuOptions): ContextMenuItem[] {
  const isDirectory = entry.metadata.kind === "directory";
  const isFile = entry.metadata.kind === "file";
  const items: ContextMenuItem[] = [
    {
      id: "open",
      label: isDirectory ? (expanded ? "Collapse" : "Expand") : "Open",
    },
  ];

  if (isDirectory) {
    items.push(
      { id: "openTerminal", label: "Open in Integrated Terminal" },
      { id: "openCodex", label: "Open Codex Here" },
      { id: "download", label: "Download" },
      { id: "newFile", label: "New File", separatorBefore: true },
      { id: "newDirectory", label: "New Folder" },
    );
  } else if (isFile) {
    items.push(
      { id: "openViewer", label: "Open with Viewer" },
      { id: "download", label: "Download" },
    );
  }

  items.push(
    { id: "rename", label: "Rename", separatorBefore: !isDirectory },
    {
      id: "delete",
      label: "Delete",
      danger: true,
      disabled: !canDeleteEntry(entry),
    },
    { id: "copyPath", label: "Copy Path" },
    {
      id: "refresh",
      label: "Refresh",
      separatorBefore: true,
      disabled: isDirectory && (!loaded || loading),
    },
  );

  return items;
}
