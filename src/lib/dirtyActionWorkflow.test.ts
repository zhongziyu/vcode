import { describe, expect, it } from "vitest";
import {
  createDirtyActionPrompt,
  createRenameDirtyActionPrompt,
  resolveDirtyActionWorkflow,
  resolveRenameDirtyActionWorkflow,
} from "./dirtyActionWorkflow";

describe("dirtyActionWorkflow", () => {
  it("creates a dirty-action prompt from the captured path and action", () => {
    expect(createDirtyActionPrompt("/tmp/app.py", "closing the file")).toEqual({
      filePath: "/tmp/app.py",
      actionLabel: "closing the file",
    });
  });

  it("maps normal dirty cancel to a local status", () => {
    const prompt = createDirtyActionPrompt("/tmp/app.py", "opening another file");

    expect(
      resolveDirtyActionWorkflow({
        activePath: "/tmp/app.py",
        prompt,
        choice: "cancel",
      }),
    ).toEqual({
      kind: "cancel",
      status: "Unsaved changes kept",
    });
  });

  it("maps normal dirty stale answers to an action-canceled status", () => {
    const prompt = createDirtyActionPrompt("/tmp/app.py", "closing the file");

    expect(
      resolveDirtyActionWorkflow({
        activePath: "/tmp/other.py",
        prompt,
        choice: "save",
      }),
    ).toEqual({
      kind: "stale",
      filePath: "/tmp/app.py",
      status: "Action canceled; /tmp/app.py is no longer active",
    });
  });

  it("maps normal dirty discard and save answers", () => {
    const prompt = createDirtyActionPrompt("/tmp/app.py", "opening another file");

    expect(
      resolveDirtyActionWorkflow({
        activePath: "/tmp/app.py",
        prompt,
        choice: "discard",
      }),
    ).toEqual({
      kind: "discard",
      filePath: "/tmp/app.py",
    });
    expect(
      resolveDirtyActionWorkflow({
        activePath: "/tmp/app.py",
        prompt,
        choice: "save",
      }),
    ).toEqual({
      kind: "save",
      filePath: "/tmp/app.py",
      saveOptions: {
        expectedPath: "/tmp/app.py",
      },
    });
  });

  it("creates a rename dirty prompt with the fixed rename action label", () => {
    expect(createRenameDirtyActionPrompt("/tmp/app.py")).toEqual({
      filePath: "/tmp/app.py",
      actionLabel: "renaming the file",
    });
  });

  it("maps rename dirty stale answers to a rename-canceled status", () => {
    const prompt = createRenameDirtyActionPrompt("/tmp/app.py");

    expect(
      resolveRenameDirtyActionWorkflow({
        activePath: "/tmp/other.py",
        prompt,
        choice: "save",
      }),
    ).toEqual({
      kind: "stale",
      filePath: "/tmp/app.py",
      status: "Rename canceled; /tmp/app.py is no longer active",
    });
  });

  it("maps rename dirty discard to reload and save to scoped save options", () => {
    const prompt = createRenameDirtyActionPrompt("/tmp/app.py");

    expect(
      resolveRenameDirtyActionWorkflow({
        activePath: "/tmp/app.py",
        prompt,
        choice: "discard",
      }),
    ).toEqual({
      kind: "reload",
      filePath: "/tmp/app.py",
    });
    expect(
      resolveRenameDirtyActionWorkflow({
        activePath: "/tmp/app.py",
        prompt,
        choice: "save",
      }),
    ).toEqual({
      kind: "save",
      filePath: "/tmp/app.py",
      saveOptions: {
        expectedPath: "/tmp/app.py",
      },
    });
  });
});
