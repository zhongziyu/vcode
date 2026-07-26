import { describe, expect, it } from "vitest";
import {
  DEFAULT_TERMINAL_HEIGHT,
  MAX_TERMINAL_HEIGHT,
  MIN_TERMINAL_HEIGHT,
  clampTerminalHeight,
  parseStoredTerminalHeight,
  terminalHeightBounds,
  terminalHeightForKey,
  terminalHeightFromClientY,
} from "./terminalResizeModel";

describe("terminalResizeModel", () => {
  it("keeps terminal height within editor pane and configured limits", () => {
    expect(terminalHeightBounds(1000)).toEqual({
      min: MIN_TERMINAL_HEIGHT,
      max: MAX_TERMINAL_HEIGHT,
    });
    expect(terminalHeightBounds(260)).toEqual({
      min: MIN_TERMINAL_HEIGHT,
      max: MIN_TERMINAL_HEIGHT,
    });
    expect(clampTerminalHeight(80, 1000)).toBe(MIN_TERMINAL_HEIGHT);
    expect(clampTerminalHeight(900, 1000)).toBe(MAX_TERMINAL_HEIGHT);
    expect(clampTerminalHeight(333.6, 1000)).toBe(334);
  });

  it("converts pointer and keyboard input into clamped heights", () => {
    expect(terminalHeightFromClientY(700, 900, 1000)).toBe(200);
    expect(terminalHeightFromClientY(850, 900, 1000)).toBe(MIN_TERMINAL_HEIGHT);
    expect(terminalHeightForKey("ArrowUp", 220, 1000)).toBe(236);
    expect(terminalHeightForKey("ArrowDown", 220, 1000)).toBe(204);
    expect(terminalHeightForKey("Home", 220, 1000)).toBe(MIN_TERMINAL_HEIGHT);
    expect(terminalHeightForKey("End", 220, 1000)).toBe(MAX_TERMINAL_HEIGHT);
    expect(terminalHeightForKey("ArrowLeft", 220, 1000)).toBeNull();
  });

  it("parses stored heights conservatively", () => {
    expect(parseStoredTerminalHeight("320", 1000)).toBe(320);
    expect(parseStoredTerminalHeight("bad", 1000)).toBe(DEFAULT_TERMINAL_HEIGHT);
    expect(parseStoredTerminalHeight(null, 1000)).toBe(DEFAULT_TERMINAL_HEIGHT);
    expect(parseStoredTerminalHeight("9999", 1000)).toBe(MAX_TERMINAL_HEIGHT);
  });
});
