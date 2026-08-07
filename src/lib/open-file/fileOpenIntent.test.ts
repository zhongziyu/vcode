import { describe, expect, it } from "vitest";
import type { RemoteEntry, RemoteFileKind, RemoteMetadata } from "../api/api";
import {
  actionFromOpenMode,
  resolveFileSelectionIntent,
  resolveLargeFilePromptIntent,
  resolveOpenWithViewerIntent,
  type FileOpenIntentState,
} from "./fileOpenIntent";

function metadata({
  kind = "file",
  size = 12,
  mtimeMs = 1000,
}: {
  kind?: RemoteFileKind;
  size?: number;
  mtimeMs?: number | null;
} = {}): RemoteMetadata {
  return {
    kind,
    size,
    mtimeMs,
    permissions: 0o644,
    uid: null,
    gid: null,
  };
}

function remoteEntry(
  path = "/tmp/app.py",
  entryMetadata = metadata(),
): RemoteEntry {
  return {
    path,
    name: path.split("/").pop() ?? path,
    metadata: entryMetadata,
  };
}

function intentState(
  overrides: Partial<FileOpenIntentState> = {},
): FileOpenIntentState {
  return {
    activePath: "",
    activeMode: "empty",
    dirty: false,
    ...overrides,
  };
}

describe("fileOpenIntent", () => {
  it("rejects non-file entries before opening or prompting", () => {
    const entry = remoteEntry("/tmp/project", metadata({ kind: "directory", size: 0 }));

    expect(resolveFileSelectionIntent({ entry, state: intentState() })).toEqual({
      kind: "cancel",
      status: "/tmp/project is not a regular file",
    });
    expect(resolveOpenWithViewerIntent({ entry, state: intentState() })).toEqual({
      kind: "cancel",
      status: "/tmp/project is not a regular file",
    });
  });

  it("reports already-open selection status before reopening the same path", () => {
    const entry = remoteEntry("/tmp/app.py");

    expect(
      resolveFileSelectionIntent({
        entry,
        state: intentState({ activePath: "/tmp/app.py", activeMode: "editor" }),
      }),
    ).toEqual({
      kind: "cancel",
      status: "File already open",
    });

    expect(
      resolveFileSelectionIntent({
        entry,
        state: intentState({
          activePath: "/tmp/app.py",
          activeMode: "editor",
          dirty: true,
        }),
      }),
    ).toEqual({
      kind: "cancel",
      status: "File has unsaved changes",
    });

    expect(
      resolveFileSelectionIntent({
        entry,
        state: intentState({ activePath: "/tmp/app.py", activeMode: "largeView" }),
      }),
    ).toEqual({
      kind: "cancel",
      status: "File view already open",
    });
  });

  it("keeps already-open selection status ahead of entry kind validation", () => {
    const entry = remoteEntry("/tmp/project", metadata({ kind: "directory", size: 0 }));

    expect(
      resolveFileSelectionIntent({
        entry,
        state: intentState({
          activePath: "/tmp/project",
          activeMode: "editor",
          dirty: true,
        }),
      }),
    ).toEqual({
      kind: "cancel",
      status: "File has unsaved changes",
    });
  });

  it("opens small selected files in the editor without prompting", () => {
    const entry = remoteEntry("/tmp/app.py", metadata({ size: 1024 }));

    expect(resolveFileSelectionIntent({ entry, state: intentState() })).toEqual({
      kind: "openEditor",
      path: "/tmp/app.py",
    });
  });

  it("routes supported images to Preview before applying the text size policy", () => {
    const image = remoteEntry("/tmp/chart.PNG", metadata({ size: 20 * 1024 * 1024 }));

    expect(resolveFileSelectionIntent({ entry: image, state: intentState() })).toEqual({
      kind: "openPreview",
      entry: image,
      previewKind: "image",
    });
    expect(resolveOpenWithViewerIntent({ entry: image, state: intentState() })).toEqual({
      kind: "openPreview",
      entry: image,
      previewKind: "image",
    });
  });

  it("requests a prompt for large selected files", () => {
    const entry = remoteEntry("/var/log/app.log", metadata({ size: 1024 }));

    expect(
      resolveFileSelectionIntent({
        entry,
        state: intentState(),
        warnBytes: 512,
      }),
    ).toEqual({
      kind: "promptLargeFile",
      entry,
      prompt: {
        filePath: "/var/log/app.log",
        size: 1024,
      },
    });
  });

  it("opens with viewer unless the same large view is already active", () => {
    const entry = remoteEntry("/var/log/app.log", metadata({ size: 8192 }));

    expect(resolveOpenWithViewerIntent({ entry, state: intentState() })).toEqual({
      kind: "openViewer",
      entry,
    });
    expect(
      resolveOpenWithViewerIntent({
        entry,
        state: intentState({
          activePath: "/var/log/app.log",
          activeMode: "largeView",
        }),
      }),
    ).toEqual({
      kind: "cancel",
      status: "File view already open",
    });
  });

  it("maps large-file prompt answers into executable actions", () => {
    const entry = remoteEntry("/var/log/app.log", metadata({ size: 8192 }));

    expect(resolveLargeFilePromptIntent(entry, "edit")).toEqual({
      kind: "openEditor",
      path: "/var/log/app.log",
    });
    expect(resolveLargeFilePromptIntent(entry, "view")).toEqual({
      kind: "openViewer",
      entry,
    });
    expect(resolveLargeFilePromptIntent(entry, "cancel")).toEqual({
      kind: "cancel",
      status: "Open canceled",
    });
  });

  it("maps explicit open modes into executable actions", () => {
    const entry = remoteEntry("/var/log/app.log", metadata({ size: 8192 }));

    expect(actionFromOpenMode(entry, "editor")).toEqual({
      kind: "openEditor",
      path: "/var/log/app.log",
    });
    expect(actionFromOpenMode(entry, "largeView")).toEqual({
      kind: "openViewer",
      entry,
    });
    expect(actionFromOpenMode(entry, "cancel")).toEqual({
      kind: "cancel",
      status: "Open canceled",
    });
  });
});
