import {
  AGENT_PANEL_WIDTH_STORAGE_KEY,
  DEFAULT_AGENT_PANEL_WIDTH,
  agentPanelWidthBounds,
  agentPanelWidthForKey,
  agentPanelWidthFromClientX,
  clampAgentPanelWidth,
  parseStoredAgentPanelWidth,
} from "./agentPanelResizeModel";
import {
  DEFAULT_SIDEBAR_WIDTH,
  SIDEBAR_WIDTH_STORAGE_KEY,
  clampSidebarWidth,
  parseStoredSidebarWidth,
  sidebarWidthBounds,
  sidebarWidthForKey,
  sidebarWidthFromClientX,
} from "./sidebarResizeModel";
import {
  DEFAULT_TERMINAL_HEIGHT,
  TERMINAL_HEIGHT_STORAGE_KEY,
  clampTerminalHeight,
  parseStoredTerminalHeight,
  terminalHeightBounds,
  terminalHeightForKey,
  terminalHeightFromClientY,
} from "./terminalResizeModel";

export type LayoutResizeTarget = "sidebar" | "agent" | "terminal";

export type LayoutWorkspaceState = {
  sidebarWidth: number;
  agentPanelWidth: number;
  terminalHeight: number;
  activeResize: LayoutResizeTarget | null;
};

export type LayoutRect = {
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

type PointerCaptureTarget = {
  setPointerCapture: (pointerId: number) => void;
  hasPointerCapture: (pointerId: number) => boolean;
  releasePointerCapture: (pointerId: number) => void;
};

export type LayoutWorkspaceControllerOptions = {
  getState: () => LayoutWorkspaceState;
  setState: (state: LayoutWorkspaceState) => void;
  getWorkspaceRect: () => LayoutRect;
  getEditorPaneRect: () => LayoutRect;
  getAgentVisible: () => boolean;
  getEventTarget: () => EventTarget;
  readStoredValue: (key: string) => string | null;
  writeStoredValue: (key: string, value: string) => void;
};

type ActivePointerResize = {
  target: LayoutResizeTarget;
  pointerId: number;
  captureTarget: PointerCaptureTarget | null;
  eventTarget: EventTarget;
  moveListener: EventListener;
  stopListener: EventListener;
  blurListener: EventListener;
};

const AGENT_PANEL_SEPARATOR_WIDTH = 6;
const EDITOR_SEPARATOR_WIDTHS = 12;

export function createLayoutWorkspaceState(): LayoutWorkspaceState {
  return {
    sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
    agentPanelWidth: DEFAULT_AGENT_PANEL_WIDTH,
    terminalHeight: DEFAULT_TERMINAL_HEIGHT,
    activeResize: null,
  };
}

export function createLayoutWorkspaceController(
  options: LayoutWorkspaceControllerOptions,
) {
  let activePointerResize: ActivePointerResize | null = null;
  let mountedEventTarget: EventTarget | null = null;

  function getState() {
    return options.getState();
  }

  function setState(state: LayoutWorkspaceState) {
    options.setState(state);
  }

  function workspaceRect() {
    return options.getWorkspaceRect();
  }

  function editorPaneRect() {
    return options.getEditorPaneRect();
  }

  function sidebarResizeSpaceWidth(state = getState()) {
    const agentAllowance = options.getAgentVisible()
      ? state.agentPanelWidth + AGENT_PANEL_SEPARATOR_WIDTH
      : 0;
    return Math.max(0, workspaceRect().width - agentAllowance);
  }

  function agentPanelResizeSpaceWidth(state = getState()) {
    return Math.max(
      0,
      workspaceRect().width - state.sidebarWidth - EDITOR_SEPARATOR_WIDTHS,
    );
  }

  function sidebarBounds() {
    return sidebarWidthBounds(sidebarResizeSpaceWidth());
  }

  function agentBounds() {
    return agentPanelWidthBounds(agentPanelResizeSpaceWidth());
  }

  function terminalBounds() {
    return terminalHeightBounds(editorPaneRect().height);
  }

  function restore() {
    const initial = getState();
    const workspaceWidth = workspaceRect().width;
    let sidebarWidth = clampSidebarWidth(
      parseStoredSidebarWidth(
        readStoredValue(SIDEBAR_WIDTH_STORAGE_KEY),
        workspaceWidth,
      ),
      workspaceWidth,
    );
    let agentPanelWidth = clampAgentPanelWidth(
      parseStoredAgentPanelWidth(
        readStoredValue(AGENT_PANEL_WIDTH_STORAGE_KEY),
        Math.max(0, workspaceWidth - sidebarWidth - EDITOR_SEPARATOR_WIDTHS),
      ),
      Math.max(0, workspaceWidth - sidebarWidth - EDITOR_SEPARATOR_WIDTHS),
    );

    if (options.getAgentVisible()) {
      sidebarWidth = clampSidebarWidth(
        sidebarWidth,
        Math.max(
          0,
          workspaceWidth - agentPanelWidth - AGENT_PANEL_SEPARATOR_WIDTH,
        ),
      );
      agentPanelWidth = clampAgentPanelWidth(
        agentPanelWidth,
        Math.max(0, workspaceWidth - sidebarWidth - EDITOR_SEPARATOR_WIDTHS),
      );
    }

    const editorHeight = editorPaneRect().height;
    const terminalHeight = clampTerminalHeight(
      parseStoredTerminalHeight(
        readStoredValue(TERMINAL_HEIGHT_STORAGE_KEY),
        editorHeight,
      ),
      editorHeight,
    );

    setState({
      ...initial,
      sidebarWidth,
      agentPanelWidth,
      terminalHeight,
    });
  }

  function mount() {
    if (mountedEventTarget) {
      return;
    }

    restore();
    mountedEventTarget = options.getEventTarget();
    mountedEventTarget.addEventListener("resize", handleViewportResize);
  }

  function reconcile() {
    const current = getState();
    const workspaceWidth = workspaceRect().width;
    let sidebarWidth = current.sidebarWidth;
    let agentPanelWidth = current.agentPanelWidth;

    if (options.getAgentVisible()) {
      agentPanelWidth = clampAgentPanelWidth(
        agentPanelWidth,
        Math.max(0, workspaceWidth - sidebarWidth - EDITOR_SEPARATOR_WIDTHS),
      );
      sidebarWidth = clampSidebarWidth(
        sidebarWidth,
        Math.max(
          0,
          workspaceWidth - agentPanelWidth - AGENT_PANEL_SEPARATOR_WIDTH,
        ),
      );
    } else {
      sidebarWidth = clampSidebarWidth(sidebarWidth, workspaceWidth);
    }

    const terminalHeight = clampTerminalHeight(
      current.terminalHeight,
      editorPaneRect().height,
    );
    if (
      sidebarWidth === current.sidebarWidth &&
      agentPanelWidth === current.agentPanelWidth &&
      terminalHeight === current.terminalHeight
    ) {
      return false;
    }

    setState({
      ...current,
      sidebarWidth,
      agentPanelWidth,
      terminalHeight,
    });
    return true;
  }

  function handleViewportResize() {
    reconcile();
  }

  function startSidebarResize(event: PointerEvent) {
    return startPointerResize("sidebar", event);
  }

  function startAgentResize(event: PointerEvent) {
    return startPointerResize("agent", event);
  }

  function startTerminalResize(event: PointerEvent) {
    return startPointerResize("terminal", event);
  }

  function startPointerResize(target: LayoutResizeTarget, event: PointerEvent) {
    if (event.button !== 0 || activePointerResize) {
      return false;
    }

    event.preventDefault();
    applyPointerPosition(target, event.clientX, event.clientY);

    const pointerId = event.pointerId;
    const captureTarget = asPointerCaptureTarget(event.currentTarget);
    try {
      captureTarget?.setPointerCapture(pointerId);
    } catch {
      // Window-level listeners still keep the resize usable without capture.
    }

    const eventTarget = options.getEventTarget();
    const moveListener: EventListener = (moveEvent) => {
      const pointerEvent = moveEvent as PointerEvent;
      if (pointerEvent.pointerId !== pointerId) {
        return;
      }
      applyPointerPosition(target, pointerEvent.clientX, pointerEvent.clientY);
    };
    const stopListener: EventListener = (endEvent) => {
      if ((endEvent as PointerEvent).pointerId !== pointerId) {
        return;
      }
      finishPointerResize(true);
    };
    const blurListener: EventListener = () => {
      finishPointerResize(true);
    };

    activePointerResize = {
      target,
      pointerId,
      captureTarget,
      eventTarget,
      moveListener,
      stopListener,
      blurListener,
    };
    setState({ ...getState(), activeResize: target });
    eventTarget.addEventListener("pointermove", moveListener);
    eventTarget.addEventListener("pointerup", stopListener);
    eventTarget.addEventListener("pointercancel", stopListener);
    eventTarget.addEventListener("blur", blurListener);
    return true;
  }

  function applyPointerPosition(
    target: LayoutResizeTarget,
    clientX: number,
    clientY: number,
  ) {
    const current = getState();
    switch (target) {
      case "sidebar": {
        const rect = workspaceRect();
        const sidebarWidth = sidebarWidthFromClientX(
          clientX,
          rect.left,
          sidebarResizeSpaceWidth(current),
        );
        if (sidebarWidth !== current.sidebarWidth) {
          setState({ ...current, sidebarWidth });
          if (options.getAgentVisible()) {
            reconcile();
          }
        }
        return;
      }
      case "agent": {
        const rect = workspaceRect();
        const agentPanelWidth = agentPanelWidthFromClientX(
          clientX,
          rect.right,
          agentPanelResizeSpaceWidth(current),
        );
        if (agentPanelWidth !== current.agentPanelWidth) {
          setState({ ...current, agentPanelWidth });
        }
        return;
      }
      case "terminal": {
        const rect = editorPaneRect();
        const terminalHeight = terminalHeightFromClientY(
          clientY,
          rect.bottom,
          rect.height,
        );
        if (terminalHeight !== current.terminalHeight) {
          setState({ ...current, terminalHeight });
        }
      }
    }
  }

  function finishPointerResize(persist: boolean) {
    const active = activePointerResize;
    if (!active) {
      return false;
    }

    activePointerResize = null;
    active.eventTarget.removeEventListener("pointermove", active.moveListener);
    active.eventTarget.removeEventListener("pointerup", active.stopListener);
    active.eventTarget.removeEventListener("pointercancel", active.stopListener);
    active.eventTarget.removeEventListener("blur", active.blurListener);
    try {
      if (active.captureTarget?.hasPointerCapture(active.pointerId)) {
        active.captureTarget.releasePointerCapture(active.pointerId);
      }
    } catch {
      // The separator may already have left the document during teardown.
    }
    setState({ ...getState(), activeResize: null });
    if (persist) {
      persistTarget(active.target);
    }
    return true;
  }

  function handleSidebarKeydown(event: KeyboardEvent) {
    const current = getState();
    const sidebarWidth = sidebarWidthForKey(
      event.key,
      current.sidebarWidth,
      sidebarResizeSpaceWidth(current),
    );
    return applyKeyboardSize(event, "sidebar", sidebarWidth);
  }

  function handleAgentKeydown(event: KeyboardEvent) {
    const current = getState();
    const agentPanelWidth = agentPanelWidthForKey(
      event.key,
      current.agentPanelWidth,
      agentPanelResizeSpaceWidth(current),
    );
    return applyKeyboardSize(event, "agent", agentPanelWidth);
  }

  function handleTerminalKeydown(event: KeyboardEvent) {
    const current = getState();
    const terminalHeight = terminalHeightForKey(
      event.key,
      current.terminalHeight,
      editorPaneRect().height,
    );
    return applyKeyboardSize(event, "terminal", terminalHeight);
  }

  function applyKeyboardSize(
    event: KeyboardEvent,
    target: LayoutResizeTarget,
    value: number | null,
  ) {
    if (value === null || activePointerResize) {
      return false;
    }

    event.preventDefault();
    const current = getState();
    switch (target) {
      case "sidebar":
        setState({ ...current, sidebarWidth: value });
        if (options.getAgentVisible()) {
          reconcile();
        }
        break;
      case "agent":
        setState({ ...current, agentPanelWidth: value });
        break;
      case "terminal":
        setState({ ...current, terminalHeight: value });
        break;
    }
    persistTarget(target);
    return true;
  }

  function persistTarget(target: LayoutResizeTarget) {
    const state = getState();
    try {
      switch (target) {
        case "sidebar":
          options.writeStoredValue(
            SIDEBAR_WIDTH_STORAGE_KEY,
            String(state.sidebarWidth),
          );
          break;
        case "agent":
          options.writeStoredValue(
            AGENT_PANEL_WIDTH_STORAGE_KEY,
            String(state.agentPanelWidth),
          );
          break;
        case "terminal":
          options.writeStoredValue(
            TERMINAL_HEIGHT_STORAGE_KEY,
            String(state.terminalHeight),
          );
          break;
      }
    } catch {
      // The in-memory size remains valid when storage is unavailable.
    }
  }

  function readStoredValue(key: string) {
    try {
      return options.readStoredValue(key);
    } catch {
      return null;
    }
  }

  function dispose() {
    finishPointerResize(true);
    mountedEventTarget?.removeEventListener("resize", handleViewportResize);
    mountedEventTarget = null;
  }

  return {
    mount,
    reconcile,
    dispose,
    sidebarBounds,
    agentBounds,
    terminalBounds,
    startSidebarResize,
    startAgentResize,
    startTerminalResize,
    handleSidebarKeydown,
    handleAgentKeydown,
    handleTerminalKeydown,
  };
}

function asPointerCaptureTarget(value: EventTarget | null) {
  if (
    value &&
    "setPointerCapture" in value &&
    "hasPointerCapture" in value &&
    "releasePointerCapture" in value
  ) {
    return value as PointerCaptureTarget;
  }
  return null;
}
