import { describe, expect, it } from "vitest";
import {
  beginDirectoryRefreshAfterMutation,
  directoryRefreshPathForMutation,
} from "./directoryMutationWorkflow";
import { connectDirectorySession, createDirectorySession } from "./directorySession";

describe("directoryMutationWorkflow", () => {
  it("maps mutations to the directory that should be refreshed", () => {
    expect(
      directoryRefreshPathForMutation({
        kind: "create",
        parentPath: "/home/zzy/project",
      }),
    ).toBe("/home/zzy/project");
    expect(
      directoryRefreshPathForMutation({
        kind: "rename",
        path: "/home/zzy/project/src/app.py",
      }),
    ).toBe("/home/zzy/project/src");
    expect(
      directoryRefreshPathForMutation({
        kind: "delete",
        path: "/home/zzy/project/src/app.py",
      }),
    ).toBe("/home/zzy/project/src");
  });

  it("refreshes the current directory immediately when the mutation touches it", () => {
    const session = connectDirectorySession(createDirectorySession(), "conn-1", "/home/zzy/project");

    const plan = beginDirectoryRefreshAfterMutation(session, {
      kind: "create",
      parentPath: "/home/zzy/project",
    });

    expect(plan.kind).toBe("refreshCurrent");
    expect(plan.changedPath).toBe("/home/zzy/project");
    if (plan.kind !== "refreshCurrent") {
      throw new Error("expected refresh current plan");
    }

    expect(plan.request).toEqual({
      connectionId: "conn-1",
      path: "/home/zzy/project",
      generation: 2,
    });
  });

  it("marks other directories as changed so cached trees can refresh later", () => {
    const session = connectDirectorySession(createDirectorySession(), "conn-1", "/home/zzy/project");
    const next = beginDirectoryRefreshAfterMutation(session, {
      kind: "delete",
      path: "/home/zzy/project/src/app.py",
    });

    expect(next.kind).toBe("markChanged");
    expect(next.changedPath).toBe("/home/zzy/project/src");
    expect(next.session.directoryChange).toEqual({
      path: "/home/zzy/project/src",
      version: 1,
    });
  });

  it("refuses refresh plans while disconnected", () => {
    const plan = beginDirectoryRefreshAfterMutation(createDirectorySession(), {
      kind: "rename",
      path: "/home/zzy/project/src/app.py",
    });

    expect(plan.kind).toBe("notConnected");
    expect(plan.changedPath).toBe("/home/zzy/project/src");
  });
});
