import { describe, expect, it } from "vitest";
import {
  applyTerminalOutputChunks,
  createTerminalOutputState,
} from "./terminalOutputModel";

describe("terminalOutputModel", () => {
  it("combines newly drained chunks into one display update", () => {
    const result = applyTerminalOutputChunks(createTerminalOutputState(), [
      { terminalId: "term-1", serial: 1, data: "hel" },
      { terminalId: "term-1", serial: 2, data: "lo" },
    ]);

    expect(result.state).toEqual({
      backendSerial: 2,
      displaySerial: 1,
    });
    expect(result.output).toEqual({
      terminalId: "term-1",
      serial: 1,
      data: "hello",
    });
    expect(result.gap).toBeNull();
  });

  it("ignores duplicate and already applied chunks", () => {
    const first = applyTerminalOutputChunks(createTerminalOutputState(), [
      { terminalId: "term-1", serial: 1, data: "a" },
      { terminalId: "term-1", serial: 2, data: "b" },
    ]);
    const second = applyTerminalOutputChunks(first.state, [
      { terminalId: "term-1", serial: 1, data: "a" },
      { terminalId: "term-1", serial: 2, data: "b" },
    ]);

    expect(second).toEqual({
      state: first.state,
      output: null,
      gap: null,
    });
  });

  it("sorts chunks by backend serial before joining", () => {
    const result = applyTerminalOutputChunks(createTerminalOutputState(), [
      { terminalId: "term-1", serial: 2, data: "b" },
      { terminalId: "term-1", serial: 1, data: "a" },
      { terminalId: "term-1", serial: 3, data: "c" },
    ]);

    expect(result.output?.data).toBe("abc");
    expect(result.state.backendSerial).toBe(3);
  });

  it("reports serial gaps for future recovery drains", () => {
    const result = applyTerminalOutputChunks(createTerminalOutputState(), [
      { terminalId: "term-1", serial: 3, data: "late" },
    ]);

    expect(result.output).toBeNull();
    expect(result.state).toEqual(createTerminalOutputState());
    expect(result.gap).toEqual({
      expectedSerial: 1,
      receivedSerial: 3,
    });
  });

  it("reports gaps between chunks in the same batch", () => {
    const result = applyTerminalOutputChunks(createTerminalOutputState(), [
      { terminalId: "term-1", serial: 1, data: "a" },
      { terminalId: "term-1", serial: 3, data: "c" },
    ]);

    expect(result.output?.data).toBe("a");
    expect(result.state.backendSerial).toBe(1);
    expect(result.gap).toEqual({
      expectedSerial: 2,
      receivedSerial: 3,
    });
  });
});
