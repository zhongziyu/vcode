import { describe, expect, it, vi } from "vitest";
import type {
  AgentExit,
  DeleteTaskSnapshot,
  DownloadTaskSnapshot,
  TerminalExit,
} from "../api/api";
import {
  createAppLifecycleController,
  type AppLifecycleCloseEvent,
  type AppLifecycleDisposer,
  type AppLifecycleListenEvent,
} from "./appLifecycleController";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function settle() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function keyboardEvent(values: {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}) {
  const event = new Event("keydown", { cancelable: true });
  Object.assign(event, {
    code: values.code ?? "",
    ctrlKey: values.ctrlKey ?? false,
    metaKey: values.metaKey ?? false,
    altKey: values.altKey ?? false,
    shiftKey: false,
  });
  Object.defineProperty(event, "key", { value: values.key });
  return event;
}

function closeEvent() {
  return {
    preventDefault: vi.fn(),
  } satisfies AppLifecycleCloseEvent;
}

function harness() {
  const eventTarget = new EventTarget();
  const eventHandlers = new Map<string, (payload: unknown) => void>();
  const eventUnlistens = new Map<string, ReturnType<typeof vi.fn>>();
  const pendingRegistrations = new Map<
    string,
    ReturnType<typeof deferred<AppLifecycleDisposer>>
  >();
  let closeHandler: ((event: AppLifecycleCloseEvent) => void | Promise<void>) | null = null;
  let downloadsPanelOpen = false;
  let downloadsPanelTarget: boolean | null = false;
  let dirtySessions = false;
  const statuses: string[] = [];

  const listenEvent: AppLifecycleListenEvent = async <Payload>(
    eventName: string,
    onPayload: (payload: Payload) => void,
  ) => {
    eventHandlers.set(eventName, onPayload as (payload: unknown) => void);
    const pending = pendingRegistrations.get(eventName);
    if (pending) {
      return pending.promise;
    }
    const unlisten = vi.fn();
    eventUnlistens.set(eventName, unlisten);
    return unlisten;
  };

  const closeUnlisten = vi.fn();
  const destroyWindow = vi.fn(async () => {});
  const appWindow = {
    onCloseRequested: vi.fn(async (
      handler: (event: AppLifecycleCloseEvent) => void | Promise<void>,
    ) => {
      closeHandler = handler;
      return closeUnlisten;
    }),
    destroy: destroyWindow,
  };
  const closeDownloadsPanel = vi.fn(() => {
    downloadsPanelOpen = false;
  });
  const toggleTerminalPanel = vi.fn();
  const saveActiveFile = vi.fn();
  const onDeleteTaskProgress = vi.fn();
  const onDownloadTaskProgress = vi.fn();
  const onTerminalExit = vi.fn();
  const onAgentExit = vi.fn();
  const syncActiveEditorLiveText = vi.fn();
  const resolveDirtyBeforeClose = vi.fn(async () => false);
  const initializeConnection = vi.fn(async () => {});
  const mountLayout = vi.fn();
  const disposeResources = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
  const controller = createAppLifecycleController({
    eventTarget,
    listenEvent,
    getAppWindow: () => appWindow,
    getDownloadsPanelOpen: () => downloadsPanelOpen,
    isDownloadsPanelEventTarget: () => downloadsPanelTarget,
    closeDownloadsPanel,
    toggleTerminalPanel,
    saveActiveFile,
    onDeleteTaskProgress,
    onDownloadTaskProgress,
    onTerminalExit,
    onAgentExit,
    syncActiveEditorLiveText,
    hasDirtySessions: () => dirtySessions,
    resolveDirtyBeforeClose,
    initializeConnection,
    mountLayout,
    disposeResources,
    setStatus: (message) => statuses.push(message),
    errorMessage: (error) => error instanceof Error ? error.message : String(error),
  });

  return {
    controller,
    eventTarget,
    eventHandlers,
    eventUnlistens,
    closeUnlisten,
    destroyWindow,
    get closeHandler() {
      return closeHandler;
    },
    set downloadsPanelOpen(next: boolean) {
      downloadsPanelOpen = next;
    },
    set downloadsPanelTarget(next: boolean | null) {
      downloadsPanelTarget = next;
    },
    set dirtySessions(next: boolean) {
      dirtySessions = next;
    },
    deferRegistration(eventName: string) {
      const pending = deferred<AppLifecycleDisposer>();
      pendingRegistrations.set(eventName, pending);
      return pending;
    },
    statuses,
    closeDownloadsPanel,
    toggleTerminalPanel,
    saveActiveFile,
    onDeleteTaskProgress,
    onDownloadTaskProgress,
    onTerminalExit,
    onAgentExit,
    syncActiveEditorLiveText,
    resolveDirtyBeforeClose,
    initializeConnection,
    mountLayout,
    disposeResources,
  };
}

describe("appLifecycleController", () => {
  it("mounts once, initializes the connection, and disposes all resources once", async () => {
    const app = harness();

    const firstDispose = app.controller.mount();
    const secondDispose = app.controller.mount();
    await settle();

    expect(secondDispose).toBe(firstDispose);
    expect(app.mountLayout).toHaveBeenCalledOnce();
    expect(app.initializeConnection).toHaveBeenCalledOnce();
    expect(app.eventHandlers.size).toBe(4);

    firstDispose();
    secondDispose();

    expect(app.closeUnlisten).toHaveBeenCalledOnce();
    expect([...app.eventUnlistens.values()].every(
      (unlisten) => unlisten.mock.calls.length === 1,
    )).toBe(true);
    expect(app.disposeResources.every(
      (disposeResource) => disposeResource.mock.calls.length === 1,
    )).toBe(true);
  });

  it("routes global keyboard shortcuts with their existing priority", () => {
    const app = harness();
    app.controller.mount();
    app.downloadsPanelOpen = true;

    app.eventTarget.dispatchEvent(keyboardEvent({ key: "Escape" }));
    expect(app.closeDownloadsPanel).toHaveBeenCalledOnce();

    const terminalEvent = keyboardEvent({
      key: "`",
      code: "Backquote",
      ctrlKey: true,
    });
    app.eventTarget.dispatchEvent(terminalEvent);
    expect(terminalEvent.defaultPrevented).toBe(true);
    expect(app.toggleTerminalPanel).toHaveBeenCalledOnce();

    const saveEvent = keyboardEvent({ key: "s", ctrlKey: true });
    app.eventTarget.dispatchEvent(saveEvent);
    expect(saveEvent.defaultPrevented).toBe(true);
    expect(app.saveActiveFile).toHaveBeenCalledOnce();
  });

  it("closes Downloads only for a known outside pointer target", () => {
    const app = harness();
    app.controller.mount();
    app.downloadsPanelOpen = true;

    app.downloadsPanelTarget = null;
    app.eventTarget.dispatchEvent(new Event("pointerdown"));
    app.downloadsPanelTarget = true;
    app.eventTarget.dispatchEvent(new Event("pointerdown"));
    expect(app.closeDownloadsPanel).not.toHaveBeenCalled();

    app.downloadsPanelTarget = false;
    app.eventTarget.dispatchEvent(new Event("pointerdown"));
    expect(app.closeDownloadsPanel).toHaveBeenCalledOnce();
  });

  it("routes Tauri progress and process-exit payloads", async () => {
    const app = harness();
    app.controller.mount();
    await settle();
    const deleteSnapshot = { taskId: "delete-1" } as DeleteTaskSnapshot;
    const downloadSnapshot = { taskId: "download-1" } as DownloadTaskSnapshot;
    const terminalExit = { terminalId: "terminal-1" } as TerminalExit;
    const agentExit = { agentId: "agent-1" } as AgentExit;

    app.eventHandlers.get("delete_task_progress")?.(deleteSnapshot);
    app.eventHandlers.get("download_task_progress")?.(downloadSnapshot);
    app.eventHandlers.get("terminal_exit")?.(terminalExit);
    app.eventHandlers.get("agent_exit")?.(agentExit);

    expect(app.onDeleteTaskProgress).toHaveBeenCalledWith(deleteSnapshot);
    expect(app.onDownloadTaskProgress).toHaveBeenCalledWith(downloadSnapshot);
    expect(app.onTerminalExit).toHaveBeenCalledWith(terminalExit);
    expect(app.onAgentExit).toHaveBeenCalledWith(agentExit);
  });

  it("immediately unlistens when registration completes after disposal", async () => {
    const app = harness();
    const pending = app.deferRegistration("terminal_exit");
    const lateUnlisten = vi.fn();
    const dispose = app.controller.mount();

    dispose();
    pending.resolve(lateUnlisten);
    await settle();

    expect(lateUnlisten).toHaveBeenCalledOnce();
  });

  it("reports active listener and initialization failures", async () => {
    const app = harness();
    const registration = app.deferRegistration("agent_exit");
    app.initializeConnection.mockRejectedValueOnce(new Error("host list failed"));
    app.controller.mount();
    registration.reject(new Error("event unavailable"));
    await settle();

    expect(app.statuses).toContain(
      "Connection initialization failed: host list failed",
    );
    expect(app.statuses).toContain(
      "Registering agent_exit failed: event unavailable",
    );
  });

  it("lets a clean window close without intercepting it", async () => {
    const app = harness();
    app.controller.mount();
    await settle();
    const event = closeEvent();

    await app.closeHandler?.(event);

    expect(app.syncActiveEditorLiveText).toHaveBeenCalledOnce();
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(app.resolveDirtyBeforeClose).not.toHaveBeenCalled();
    expect(app.destroyWindow).not.toHaveBeenCalled();
  });

  it("keeps the window open when the dirty-file decision is canceled", async () => {
    const app = harness();
    app.dirtySessions = true;
    app.resolveDirtyBeforeClose.mockResolvedValueOnce(false);
    app.controller.mount();
    await settle();
    const event = closeEvent();

    await app.closeHandler?.(event);

    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(app.resolveDirtyBeforeClose).toHaveBeenCalledOnce();
    expect(app.destroyWindow).not.toHaveBeenCalled();
  });

  it("runs only one dirty decision for concurrent close requests", async () => {
    const app = harness();
    const decision = deferred<boolean>();
    app.dirtySessions = true;
    app.resolveDirtyBeforeClose.mockReturnValueOnce(decision.promise);
    app.controller.mount();
    await settle();
    const firstEvent = closeEvent();
    const secondEvent = closeEvent();

    const firstClose = app.closeHandler?.(firstEvent);
    await Promise.resolve();
    const secondClose = app.closeHandler?.(secondEvent);
    await secondClose;
    expect(app.resolveDirtyBeforeClose).toHaveBeenCalledOnce();
    expect(firstEvent.preventDefault).toHaveBeenCalledOnce();
    expect(secondEvent.preventDefault).toHaveBeenCalledOnce();

    decision.resolve(true);
    await firstClose;
    expect(app.destroyWindow).toHaveBeenCalledOnce();
  });

  it("reports a destroy failure and allows the user to retry closing", async () => {
    const app = harness();
    app.dirtySessions = true;
    app.resolveDirtyBeforeClose.mockResolvedValue(true);
    app.destroyWindow
      .mockRejectedValueOnce(new Error("window busy"))
      .mockResolvedValueOnce(undefined);
    app.controller.mount();
    await settle();

    await app.closeHandler?.(closeEvent());
    await app.closeHandler?.(closeEvent());

    expect(app.destroyWindow).toHaveBeenCalledTimes(2);
    expect(app.statuses).toContain("Closing window failed: window busy");
  });

  it("continues teardown when one disposer throws", async () => {
    const app = harness();
    app.disposeResources[0].mockImplementationOnce(() => {
      throw new Error("dispose failed");
    });
    const dispose = app.controller.mount();
    await settle();

    dispose();

    expect(app.disposeResources.slice(1).every(
      (disposeResource) => disposeResource.mock.calls.length === 1,
    )).toBe(true);
  });
});
