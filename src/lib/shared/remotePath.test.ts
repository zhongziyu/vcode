import { describe, expect, it } from "vitest";
import {
  basenameRemotePath,
  isRemotePathInside,
  isSameOrNestedRemotePath,
  parentRemotePath,
} from "./remotePath";

describe("remotePath", () => {
  it("derives parent paths with the existing app semantics", () => {
    expect(parentRemotePath("")).toBe("/");
    expect(parentRemotePath(".")).toBe("/");
    expect(parentRemotePath("/")).toBe("/");
    expect(parentRemotePath("/tmp/app.py")).toBe("/tmp");
    expect(parentRemotePath("/tmp/")).toBe("/");
    expect(parentRemotePath("app.py")).toBe(".");
  });

  it("derives basename paths for absolute and relative inputs", () => {
    expect(basenameRemotePath("/")).toBe("/");
    expect(basenameRemotePath("/tmp/app.py")).toBe("app.py");
    expect(basenameRemotePath("/tmp/")).toBe("tmp");
    expect(basenameRemotePath("app.py")).toBe("app.py");
  });

  it("matches the existing inside-path prefix behavior", () => {
    expect(isRemotePathInside("/tmp/project/src/app.py", "/tmp/project")).toBe(true);
    expect(isRemotePathInside("./src/app.py", ".")).toBe(true);
    expect(isRemotePathInside("/tmp/project", "/tmp/project")).toBe(false);
    expect(isRemotePathInside("/tmp/project-old/app.py", "/tmp/project")).toBe(false);
    expect(isSameOrNestedRemotePath("/tmp/project", "/tmp/project")).toBe(true);
  });
});
