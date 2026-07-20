import { describe, expect, it } from "vitest";
import type { RemoteEntry, RemoteFileKind, RemoteMetadata } from "../api/api";
import {
  applyDirectoryLoadSuccess,
  beginDirectoryLoad,
  beginDirectoryRefreshAfterChange,
  connectDirectorySession,
  createDirectorySession,
  isCurrentDirectoryLoadRequest,
  markDirectoryChanged,
  resetDirectorySession,
  resolveDirectoryLoadFailure,
} from "./directorySession";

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

function entry(path: string, kind: RemoteFileKind = "file"): RemoteEntry {
  return {
    path,
    name: path.split("/").at(-1) ?? path,
    metadata: metadata(kind),
  };
}

describe("directorySession", () => {
  it("starts disconnected at the placeholder path", () => {
    expect(createDirectorySession()).toEqual({
      connectionId: "",
      currentPath: ".",
      entries: [],
      loadGeneration: 0,
      directoryChange: null,
      directoryChangeVersion: 0,
    });
  });

  it("connects to a root path and invalidates pending loads", () => {
    const session = connectDirectorySession(createDirectorySession(), "conn-1", "/home/zzy");

    expect(session.connectionId).toBe("conn-1");
    expect(session.currentPath).toBe("/home/zzy");
    expect(session.entries).toEqual([]);
    expect(session.loadGeneration).toBe(1);
  });

  it("refuses to start directory loads while disconnected", () => {
    expect(beginDirectoryLoad(createDirectorySession(), "/")).toMatchObject({
      kind: "notConnected",
    });
  });

  it("captures connection, path, and generation for directory loads", () => {
    const connected = connectDirectorySession(createDirectorySession(), "conn-1", "/home/zzy");
    const load = beginDirectoryLoad(connected, "/tmp");

    if (load.kind !== "ready") {
      throw new Error("expected ready load");
    }

    expect(load.session.loadGeneration).toBe(2);
    expect(load.request).toEqual({
      connectionId: "conn-1",
      path: "/tmp",
      generation: 2,
    });
    expect(isCurrentDirectoryLoadRequest(load.session, load.request)).toBe(true);
  });

  it("applies fresh directory load results", () => {
    const connected = connectDirectorySession(createDirectorySession(), "conn-1", "/home/zzy");
    const load = beginDirectoryLoad(connected, "/tmp");
    if (load.kind !== "ready") {
      throw new Error("expected ready load");
    }

    const result = applyDirectoryLoadSuccess(load.session, load.request, [
      entry("/tmp/app.log"),
    ]);

    expect(result.kind).toBe("loaded");
    expect(result.session.currentPath).toBe("/tmp");
    expect(result.session.entries.map((item) => item.path)).toEqual(["/tmp/app.log"]);
  });

  it("ignores directory load results after a newer load starts", () => {
    const connected = connectDirectorySession(createDirectorySession(), "conn-1", "/home/zzy");
    const firstLoad = beginDirectoryLoad(connected, "/tmp");
    if (firstLoad.kind !== "ready") {
      throw new Error("expected first load");
    }

    const secondLoad = beginDirectoryLoad(firstLoad.session, "/var");
    if (secondLoad.kind !== "ready") {
      throw new Error("expected second load");
    }

    const stale = applyDirectoryLoadSuccess(secondLoad.session, firstLoad.request, [
      entry("/tmp/app.log"),
    ]);

    expect(stale.kind).toBe("stale");
    expect(stale.session.currentPath).toBe("/home/zzy");
    expect(stale.session.entries).toEqual([]);
  });

  it("ignores directory load results after disconnect", () => {
    const connected = connectDirectorySession(createDirectorySession(), "conn-1", "/home/zzy");
    const load = beginDirectoryLoad(connected, "/tmp");
    if (load.kind !== "ready") {
      throw new Error("expected ready load");
    }

    const disconnected = resetDirectorySession(load.session);
    const stale = applyDirectoryLoadSuccess(disconnected, load.request, [entry("/tmp/app.log")]);

    expect(stale.kind).toBe("stale");
    expect(stale.session.connectionId).toBe("");
    expect(stale.session.currentPath).toBe(".");
  });

  it("classifies load failures as current or stale", () => {
    const connected = connectDirectorySession(createDirectorySession(), "conn-1", "/home/zzy");
    const load = beginDirectoryLoad(connected, "/tmp");
    if (load.kind !== "ready") {
      throw new Error("expected ready load");
    }

    expect(resolveDirectoryLoadFailure(load.session, load.request).kind).toBe("failed");
    expect(
      resolveDirectoryLoadFailure(resetDirectorySession(load.session), load.request).kind,
    ).toBe("stale");
  });

  it("marks non-current directory changes with monotonically increasing versions", () => {
    const connected = connectDirectorySession(createDirectorySession(), "conn-1", "/home/zzy");
    const first = markDirectoryChanged(connected, "/home/zzy/src");
    const second = markDirectoryChanged(first, "/home/zzy/tests");

    expect(first.directoryChange).toEqual({ path: "/home/zzy/src", version: 1 });
    expect(second.directoryChange).toEqual({ path: "/home/zzy/tests", version: 2 });
  });

  it("plans current-directory refreshes after changes", () => {
    const connected = connectDirectorySession(createDirectorySession(), "conn-1", "/home/zzy");
    const plan = beginDirectoryRefreshAfterChange(connected, "/home/zzy");

    expect(plan.kind).toBe("refreshCurrent");
    if (plan.kind === "refreshCurrent") {
      expect(plan.request.path).toBe("/home/zzy");
      expect(plan.session.loadGeneration).toBe(2);
    }
  });

  it("refuses change refresh plans while disconnected", () => {
    expect(beginDirectoryRefreshAfterChange(createDirectorySession(), "/tmp")).toMatchObject({
      kind: "notConnected",
    });
  });

  it("plans cached directory refreshes as change notices", () => {
    const connected = connectDirectorySession(createDirectorySession(), "conn-1", "/home/zzy");
    const plan = beginDirectoryRefreshAfterChange(connected, "/home/zzy/src");

    expect(plan.kind).toBe("markChanged");
    if (plan.kind === "markChanged") {
      expect(plan.session.directoryChange).toEqual({
        path: "/home/zzy/src",
        version: 1,
      });
    }
  });
});
