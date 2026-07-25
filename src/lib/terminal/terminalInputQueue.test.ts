import { describe, expect, it, vi } from "vitest";
import { createTerminalInputQueue } from "./terminalInputQueue";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}

function nextTick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("terminalInputQueue", () => {
  it("writes input in the order it was queued", async () => {
    const firstWrite = deferred();
    const writes: string[] = [];
    const queue = createTerminalInputQueue({
      getSnapshot: () => ({ terminalId: "term-1", running: true }),
      write: async (_terminalId, data) => {
        writes.push(data);
        if (data === "l") {
          await firstWrite.promise;
        }
      },
      onError: vi.fn(),
    });

    queue.write("l");
    queue.write("s");
    await nextTick();

    expect(writes).toEqual(["l"]);

    firstWrite.resolve();
    await queue.flush();

    expect(writes).toEqual(["l", "s"]);
  });

  it("skips writes when there is no running terminal", async () => {
    const write = vi.fn();
    const queue = createTerminalInputQueue({
      getSnapshot: () => ({ terminalId: "", running: false }),
      write,
      onError: vi.fn(),
    });

    queue.write("x");
    await queue.flush();

    expect(write).not.toHaveBeenCalled();
  });

  it("skips queued writes after the active terminal changes", async () => {
    let terminalId = "term-1";
    const firstWrite = deferred();
    const writes: string[] = [];
    const queue = createTerminalInputQueue({
      getSnapshot: () => ({ terminalId, running: true }),
      write: async (_terminalId, data) => {
        writes.push(data);
        if (data === "a") {
          await firstWrite.promise;
        }
      },
      onError: vi.fn(),
    });

    queue.write("a");
    queue.write("b");
    await nextTick();
    terminalId = "term-2";
    firstWrite.resolve();
    await queue.flush();

    expect(writes).toEqual(["a"]);
  });

  it("reports write failures for the still-active terminal", async () => {
    const error = new Error("write failed");
    const onError = vi.fn();
    const queue = createTerminalInputQueue({
      getSnapshot: () => ({ terminalId: "term-1", running: true }),
      write: async () => {
        throw error;
      },
      onError,
    });

    queue.write("x");
    await queue.flush();

    expect(onError).toHaveBeenCalledWith({
      terminalId: "term-1",
      message: "write failed",
      error,
    });
  });

  it("does not report stale failures after reset", async () => {
    const onError = vi.fn();
    const queuedWrite = deferred();
    const queue = createTerminalInputQueue({
      getSnapshot: () => ({ terminalId: "term-1", running: true }),
      write: async () => {
        await queuedWrite.promise;
        throw new Error("stale failure");
      },
      onError,
    });

    queue.write("x");
    await nextTick();
    queue.reset();
    queuedWrite.resolve();
    await nextTick();

    expect(onError).not.toHaveBeenCalled();
  });
});
