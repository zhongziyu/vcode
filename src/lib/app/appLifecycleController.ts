import type {
  AgentExit,
  DeleteTaskSnapshot,
  DownloadTaskSnapshot,
  TerminalExit,
} from "../api/api";
import { isTerminalToggleShortcut } from "../terminal/terminalPanelModel";

export type AppLifecycleDisposer = () => void;

export type AppLifecycleListenEvent = <Payload>(
  eventName: string,
  onPayload: (payload: Payload) => void,
) => Promise<AppLifecycleDisposer>;

export type AppLifecycleCloseEvent = {
  preventDefault: () => void;
};

export type AppLifecycleWindow = {
  onCloseRequested: (
    handler: (event: AppLifecycleCloseEvent) => void | Promise<void>,
  ) => Promise<AppLifecycleDisposer>;
  destroy: () => Promise<void>;
};

export type AppLifecycleControllerOptions = {
  eventTarget: EventTarget;
  listenEvent: AppLifecycleListenEvent;
  getAppWindow: () => AppLifecycleWindow | null;
  getDownloadsPanelOpen: () => boolean;
  isDownloadsPanelEventTarget: (target: EventTarget | null) => boolean | null;
  closeDownloadsPanel: () => void;
  toggleTerminalPanel: () => void;
  saveActiveFile: () => void;
  onDeleteTaskProgress: (snapshot: DeleteTaskSnapshot) => void;
  onDownloadTaskProgress: (snapshot: DownloadTaskSnapshot) => void;
  onTerminalExit: (payload: TerminalExit) => void;
  onAgentExit: (payload: AgentExit) => void;
  syncActiveEditorLiveText: () => void;
  hasDirtySessions: () => boolean;
  resolveDirtyBeforeClose: () => Promise<boolean>;
  initializeConnection: () => void | Promise<void>;
  mountLayout: () => void;
  disposeResources: ReadonlyArray<() => void>;
  setStatus: (message: string) => void;
  errorMessage: (error: unknown) => string;
};

export function createAppLifecycleController(
  options: AppLifecycleControllerOptions,
) {
  let currentDispose: AppLifecycleDisposer | null = null;

  function mount(): AppLifecycleDisposer {
    if (currentDispose) {
      return currentDispose;
    }

    let alive = true;
    let closingWindow = false;
    let resolvingWindowClose = false;
    const asyncDisposers: AppLifecycleDisposer[] = [];

    const keydownListener: EventListener = (event) => {
      handleKeydown(event as KeyboardEvent);
    };
    const pointerdownListener: EventListener = (event) => {
      handlePointerDown(event as PointerEvent);
    };

    options.mountLayout();
    options.eventTarget.addEventListener("keydown", keydownListener, true);
    options.eventTarget.addEventListener("pointerdown", pointerdownListener, true);

    registerAppEvent<DeleteTaskSnapshot>(
      "delete_task_progress",
      options.onDeleteTaskProgress,
    );
    registerAppEvent<DownloadTaskSnapshot>(
      "download_task_progress",
      options.onDownloadTaskProgress,
    );
    registerAppEvent<TerminalExit>("terminal_exit", options.onTerminalExit);
    registerAppEvent<AgentExit>("agent_exit", options.onAgentExit);

    const appWindow = safeGetAppWindow();
    if (appWindow) {
      try {
        registerAsyncDisposer(
          "window close",
          appWindow.onCloseRequested((event) => handleWindowClose(appWindow, event)),
        );
      } catch (error) {
        reportError("Registering window close", error);
      }
    }

    try {
      void Promise.resolve(options.initializeConnection())
        .catch((error) => reportError("Connection initialization", error));
    } catch (error) {
      reportError("Connection initialization", error);
    }

    const dispose = () => {
      if (!alive) {
        return;
      }

      alive = false;
      options.eventTarget.removeEventListener("keydown", keydownListener, true);
      options.eventTarget.removeEventListener("pointerdown", pointerdownListener, true);
      for (const unlisten of asyncDisposers.splice(0)) {
        safeDispose(unlisten);
      }
      for (const disposeResource of options.disposeResources) {
        safeDispose(disposeResource);
      }
      if (currentDispose === dispose) {
        currentDispose = null;
      }
    };

    currentDispose = dispose;
    return dispose;

    function handleKeydown(event: KeyboardEvent) {
      if (event.key === "Escape" && options.getDownloadsPanelOpen()) {
        options.closeDownloadsPanel();
        return;
      }

      if (isTerminalToggleShortcut(event)) {
        event.preventDefault();
        event.stopPropagation();
        options.toggleTerminalPanel();
        return;
      }

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        options.saveActiveFile();
      }
    }

    function handlePointerDown(event: PointerEvent) {
      if (!options.getDownloadsPanelOpen()) {
        return;
      }

      const insidePanel = options.isDownloadsPanelEventTarget(event.target);
      if (insidePanel === null || insidePanel) {
        return;
      }

      options.closeDownloadsPanel();
    }

    async function handleWindowClose(
      appWindow: AppLifecycleWindow,
      event: AppLifecycleCloseEvent,
    ) {
      if (closingWindow) {
        return;
      }

      try {
        options.syncActiveEditorLiveText();
      } catch (error) {
        event.preventDefault();
        reportError("Preparing to close", error);
        return;
      }

      if (!options.hasDirtySessions()) {
        return;
      }

      event.preventDefault();
      if (resolvingWindowClose) {
        return;
      }

      resolvingWindowClose = true;
      try {
        const shouldClose = await options.resolveDirtyBeforeClose();
        if (!alive || !shouldClose) {
          return;
        }

        closingWindow = true;
        try {
          await appWindow.destroy();
        } catch (error) {
          closingWindow = false;
          reportError("Closing window", error);
        }
      } catch (error) {
        reportError("Resolving unsaved changes", error);
      } finally {
        resolvingWindowClose = false;
      }
    }

    function registerAppEvent<Payload>(
      eventName: string,
      onPayload: (payload: Payload) => void,
    ) {
      try {
        registerAsyncDisposer(
          eventName,
          options.listenEvent(eventName, onPayload),
        );
      } catch (error) {
        reportError(`Registering ${eventName}`, error);
      }
    }

    function registerAsyncDisposer(
      label: string,
      registration: Promise<AppLifecycleDisposer>,
    ) {
      void registration
        .then((unlisten) => {
          if (!alive) {
            safeDispose(unlisten);
            return;
          }
          asyncDisposers.push(unlisten);
        })
        .catch((error) => {
          if (alive) {
            reportError(`Registering ${label}`, error);
          }
        });
    }

    function safeGetAppWindow() {
      try {
        return options.getAppWindow();
      } catch {
        return null;
      }
    }

    function reportError(context: string, error: unknown) {
      if (alive) {
        options.setStatus(`${context} failed: ${options.errorMessage(error)}`);
      }
    }

    function safeDispose(disposeResource: AppLifecycleDisposer) {
      try {
        disposeResource();
      } catch {
        // Teardown must continue so one failed unlisten cannot leak the rest.
      }
    }
  }

  return { mount };
}
