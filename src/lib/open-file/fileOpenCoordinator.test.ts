import { describe, expect, it } from "vitest";
import type { RemoteEntry, RemoteMetadata } from "../api/api";
import {
  createFileOpenCommand,
  resumeFileOpenAfterDirtyChoice,
} from "./fileOpenCoordinator";

function metadata(size = 12): RemoteMetadata {
  return {
    kind: "file",
    size,
    mtimeMs: 1000,
    permissions: 0o644,
    uid: null,
    gid: null,
  };
}

function remoteEntry(path = "/tmp/app.py"): RemoteEntry {
  return {
    path,
    name: path.split("/").pop() ?? path,
    metadata: metadata(),
  };
}

describe("fileOpenCoordinator", () => {
  it("passes cancel and large-file prompt commands through without dirty guards", () => {
    const entry = remoteEntry("/var/log/app.log");
    const prompt = { filePath: entry.path, size: entry.metadata.size };

    expect(
      createFileOpenCommand({
        action: { kind: "cancel", status: "Open canceled" },
        state: { dirty: true },
        dirtyReason: "opening another file",
      }),
    ).toEqual({ kind: "cancel", status: "Open canceled" });

    expect(
      createFileOpenCommand({
        action: { kind: "promptLargeFile", entry, prompt },
        state: { dirty: true },
        dirtyReason: "opening another file",
      }),
    ).toEqual({
      kind: "promptLargeFile",
      entry,
      prompt,
      dirtyReason: "opening another file",
    });
  });

  it("executes editor and viewer opens immediately when the current file is clean", () => {
    const entry = remoteEntry("/var/log/app.log");

    expect(
      createFileOpenCommand({
        action: { kind: "openEditor", path: "/tmp/app.py" },
        state: { dirty: false },
        dirtyReason: "opening another file",
      }),
    ).toEqual({ kind: "openEditor", path: "/tmp/app.py" });

    expect(
      createFileOpenCommand({
        action: { kind: "openViewer", entry },
        state: { dirty: false },
        dirtyReason: "opening the file viewer",
      }),
    ).toEqual({ kind: "openViewer", entry });
  });

  it("requires dirty confirmation before executable open actions", () => {
    const entry = remoteEntry("/var/log/app.log");

    expect(
      createFileOpenCommand({
        action: { kind: "openEditor", path: "/tmp/app.py" },
        state: { dirty: true },
        dirtyReason: "opening another file",
      }),
    ).toEqual({
      kind: "confirmDirty",
      action: { kind: "openEditor", path: "/tmp/app.py" },
      reason: "opening another file",
    });

    expect(
      createFileOpenCommand({
        action: { kind: "openViewer", entry },
        state: { dirty: true },
        dirtyReason: "opening the file viewer",
      }),
    ).toEqual({
      kind: "confirmDirty",
      action: { kind: "openViewer", entry },
      reason: "opening the file viewer",
    });
  });

  it("can preserve dirty tabs and execute opens without confirmation", () => {
    const entry = remoteEntry("/var/log/app.log");

    expect(
      createFileOpenCommand({
        action: { kind: "openEditor", path: "/tmp/app.py" },
        state: { dirty: true, preserveDirtyTabs: true },
        dirtyReason: "opening another file",
      }),
    ).toEqual({ kind: "openEditor", path: "/tmp/app.py" });

    expect(
      createFileOpenCommand({
        action: { kind: "openViewer", entry },
        state: { dirty: true, preserveDirtyTabs: true },
        dirtyReason: "opening the file viewer",
      }),
    ).toEqual({ kind: "openViewer", entry });
  });

  it("resumes or cancels an open after dirty confirmation", () => {
    const action = { kind: "openEditor" as const, path: "/tmp/app.py" };

    expect(resumeFileOpenAfterDirtyChoice({ action, confirmed: true })).toEqual(action);
    expect(resumeFileOpenAfterDirtyChoice({ action, confirmed: false })).toEqual({
      kind: "cancel",
    });
  });
});
