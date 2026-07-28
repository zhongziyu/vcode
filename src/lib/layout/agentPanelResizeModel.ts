export const AGENT_PANEL_WIDTH_STORAGE_KEY = "vcode.agentPanelWidth";
export const DEFAULT_AGENT_PANEL_WIDTH = 340;
export const MIN_AGENT_PANEL_WIDTH = 260;
export const MAX_AGENT_PANEL_WIDTH = 760;
export const MIN_EDITOR_WIDTH_WITH_AGENT = 320;
export const AGENT_PANEL_RESIZE_STEP = 16;

export type AgentPanelWidthBounds = {
  min: number;
  max: number;
};

export function agentPanelWidthBounds(workspaceWidth: number): AgentPanelWidthBounds {
  const max = Math.max(
    MIN_AGENT_PANEL_WIDTH,
    Math.min(MAX_AGENT_PANEL_WIDTH, workspaceWidth - MIN_EDITOR_WIDTH_WITH_AGENT),
  );

  return {
    min: Math.min(MIN_AGENT_PANEL_WIDTH, max),
    max,
  };
}

export function clampAgentPanelWidth(width: number, workspaceWidth: number) {
  const bounds = agentPanelWidthBounds(workspaceWidth);
  return Math.round(Math.min(Math.max(width, bounds.min), bounds.max));
}

export function agentPanelWidthFromClientX(
  clientX: number,
  workspaceRight: number,
  workspaceWidth: number,
) {
  return clampAgentPanelWidth(workspaceRight - clientX, workspaceWidth);
}

export function parseStoredAgentPanelWidth(value: string | null, workspaceWidth: number) {
  const width = Number(value);

  if (!Number.isFinite(width) || width <= 0) {
    return DEFAULT_AGENT_PANEL_WIDTH;
  }

  return clampAgentPanelWidth(width, workspaceWidth);
}

export function agentPanelWidthForKey(
  key: string,
  currentWidth: number,
  workspaceWidth: number,
) {
  if (key === "ArrowLeft") {
    return clampAgentPanelWidth(currentWidth + AGENT_PANEL_RESIZE_STEP, workspaceWidth);
  }

  if (key === "ArrowRight") {
    return clampAgentPanelWidth(currentWidth - AGENT_PANEL_RESIZE_STEP, workspaceWidth);
  }

  const bounds = agentPanelWidthBounds(workspaceWidth);

  if (key === "Home") {
    return bounds.min;
  }

  if (key === "End") {
    return bounds.max;
  }

  return null;
}
