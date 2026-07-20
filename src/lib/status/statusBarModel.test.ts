import { describe, expect, it } from "vitest";
import type {
  FileWindowEncoding,
  FileWindowResult,
  LineEnding,
  OpenFileResult,
  RemoteMetadata,
  TextEncoding,
} from "../api/api";
import {
  createFileSession,
  markFileSessionDirty,
  openEditorFileSession,
  openLargeFileSession,
} from "../active-file/fileSession";
import {
  createStatusBarState,
  formatEncoding,
  formatLineEnding,
  statusBarMetaText,
} from "./statusBarModel";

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

function openFileResult({
  path = "/tmp/app.py",
  text = "print('hi')\n",
  encoding = "utf8",
  lineEnding = "lf",
}: {
  path?: string;
  text?: string;
  encoding?: TextEncoding;
  lineEnding?: LineEnding;
} = {}): OpenFileResult {
  return {
    path,
    text,
    metadata: metadata(text.length),
    encoding,
    lineEnding,
  };
}

function fileWindowResult({
  path = "/var/log/app.log",
  size = 4096,
  startOffset = 4000,
  endOffset = 4005,
  encoding = "utf8",
}: {
  path?: string;
  size?: number;
  startOffset?: number;
  endOffset?: number;
  encoding?: FileWindowEncoding;
} = {}): FileWindowResult {
  return {
    path,
    text: "tail\n",
    metadata: metadata(size),
    startOffset,
    endOffset,
    encoding,
    hasPrevious: startOffset > 0,
    hasNext: endOffset < size,
  };
}

describe("statusBarModel", () => {
  it("shows directory state when no file is active", () => {
    const state = createStatusBarState({
      selectedHost: "",
      currentPath: "/home/zzy",
      entryCount: 12,
      session: createFileSession(),
      largeViewMode: "page",
      largeFileWindow: null,
      largeFilePageIndex: 1,
      streamOffset: 0,
      streamBufferBytes: 0,
      status: "Ready",
    });

    expect(state).toEqual({
      hostText: "Disconnected",
      pathText: "/home/zzy",
      metaText: "12 entries",
      statusText: "Ready",
    });
  });

  it("marks active dirty files and formats editor metadata", () => {
    const dirty = markFileSessionDirty(
      openEditorFileSession(createFileSession(), openFileResult({
        path: "/tmp/app.py",
        text: "print('hi')\r\n",
        encoding: "utf8Bom",
        lineEnding: "crlf",
      })),
    );

    const state = createStatusBarState({
      selectedHost: "devbox",
      currentPath: "/tmp",
      entryCount: 3,
      session: dirty,
      largeViewMode: "page",
      largeFileWindow: null,
      largeFilePageIndex: 1,
      streamOffset: 0,
      streamBufferBytes: 0,
      status: "File has unsaved changes",
    });

    expect(state.hostText).toBe("devbox");
    expect(state.pathText).toBe("* /tmp/app.py");
    expect(state.metaText).toBe("UTF-8 BOM | CRLF | 13 B");
  });

  it("formats large view page and stream metadata", () => {
    const editor = openEditorFileSession(createFileSession(), openFileResult());
    const window = fileWindowResult({ size: 262144 });
    const largeView = openLargeFileSession(editor, window);

    expect(statusBarMetaText({
      entryCount: 0,
      session: largeView,
      largeViewMode: "page",
      largeFileWindow: window,
      largeFilePageIndex: 2,
      streamOffset: 0,
      streamBufferBytes: 0,
    })).toBe("View 2/2 | 256.0 KiB");

    expect(statusBarMetaText({
      entryCount: 0,
      session: largeView,
      largeViewMode: "stream",
      largeFileWindow: window,
      largeFilePageIndex: 2,
      streamOffset: 65536,
      streamBufferBytes: 32768,
    })).toBe("Stream | 64.0 KiB | buffer 32.0 KiB");
  });

  it("formats encodings and line endings", () => {
    expect(formatEncoding("utf8")).toBe("UTF-8");
    expect(formatEncoding("utf8Bom")).toBe("UTF-8 BOM");
    expect(formatEncoding({ other: { label: "latin1" } })).toBe("latin1");
    expect(formatLineEnding("lf")).toBe("LF");
    expect(formatLineEnding("crlf")).toBe("CRLF");
    expect(formatLineEnding("cr")).toBe("CR");
    expect(formatLineEnding("mixed")).toBe("Mixed");
  });
});
