export const TERMINAL_HEIGHT_STORAGE_KEY = "vcode.terminalHeight";
export const DEFAULT_TERMINAL_HEIGHT = 220;
export const MIN_TERMINAL_HEIGHT = 120;
export const MAX_TERMINAL_HEIGHT = 560;
export const MIN_EDITOR_CONTENT_HEIGHT = 180;
export const TERMINAL_RESIZE_STEP = 16;

export type TerminalHeightBounds = {
  min: number;
  max: number;
};

export function terminalHeightBounds(editorPaneHeight: number): TerminalHeightBounds {
  const max = Math.max(
    MIN_TERMINAL_HEIGHT,
    Math.min(MAX_TERMINAL_HEIGHT, editorPaneHeight - MIN_EDITOR_CONTENT_HEIGHT),
  );

  return {
    min: Math.min(MIN_TERMINAL_HEIGHT, max),
    max,
  };
}

export function clampTerminalHeight(height: number, editorPaneHeight: number) {
  const bounds = terminalHeightBounds(editorPaneHeight);
  return Math.round(Math.min(Math.max(height, bounds.min), bounds.max));
}

export function terminalHeightFromClientY(
  clientY: number,
  editorPaneBottom: number,
  editorPaneHeight: number,
) {
  return clampTerminalHeight(editorPaneBottom - clientY, editorPaneHeight);
}

export function parseStoredTerminalHeight(value: string | null, editorPaneHeight: number) {
  const height = Number(value);

  if (!Number.isFinite(height) || height <= 0) {
    return DEFAULT_TERMINAL_HEIGHT;
  }

  return clampTerminalHeight(height, editorPaneHeight);
}

export function terminalHeightForKey(
  key: string,
  currentHeight: number,
  editorPaneHeight: number,
) {
  if (key === "ArrowUp") {
    return clampTerminalHeight(currentHeight + TERMINAL_RESIZE_STEP, editorPaneHeight);
  }

  if (key === "ArrowDown") {
    return clampTerminalHeight(currentHeight - TERMINAL_RESIZE_STEP, editorPaneHeight);
  }

  const bounds = terminalHeightBounds(editorPaneHeight);

  if (key === "Home") {
    return bounds.min;
  }

  if (key === "End") {
    return bounds.max;
  }

  return null;
}
