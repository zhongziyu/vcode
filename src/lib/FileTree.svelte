<script lang="ts">
  import { onMount } from "svelte";
  import { ArrowUp, Folder } from "lucide-svelte";
  import ContextMenu from "./ContextMenu.svelte";
  import type { RemoteEntry } from "./api";
  import type { ContextMenuItem, CreateEntryKind, TreeRow } from "./fileTreeTypes";

  type TreeMenu =
    | { kind: "entry"; entry: RemoteEntry; x: number; y: number }
    | { kind: "blank"; x: number; y: number };
  type TreeContextTarget = { kind: "entry"; entry: RemoteEntry } | { kind: "blank" };

  export let connected = false;
  export let entries: RemoteEntry[] = [];
  export let currentPath = ".";
  export let busy = false;
  export let canNavigateUp = false;
  export let onNavigateUp: () => void | Promise<void> = () => {};
  export let onLoadChildren: (path: string) => Promise<RemoteEntry[]> = async () => [];
  export let onOpenFile: (entry: RemoteEntry) => void | Promise<void> = () => {};
  export let onEnterDirectory: (entry: RemoteEntry) => void | Promise<void> = () => {};
  export let onRename: (entry: RemoteEntry) => void | Promise<void> = () => {};
  export let onCreate: (kind: CreateEntryKind) => void | Promise<void> = () => {};
  export let onRefresh: () => void | Promise<void> = () => {};
  export let onStatus: (message: string) => void = () => {};

  let selectedEntryPath = "";
  let expandedTreePaths = new Set<string>();
  let loadingTreePaths = new Set<string>();
  let childEntriesByPath: Record<string, RemoteEntry[]> = {};
  let treeRows: TreeRow[] = [];
  let contextMenu: TreeMenu | null = null;
  let activeContextMenuItems: ContextMenuItem[] = [];
  let previousEntries: RemoteEntry[] | null = null;
  let previousPath = "";
  let treeElement: HTMLDivElement | null = null;

  onMount(() => {
    const handleKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeContextMenu();
      }
    };
    const handleWindowClick = () => {
      closeContextMenu();
    };

    window.addEventListener("keydown", handleKeydown);
    window.addEventListener("click", handleWindowClick);

    return () => {
      window.removeEventListener("keydown", handleKeydown);
      window.removeEventListener("click", handleWindowClick);
    };
  });

  $: if (entries !== previousEntries || currentPath !== previousPath) {
    previousEntries = entries;
    previousPath = currentPath;
    selectedEntryPath = "";
    resetTreeExpansion();
    rebuildVisibleTreeRows();
  }

  function resetTreeExpansion() {
    expandedTreePaths = new Set<string>();
    loadingTreePaths = new Set<string>();
    childEntriesByPath = {};
  }

  function rebuildVisibleTreeRows() {
    const rows: TreeRow[] = [];
    appendTreeRows(entries, 0, rows);
    treeRows = rows;
  }

  function appendTreeRows(source: RemoteEntry[], depth: number, rows: TreeRow[]) {
    for (const entry of source) {
      rows.push({ entry, depth });

      if (entry.metadata.kind === "directory" && isTreePathExpanded(entry.path)) {
        appendTreeRows(childEntriesByPath[entry.path] ?? [], depth + 1, rows);
      }
    }
  }

  function selectTreeEntry(entry: RemoteEntry) {
    closeContextMenu();
    selectedEntryPath = entry.path;
    onStatus(`Selected ${entry.path}`);
  }

  async function handleTreeItemClick(event: MouseEvent, entry: RemoteEntry) {
    if (busy) {
      onStatus("Wait for the current operation");
      return;
    }

    if (event.detail >= 2) {
      event.preventDefault();
      await openTreeEntry(entry);
      return;
    }

    selectTreeEntry(entry);
  }

  async function handleTreeItemKeydown(event: KeyboardEvent, entry: RemoteEntry) {
    if (event.key === "Enter") {
      event.preventDefault();
      await openTreeEntry(entry);
      return;
    }

    if (event.key === " ") {
      event.preventDefault();
      selectTreeEntry(entry);
      return;
    }

    if (entry.metadata.kind !== "directory") {
      return;
    }

    if (event.key === "ArrowRight" && !isTreePathExpanded(entry.path)) {
      event.preventDefault();
      selectedEntryPath = entry.path;
      await toggleDirectoryExpansion(entry);
    } else if (event.key === "ArrowLeft" && isTreePathExpanded(entry.path)) {
      event.preventDefault();
      selectedEntryPath = entry.path;
      setTreePathExpanded(entry.path, false);
      onStatus(`Collapsed ${entry.path}`);
    }
  }

  async function openTreeEntry(entry: RemoteEntry) {
    if (!connected || busy) {
      onStatus(busy ? "Wait for the current operation" : "Not connected");
      return;
    }

    closeContextMenu();
    selectedEntryPath = entry.path;

    if (entry.metadata.kind === "directory") {
      await onEnterDirectory(entry);
      return;
    }

    await onOpenFile(entry);
  }

  async function toggleTreeDirectory(event: MouseEvent, entry: RemoteEntry) {
    event.preventDefault();
    event.stopPropagation();

    if (isTreePathLoading(entry.path)) {
      onStatus(`Still loading ${entry.path}`);
      return;
    }

    if (!connected || busy) {
      onStatus(busy ? "Wait for the current operation" : "Not connected");
      return;
    }

    selectedEntryPath = entry.path;
    await toggleDirectoryExpansion(entry);
  }

  async function toggleDirectoryExpansion(entry: RemoteEntry) {
    if (entry.metadata.kind !== "directory" || isTreePathLoading(entry.path)) {
      return;
    }

    if (isTreePathExpanded(entry.path)) {
      setTreePathExpanded(entry.path, false);
      onStatus(`Collapsed ${entry.path}`);
      return;
    }

    setTreePathExpanded(entry.path, true);
    if (childEntriesByPath[entry.path]) {
      onStatus(`Expanded ${entry.path}`);
      return;
    }

    await loadTreeChildren(entry.path);
  }

  async function loadTreeChildren(path: string) {
    if (!connected || isTreePathLoading(path)) {
      return;
    }

    setTreePathLoading(path, true);
    onStatus(`Loading ${path}`);

    try {
      const children = await onLoadChildren(path);
      setTreeChildren(path, children);
      onStatus(`${children.length} entries in ${path}`);
    } catch (error) {
      setTreePathExpanded(path, false);
      onStatus(errorMessage(error));
    } finally {
      setTreePathLoading(path, false);
    }
  }

  function isTreePathExpanded(path: string) {
    return expandedTreePaths.has(path);
  }

  function isTreePathLoading(path: string) {
    return loadingTreePaths.has(path);
  }

  function setTreePathExpanded(path: string, expanded: boolean) {
    const next = new Set(expandedTreePaths);

    if (expanded) {
      next.add(path);
    } else {
      next.delete(path);
    }

    expandedTreePaths = next;
    rebuildVisibleTreeRows();
  }

  function setTreePathLoading(path: string, loading: boolean) {
    const next = new Set(loadingTreePaths);

    if (loading) {
      next.add(path);
    } else {
      next.delete(path);
    }

    loadingTreePaths = next;
    rebuildVisibleTreeRows();
  }

  function setTreeChildren(path: string, children: RemoteEntry[]) {
    childEntriesByPath = {
      ...childEntriesByPath,
      [path]: children,
    };
    rebuildVisibleTreeRows();
  }

  function openEntryContextMenu(event: MouseEvent, entry: RemoteEntry) {
    event.preventDefault();
    event.stopPropagation();

    if (!connected || busy) {
      return;
    }

    showEntryContextMenu(entry, event.clientX, event.clientY);
  }

  function openBlankContextMenu(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();

    if (!connected || busy) {
      return;
    }

    showBlankContextMenu(event.clientX, event.clientY);
  }

  function reopenContextMenuFromPoint(event: MouseEvent) {
    const target = findTreeContextTargetAt(event.clientX, event.clientY);

    if (!target) {
      closeContextMenu();
      return;
    }

    if (target.kind === "entry") {
      showEntryContextMenu(target.entry, event.clientX, event.clientY);
    } else {
      showBlankContextMenu(event.clientX, event.clientY);
    }
  }

  function showEntryContextMenu(entry: RemoteEntry, clientX: number, clientY: number) {
    selectedEntryPath = entry.path;
    const { x, y } = clampContextMenuPosition(clientX, clientY);
    contextMenu = { kind: "entry", entry, x, y };
    activeContextMenuItems = entryContextMenuItems(entry);
    onStatus(`Selected ${entry.path}`);
  }

  function showBlankContextMenu(clientX: number, clientY: number) {
    const { x, y } = clampContextMenuPosition(clientX, clientY);
    contextMenu = { kind: "blank", x, y };
    activeContextMenuItems = blankContextMenuItems();
  }

  function findTreeContextTargetAt(clientX: number, clientY: number): TreeContextTarget | null {
    if (!treeElement) {
      return null;
    }

    for (const element of elementsFromPointBehindContextMenu(clientX, clientY)) {
      if (!(element instanceof HTMLElement) || element.closest(".context-menu")) {
        continue;
      }

      const treeItem = element.closest<HTMLElement>(".tree-item");
      if (treeItem && treeElement.contains(treeItem)) {
        const path = treeItem.dataset.treePath;
        const entry = path ? findVisibleEntry(path) : null;
        return entry ? { kind: "entry", entry } : null;
      }

      const blankZone = element.closest(".tree-blank-zone");
      if (blankZone && treeElement.contains(blankZone)) {
        return { kind: "blank" };
      }

      if (element === treeElement || treeElement.contains(element)) {
        return { kind: "blank" };
      }
    }

    return null;
  }

  function elementsFromPointBehindContextMenu(clientX: number, clientY: number) {
    const menus = Array.from(document.querySelectorAll<HTMLElement>(".context-menu"));
    const previousPointerEvents = menus.map((menu) => menu.style.pointerEvents);

    for (const menu of menus) {
      menu.style.pointerEvents = "none";
    }

    try {
      return document.elementsFromPoint(clientX, clientY);
    } finally {
      menus.forEach((menu, index) => {
        menu.style.pointerEvents = previousPointerEvents[index] ?? "";
      });
    }
  }

  function findVisibleEntry(path: string) {
    return treeRows.find((row) => row.entry.path === path)?.entry ?? null;
  }

  function clearTreeSelection(event: MouseEvent) {
    event.stopPropagation();
    closeContextMenu();

    if (!selectedEntryPath) {
      return;
    }

    selectedEntryPath = "";
    onStatus("Selection cleared");
  }

  function handleBlankZoneKeydown(event: KeyboardEvent) {
    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }

    event.preventDefault();
    closeContextMenu();
    selectedEntryPath = "";
    onStatus("Selection cleared");
  }

  function closeContextMenu() {
    contextMenu = null;
    activeContextMenuItems = [];
  }

  function blankContextMenuItems(): ContextMenuItem[] {
    return [
      { id: "newFile", label: "New File" },
      { id: "newDirectory", label: "New Folder" },
      { id: "refresh", label: "Refresh", separatorBefore: true },
    ];
  }

  function entryContextMenuItems(entry: RemoteEntry): ContextMenuItem[] {
    return [
      {
        id: "open",
        label:
          entry.metadata.kind === "directory"
            ? isTreePathExpanded(entry.path)
              ? "Collapse"
              : "Expand"
            : "Open",
      },
      { id: "rename", label: "Rename" },
      { id: "copyPath", label: "Copy Path" },
      { id: "refresh", label: "Refresh", separatorBefore: true },
    ];
  }

  async function selectContextMenuItem(id: string) {
    const menu = contextMenu;
    closeContextMenu();

    if (!menu) {
      return;
    }

    if (menu.kind === "blank") {
      if (id === "newFile") {
        await onCreate("file");
      } else if (id === "newDirectory") {
        await onCreate("directory");
      } else if (id === "refresh") {
        await onRefresh();
      }
      return;
    }

    const entry = menu.entry;
    if (!entry) {
      return;
    }

    if (id === "open") {
      if (entry.metadata.kind === "directory") {
        selectedEntryPath = entry.path;
        await toggleDirectoryExpansion(entry);
      } else {
        await openTreeEntry(entry);
      }
    } else if (id === "rename") {
      await onRename(entry);
    } else if (id === "copyPath") {
      await copyPath(entry.path);
    } else if (id === "refresh") {
      await onRefresh();
    }
  }

  async function copyPath(path: string) {
    try {
      await navigator.clipboard.writeText(path);
      onStatus(`Copied ${path}`);
    } catch (error) {
      onStatus(`Copy failed: ${errorMessage(error)}`);
    }
  }

  function clampContextMenuPosition(clientX: number, clientY: number) {
    const menuWidth = 184;
    const menuHeight = 140;
    const padding = 6;
    const maxX = Math.max(padding, window.innerWidth - menuWidth - padding);
    const maxY = Math.max(padding, window.innerHeight - menuHeight - padding);

    return {
      x: Math.min(Math.max(clientX, padding), maxX),
      y: Math.min(Math.max(clientY, padding), maxY),
    };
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
</script>

<aside class="sidebar">
  <div class="pane-title">
    <button
      class="pane-up-button"
      type="button"
      title="Parent directory"
      disabled={!canNavigateUp || busy}
      onclick={onNavigateUp}
    >
      <ArrowUp size={14} />
    </button>
    <Folder size={16} />
    <span class="pane-path">{currentPath}</span>
  </div>
  <div
    bind:this={treeElement}
    class="tree"
    role="tree"
    tabindex="-1"
    aria-label="Remote files"
    oncontextmenu={openBlankContextMenu}
  >
    {#if !connected}
      <div class="empty-tree">Connect to a host</div>
    {:else if entries.length === 0}
      <div class="empty-tree">No entries</div>
    {:else}
      {#each treeRows as row (row.entry.path)}
        <div
          class="tree-item"
          class:file-row={row.entry.metadata.kind === "file"}
          class:selected={selectedEntryPath === row.entry.path}
          style={`--tree-indent: ${row.depth * 16}px`}
          data-tree-path={row.entry.path}
          role="treeitem"
          tabindex="-1"
          aria-level={row.depth + 1}
          aria-selected={selectedEntryPath === row.entry.path}
          aria-expanded={row.entry.metadata.kind === "directory" ? isTreePathExpanded(row.entry.path) : undefined}
          onclick={(event) => handleTreeItemClick(event, row.entry)}
          onkeydown={(event) => void handleTreeItemKeydown(event, row.entry)}
          oncontextmenu={(event) => openEntryContextMenu(event, row.entry)}
        >
          {#if row.entry.metadata.kind === "directory"}
            <button
              class="tree-disclosure"
              class:expanded={isTreePathExpanded(row.entry.path) && !isTreePathLoading(row.entry.path)}
              type="button"
              title={isTreePathExpanded(row.entry.path) ? "Collapse" : "Expand"}
              onclick={(event) => toggleTreeDirectory(event, row.entry)}
            >
              {isTreePathLoading(row.entry.path) ? "..." : ">"}
            </button>
          {:else}
            <span class="tree-disclosure-placeholder"></span>
          {/if}
          <span class="tree-row">
            <span class="tree-name">{row.entry.name}</span>
          </span>
        </div>
      {/each}
    {/if}
    {#if connected}
      <div
        class="tree-blank-zone"
        role="button"
        tabindex="-1"
        aria-label="File tree blank area"
        onclick={clearTreeSelection}
        onkeydown={handleBlankZoneKeydown}
        oncontextmenu={openBlankContextMenu}
      ></div>
    {/if}
  </div>

  {#if contextMenu}
    <ContextMenu
      x={contextMenu.x}
      y={contextMenu.y}
      items={activeContextMenuItems}
      onSelect={selectContextMenuItem}
      onContextMenu={reopenContextMenuFromPoint}
    />
  {/if}
</aside>
