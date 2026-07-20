import { describe, expect, it } from "vitest";
import type { RemoteEntry, RemoteMetadata, SaveConflictDetails } from "../api/api";
import {
  createDirtyPrompt,
  createLargeFilePrompt,
  createSaveConflictPrompt,
  resolveDirtyPromptAnswer,
  resolveFileOpenModeFromLargeFileChoice,
  resolveRenameDirtyPromptAnswer,
  resolveSaveConflictPromptAnswer,
} from "./promptWorkflow";

function metadata(size: number, mtimeMs: number | null = 1000): RemoteMetadata {
  return {
    kind: "file",
    size,
    mtimeMs,
    permissions: 0o644,
    uid: null,
    gid: null,
  };
}

function remoteEntry(path = "/tmp/app.py", size = 12): RemoteEntry {
  return {
    path,
    name: path.split("/").at(-1) ?? path,
    metadata: metadata(size),
  };
}

function conflictDetails(): SaveConflictDetails {
  return {
    expectedMetadata: metadata(10, 1000),
    currentMetadata: metadata(12, 2000),
  };
}

describe("promptWorkflow", () => {
  it("creates dirty prompt state from the captured path and action", () => {
    expect(createDirtyPrompt("/tmp/app.py", "closing the file")).toEqual({
      filePath: "/tmp/app.py",
      actionLabel: "closing the file",
    });
  });

  it("resolves dirty prompt cancel without touching the captured path", () => {
    const prompt = createDirtyPrompt("/tmp/app.py", "opening another file");

    expect(resolveDirtyPromptAnswer("/tmp/app.py", prompt, "cancel")).toEqual({
      kind: "cancel",
    });
  });

  it("cancels stale dirty prompt answers when the active path changed", () => {
    const prompt = createDirtyPrompt("/tmp/app.py", "opening another file");

    expect(resolveDirtyPromptAnswer("/tmp/other.py", prompt, "save")).toEqual({
      kind: "stale",
      filePath: "/tmp/app.py",
    });
    expect(resolveDirtyPromptAnswer(null, prompt, "discard")).toEqual({
      kind: "stale",
      filePath: "/tmp/app.py",
    });
  });

  it("maps dirty prompt answers to discard or save decisions", () => {
    const prompt = createDirtyPrompt("/tmp/app.py", "closing the file");

    expect(resolveDirtyPromptAnswer("/tmp/app.py", prompt, "discard")).toEqual({
      kind: "discard",
      filePath: "/tmp/app.py",
    });
    expect(resolveDirtyPromptAnswer("/tmp/app.py", prompt, "save")).toEqual({
      kind: "save",
      filePath: "/tmp/app.py",
    });
  });

  it("maps rename discard to reload so the active file is refreshed before rename", () => {
    const prompt = createDirtyPrompt("/tmp/app.py", "renaming the file");

    expect(resolveRenameDirtyPromptAnswer("/tmp/app.py", prompt, "discard")).toEqual({
      kind: "reload",
      filePath: "/tmp/app.py",
    });
  });

  it("creates save-conflict prompt state with conflict details", () => {
    const details = conflictDetails();

    expect(createSaveConflictPrompt("/tmp/app.py", details)).toEqual({
      filePath: "/tmp/app.py",
      details,
    });
  });

  it("resolves save-conflict prompt answers safely", () => {
    const prompt = createSaveConflictPrompt("/tmp/app.py", conflictDetails());

    expect(resolveSaveConflictPromptAnswer("/tmp/app.py", prompt, "cancel")).toEqual({
      kind: "cancel",
    });
    expect(resolveSaveConflictPromptAnswer("/tmp/other.py", prompt, "overwrite")).toEqual({
      kind: "stale",
      filePath: "/tmp/app.py",
    });
    expect(resolveSaveConflictPromptAnswer("/tmp/app.py", prompt, "reload")).toEqual({
      kind: "reload",
      filePath: "/tmp/app.py",
    });
    expect(resolveSaveConflictPromptAnswer("/tmp/app.py", prompt, "overwrite")).toEqual({
      kind: "overwrite",
      filePath: "/tmp/app.py",
    });
  });

  it("creates large-file prompt state from a remote entry", () => {
    expect(createLargeFilePrompt(remoteEntry("/var/log/app.log", 7 * 1024 * 1024))).toEqual({
      filePath: "/var/log/app.log",
      size: 7 * 1024 * 1024,
    });
  });

  it("maps large-file prompt answers to file open modes", () => {
    expect(resolveFileOpenModeFromLargeFileChoice("view")).toBe("largeView");
    expect(resolveFileOpenModeFromLargeFileChoice("edit")).toBe("editor");
    expect(resolveFileOpenModeFromLargeFileChoice("cancel")).toBe("cancel");
  });
});
