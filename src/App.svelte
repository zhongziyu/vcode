<script lang="ts">
  import { onMount, tick } from "svelte";
  import { getCurrentWindow } from "@tauri-apps/api/window";
  import {
    ArrowUp,
    FilePlus,
    Folder,
    FolderPlus,
    Pencil,
    Power,
    RefreshCw,
    Save,
    Server,
    Settings,
    Square,
    X,
  } from "lucide-svelte";
  import Editor from "./lib/Editor.svelte";
  import {
    cancelConnectHost,
    createDir,
    createFile,
    disconnectHost,
    getAppInfo,
    listDir,
    listSshHosts,
    openFile,
    renameEntry,
    runConnectHost,
    saveFile,
    startConnectHost,
    type AppInfo,
    type ConnectAttemptFinished,
    type ConflictPolicy,
    type LineEnding,
    type RemoteEntry,
    type RemoteMetadata,
    type SshHost,
    type TextEncoding,
  } from "./lib/api";

  type DirtyChoice = "save" | "discard" | "cancel";
  type DirtyPrompt = {
    filePath: string;
    actionLabel: string;
    resolve: (choice: DirtyChoice) => void;
  };
  type SaveConflictChoice = "reload" | "overwrite" | "cancel";
  type SaveConflictPrompt = {
    filePath: string;
    message: string;
    resolve: (choice: SaveConflictChoice) => void;
  };
  type CreateEntryKind = "file" | "directory";

  let appInfo: AppInfo = { name: "vcode", version: "0.1.0" };
  let hosts: SshHost[] = [];
  let selectedHost = "";
  let connectionId = "";
  let currentPath = ".";
  let status = "Idle";
  let editorText = "";
  let activePath = "";
  let activeMetadata: RemoteMetadata | null = null;
  let activeEncoding: TextEncoding = "utf8";
  let activeLineEnding: LineEnding = "lf";
  let dirty = false;
  let entries: RemoteEntry[] = [];
  let busy = false;
  let closingWindow = false;
  let connectAttemptId = "";
  let connectingHost = "";
  let dirtyPrompt: DirtyPrompt | null = null;
  let dirtyPromptPromise: Promise<DirtyChoice> | null = null;
  let saveConflictPrompt: SaveConflictPrompt | null = null;
  let saveConflictPromptPromise: Promise<SaveConflictChoice> | null = null;
  let createEntryKind: CreateEntryKind | null = null;
  let createEntryName = "";
  let createEntryError = "";
  let createEntryInput: HTMLInputElement | null = null;
  let renameEntryTarget: RemoteEntry | null = null;
  let renameEntryName = "";
  let renameEntryError = "";
  let renameEntryInput: HTMLInputElement | null = null;

  onMount(() => {
    const handleKeydown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void saveActiveFile();
      }
    };
    let alive = true;
    let unlistenClose: (() => void) | undefined;

    window.addEventListener("keydown", handleKeydown);
    if ("__TAURI_INTERNALS__" in window) {
      const appWindow = getCurrentWindow();
      void appWindow
        .onCloseRequested(async (event) => {
          if (closingWindow || !dirty || !activePath) {
            return;
          }

          event.preventDefault();
          const shouldClose = await resolveDirtyBefore("closing the window");
          if (!shouldClose) {
            return;
          }

          closingWindow = true;
          await appWindow.destroy();
        })
        .then((unlisten) => {
          if (!alive) {
            unlisten();
            return;
          }

          unlistenClose = unlisten;
        })
        .catch((error) => {
          status = errorMessage(error);
        });
    }
    void initialize();

    return () => {
      alive = false;
      window.removeEventListener("keydown", handleKeydown);
      unlistenClose?.();
    };
  });

  async function initialize() {
    try {
      appInfo = await getAppInfo();
      hosts = await listSshHosts();
      selectedHost = hosts[0]?.alias ?? "";
      status = hosts.length > 0 ? "Ready" : "No SSH hosts";
    } catch (error) {
      status = error instanceof Error ? error.message : String(error);
    }
  }

  async function connectSelectedHost() {
    if (!selectedHost || busy) {
      return;
    }

    if (!(await resolveDirtyBefore("connecting to another host"))) {
      return;
    }

    const hostAlias = selectedHost;
    busy = true;
    connectingHost = hostAlias;
    status = `Connecting to ${hostAlias}`;

    try {
      const result = await startConnectHost(hostAlias);
      connectAttemptId = result.attemptId;
      status = `Connecting to ${hostAlias}`;
      const outcome = await runConnectHost(result.attemptId);
      await handleConnectAttemptFinished(outcome);
    } catch (error) {
      connectingHost = "";
      connectAttemptId = "";
      busy = false;
      status = errorMessage(error);
    }
  }

  async function stopConnecting() {
    if (!connectAttemptId) {
      return;
    }

    const attemptId = connectAttemptId;
    const hostAlias = connectingHost || selectedHost;
    status = `Stopping connection to ${hostAlias}`;

    try {
      const canceled = await cancelConnectHost(attemptId);
      if (connectAttemptId !== attemptId) {
        return;
      }

      connectAttemptId = "";
      connectingHost = "";
      busy = false;
      status = canceled ? `Stopped connecting to ${hostAlias}` : "Connection already finished";
    } catch (error) {
      status = errorMessage(error);
    }
  }

  async function disconnectCurrentHost() {
    if (!connectionId || busy) {
      return;
    }

    if (!(await resolveDirtyBefore("disconnecting"))) {
      return;
    }

    const nextConnectionId = connectionId;
    const hostAlias = selectedHost || "host";
    busy = true;
    status = `Disconnecting from ${hostAlias}`;

    try {
      await disconnectHost(nextConnectionId);
      resetConnection();
      status = `Disconnected from ${hostAlias}`;
    } catch (error) {
      status = errorMessage(error);
    } finally {
      busy = false;
    }
  }

  async function handleConnectAttemptFinished(payload: ConnectAttemptFinished) {
    if (payload.attemptId !== connectAttemptId) {
      return;
    }

    connectAttemptId = "";
    connectingHost = "";
    busy = false;

    if (payload.status === "connected" && payload.connectionId && payload.rootPath) {
      connectionId = payload.connectionId;
      currentPath = payload.rootPath;
      clearActiveFile("");
      status = `Connected to ${payload.hostAlias}`;
      await loadDirectory(currentPath);
      return;
    }

    if (payload.status === "canceled") {
      status = payload.hostAlias ? `Stopped connecting to ${payload.hostAlias}` : "Connection stopped";
      return;
    }

    status = payload.error ? `Connection failed: ${payload.error}` : "Connection failed";
  }

  async function loadDirectory(path: string) {
    if (!connectionId) {
      status = "Not connected";
      return;
    }

    busy = true;
    status = `Loading ${path}`;

    try {
      entries = await listDir(connectionId, path);
      currentPath = path;
      status = `${entries.length} entries`;
    } catch (error) {
      status = errorMessage(error);
    } finally {
      busy = false;
    }
  }

  async function refreshDirectory() {
    await loadDirectory(currentPath);
  }

  async function openCreateEntryPrompt(kind: CreateEntryKind) {
    if (!connectionId || busy) {
      return;
    }

    if (kind === "file" && !(await resolveDirtyBefore("opening a new file"))) {
      return;
    }

    createEntryKind = kind;
    createEntryName = "";
    createEntryError = "";
    await tick();
    createEntryInput?.focus();
  }

  function closeCreateEntryPrompt() {
    if (busy) {
      return;
    }

    createEntryKind = null;
    createEntryName = "";
    createEntryError = "";
  }

  async function submitCreateEntry(event?: SubmitEvent) {
    event?.preventDefault();

    if (!connectionId || !createEntryKind || busy) {
      return;
    }

    const nameError = validateEntryName(createEntryName);
    if (nameError) {
      createEntryError = nameError;
      return;
    }

    const parent = currentPath || ".";
    const kind = createEntryKind;
    const name = createEntryName;
    busy = true;
    createEntryError = "";
    status = `Creating ${kind === "file" ? "file" : "directory"} ${name}`;

    try {
      if (kind === "file") {
        const entry = await createFile(connectionId, parent, name);
        entries = await listDir(connectionId, parent);
        currentPath = parent;
        const result = await openFile(connectionId, entry.path);
        activePath = result.path;
        activeMetadata = result.metadata;
        activeEncoding = result.encoding;
        activeLineEnding = result.lineEnding;
        editorText = result.text;
        dirty = false;
        status = `Created ${entry.name}`;
      } else {
        const entry = await createDir(connectionId, parent, name);
        entries = await listDir(connectionId, entry.path);
        currentPath = entry.path;
        status = `Created ${entry.name}`;
      }

      createEntryKind = null;
      createEntryName = "";
    } catch (error) {
      createEntryError = errorMessage(error);
      status = createEntryError;
    } finally {
      busy = false;
    }
  }

  async function openRenameEntryPrompt(entry: RemoteEntry) {
    if (!connectionId || busy) {
      return;
    }

    if (!(await resolveDirtyBeforeRenaming(entry))) {
      return;
    }

    renameEntryTarget = entry;
    renameEntryName = entry.name;
    renameEntryError = "";
    await tick();
    renameEntryInput?.focus();
    renameEntryInput?.select();
  }

  function closeRenameEntryPrompt() {
    if (busy) {
      return;
    }

    renameEntryTarget = null;
    renameEntryName = "";
    renameEntryError = "";
  }

  async function submitRenameEntry(event?: SubmitEvent) {
    event?.preventDefault();

    if (!connectionId || !renameEntryTarget || busy) {
      return;
    }

    const nameError = validateEntryName(renameEntryName);
    if (nameError) {
      renameEntryError = nameError;
      return;
    }

    if (renameEntryName === renameEntryTarget.name) {
      renameEntryError = "Name is unchanged";
      return;
    }

    const target = renameEntryTarget;
    const oldPath = target.path;
    const newName = renameEntryName;

    if (!(await resolveDirtyBeforeRenaming(target))) {
      return;
    }

    busy = true;
    renameEntryError = "";
    status = `Renaming ${target.name}`;

    try {
      const renamed = await renameEntry(connectionId, oldPath, newName);
      entries = await listDir(connectionId, currentPath);
      applyRenamedActivePath(oldPath, renamed);
      renameEntryTarget = null;
      renameEntryName = "";
      status = `Renamed ${target.name} to ${renamed.name}`;
    } catch (error) {
      renameEntryError = errorMessage(error);
      status = renameEntryError;
    } finally {
      busy = false;
    }
  }

  async function loadParentDirectory() {
    if (!canNavigateUp()) {
      return;
    }

    await loadDirectory(parentRemotePath(currentPath));
  }

  async function selectFile(path: string) {
    if (!connectionId || busy) {
      return;
    }

    if (activePath === path) {
      status = dirty ? "File has unsaved changes" : "File already open";
      return;
    }

    if (!(await resolveDirtyBefore("opening another file"))) {
      return;
    }

    busy = true;
    status = `Opening ${path}`;

    try {
      const result = await openFile(connectionId, path);
      activePath = result.path;
      activeMetadata = result.metadata;
      activeEncoding = result.encoding;
      activeLineEnding = result.lineEnding;
      editorText = result.text;
      dirty = false;
      status = `Opened ${formatBytes(result.metadata.size)}`;
    } catch (error) {
      status = errorMessage(error);
    } finally {
      busy = false;
    }
  }

  async function saveActiveFile(conflictPolicy: ConflictPolicy = "stop") {
    if (!connectionId || !activePath || !activeMetadata || busy) {
      return false;
    }

    busy = true;
    status = `Saving ${activePath}`;
    let conflictMessage = "";
    let failureMessage = "";

    try {
      const result = await saveFile(connectionId, {
        path: { raw: activePath },
        text: editorText,
        expectedMetadata: activeMetadata,
        encoding: activeEncoding,
        lineEnding: activeLineEnding,
        conflictPolicy,
      });

      activeMetadata = result.metadata;
      dirty = false;
      status = conflictPolicy === "overwrite"
        ? `Overwrote remote file (${formatBytes(result.metadata.size)})`
        : `Saved ${formatBytes(result.metadata.size)}`;
    } catch (error) {
      if (conflictPolicy === "stop" && isConflictError(error)) {
        conflictMessage = errorMessage(error);
      } else {
        failureMessage = errorMessage(error);
      }
    } finally {
      busy = false;
    }

    if (conflictMessage) {
      return resolveSaveConflict(conflictMessage);
    }

    if (failureMessage) {
      status = failureMessage;
      return false;
    }

    return true;
  }

  async function reloadActiveFile() {
    if (!connectionId || !activePath || busy) {
      return false;
    }

    const path = activePath;
    busy = true;
    status = `Reloading ${path}`;

    try {
      const result = await openFile(connectionId, path);
      activePath = result.path;
      activeMetadata = result.metadata;
      activeEncoding = result.encoding;
      activeLineEnding = result.lineEnding;
      editorText = result.text;
      dirty = false;
      status = `Reloaded ${formatBytes(result.metadata.size)}`;
      return true;
    } catch (error) {
      status = errorMessage(error);
      return false;
    } finally {
      busy = false;
    }
  }

  async function resolveSaveConflict(message: string) {
    const choice = await requestSaveConflictChoice(message);
    if (choice === "cancel") {
      status = "Local changes kept";
      return false;
    }

    if (choice === "reload") {
      return reloadActiveFile();
    }

    return saveActiveFile("overwrite");
  }

  async function closeActiveFile() {
    if (!activePath || busy) {
      return;
    }

    if (!(await resolveDirtyBefore("closing the file"))) {
      return;
    }

    clearActiveFile("File closed");
  }

  function markDirty() {
    if (activePath) {
      dirty = true;
    }
  }

  async function resolveDirtyBefore(actionLabel: string) {
    if (!dirty || !activePath) {
      return true;
    }

    if (busy) {
      status = "Wait for the current operation";
      return false;
    }

    const choice = await requestDirtyChoice(actionLabel);
    if (choice === "cancel") {
      status = "Unsaved changes kept";
      return false;
    }

    if (choice === "discard") {
      return true;
    }

    return saveActiveFile();
  }

  async function resolveDirtyBeforeRenaming(entry: RemoteEntry) {
    if (!dirty || entry.path !== activePath) {
      return true;
    }

    if (busy) {
      status = "Wait for the current operation";
      return false;
    }

    const choice = await requestDirtyChoice("renaming the file");
    if (choice === "cancel") {
      status = "Unsaved changes kept";
      return false;
    }

    if (choice === "discard") {
      return reloadActiveFile();
    }

    return saveActiveFile();
  }

  function requestDirtyChoice(actionLabel: string) {
    if (dirtyPromptPromise) {
      return dirtyPromptPromise;
    }

    dirtyPromptPromise = new Promise<DirtyChoice>((resolve) => {
      dirtyPrompt = {
        filePath: activePath,
        actionLabel,
        resolve: (choice) => {
          dirtyPromptPromise = null;
          resolve(choice);
        },
      };
    });

    return dirtyPromptPromise;
  }

  function answerDirtyPrompt(choice: DirtyChoice) {
    if (!dirtyPrompt) {
      return;
    }

    const prompt = dirtyPrompt;
    dirtyPrompt = null;
    prompt.resolve(choice);
  }

  function requestSaveConflictChoice(message: string) {
    if (saveConflictPromptPromise) {
      return saveConflictPromptPromise;
    }

    saveConflictPromptPromise = new Promise<SaveConflictChoice>((resolve) => {
      saveConflictPrompt = {
        filePath: activePath,
        message,
        resolve: (choice) => {
          saveConflictPromptPromise = null;
          resolve(choice);
        },
      };
    });

    return saveConflictPromptPromise;
  }

  function answerSaveConflictPrompt(choice: SaveConflictChoice) {
    if (!saveConflictPrompt) {
      return;
    }

    const prompt = saveConflictPrompt;
    saveConflictPrompt = null;
    prompt.resolve(choice);
  }

  function clearActiveFile(nextStatus: string) {
    activePath = "";
    activeMetadata = null;
    activeEncoding = "utf8";
    activeLineEnding = "lf";
    editorText = "";
    dirty = false;
    if (nextStatus) {
      status = nextStatus;
    }
  }

  function applyRenamedActivePath(oldPath: string, renamed: RemoteEntry) {
    if (!activePath) {
      return;
    }

    if (activePath === oldPath) {
      activePath = renamed.path;
      activeMetadata = renamed.metadata;
      dirty = false;
      return;
    }

    if (isRemotePathInside(activePath, oldPath)) {
      activePath = `${renamed.path}${activePath.slice(oldPath.length)}`;
    }
  }

  function resetConnection() {
    connectionId = "";
    currentPath = ".";
    entries = [];
    clearActiveFile("");
  }

  function formatBytes(bytes: number) {
    if (bytes < 1024) {
      return `${bytes} B`;
    }

    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(1)} KiB`;
    }

    return `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
  }

  function canNavigateUp() {
    return Boolean(connectionId) && currentPath !== "/" && currentPath !== "";
  }

  function parentRemotePath(path: string) {
    if (!path || path === "/") {
      return "/";
    }

    if (path === ".") {
      return "/";
    }

    const normalized = path.replace(/\/+$/, "");
    const slashIndex = normalized.lastIndexOf("/");

    if (slashIndex < 0) {
      return ".";
    }

    if (slashIndex === 0) {
      return "/";
    }

    return normalized.slice(0, slashIndex);
  }

  function isRemotePathInside(path: string, possibleParent: string) {
    const parent = possibleParent.endsWith("/") ? possibleParent : `${possibleParent}/`;
    return path.startsWith(parent);
  }

  function formatEncoding(encoding: TextEncoding) {
    if (encoding === "utf8") {
      return "UTF-8";
    }

    if (encoding === "utf8Bom") {
      return "UTF-8 BOM";
    }

    return encoding.other.label;
  }

  function formatLineEnding(lineEnding: LineEnding) {
    switch (lineEnding) {
      case "lf":
        return "LF";
      case "crlf":
        return "CRLF";
      case "cr":
        return "CR";
      case "mixed":
        return "Mixed";
    }
  }

  function fileMetaStatus() {
    if (!activePath || !activeMetadata) {
      return `${entries.length} entries`;
    }

    return `${formatEncoding(activeEncoding)} | ${formatLineEnding(activeLineEnding)} | ${formatBytes(activeMetadata.size)}`;
  }

  function errorMessage(error: unknown) {
    if (typeof error === "string") {
      return error;
    }

    if (error && typeof error === "object" && "message" in error) {
      return String((error as { message: unknown }).message);
    }

    return error instanceof Error ? error.message : String(error);
  }

  function isConflictError(error: unknown) {
    return Boolean(error && typeof error === "object" && "kind" in error && error.kind === "conflict");
  }

  function validateEntryName(name: string) {
    if (!name) {
      return "Name is required";
    }

    if (name.trim() !== name) {
      return "Name cannot start or end with whitespace";
    }

    if (name === "." || name === "..") {
      return `${name} is not a valid name`;
    }

    if (name.includes("/") || name.includes("\0")) {
      return "Name cannot contain / or NUL characters";
    }

    return "";
  }
</script>

<main class="app-shell">
  <header class="topbar">
    <div class="brand">
      <Server size={18} />
      <span>{appInfo.name}</span>
    </div>

    <label class="host-picker">
      <span>Host</span>
      <select bind:value={selectedHost}>
        {#if hosts.length === 0}
          <option value="">No hosts found</option>
        {:else}
          {#each hosts as host}
            <option value={host.alias}>{host.alias}</option>
          {/each}
        {/if}
      </select>
    </label>

    <button class="connect-button" type="button" disabled={!selectedHost || busy} onclick={connectSelectedHost}>
      Connect
    </button>
    <button class="stop-button" type="button" disabled={!connectAttemptId} onclick={stopConnecting}>
      <Square size={12} />
      <span>Stop</span>
    </button>
    <button class="disconnect-button" type="button" disabled={!connectionId || busy} onclick={disconnectCurrentHost}>
      <Power size={14} />
      <span>Disconnect</span>
    </button>
    <button class="icon-button" type="button" title="Refresh" disabled={!connectionId || busy} onclick={refreshDirectory}>
      <RefreshCw size={16} />
    </button>
    <button class="icon-button" type="button" title="Settings">
      <Settings size={16} />
    </button>
  </header>

  <section class="workspace">
    <aside class="sidebar">
      <div class="pane-title">
        <button
          class="pane-up-button"
          type="button"
          title="Parent directory"
          disabled={!canNavigateUp() || busy}
          onclick={loadParentDirectory}
        >
          <ArrowUp size={14} />
        </button>
        <Folder size={16} />
        <span class="pane-path">{currentPath}</span>
        <div class="pane-actions">
          <button
            class="pane-action-button"
            type="button"
            title="New file"
            disabled={!connectionId || busy}
            onclick={() => openCreateEntryPrompt("file")}
          >
            <FilePlus size={14} />
          </button>
          <button
            class="pane-action-button"
            type="button"
            title="New directory"
            disabled={!connectionId || busy}
            onclick={() => openCreateEntryPrompt("directory")}
          >
            <FolderPlus size={14} />
          </button>
        </div>
      </div>
      <div class="tree" aria-label="Remote files">
        {#if !connectionId}
          <div class="empty-tree">Connect to a host</div>
        {:else if entries.length === 0}
          <div class="empty-tree">No entries</div>
        {:else}
          {#each entries as entry}
            <div class="tree-row" class:file-row={entry.metadata.kind === "file"} style="--depth: 0">
              <button
                class="tree-entry-button"
                type="button"
                disabled={busy}
                onclick={() =>
                  entry.metadata.kind === "directory" ? loadDirectory(entry.path) : selectFile(entry.path)}
              >
                <span class="tree-kind">{entry.metadata.kind === "directory" ? "/" : ""}</span>
                <span class="tree-name">{entry.name}</span>
              </button>
              <button
                class="tree-row-action"
                type="button"
                title="Rename"
                aria-label={`Rename ${entry.name}`}
                disabled={busy}
                onclick={() => openRenameEntryPrompt(entry)}
              >
                <Pencil size={13} />
              </button>
            </div>
          {/each}
        {/if}
      </div>
    </aside>

    <section class="editor-pane">
      <div class="tabs">
        <div class="tab" class:empty={!activePath}>
          <span class="tab-label">{activePath || "No file"}</span>
          {#if activePath}
            <button
              class="tab-close-button"
              type="button"
              title="Close file"
              aria-label="Close file"
              disabled={busy}
              onclick={closeActiveFile}
            >
              <X size={13} />
            </button>
          {/if}
        </div>
        <button
          class="save-button"
          type="button"
          title="Save"
          disabled={!activePath || !dirty || busy}
          onclick={saveActiveFile}
        >
          <Save size={15} />
          <span>Save</span>
        </button>
      </div>
      <Editor
        bind:value={editorText}
        path={activePath}
        placeholder="Select a file"
        readOnly={!activePath}
        onChange={markDirty}
        onSave={saveActiveFile}
      />
    </section>
  </section>

  <footer class="statusbar">
    <span>{selectedHost || "Disconnected"}</span>
    <span>{activePath ? `${dirty ? "* " : ""}${activePath}` : currentPath || "-"}</span>
    <span>{fileMetaStatus()}</span>
    <span>{status}</span>
  </footer>

  {#if dirtyPrompt}
    <section class="modal-backdrop" aria-label="Unsaved changes dialog">
      <div class="dirty-dialog" role="dialog" aria-modal="true" aria-labelledby="dirty-dialog-title">
        <h2 id="dirty-dialog-title">Unsaved changes</h2>
        <p>Save changes to <span>{dirtyPrompt.filePath}</span> before {dirtyPrompt.actionLabel}?</p>
        <div class="dialog-actions">
          <button class="dialog-button" type="button" onclick={() => answerDirtyPrompt("cancel")}>
            Cancel
          </button>
          <button class="dialog-button" type="button" onclick={() => answerDirtyPrompt("discard")}>
            Don't Save
          </button>
          <button class="dialog-button primary" type="button" onclick={() => answerDirtyPrompt("save")}>
            Save
          </button>
        </div>
      </div>
    </section>
  {/if}

  {#if saveConflictPrompt}
    <section class="modal-backdrop" aria-label="Save conflict dialog">
      <div class="dirty-dialog" role="dialog" aria-modal="true" aria-labelledby="conflict-dialog-title">
        <h2 id="conflict-dialog-title">Remote file changed</h2>
        <p>
          <span>{saveConflictPrompt.filePath}</span> changed on the remote host since it was opened.
        </p>
        <p class="dialog-detail">{saveConflictPrompt.message}</p>
        <div class="dialog-actions">
          <button class="dialog-button" type="button" onclick={() => answerSaveConflictPrompt("cancel")}>
            Cancel
          </button>
          <button class="dialog-button primary" type="button" onclick={() => answerSaveConflictPrompt("reload")}>
            Reload
          </button>
          <button class="dialog-button danger" type="button" onclick={() => answerSaveConflictPrompt("overwrite")}>
            Overwrite
          </button>
        </div>
      </div>
    </section>
  {/if}

  {#if createEntryKind}
    <section class="modal-backdrop" aria-label="Create entry dialog">
      <div class="dirty-dialog" role="dialog" aria-modal="true" aria-labelledby="create-dialog-title">
        <form onsubmit={submitCreateEntry}>
          <h2 id="create-dialog-title">
            {createEntryKind === "file" ? "New file" : "New directory"}
          </h2>
          <label class="dialog-field">
            <span>Name</span>
            <input bind:this={createEntryInput} bind:value={createEntryName} disabled={busy} autocomplete="off" />
          </label>
          {#if createEntryError}
            <p class="dialog-error">{createEntryError}</p>
          {/if}
          <div class="dialog-actions">
            <button class="dialog-button" type="button" disabled={busy} onclick={closeCreateEntryPrompt}>
              Cancel
            </button>
            <button class="dialog-button primary" type="submit" disabled={busy}>
              Create
            </button>
          </div>
        </form>
      </div>
    </section>
  {/if}

  {#if renameEntryTarget}
    <section class="modal-backdrop" aria-label="Rename entry dialog">
      <div class="dirty-dialog" role="dialog" aria-modal="true" aria-labelledby="rename-dialog-title">
        <form onsubmit={submitRenameEntry}>
          <h2 id="rename-dialog-title">Rename</h2>
          <p>Rename <span>{renameEntryTarget.path}</span></p>
          <label class="dialog-field">
            <span>Name</span>
            <input bind:this={renameEntryInput} bind:value={renameEntryName} disabled={busy} autocomplete="off" />
          </label>
          {#if renameEntryError}
            <p class="dialog-error">{renameEntryError}</p>
          {/if}
          <div class="dialog-actions">
            <button class="dialog-button" type="button" disabled={busy} onclick={closeRenameEntryPrompt}>
              Cancel
            </button>
            <button class="dialog-button primary" type="submit" disabled={busy}>
              Rename
            </button>
          </div>
        </form>
      </div>
    </section>
  {/if}
</main>
