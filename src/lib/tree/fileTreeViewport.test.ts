import { describe, expect, it } from "vitest";
import {
  FILE_TREE_ROW_HEIGHT,
  fileTreeScrollTopForIndex,
  fileTreeVirtualRange,
} from "./fileTreeViewport";

describe("fileTreeViewport", () => {
  it("renders only the viewport plus overscan", () => {
    expect(fileTreeVirtualRange(10_000, 2_800, 280, 5)).toEqual({
      start: 95,
      end: 115,
    });
  });

  it("clamps virtual ranges at both ends", () => {
    expect(fileTreeVirtualRange(8, 0, 280, 5)).toEqual({ start: 0, end: 8 });
    expect(fileTreeVirtualRange(100, 100_000, 280, 5)).toEqual({ start: 94, end: 100 });
    expect(fileTreeVirtualRange(0, 0, 0)).toEqual({ start: 0, end: 0 });
  });

  it("uses a bounded initial window before the viewport is measured", () => {
    expect(fileTreeVirtualRange(1_000, 0, 0, 10)).toEqual({ start: 0, end: 22 });
  });

  it("scrolls only when the target row is outside the viewport", () => {
    expect(fileTreeScrollTopForIndex(4, 3 * FILE_TREE_ROW_HEIGHT, 5 * FILE_TREE_ROW_HEIGHT)).toBe(
      3 * FILE_TREE_ROW_HEIGHT,
    );
    expect(fileTreeScrollTopForIndex(2, 3 * FILE_TREE_ROW_HEIGHT, 5 * FILE_TREE_ROW_HEIGHT)).toBe(
      2 * FILE_TREE_ROW_HEIGHT,
    );
    expect(fileTreeScrollTopForIndex(10, 3 * FILE_TREE_ROW_HEIGHT, 5 * FILE_TREE_ROW_HEIGHT)).toBe(
      6 * FILE_TREE_ROW_HEIGHT,
    );
  });
});
