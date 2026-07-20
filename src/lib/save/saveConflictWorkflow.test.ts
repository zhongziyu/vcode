import { describe, expect, it } from "vitest";
import type { RemoteMetadata, SaveConflictDetails } from "../api/api";
import {
  createSaveConflictWorkflowPrompt,
  resolveSaveConflictWorkflow,
} from "./saveConflictWorkflow";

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

function conflictDetails(): SaveConflictDetails {
  return {
    expectedMetadata: metadata(10, 1000),
    currentMetadata: metadata(12, 2000),
  };
}

describe("saveConflictWorkflow", () => {
  it("creates a save-conflict prompt from the captured path and details", () => {
    const details = conflictDetails();

    expect(createSaveConflictWorkflowPrompt("/tmp/app.py", details)).toEqual({
      filePath: "/tmp/app.py",
      details,
    });
  });

  it("maps cancel to a local-changes-kept status", () => {
    const prompt = createSaveConflictWorkflowPrompt("/tmp/app.py", conflictDetails());

    expect(
      resolveSaveConflictWorkflow({
        activePath: "/tmp/app.py",
        prompt,
        choice: "cancel",
      }),
    ).toEqual({
      kind: "cancel",
      status: "Local changes kept",
    });
  });

  it("maps stale answers to a scoped stale status", () => {
    const prompt = createSaveConflictWorkflowPrompt("/tmp/app.py", conflictDetails());

    expect(
      resolveSaveConflictWorkflow({
        activePath: "/tmp/other.py",
        prompt,
        choice: "overwrite",
      }),
    ).toEqual({
      kind: "stale",
      filePath: "/tmp/app.py",
      status: "Save conflict canceled; /tmp/app.py is no longer active",
    });
  });

  it("maps reload answers to the captured file path", () => {
    const prompt = createSaveConflictWorkflowPrompt("/tmp/app.py", conflictDetails());

    expect(
      resolveSaveConflictWorkflow({
        activePath: "/tmp/app.py",
        prompt,
        choice: "reload",
      }),
    ).toEqual({
      kind: "reload",
      filePath: "/tmp/app.py",
    });
  });

  it("maps overwrite answers to scoped save options", () => {
    const prompt = createSaveConflictWorkflowPrompt("/tmp/app.py", conflictDetails());

    expect(
      resolveSaveConflictWorkflow({
        activePath: "/tmp/app.py",
        prompt,
        choice: "overwrite",
      }),
    ).toEqual({
      kind: "overwrite",
      filePath: "/tmp/app.py",
      saveOptions: {
        conflictPolicy: "overwrite",
        expectedPath: "/tmp/app.py",
      },
    });
  });
});
