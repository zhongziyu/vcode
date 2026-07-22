export const SIDEBAR_WIDTH_STORAGE_KEY = "vcode.sidebarWidth";
export const DEFAULT_SIDEBAR_WIDTH = 280;
export const MIN_SIDEBAR_WIDTH = 200;
export const MAX_SIDEBAR_WIDTH = 640;
export const MIN_EDITOR_WIDTH = 320;
export const SIDEBAR_RESIZE_STEP = 16;

export type SidebarWidthBounds = {
  min: number;
  max: number;
};

export function sidebarWidthBounds(workspaceWidth: number): SidebarWidthBounds {
  const max = Math.max(
    MIN_SIDEBAR_WIDTH,
    Math.min(MAX_SIDEBAR_WIDTH, workspaceWidth - MIN_EDITOR_WIDTH),
  );

  return {
    min: Math.min(MIN_SIDEBAR_WIDTH, max),
    max,
  };
}

export function clampSidebarWidth(width: number, workspaceWidth: number) {
  const bounds = sidebarWidthBounds(workspaceWidth);
  return Math.round(Math.min(Math.max(width, bounds.min), bounds.max));
}

export function sidebarWidthFromClientX(
  clientX: number,
  workspaceLeft: number,
  workspaceWidth: number,
) {
  return clampSidebarWidth(clientX - workspaceLeft, workspaceWidth);
}

export function parseStoredSidebarWidth(value: string | null, workspaceWidth: number) {
  const width = Number(value);

  if (!Number.isFinite(width) || width <= 0) {
    return DEFAULT_SIDEBAR_WIDTH;
  }

  return clampSidebarWidth(width, workspaceWidth);
}

export function sidebarWidthForKey(
  key: string,
  currentWidth: number,
  workspaceWidth: number,
) {
  if (key === "ArrowLeft") {
    return clampSidebarWidth(currentWidth - SIDEBAR_RESIZE_STEP, workspaceWidth);
  }

  if (key === "ArrowRight") {
    return clampSidebarWidth(currentWidth + SIDEBAR_RESIZE_STEP, workspaceWidth);
  }

  const bounds = sidebarWidthBounds(workspaceWidth);

  if (key === "Home") {
    return bounds.min;
  }

  if (key === "End") {
    return bounds.max;
  }

  return null;
}
