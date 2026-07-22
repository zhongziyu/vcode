import { describe, expect, it } from "vitest";
import {
  DEFAULT_SIDEBAR_WIDTH,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  clampSidebarWidth,
  parseStoredSidebarWidth,
  sidebarWidthBounds,
  sidebarWidthForKey,
  sidebarWidthFromClientX,
} from "./sidebarResizeModel";

describe("sidebarResizeModel", () => {
  it("keeps sidebar width within workspace and configured limits", () => {
    expect(sidebarWidthBounds(1400)).toEqual({
      min: MIN_SIDEBAR_WIDTH,
      max: MAX_SIDEBAR_WIDTH,
    });
    expect(sidebarWidthBounds(480)).toEqual({
      min: MIN_SIDEBAR_WIDTH,
      max: MIN_SIDEBAR_WIDTH,
    });
    expect(clampSidebarWidth(80, 1400)).toBe(MIN_SIDEBAR_WIDTH);
    expect(clampSidebarWidth(900, 1400)).toBe(MAX_SIDEBAR_WIDTH);
    expect(clampSidebarWidth(333.6, 1400)).toBe(334);
  });

  it("converts pointer and keyboard input into clamped widths", () => {
    expect(sidebarWidthFromClientX(500, 100, 1200)).toBe(400);
    expect(sidebarWidthFromClientX(120, 100, 1200)).toBe(MIN_SIDEBAR_WIDTH);
    expect(sidebarWidthForKey("ArrowLeft", 280, 1200)).toBe(264);
    expect(sidebarWidthForKey("ArrowRight", 280, 1200)).toBe(296);
    expect(sidebarWidthForKey("Home", 280, 1200)).toBe(MIN_SIDEBAR_WIDTH);
    expect(sidebarWidthForKey("End", 280, 1200)).toBe(MAX_SIDEBAR_WIDTH);
    expect(sidebarWidthForKey("Enter", 280, 1200)).toBeNull();
  });

  it("parses stored widths conservatively", () => {
    expect(parseStoredSidebarWidth("360", 1200)).toBe(360);
    expect(parseStoredSidebarWidth("bad", 1200)).toBe(DEFAULT_SIDEBAR_WIDTH);
    expect(parseStoredSidebarWidth(null, 1200)).toBe(DEFAULT_SIDEBAR_WIDTH);
    expect(parseStoredSidebarWidth("9999", 1200)).toBe(MAX_SIDEBAR_WIDTH);
  });
});
