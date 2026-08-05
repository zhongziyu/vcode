import { describe, expect, it } from "vitest";
import {
  AGENT_PANEL_WIDTH_STORAGE_KEY,
  DEFAULT_AGENT_PANEL_WIDTH,
} from "./agentPanelResizeModel";
import {
  SIDEBAR_WIDTH_STORAGE_KEY,
} from "./sidebarResizeModel";
import {
  TERMINAL_HEIGHT_STORAGE_KEY,
} from "./terminalResizeModel";
import {
  createLayoutWorkspaceController,
  createLayoutWorkspaceState,
  type LayoutRect,
  type LayoutWorkspaceState,
} from "./layoutWorkspaceController";

class FakeEventTarget extends EventTarget {
  listenerCount(type: string) {
    return this.listeners.get(type)?.size ?? 0;
  }

  override addEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: AddEventListenerOptions | boolean,
  ) {
    super.addEventListener(type, callback, options);
    if (!callback) {
      return;
    }
    const listeners = this.listeners.get(type) ?? new Set();
    listeners.add(callback);
    this.listeners.set(type, listeners);
  }

  override removeEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: EventListenerOptions | boolean,
  ) {
    super.removeEventListener(type, callback, options);
    if (callback) {
      this.listeners.get(type)?.delete(callback);
    }
  }

  private listeners = new Map<
    string,
    Set<EventListenerOrEventListenerObject>
  >();
}

function pointerEvent({
  button = 0,
  clientX = 0,
  clientY = 0,
  pointerId = 1,
  currentTarget = null,
}: {
  button?: number;
  clientX?: number;
  clientY?: number;
  pointerId?: number;
  currentTarget?: EventTarget | null;
} = {}) {
  let prevented = false;
  return {
    button,
    clientX,
    clientY,
    pointerId,
    currentTarget,
    preventDefault: () => {
      prevented = true;
    },
    get prevented() {
      return prevented;
    },
  } as PointerEvent & { readonly prevented: boolean };
}

function keyboardEvent(key: string) {
  let prevented = false;
  return {
    key,
    preventDefault: () => {
      prevented = true;
    },
    get prevented() {
      return prevented;
    },
  } as KeyboardEvent & { readonly prevented: boolean };
}

function dispatchedPointerEvent(type: string, values: Partial<PointerEvent>) {
  const event = new Event(type);
  Object.assign(event, values);
  return event;
}

function harness({
  stored = {},
  storageThrows = false,
}: {
  stored?: Record<string, string>;
  storageThrows?: boolean;
} = {}) {
  let state = createLayoutWorkspaceState();
  let agentVisible = false;
  let workspaceRect: LayoutRect = {
    left: 100,
    right: 1300,
    bottom: 900,
    width: 1200,
    height: 800,
  };
  let editorRect: LayoutRect = {
    left: 380,
    right: 1300,
    bottom: 850,
    width: 920,
    height: 700,
  };
  const eventTarget = new FakeEventTarget();
  const storage = new Map(Object.entries(stored));
  const writes: Array<[string, string]> = [];
  const controller = createLayoutWorkspaceController({
    getState: () => state,
    setState: (next) => {
      state = next;
    },
    getWorkspaceRect: () => workspaceRect,
    getEditorPaneRect: () => editorRect,
    getAgentVisible: () => agentVisible,
    getEventTarget: () => eventTarget,
    readStoredValue: (key) => {
      if (storageThrows) {
        throw new Error("storage unavailable");
      }
      return storage.get(key) ?? null;
    },
    writeStoredValue: (key, value) => {
      if (storageThrows) {
        throw new Error("storage unavailable");
      }
      writes.push([key, value]);
      storage.set(key, value);
    },
  });

  return {
    controller,
    eventTarget,
    storage,
    writes,
    get state(): LayoutWorkspaceState {
      return state;
    },
    set state(next: LayoutWorkspaceState) {
      state = next;
    },
    set agentVisible(visible: boolean) {
      agentVisible = visible;
    },
    set workspaceRect(rect: LayoutRect) {
      workspaceRect = rect;
    },
    set editorRect(rect: LayoutRect) {
      editorRect = rect;
    },
  };
}

describe("layoutWorkspaceController", () => {
  it("restores all persisted sizes once when mounted", () => {
    const app = harness({
      stored: {
        [SIDEBAR_WIDTH_STORAGE_KEY]: "360",
        [AGENT_PANEL_WIDTH_STORAGE_KEY]: "420",
        [TERMINAL_HEIGHT_STORAGE_KEY]: "300",
      },
    });

    app.controller.mount();
    app.controller.mount();

    expect(app.state).toEqual({
      sidebarWidth: 360,
      agentPanelWidth: 420,
      terminalHeight: 300,
      activeResize: null,
    });
    expect(app.eventTarget.listenerCount("resize")).toBe(1);
  });

  it("falls back to clamped defaults when storage is unavailable", () => {
    const app = harness({ storageThrows: true });
    app.workspaceRect = {
      left: 0,
      right: 360,
      bottom: 500,
      width: 360,
      height: 500,
    };
    app.editorRect = {
      left: 140,
      right: 360,
      bottom: 450,
      width: 220,
      height: 180,
    };

    app.controller.mount();

    expect(app.state.sidebarWidth).toBe(140);
    expect(app.state.agentPanelWidth).toBe(260);
    expect(app.state.terminalHeight).toBe(80);
  });

  it("tracks one sidebar pointer and persists only when it ends", () => {
    const app = harness();
    const captured = new Set<number>();
    const separator = Object.assign(new EventTarget(), {
      setPointerCapture: (pointerId: number) => captured.add(pointerId),
      hasPointerCapture: (pointerId: number) => captured.has(pointerId),
      releasePointerCapture: (pointerId: number) => captured.delete(pointerId),
    });
    const start = pointerEvent({
      clientX: 500,
      pointerId: 7,
      currentTarget: separator,
    });

    expect(app.controller.startSidebarResize(start)).toBe(true);
    expect(start.prevented).toBe(true);
    expect(app.state.sidebarWidth).toBe(400);
    expect(app.state.activeResize).toBe("sidebar");
    expect(captured.has(7)).toBe(true);
    expect(app.writes).toEqual([]);

    app.eventTarget.dispatchEvent(dispatchedPointerEvent("pointermove", {
      clientX: 600,
      clientY: 0,
      pointerId: 8,
    }));
    expect(app.state.sidebarWidth).toBe(400);
    app.eventTarget.dispatchEvent(dispatchedPointerEvent("pointerup", {
      pointerId: 8,
    }));
    expect(app.state.activeResize).toBe("sidebar");

    app.eventTarget.dispatchEvent(dispatchedPointerEvent("pointermove", {
      clientX: 620,
      clientY: 0,
      pointerId: 7,
    }));
    expect(app.state.sidebarWidth).toBe(520);
    app.eventTarget.dispatchEvent(dispatchedPointerEvent("pointerup", {
      pointerId: 7,
    }));

    expect(app.state.activeResize).toBeNull();
    expect(captured.has(7)).toBe(false);
    expect(app.writes.at(-1)).toEqual([SIDEBAR_WIDTH_STORAGE_KEY, "520"]);
    expect(app.eventTarget.listenerCount("pointermove")).toBe(0);
  });

  it("rejects secondary buttons and concurrent pointer resizes", () => {
    const app = harness();
    expect(app.controller.startSidebarResize(pointerEvent({ button: 2 }))).toBe(false);
    expect(app.controller.startSidebarResize(pointerEvent({ pointerId: 1 }))).toBe(true);
    expect(app.controller.startTerminalResize(pointerEvent({ pointerId: 2 }))).toBe(false);
    expect(app.state.activeResize).toBe("sidebar");

    app.eventTarget.dispatchEvent(new Event("blur"));
    expect(app.state.activeResize).toBeNull();
    expect(app.eventTarget.listenerCount("blur")).toBe(0);
  });

  it("reconciles the Agent panel while the sidebar grows", () => {
    const app = harness();
    app.agentVisible = true;
    const start = pointerEvent({ clientX: 800, pointerId: 4 });

    app.controller.startSidebarResize(start);

    expect(app.state.sidebarWidth).toBe(614);
    expect(app.state.agentPanelWidth).toBe(260);
  });

  it("handles keyboard sizes and ignores unrelated keys", () => {
    const app = harness();
    const sidebarKey = keyboardEvent("ArrowRight");
    const terminalKey = keyboardEvent("Home");
    const ignoredKey = keyboardEvent("Enter");

    expect(app.controller.handleSidebarKeydown(sidebarKey)).toBe(true);
    expect(app.controller.handleTerminalKeydown(terminalKey)).toBe(true);
    expect(app.controller.handleAgentKeydown(ignoredKey)).toBe(false);

    expect(sidebarKey.prevented).toBe(true);
    expect(terminalKey.prevented).toBe(true);
    expect(ignoredKey.prevented).toBe(false);
    expect(app.state.sidebarWidth).toBe(296);
    expect(app.state.terminalHeight).toBe(80);
    expect(app.writes).toContainEqual([SIDEBAR_WIDTH_STORAGE_KEY, "296"]);
    expect(app.writes).toContainEqual([TERMINAL_HEIGHT_STORAGE_KEY, "80"]);
  });

  it("reconciles visible panes after viewport dimensions shrink", () => {
    const app = harness();
    app.controller.mount();
    app.agentVisible = true;
    app.state = {
      sidebarWidth: 500,
      agentPanelWidth: 500,
      terminalHeight: 500,
      activeResize: null,
    };
    app.workspaceRect = {
      left: 0,
      right: 900,
      bottom: 600,
      width: 900,
      height: 600,
    };
    app.editorRect = {
      left: 300,
      right: 600,
      bottom: 550,
      width: 300,
      height: 400,
    };

    app.eventTarget.dispatchEvent(new Event("resize"));

    expect(app.state.agentPanelWidth).toBe(260);
    expect(app.state.sidebarWidth).toBe(394);
    expect(app.state.terminalHeight).toBe(280);
    expect(app.controller.reconcile()).toBe(false);
  });

  it("disposes window and active pointer listeners", () => {
    const app = harness();
    app.controller.mount();
    app.controller.startAgentResize(pointerEvent({ pointerId: 3, clientX: 900 }));

    app.controller.dispose();

    expect(app.state.activeResize).toBeNull();
    expect(app.eventTarget.listenerCount("resize")).toBe(0);
    expect(app.eventTarget.listenerCount("pointermove")).toBe(0);
    expect(app.writes.at(-1)?.[0]).toBe(AGENT_PANEL_WIDTH_STORAGE_KEY);
  });

  it("keeps in-memory resizing functional when persistence fails", () => {
    const app = harness({ storageThrows: true });
    const key = keyboardEvent("ArrowUp");

    expect(app.controller.handleTerminalKeydown(key)).toBe(true);
    expect(app.state.terminalHeight).toBe(236);
    expect(key.prevented).toBe(true);
    expect(app.state.agentPanelWidth).toBe(DEFAULT_AGENT_PANEL_WIDTH);
  });
});
