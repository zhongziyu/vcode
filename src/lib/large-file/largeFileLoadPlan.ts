import {
  LARGE_FILE_INITIAL_WINDOW_BYTES,
  type RemoteMetadata,
} from "../api/api";
import {
  clampLargeFilePageIndex,
  largeFilePageBounds,
} from "./largeFileModel";
import type {
  LargeFileFillDirection,
  LargeFilePageRange,
} from "./largeFileTypes";

export type LargeFileFirstPaint = "top" | "bottom";

export type LargeFilePageLoadPlan = {
  pageIndex: number;
  pageRange: LargeFilePageRange;
  initialWindowRange: LargeFilePageRange;
  initialReadRange: LargeFilePageRange;
  fillDirection: LargeFileFillDirection;
  hasPageContent: boolean;
};

export type LargeFilePageLoadPlanOptions = {
  requestedPageIndex: number;
  metadata: RemoteMetadata;
  firstPaint?: LargeFileFirstPaint;
};

export function createLargeFilePageLoadPlan({
  requestedPageIndex,
  metadata,
  firstPaint = "top",
}: LargeFilePageLoadPlanOptions): LargeFilePageLoadPlan {
  const pageIndex = clampLargeFilePageIndex(requestedPageIndex, metadata);
  const pageRange = largeFilePageBounds(pageIndex, metadata.size);
  const initialWindowRange = createInitialWindowRange(pageRange, firstPaint);
  const readEndOffset = initialWindowRange.endOffset > initialWindowRange.startOffset
    ? initialWindowRange.endOffset
    : initialWindowRange.startOffset + 1;

  return {
    pageIndex,
    pageRange,
    initialWindowRange,
    initialReadRange: {
      startOffset: initialWindowRange.startOffset,
      endOffset: readEndOffset,
    },
    fillDirection: firstPaint === "bottom" ? "before" : "after",
    hasPageContent: metadata.size <= 0 || initialWindowRange.endOffset > initialWindowRange.startOffset,
  };
}

function createInitialWindowRange(
  pageRange: LargeFilePageRange,
  firstPaint: LargeFileFirstPaint,
): LargeFilePageRange {
  if (firstPaint === "bottom") {
    return {
      startOffset: Math.max(
        pageRange.startOffset,
        pageRange.endOffset - LARGE_FILE_INITIAL_WINDOW_BYTES,
      ),
      endOffset: pageRange.endOffset,
    };
  }

  return {
    startOffset: pageRange.startOffset,
    endOffset: Math.min(
      pageRange.endOffset,
      pageRange.startOffset + LARGE_FILE_INITIAL_WINDOW_BYTES,
    ),
  };
}
