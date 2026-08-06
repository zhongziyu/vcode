import { describe, expect, it } from "vitest";
import {
  beginFileMutationOperation,
  createFileMutationOperationState,
  fileMutationOperationBusy,
  finishFileMutationOperation,
  resetFileMutationOperation,
} from "./fileMutationOperation";

describe("fileMutationOperation", () => {
  it("starts one shared mutation and rejects a second one", () => {
    const initial = createFileMutationOperationState();
    const started = beginFileMutationOperation(initial, "creatingEntry", "creating app.py");

    expect(started.kind).toBe("started");
    if (started.kind !== "started") {
      throw new Error("expected started operation");
    }
    expect(fileMutationOperationBusy(started.state)).toBe(true);
    expect(beginFileMutationOperation(started.state, "deletingEntry", "deleting app.py")).toEqual({
      kind: "busy",
      state: started.state,
      active: {
        kind: "creatingEntry",
        generation: 1,
        label: "creating app.py",
      },
    });
  });

  it("ignores stale finishes", () => {
    const started = beginFileMutationOperation(
      createFileMutationOperationState(),
      "renamingEntry",
      "renaming app.py",
    );
    if (started.kind !== "started") {
      throw new Error("expected started operation");
    }

    expect(finishFileMutationOperation(started.state, {
      kind: "deletingEntry",
      generation: started.token.generation,
    }).kind).toBe("stale");
    expect(fileMutationOperationBusy(started.state)).toBe(true);
  });

  it("invalidates a mutation during connection reset", () => {
    const started = beginFileMutationOperation(
      createFileMutationOperationState(),
      "deletingEntry",
      "deleting output",
    );
    if (started.kind !== "started") {
      throw new Error("expected started operation");
    }

    const reset = resetFileMutationOperation(started.state);
    expect(fileMutationOperationBusy(reset)).toBe(false);
    expect(finishFileMutationOperation(reset, started.token).kind).toBe("stale");
  });
});
