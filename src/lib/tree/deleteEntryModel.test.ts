import { describe, expect, it } from "vitest";
import type { RemoteEntry, RemoteFileKind, RemoteMetadata } from "../api/api";
import {
  canDeleteEntry,
  createDeleteEntryIntent,
  shouldUseDeleteTask,
} from "./deleteEntryModel";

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

describe("deleteEntryModel", () => {
  it("creates a concise file delete prompt", () => {
    const intent = createDeleteEntryIntent(entry("/work/app.py", "file"));

    expect(intent.kind).toBe("allowed");
    if (intent.kind !== "allowed") {
      throw new Error("expected delete to be allowed");
    }
    expect(intent.prompt).toMatchObject({
      title: "Delete file",
      question: "Delete file app.py?",
      detail: "/work/app.py",
      note: "",
      actionLabel: "deleting file",
      confirmLabel: "Delete",
    });
  });

  it("creates a folder prompt for directories", () => {
    const intent = createDeleteEntryIntent(entry("/work/src", "directory"));

    expect(intent.kind).toBe("allowed");
    if (intent.kind !== "allowed") {
      throw new Error("expected delete to be allowed");
    }
    expect(intent.prompt.title).toBe("Delete folder");
    expect(intent.prompt.question).toBe("Delete folder src and all contents?");
    expect(intent.prompt.note).toBe(
      "This recursively deletes files and folders under this path. Symlinks are deleted as links.",
    );
  });

  it("allows symlink deletion but blocks root, current path, and unsupported entries", () => {
    const symlinkIntent = createDeleteEntryIntent(entry("/work/link", "symlink"));
    expect(symlinkIntent.kind).toBe("allowed");
    if (symlinkIntent.kind !== "allowed") {
      throw new Error("expected symlink delete to be allowed");
    }
    expect(symlinkIntent.prompt.note).toBe(
      "Only the symlink is deleted. Its target is left untouched.",
    );
    expect(canDeleteEntry(entry("/work/link", "symlink"))).toBe(true);
    expect(createDeleteEntryIntent(entry("/", "directory"))).toEqual({
      kind: "blocked",
      reason: "Cannot delete this path",
    });
    expect(createDeleteEntryIntent(entry(".", "directory"))).toEqual({
      kind: "blocked",
      reason: "Cannot delete this path",
    });
    expect(createDeleteEntryIntent(entry("/work/socket", "other"))).toEqual({
      kind: "blocked",
      reason: "Cannot delete unsupported entry type",
    });
  });

  it("uses delete tasks only for directories", () => {
    expect(shouldUseDeleteTask(entry("/work/src", "directory"))).toBe(true);
    expect(shouldUseDeleteTask(entry("/work/app.py", "file"))).toBe(false);
    expect(shouldUseDeleteTask(entry("/work/link", "symlink"))).toBe(false);
  });
});
