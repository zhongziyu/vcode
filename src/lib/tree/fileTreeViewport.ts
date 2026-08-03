export const FILE_TREE_ROW_HEIGHT = 28;
export const FILE_TREE_OVERSCAN_ROWS = 10;

const FALLBACK_VISIBLE_ROWS = 12;

export type FileTreeVirtualRange = {
  start: number;
  end: number;
};

export function fileTreeVirtualRange(
  rowCount: number,
  scrollTop: number,
  viewportHeight: number,
  overscan = FILE_TREE_OVERSCAN_ROWS,
): FileTreeVirtualRange {
  const safeRowCount = Math.max(0, Math.floor(rowCount));
  if (safeRowCount === 0) {
    return { start: 0, end: 0 };
  }

  const safeScrollTop = Math.max(0, scrollTop);
  const visibleRows = Math.max(
    1,
    viewportHeight > 0
      ? Math.ceil(viewportHeight / FILE_TREE_ROW_HEIGHT)
      : FALLBACK_VISIBLE_ROWS,
  );
  const firstVisible = Math.min(
    safeRowCount - 1,
    Math.floor(safeScrollTop / FILE_TREE_ROW_HEIGHT),
  );
  const safeOverscan = Math.max(0, Math.floor(overscan));
  const start = Math.max(0, firstVisible - safeOverscan);

  return {
    start,
    end: Math.min(safeRowCount, firstVisible + visibleRows + safeOverscan),
  };
}

export function fileTreeScrollTopForIndex(
  index: number,
  currentScrollTop: number,
  viewportHeight: number,
) {
  const rowTop = Math.max(0, index) * FILE_TREE_ROW_HEIGHT;
  const rowBottom = rowTop + FILE_TREE_ROW_HEIGHT;
  const safeScrollTop = Math.max(0, currentScrollTop);

  if (rowTop < safeScrollTop) {
    return rowTop;
  }

  if (viewportHeight > 0 && rowBottom > safeScrollTop + viewportHeight) {
    return Math.max(0, rowBottom - viewportHeight);
  }

  return safeScrollTop;
}
