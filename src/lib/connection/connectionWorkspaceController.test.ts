import { describe, expect, it, vi } from "vitest";
import type {
  ConnectAttemptFinished,
  RemoteEntry,
} from "../api/api";
import {
  connectDirectorySession,
  resetDirectorySession,
} from "../directory/directorySession";
import type {
  AppOperationKind,
  AppOperationToken,
} from "../app/appOperation";
import {
  connectionWorkspaceCanStop,
  connectionWorkspaceDirectoryBusy,
  createConnectionWorkspaceController,
  createConnectionWorkspaceState,
  type ConnectionWorkspaceState,
} from "./connectionWorkspaceController";

function entry(path: string, kind: "file" | "directory" = "file"): RemoteEntry {
  return {
    path,
    name: path.split("/").at(-1) ?? path,
    metadata: {
      kind,
      size: 0,
      mtimeMs: null,
      permissions: null,
      uid: null,
      gid: null,
    },
  };
}

function connectedPayload(
  attemptId: string,
  hostAlias = "dev",
  connectionId = "conn-1",
  rootPath = "/home/dev",
): ConnectAttemptFinished {
  return {
    attemptId,
    hostAlias,
    status: "connected",
    connectionId,
    rootPath,
    error: null,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function createHarness() {
  let workspace = createConnectionWorkspaceState();
  let activeOperation: AppOperationToken | null = null;
  let operationGeneration = 0;
  let busyOverride = false;
  let resetError: Error | null = null;
  const statuses: string[] = [];
  const events: string[] = [];
  const operationEvents: string[] = [];

  const getAppInfo = vi.fn(async () => ({ name: "vcode-test", version: "1.2.3" }));
  const listSshHosts = vi.fn(async () => [
    { alias: "dev", source: "config" },
    { alias: "gpu", source: "config" },
  ]);
  const startConnectHost = vi.fn(async (hostAlias: string) => {
    events.push(`start:${hostAlias}`);
    return { attemptId: `attempt-${hostAlias}` };
  });
  const runConnectHost = vi.fn(async (attemptId: string) => {
    events.push(`run:${attemptId}`);
    return connectedPayload(attemptId);
  });
  const cancelConnectHost = vi.fn(async (attemptId: string) => {
    events.push(`cancel:${attemptId}`);
    return true;
  });
  const disconnectHost = vi.fn(async (connectionId: string) => {
    events.push(`disconnect:${connectionId}`);
    return true;
  });
  const listDir = vi.fn(async (connectionId: string, path: string) => {
    events.push(`list:${connectionId}:${path}`);
    return [entry(`${path}/file.txt`)];
  });

  function startOperation(kind: AppOperationKind, label = "") {
    if (activeOperation) {
      return null;
    }
    operationGeneration += 1;
    activeOperation = { kind, generation: operationGeneration };
    operationEvents.push(`start:${kind}:${label}`);
    return activeOperation;
  }

  function replaceOperation(
    token: AppOperationToken | null,
    kind: AppOperationKind,
    label = "",
  ) {
    if (!token || token !== activeOperation) {
      return null;
    }
    operationGeneration += 1;
    activeOperation = { kind, generation: operationGeneration };
    operationEvents.push(`replace:${kind}:${label}`);
    return activeOperation;
  }

  function finishOperation(token: AppOperationToken | null) {
    if (!token || token !== activeOperation) {
      return false;
    }
    operationEvents.push(`finish:${token.kind}`);
    activeOperation = null;
    return true;
  }

  const controller = createConnectionWorkspaceController({
    getWorkspace: () => workspace,
    setWorkspace: (state) => {
      workspace = state;
    },
    getBusy: () => busyOverride || Boolean(activeOperation),
    setStatus: (message) => {
      statuses.push(message);
    },
    resolveDirtyBefore: vi.fn(async () => true),
    startOperation,
    replaceOperation,
    finishOperation,
    getAppInfo,
    listSshHosts,
    startConnectHost,
    runConnectHost,
    cancelConnectHost,
    disconnectHost,
    listDir,
    onConnectionReset: () => {
      events.push("reset-features");
      if (resetError) {
        throw resetError;
      }
    },
    onConnectionEstablished: () => {
      events.push("connection-established");
    },
  });

  return {
    get workspace() {
      return workspace;
    },
    setWorkspace(state: ConnectionWorkspaceState) {
      workspace = state;
    },
    setBusy(value: boolean) {
      busyOverride = value;
    },
    setResetError(error: Error | null) {
      resetError = error;
    },
    get activeOperation() {
      return activeOperation;
    },
    statuses,
    events,
    operationEvents,
    getAppInfo,
    listSshHosts,
    startConnectHost,
    runConnectHost,
    cancelConnectHost,
    disconnectHost,
    listDir,
    controller,
  };
}

describe("connectionWorkspaceController", () => {
  it("initializes host state as one canonical workspace update", async () => {
    const harness = createHarness();

    await harness.controller.initialize();

    expect(harness.workspace).toMatchObject({
      appInfo: { name: "vcode-test", version: "1.2.3" },
      selectedHost: "dev",
      hosts: [
        { alias: "dev", source: "config" },
        { alias: "gpu", source: "config" },
      ],
    });
    expect(harness.statuses).toEqual(["Ready"]);
  });

  it("connects, publishes the connection, then loads its root directory", async () => {
    const harness = createHarness();
    await harness.controller.initialize();

    await harness.controller.connectSelectedHost();

    expect(harness.workspace.connectedHostAlias).toBe("dev");
    expect(harness.workspace.directory).toMatchObject({
      connectionId: "conn-1",
      currentPath: "/home/dev",
      entries: [entry("/home/dev/file.txt")],
    });
    expect(harness.workspace.workflow.phase).toBe("idle");
    expect(harness.activeOperation).toBeNull();
    expect(harness.events).toEqual([
      "start:dev",
      "run:attempt-dev",
      "connection-established",
      "list:conn-1:/home/dev",
    ]);
    expect(harness.operationEvents).toEqual([
      "start:connecting:connecting to dev",
      "finish:connecting",
    ]);
  });

  it("keeps directory loading local while preserving connection safety", async () => {
    const harness = createHarness();
    harness.setWorkspace({
      ...harness.workspace,
      selectedHost: "dev",
      connectedHostAlias: "dev",
      directory: connectDirectorySession(
        harness.workspace.directory,
        "conn-1",
        "/work",
      ),
    });
    const pending = deferred<RemoteEntry[]>();
    harness.listDir.mockImplementation(() => pending.promise);

    const loading = harness.controller.loadDirectory("/work/src");
    await vi.waitFor(() => {
      expect(connectionWorkspaceDirectoryBusy(harness.workspace)).toBe(true);
    });
    expect(harness.activeOperation).toBeNull();
    expect(harness.workspace.directoryOperation).toMatchObject({
      kind: "loading",
      path: "/work/src",
    });

    await harness.controller.connectSelectedHost();
    expect(harness.startConnectHost).not.toHaveBeenCalled();

    pending.resolve([entry("/work/src/app.ts")]);
    await expect(loading).resolves.toBe(true);
    expect(connectionWorkspaceDirectoryBusy(harness.workspace)).toBe(false);
  });

  it("disconnects and resets the old workspace before connecting another host", async () => {
    const harness = createHarness();
    await harness.controller.initialize();
    harness.setWorkspace({
      ...harness.workspace,
      selectedHost: "gpu",
      connectedHostAlias: "dev",
      directory: connectDirectorySession(
        harness.workspace.directory,
        "conn-old",
        "/old",
      ),
    });
    harness.runConnectHost.mockImplementation(async (attemptId) => {
      harness.events.push(`run:${attemptId}`);
      return connectedPayload(attemptId, "gpu", "conn-gpu", "/work");
    });

    await harness.controller.connectSelectedHost();

    expect(harness.events).toEqual([
      "disconnect:conn-old",
      "reset-features",
      "start:gpu",
      "run:attempt-gpu",
      "connection-established",
      "list:conn-gpu:/work",
    ]);
    expect(harness.workspace).toMatchObject({
      selectedHost: "gpu",
      connectedHostAlias: "gpu",
      directory: {
        connectionId: "conn-gpu",
        currentPath: "/work",
      },
    });
    expect(harness.operationEvents.slice(0, 3)).toEqual([
      "start:disconnecting:disconnecting from dev",
      "replace:connecting:connecting to gpu",
      "finish:connecting",
    ]);
  });

  it("does not start a replacement host after dependent reset fails", async () => {
    const harness = createHarness();
    await harness.controller.initialize();
    harness.setWorkspace({
      ...harness.workspace,
      selectedHost: "gpu",
      connectedHostAlias: "dev",
      directory: connectDirectorySession(
        harness.workspace.directory,
        "conn-old",
        "/old",
      ),
    });
    harness.setResetError(new Error("Connection reset incomplete: file view"));

    await harness.controller.connectSelectedHost();

    expect(harness.disconnectHost).toHaveBeenCalledWith("conn-old");
    expect(harness.startConnectHost).not.toHaveBeenCalled();
    expect(harness.workspace).toMatchObject({
      connectedHostAlias: "",
      directory: {
        connectionId: "",
        currentPath: ".",
      },
      workflow: { phase: "idle" },
    });
    expect(harness.activeOperation).toBeNull();
    expect(harness.statuses.at(-1)).toBe(
      "Connection reset incomplete: file view",
    );
  });

  it("clears connection-owned frontend state only after disconnect succeeds", async () => {
    const harness = createHarness();
    await harness.controller.initialize();
    harness.setWorkspace({
      ...harness.workspace,
      connectedHostAlias: "dev",
      directory: connectDirectorySession(
        harness.workspace.directory,
        "conn-1",
        "/home/dev",
      ),
    });

    await harness.controller.disconnectCurrentHost();

    expect(harness.disconnectHost).toHaveBeenCalledWith("conn-1");
    expect(harness.events).toEqual(["disconnect:conn-1", "reset-features"]);
    expect(harness.workspace).toMatchObject({
      selectedHost: "dev",
      connectedHostAlias: "",
      directory: {
        connectionId: "",
        currentPath: ".",
        entries: [],
      },
    });
    expect(harness.statuses.at(-1)).toBe("Disconnected from dev");
    expect(harness.activeOperation).toBeNull();
  });

  it("stops an in-flight connection without letting its late result publish", async () => {
    const harness = createHarness();
    await harness.controller.initialize();
    const running = deferred<ConnectAttemptFinished>();
    harness.runConnectHost.mockImplementation(() => running.promise);

    const connectPromise = harness.controller.connectSelectedHost();
    await vi.waitFor(() => {
      expect(harness.runConnectHost).toHaveBeenCalledWith("attempt-dev");
    });
    expect(connectionWorkspaceCanStop(harness.workspace)).toBe(true);

    await harness.controller.stopConnecting();
    running.resolve({
      attemptId: "attempt-dev",
      hostAlias: "dev",
      status: "canceled",
      connectionId: null,
      rootPath: null,
      error: null,
    });
    await connectPromise;

    expect(harness.workspace.workflow.phase).toBe("idle");
    expect(harness.workspace.directory.connectionId).toBe("");
    expect(harness.cancelConnectHost).toHaveBeenCalledWith("attempt-dev");
    expect(harness.statuses.at(-1)).toBe("Stopped connecting to dev");
  });

  it("rejects child directory results after the active connection changes", async () => {
    const harness = createHarness();
    const pending = deferred<RemoteEntry[]>();
    harness.setWorkspace({
      ...harness.workspace,
      directory: connectDirectorySession(
        harness.workspace.directory,
        "conn-old",
        "/work",
      ),
    });
    harness.listDir.mockImplementation(() => pending.promise);

    const loading = harness.controller.loadChildren("/work/src");
    harness.setWorkspace({
      ...harness.workspace,
      directory: resetDirectorySession(harness.workspace.directory),
    });
    pending.resolve([entry("/work/src/app.ts")]);

    await expect(loading).rejects.toThrow("Connection changed while loading /work/src");
  });

  it("refreshes the current directory and marks cached directories after mutations", async () => {
    const harness = createHarness();
    harness.setWorkspace({
      ...harness.workspace,
      directory: {
        ...connectDirectorySession(harness.workspace.directory, "conn-1", "/work"),
        entries: [entry("/work/old.txt")],
      },
    });

    await harness.controller.refreshAfterMutation({ kind: "create", parentPath: "/work" });
    await harness.controller.refreshAfterMutation({
      kind: "rename",
      path: "/work/src/old.ts",
    });

    expect(harness.workspace.directory.entries).toEqual([entry("/work/file.txt")]);
    expect(harness.workspace.directory.directoryChange).toEqual({
      path: "/work/src",
      version: 1,
    });
    expect(harness.listDir).toHaveBeenCalledTimes(1);
  });
});
