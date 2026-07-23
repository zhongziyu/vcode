import { describe, expect, it } from "vitest";
import type { RemoteEntry, RemoteFileKind, RemoteMetadata } from "../api/api";
import {
  entryKindLabel,
  findCreateEntryNameConflict,
  validateCreateEntryName,
  validateEntryNameSyntax,
  validateRenameEntryName,
} from "./createEntryModel";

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

function entry(name: string, kind: RemoteFileKind): RemoteEntry {
  return {
    path: `/work/${name}`,
    name,
    metadata: metadata(kind),
  };
}

describe("createEntryModel", () => {
  it("validates entry name syntax", () => {
    expect(validateEntryNameSyntax("main.py")).toBe("");
    expect(validateEntryNameSyntax("has space.txt")).toBe("");
    expect(validateEntryNameSyntax("")).toBe("Name is required");
    expect(validateEntryNameSyntax(" name")).toBe("Name cannot start or end with whitespace");
    expect(validateEntryNameSyntax("name ")).toBe("Name cannot start or end with whitespace");
    expect(validateEntryNameSyntax(".")).toBe(". is not a valid name");
    expect(validateEntryNameSyntax("..")).toBe(".. is not a valid name");
    expect(validateEntryNameSyntax("dir/name")).toBe("Name cannot contain / or NUL characters");
    expect(validateEntryNameSyntax("has\0nul")).toBe("Name cannot contain / or NUL characters");
  });

  it("detects exact same-name conflicts in loaded entries", () => {
    const entries = [
      entry("output", "directory"),
      entry("test.log", "file"),
    ];

    expect(findCreateEntryNameConflict("output", entries)).toBe(entries[0]);
    expect(findCreateEntryNameConflict("missing", entries)).toBeNull();
  });

  it("returns a clear conflict message with the existing entry kind", () => {
    expect(validateCreateEntryName({
      name: "output",
      existingEntries: [entry("output", "directory")],
    })).toBe("output already exists as a folder");

    expect(validateCreateEntryName({
      name: "test.log",
      existingEntries: [entry("test.log", "file")],
    })).toBe("test.log already exists as a file");

    expect(validateCreateEntryName({
      name: "link",
      existingEntries: [entry("link", "symlink")],
    })).toBe("link already exists as a symlink");
  });

  it("validates rename conflicts while ignoring the target entry", () => {
    const target = entry("app.py", "file");
    const entries = [
      target,
      entry("output", "directory"),
      entry("test.log", "file"),
    ];

    expect(validateRenameEntryName({
      name: "app.py",
      targetEntry: target,
      existingEntries: entries,
    })).toBe("Name is unchanged");

    expect(validateRenameEntryName({
      name: "output",
      targetEntry: target,
      existingEntries: entries,
    })).toBe("output already exists as a folder");

    expect(validateRenameEntryName({
      name: "renamed.py",
      targetEntry: target,
      existingEntries: entries,
    })).toBe("");
  });

  it("keeps conflict checks case-sensitive for remote filesystem behavior", () => {
    expect(validateCreateEntryName({
      name: "Readme.md",
      existingEntries: [entry("README.md", "file")],
    })).toBe("");
  });

  it("labels remote entry kinds for user-facing messages", () => {
    expect(entryKindLabel("directory")).toBe("folder");
    expect(entryKindLabel("file")).toBe("file");
    expect(entryKindLabel("symlink")).toBe("symlink");
    expect(entryKindLabel("other")).toBe("entry");
  });
});
