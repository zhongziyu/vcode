import { describe, expect, it } from "vitest";
import {
  LARGE_FILE_INITIAL_WINDOW_BYTES,
  LARGE_FILE_WINDOW_BYTES,
  type RemoteMetadata,
} from "../api/api";
import { createLargeFilePageLoadPlan } from "./largeFileLoadPlan";

function metadata(size: number, mtimeMs: number | null = 1000): RemoteMetadata {
  return {
    kind: "file",
    size,
    mtimeMs,
    permissions: 0o644,
    uid: null,
    gid: null,
  };
}

describe("largeFileLoadPlan", () => {
  it("plans a top-first page load from the start of the page", () => {
    const plan = createLargeFilePageLoadPlan({
      requestedPageIndex: 2,
      metadata: metadata(LARGE_FILE_WINDOW_BYTES * 3),
      firstPaint: "top",
    });

    expect(plan).toEqual({
      pageIndex: 2,
      pageRange: {
        startOffset: LARGE_FILE_WINDOW_BYTES,
        endOffset: LARGE_FILE_WINDOW_BYTES * 2,
      },
      initialWindowRange: {
        startOffset: LARGE_FILE_WINDOW_BYTES,
        endOffset: LARGE_FILE_WINDOW_BYTES + LARGE_FILE_INITIAL_WINDOW_BYTES,
      },
      initialReadRange: {
        startOffset: LARGE_FILE_WINDOW_BYTES,
        endOffset: LARGE_FILE_WINDOW_BYTES + LARGE_FILE_INITIAL_WINDOW_BYTES,
      },
      fillDirection: "after",
      hasPageContent: true,
    });
  });

  it("plans a bottom-first page load from the tail of the page", () => {
    const plan = createLargeFilePageLoadPlan({
      requestedPageIndex: 2,
      metadata: metadata(LARGE_FILE_WINDOW_BYTES * 2),
      firstPaint: "bottom",
    });

    expect(plan.pageIndex).toBe(2);
    expect(plan.pageRange).toEqual({
      startOffset: LARGE_FILE_WINDOW_BYTES,
      endOffset: LARGE_FILE_WINDOW_BYTES * 2,
    });
    expect(plan.initialWindowRange).toEqual({
      startOffset: LARGE_FILE_WINDOW_BYTES * 2 - LARGE_FILE_INITIAL_WINDOW_BYTES,
      endOffset: LARGE_FILE_WINDOW_BYTES * 2,
    });
    expect(plan.initialReadRange).toEqual(plan.initialWindowRange);
    expect(plan.fillDirection).toBe("before");
    expect(plan.hasPageContent).toBe(true);
  });

  it("limits first paint to the short final page", () => {
    const fileSize = LARGE_FILE_WINDOW_BYTES + 8 * 1024;
    const top = createLargeFilePageLoadPlan({
      requestedPageIndex: 2,
      metadata: metadata(fileSize),
      firstPaint: "top",
    });
    const bottom = createLargeFilePageLoadPlan({
      requestedPageIndex: 2,
      metadata: metadata(fileSize),
      firstPaint: "bottom",
    });

    expect(top.pageRange).toEqual({
      startOffset: LARGE_FILE_WINDOW_BYTES,
      endOffset: fileSize,
    });
    expect(top.initialWindowRange).toEqual(top.pageRange);
    expect(bottom.initialWindowRange).toEqual(bottom.pageRange);
  });

  it("clamps invalid requested pages", () => {
    const file = metadata(LARGE_FILE_WINDOW_BYTES * 2);

    expect(createLargeFilePageLoadPlan({ requestedPageIndex: 0, metadata: file }).pageIndex).toBe(1);
    expect(createLargeFilePageLoadPlan({ requestedPageIndex: 99, metadata: file }).pageIndex).toBe(2);
    expect(createLargeFilePageLoadPlan({ requestedPageIndex: Number.NaN, metadata: file }).pageIndex).toBe(1);
  });

  it("keeps the existing empty file one-byte read request behavior", () => {
    const plan = createLargeFilePageLoadPlan({
      requestedPageIndex: 1,
      metadata: metadata(0),
      firstPaint: "top",
    });

    expect(plan.pageRange).toEqual({ startOffset: 0, endOffset: 0 });
    expect(plan.initialWindowRange).toEqual({ startOffset: 0, endOffset: 0 });
    expect(plan.initialReadRange).toEqual({ startOffset: 0, endOffset: 1 });
    expect(plan.hasPageContent).toBe(true);
  });
});
