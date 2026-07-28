import { describe, expect, it } from "vitest";
import {
  DEFAULT_AGENT_PANEL_WIDTH,
  MAX_AGENT_PANEL_WIDTH,
  MIN_AGENT_PANEL_WIDTH,
  agentPanelWidthBounds,
  agentPanelWidthForKey,
  agentPanelWidthFromClientX,
  clampAgentPanelWidth,
  parseStoredAgentPanelWidth,
} from "./agentPanelResizeModel";

describe("agentPanelResizeModel", () => {
  it("keeps the Codex panel width within workspace and configured limits", () => {
    expect(agentPanelWidthBounds(1400)).toEqual({
      min: MIN_AGENT_PANEL_WIDTH,
      max: MAX_AGENT_PANEL_WIDTH,
    });
    expect(agentPanelWidthBounds(520)).toEqual({
      min: MIN_AGENT_PANEL_WIDTH,
      max: 260,
    });
    expect(clampAgentPanelWidth(120, 1400)).toBe(MIN_AGENT_PANEL_WIDTH);
    expect(clampAgentPanelWidth(900, 1400)).toBe(MAX_AGENT_PANEL_WIDTH);
    expect(clampAgentPanelWidth(333.6, 1400)).toBe(334);
  });

  it("converts pointer and keyboard input into clamped widths", () => {
    expect(agentPanelWidthFromClientX(900, 1200, 1400)).toBe(300);
    expect(agentPanelWidthFromClientX(1180, 1200, 1400)).toBe(MIN_AGENT_PANEL_WIDTH);
    expect(agentPanelWidthForKey("ArrowLeft", 340, 1400)).toBe(356);
    expect(agentPanelWidthForKey("ArrowRight", 340, 1400)).toBe(324);
    expect(agentPanelWidthForKey("Home", 340, 1400)).toBe(MIN_AGENT_PANEL_WIDTH);
    expect(agentPanelWidthForKey("End", 340, 1400)).toBe(MAX_AGENT_PANEL_WIDTH);
    expect(agentPanelWidthForKey("Enter", 340, 1400)).toBeNull();
  });

  it("parses stored widths conservatively", () => {
    expect(parseStoredAgentPanelWidth("420", 1400)).toBe(420);
    expect(parseStoredAgentPanelWidth("bad", 1400)).toBe(DEFAULT_AGENT_PANEL_WIDTH);
    expect(parseStoredAgentPanelWidth(null, 1400)).toBe(DEFAULT_AGENT_PANEL_WIDTH);
    expect(parseStoredAgentPanelWidth("9999", 1400)).toBe(MAX_AGENT_PANEL_WIDTH);
  });
});
