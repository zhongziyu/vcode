import { describe, expect, it } from "vitest";
import type { RemoteEntry, RemoteFileKind, RemoteMetadata } from "../api/api";
import { canDeleteEntry, createDeleteEntryIntent } from "./deleteEntryModel";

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
    expect(intent.prompt.question).toBe("Delete folder src?");
  });

  it("allows symlink deletion but blocks root, current path, and unsupported entries", () => {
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
});
