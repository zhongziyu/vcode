import { describe, expect, it } from "vitest";
import {
  applyTerminalPanelSnapshot,
  closeTerminalPanel,
  createTerminalPanelState,
  isTerminalCopyShortcut,
  isTerminalToggleShortcut,
  markTerminalPanelFailed,
  markTerminalPanelRunning,
  markTerminalPanelStarting,
  markTerminalPanelStopped,
  openTerminalPanel,
  syncTerminalPanelConnection,
  terminalPanelBodyLine,
  toggleTerminalPanel,
  updateTerminalPanelProcessTitle,
} from "./terminalPanelModel";

const connected = {
  connectionId: "conn-1",
  hostAlias: "dev",
};

describe("terminalPanelModel", () => {
  it("starts closed and disconnected", () => {
    const state = createTerminalPanelState();

    expect(state).toEqual({
      open: false,
      connectionId: "",
      hostAlias: "",
      terminalId: "",
      processTitle: "",
      status: "notConnected",
      message: "Not connected",
      focusRequest: 0,
      generation: 0,
    });
    expect(terminalPanelBodyLine(state)).toBe("Not connected");
  });

  it("opens and focuses with the current connection", () => {
    const opened = openTerminalPanel(createTerminalPanelState(), connected);

    expect(opened).toMatchObject({
      open: true,
      connectionId: "conn-1",
      hostAlias: "dev",
      status: "ready",
      message: "Ready: dev",
      focusRequest: 1,
      generation: 1,
    });
    expect(terminalPanelBodyLine(opened)).toBe("remote:dev$");
  });

  it("toggles open and closed without changing the connection", () => {
    const opened = toggleTerminalPanel(createTerminalPanelState(), connected);
    const closed = toggleTerminalPanel(opened, connected);

    expect(opened.open).toBe(true);
    expect(closed.open).toBe(false);
    expect(closed.connectionId).toBe("conn-1");
    expect(closed.focusRequest).toBe(1);
  });

  it("resets terminal identity when the connection changes or disconnects", () => {
    const running = updateTerminalPanelProcessTitle(
      markTerminalPanelRunning(
        openTerminalPanel(createTerminalPanelState(), connected),
        "term-1",
      ),
      "zsh",
    );
    const changed = syncTerminalPanelConnection(running, {
      connectionId: "conn-2",
      hostAlias: "prod",
    });
    const disconnected = syncTerminalPanelConnection(changed, {
      connectionId: "",
      hostAlias: "",
    });

    expect(changed).toMatchObject({
      connectionId: "conn-2",
      hostAlias: "prod",
      terminalId: "",
      processTitle: "",
      status: "ready",
      message: "Ready: prod",
      generation: 2,
    });
    expect(disconnected).toMatchObject({
      connectionId: "",
      hostAlias: "",
      terminalId: "",
      processTitle: "",
      status: "notConnected",
      message: "Not connected",
      generation: 3,
    });
  });

  it("tracks terminal lifecycle states", () => {
    const ready = openTerminalPanel(createTerminalPanelState(), connected);
    const starting = markTerminalPanelStarting(ready);
    const running = updateTerminalPanelProcessTitle(
      markTerminalPanelRunning(starting, "term-1"),
      "zsh",
    );
    const stopped = markTerminalPanelStopped(running, "Exited");
    const failed = markTerminalPanelFailed(ready, "Could not start terminal");

    expect(starting).toMatchObject({
      status: "starting",
      message: "Starting: dev",
    });
    expect(running).toMatchObject({
      terminalId: "term-1",
      status: "running",
      message: "Connected: dev",
    });
    expect(stopped).toMatchObject({
      terminalId: "",
      processTitle: "",
      status: "stopped",
      message: "Exited",
    });
    expect(failed).toMatchObject({
      terminalId: "",
      processTitle: "",
      status: "failed",
      message: "Could not start terminal",
    });
  });

  it("extracts short process titles from terminal title changes", () => {
    const running = markTerminalPanelRunning(
      openTerminalPanel(createTerminalPanelState(), connected),
      "term-1",
    );
    const zsh = updateTerminalPanelProcessTitle(running, "zsh");
    const tmux = updateTerminalPanelProcessTitle(zsh, "tmux: zsh");
    const ignored = updateTerminalPanelProcessTitle(tmux, "zzy@dev: ~/project");

    expect(zsh.processTitle).toBe("zsh");
    expect(tmux.processTitle).toBe("tmux");
    expect(ignored.processTitle).toBe("tmux");
  });

  it("keeps the default terminal title when title changes do not identify a process", () => {
    const running = markTerminalPanelRunning(
      openTerminalPanel(createTerminalPanelState(), connected),
      "term-1",
    );
    const titled = updateTerminalPanelProcessTitle(running, "zzy@dev: ~/project");

    expect(titled).toBe(running);
    expect(titled.processTitle).toBe("");
  });

  it("applies backend terminal snapshots", () => {
    const ready = openTerminalPanel(createTerminalPanelState(), connected);
    const running = applyTerminalPanelSnapshot(ready, {
      terminalId: "term-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      phase: "running",
      message: "Connected: dev",
    });
    const stopped = applyTerminalPanelSnapshot(running, {
      terminalId: "term-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      phase: "stopped",
      message: "Exited",
    });

    expect(running).toMatchObject({
      terminalId: "term-1",
      status: "running",
      message: "Connected: dev",
    });
    expect(stopped).toMatchObject({
      terminalId: "",
      status: "stopped",
      message: "Exited",
    });
  });

  it("reopens stopped terminals as ready for a fresh backend session", () => {
    const running = markTerminalPanelRunning(
      openTerminalPanel(createTerminalPanelState(), connected),
      "term-1",
    );
    const stopped = closeTerminalPanel(markTerminalPanelStopped(running, "Exited"));
    const reopened = openTerminalPanel(stopped, connected);

    expect(reopened).toMatchObject({
      open: true,
      terminalId: "",
      status: "ready",
      message: "Ready: dev",
    });
    expect(reopened.generation).toBeGreaterThan(stopped.generation);
  });

  it("does not start a terminal when disconnected", () => {
    const starting = markTerminalPanelStarting(createTerminalPanelState());

    expect(starting).toMatchObject({
      status: "notConnected",
      message: "Not connected",
    });
  });

  it("detects Ctrl/Cmd Backquote shortcuts", () => {
    expect(
      isTerminalToggleShortcut({
        key: "`",
        code: "Backquote",
        ctrlKey: true,
        metaKey: false,
        altKey: false,
      }),
    ).toBe(true);
    expect(
      isTerminalToggleShortcut({
        key: "Dead",
        code: "Backquote",
        ctrlKey: false,
        metaKey: true,
        altKey: false,
      }),
    ).toBe(true);
    expect(
      isTerminalToggleShortcut({
        key: "`",
        code: "Backquote",
        ctrlKey: true,
        metaKey: false,
        altKey: true,
      }),
    ).toBe(false);
    expect(
      isTerminalToggleShortcut({
        key: "s",
        code: "KeyS",
        ctrlKey: true,
        metaKey: false,
        altKey: false,
      }),
    ).toBe(false);
  });

  it("detects copy shortcuts for selected terminal text", () => {
    expect(
      isTerminalCopyShortcut({
        key: "C",
        code: "KeyC",
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        shiftKey: true,
      }),
    ).toBe(true);
    expect(
      isTerminalCopyShortcut({
        key: "c",
        code: "KeyC",
        ctrlKey: false,
        metaKey: true,
        altKey: false,
        shiftKey: true,
      }),
    ).toBe(true);
    expect(
      isTerminalCopyShortcut({
        key: "c",
        code: "KeyC",
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        shiftKey: false,
      }),
    ).toBe(false);
    expect(
      isTerminalCopyShortcut({
        key: "c",
        code: "KeyC",
        ctrlKey: true,
        metaKey: false,
        altKey: true,
        shiftKey: true,
      }),
    ).toBe(false);
  });

  it("leaves already closed panels unchanged", () => {
    const state = createTerminalPanelState();

    expect(closeTerminalPanel(state)).toBe(state);
  });
});
