import { describe, expect, it } from "vitest";
import type { OpenFileResult, RemoteMetadata } from "../api/api";
import { createFileSession, openEditorFileSession, openLargeFileSession } from "../active-file/fileSession";
import type { FileWindowResult } from "../api/api";
import {
  checkRemoteMetadataChange,
  knownRemoteChangeConflict,
  metadataChangedForSave,
  noticeMatchesSession,
  type RemoteChangeNotice,
} from "./remoteChange";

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

function openFileResult(path = "/tmp/app.py", meta = metadata(12)): OpenFileResult {
  return {
    path,
    text: "print('hi')\n",
    metadata: meta,
    encoding: "utf8",
    lineEnding: "lf",
  };
}

function fileWindowResult(): FileWindowResult {
  return {
    path: "/var/log/app.log",
    text: "tail\n",
    metadata: metadata(4096),
    startOffset: 4000,
    endOffset: 4005,
    encoding: "utf8",
    hasPrevious: true,
    hasNext: false,
  };
}

describe("remoteChange", () => {
  it("uses the same metadata comparison rule as save conflict detection", () => {
    expect(metadataChangedForSave(metadata(10, 1000), metadata(10, 1000))).toBe(false);
    expect(metadataChangedForSave(metadata(11, 1000), metadata(10, 1000))).toBe(true);
    expect(metadataChangedForSave(metadata(10, 2000), metadata(10, 1000))).toBe(true);
    expect(metadataChangedForSave(metadata(10, 2000), metadata(10, null))).toBe(false);
  });

  it("reports unchanged editor metadata", () => {
    const session = openEditorFileSession(createFileSession(), openFileResult());
    const result = checkRemoteMetadataChange(session, metadata(12, 1000));

    expect(result).toEqual({
      kind: "unchanged",
      path: "/tmp/app.py",
      metadata: metadata(12, 1000),
    });
  });

  it("reports changed editor metadata with save conflict details", () => {
    const session = openEditorFileSession(createFileSession(), openFileResult());
    const result = checkRemoteMetadataChange(session, metadata(13, 2000));

    expect(result).toEqual({
      kind: "changed",
      path: "/tmp/app.py",
      details: {
        expectedMetadata: metadata(12, 1000),
        currentMetadata: metadata(13, 2000),
      },
    });
  });

  it("rejects checks for non-editor and stale sessions", () => {
    const empty = createFileSession();
    expect(checkRemoteMetadataChange(empty, metadata(0))).toEqual({ kind: "notEditor" });

    const largeView = openLargeFileSession(empty, fileWindowResult());
    expect(checkRemoteMetadataChange(largeView, metadata(4096))).toEqual({ kind: "notEditor" });

    const editor = openEditorFileSession(empty, openFileResult());
    expect(checkRemoteMetadataChange(editor, metadata(12), "/tmp/old.py")).toEqual({
      kind: "staleActiveFile",
      expectedPath: "/tmp/old.py",
    });
  });

  it("matches notices only against the same active editor session", () => {
    const session = openEditorFileSession(createFileSession(), openFileResult());
    const notice: RemoteChangeNotice = {
      kind: "unavailable",
      path: "/tmp/app.py",
      message: "stat failed",
    };

    expect(noticeMatchesSession(session, notice)).toBe(true);
    expect(noticeMatchesSession(session, { ...notice, path: "/tmp/other.py" })).toBe(false);
    expect(noticeMatchesSession(session, { kind: "unknown" })).toBe(false);
    expect(noticeMatchesSession(openLargeFileSession(session, fileWindowResult()), notice)).toBe(false);
  });

  it("turns a known changed notice into a pre-save conflict only for normal saves", () => {
    const session = openEditorFileSession(createFileSession(), openFileResult());
    const notice: RemoteChangeNotice = {
      kind: "changed",
      path: "/tmp/app.py",
      details: {
        expectedMetadata: metadata(12, 1000),
        currentMetadata: metadata(13, 2000),
      },
    };

    expect(knownRemoteChangeConflict(session, notice)).toEqual({
      kind: "conflict",
      path: "/tmp/app.py",
      details: notice.details,
    });
    expect(knownRemoteChangeConflict(session, notice, { expectedPath: "/tmp/app.py" })).toEqual({
      kind: "none",
    });
    expect(knownRemoteChangeConflict(session, notice, { conflictPolicy: "overwrite" })).toEqual({
      kind: "none",
    });
  });

  it("does not report known conflicts for stale notices", () => {
    const session = openEditorFileSession(createFileSession(), openFileResult());
    const notice: RemoteChangeNotice = {
      kind: "changed",
      path: "/tmp/other.py",
      details: {
        expectedMetadata: metadata(12, 1000),
        currentMetadata: metadata(13, 2000),
      },
    };

    expect(knownRemoteChangeConflict(session, notice)).toEqual({ kind: "none" });
    expect(knownRemoteChangeConflict(session, { kind: "unknown" })).toEqual({ kind: "none" });
  });
});
