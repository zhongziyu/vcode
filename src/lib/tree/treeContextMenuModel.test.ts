import { describe, expect, it } from "vitest";
import type { RemoteEntry, RemoteFileKind, RemoteMetadata } from "../api/api";
import {
  createBlankTreeContextMenuItems,
  createEntryTreeContextMenuItems,
} from "./treeContextMenuModel";

function metadata(kind: RemoteFileKind): RemoteMetadata {
  return {
    kind,
    size: 0,
    mtimeMs: null,
    permissions: null,
    uid: null,
    gid: null,
  };
}

function entry(path: string, kind: RemoteFileKind): RemoteEntry {
  return {
    path,
    name: path.split("/").pop() || path,
    metadata: metadata(kind),
  };
}

function itemIds(items: Array<{ id: string }>) {
  return items.map((item) => item.id);
}

describe("treeContextMenuModel", () => {
  it("creates blank-area menu items for creating entries and refreshing", () => {
    expect(createBlankTreeContextMenuItems()).toEqual([
      { id: "newFile", label: "New File" },
      { id: "newDirectory", label: "New Folder" },
      { id: "openCodex", label: "Open Codex Here", separatorBefore: true },
      { id: "refresh", label: "Refresh", separatorBefore: true },
    ]);
  });

  it("creates collapsed directory menu items with unloaded refresh disabled", () => {
    const items = createEntryTreeContextMenuItems({
      entry: entry("/work/src", "directory"),
      expanded: false,
      loaded: false,
      loading: false,
    });

    expect(itemIds(items)).toEqual([
      "open",
      "openTerminal",
      "openCodex",
      "download",
      "newFile",
      "newDirectory",
      "rename",
      "delete",
      "copyPath",
      "refresh",
    ]);
    expect(items[0]).toEqual({ id: "open", label: "Expand" });
    expect(items.find((item) => item.id === "openTerminal")).toEqual({
      id: "openTerminal",
      label: "Open in Integrated Terminal",
    });
    expect(items.find((item) => item.id === "openCodex")).toEqual({
      id: "openCodex",
      label: "Open Codex Here",
    });
    expect(items.find((item) => item.id === "download")).toEqual({
      id: "download",
      label: "Download",
    });
    expect(items.find((item) => item.id === "newFile")).toEqual({
      id: "newFile",
      label: "New File",
      separatorBefore: true,
    });
    expect(items.find((item) => item.id === "rename")).toEqual({
      id: "rename",
      label: "Rename",
      separatorBefore: false,
    });
    expect(items.find((item) => item.id === "delete")).toEqual({
      id: "delete",
      label: "Delete",
      danger: true,
      disabled: false,
    });
    expect(items.find((item) => item.id === "refresh")).toEqual({
      id: "refresh",
      label: "Refresh",
      separatorBefore: true,
      disabled: true,
    });
  });

  it("creates expanded directory menu items with refresh enabled only when loaded and idle", () => {
    const directory = entry("/work/src", "directory");

    expect(
      createEntryTreeContextMenuItems({
        entry: directory,
        expanded: true,
        loaded: true,
        loading: false,
      }),
    ).toContainEqual({
      id: "open",
      label: "Collapse",
    });
    expect(
      createEntryTreeContextMenuItems({
        entry: directory,
        expanded: true,
        loaded: true,
        loading: false,
      }),
    ).toContainEqual({
      id: "refresh",
      label: "Refresh",
      separatorBefore: true,
      disabled: false,
    });
    expect(
      createEntryTreeContextMenuItems({
        entry: directory,
        expanded: true,
        loaded: true,
        loading: true,
      }),
    ).toContainEqual({
      id: "refresh",
      label: "Refresh",
      separatorBefore: true,
      disabled: true,
    });
  });

  it("creates file menu items with viewer and no create actions", () => {
    const items = createEntryTreeContextMenuItems({
      entry: entry("/work/app.py", "file"),
      expanded: false,
      loaded: false,
      loading: false,
    });

    expect(itemIds(items)).toEqual([
      "open",
      "openViewer",
      "download",
      "rename",
      "delete",
      "copyPath",
      "refresh",
    ]);
    expect(items[0]).toEqual({ id: "open", label: "Open" });
    expect(items.find((item) => item.id === "openViewer")).toEqual({
      id: "openViewer",
      label: "Open with Viewer",
    });
    expect(items.find((item) => item.id === "download")).toEqual({
      id: "download",
      label: "Download",
    });
    expect(items.find((item) => item.id === "rename")).toEqual({
      id: "rename",
      label: "Rename",
      separatorBefore: true,
    });
    expect(items.find((item) => item.id === "delete")).toEqual({
      id: "delete",
      label: "Delete",
      danger: true,
      disabled: false,
    });
    expect(items.find((item) => item.id === "refresh")).toEqual({
      id: "refresh",
      label: "Refresh",
      separatorBefore: true,
      disabled: false,
    });
  });

  it("creates generic non-file menu items without viewer or create actions", () => {
    const items = createEntryTreeContextMenuItems({
      entry: entry("/work/socket", "other"),
      expanded: false,
      loaded: false,
      loading: false,
    });

    expect(itemIds(items)).toEqual(["open", "rename", "delete", "copyPath", "refresh"]);
    expect(items[0]).toEqual({ id: "open", label: "Open" });
    expect(items.find((item) => item.id === "delete")).toEqual({
      id: "delete",
      label: "Delete",
      danger: true,
      disabled: true,
    });
  });
});
