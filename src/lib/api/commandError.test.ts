import { describe, expect, it } from "vitest";
import type { RemoteMetadata } from "./api";
import {
  commandErrorKind,
  commandErrorMessage,
  isRemoteMetadata,
  isSaveConflictDetails,
  openFileCommandErrorMessage,
  saveConflictDetailsFromCommandError,
} from "./commandError";

function metadata(overrides: Partial<RemoteMetadata> = {}): RemoteMetadata {
  return {
    kind: "file",
    size: 12,
    mtimeMs: 1_000,
    permissions: 0o644,
    uid: 1000,
    gid: 1000,
    ...overrides,
  };
}

describe("commandError", () => {
  it("normalizes strings, Error instances, and structured Tauri errors", () => {
    expect(commandErrorMessage("plain failure")).toBe("plain failure");
    expect(commandErrorMessage(new Error("native failure"))).toBe("native failure");
    expect(commandErrorMessage({
      kind: "remoteFs",
      message: "remote failure",
    })).toBe("remote failure");
    expect(commandErrorMessage(null)).toBe("null");
  });

  it("accepts only string command error kinds", () => {
    expect(commandErrorKind({ kind: "conflict" })).toBe("conflict");
    expect(commandErrorKind({ kind: 42 })).toBe("");
    expect(commandErrorKind(new Error("failed"))).toBe("");
    expect(commandErrorKind("failed")).toBe("");
  });

  it("formats file policy errors without changing unknown failures", () => {
    expect(openFileCommandErrorMessage({
      kind: "binaryFile",
      message: "/tmp/data.bin is binary",
    })).toBe("Binary file blocked: /tmp/data.bin is binary");
    expect(openFileCommandErrorMessage({
      kind: "unsupportedEncoding",
      message: "/tmp/data.txt is not UTF-8",
    })).toBe("Unsupported encoding: /tmp/data.txt is not UTF-8");
    expect(openFileCommandErrorMessage({
      kind: "remoteFs",
      message: "read failed",
    })).toBe("read failed");
  });

  it("supports an injected message formatter for controller context", () => {
    expect(openFileCommandErrorMessage(
      { kind: "binaryFile", message: "raw" },
      () => "formatted",
    )).toBe("Binary file blocked: formatted");
  });

  it("validates complete remote metadata", () => {
    expect(isRemoteMetadata(metadata())).toBe(true);
    expect(isRemoteMetadata(metadata({ mtimeMs: null, uid: null, gid: null }))).toBe(true);
    expect(isRemoteMetadata({ ...metadata(), size: Number.NaN })).toBe(false);
    expect(isRemoteMetadata({ ...metadata(), kind: "socket" })).toBe(false);
    expect(isRemoteMetadata({ ...metadata(), permissions: undefined })).toBe(false);
  });

  it("returns only fully validated save conflict details", () => {
    const details = {
      expectedMetadata: metadata({ size: 10 }),
      currentMetadata: metadata({ size: 20 }),
    };

    expect(isSaveConflictDetails(details)).toBe(true);
    expect(saveConflictDetailsFromCommandError({
      kind: "conflict",
      message: "changed",
      details,
    })).toBe(details);
    expect(saveConflictDetailsFromCommandError({
      kind: "conflict",
      message: "changed",
      details: {
        expectedMetadata: metadata(),
        currentMetadata: { ...metadata(), gid: "1000" },
      },
    })).toBeNull();
    expect(saveConflictDetailsFromCommandError({
      kind: "conflict",
      message: "changed",
    })).toBeNull();
  });
});
