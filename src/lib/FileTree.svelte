<script lang="ts">
  import { onMount, tick } from "svelte";
  import { ArrowUp, Folder } from "lucide-svelte";
  import ContextMenu from "./ContextMenu.svelte";
  import type { RemoteEntry } from "./api";
  import type { ContextMenuItem, CreateEntryKind, DirectoryChange, TreeRow } from "./fileTreeTypes";

  type TreeMenu =
    | { kind: "entry"; entry: RemoteEntry; x: number; y: number }
    | { kind: "blank"; x: number; y: number };
  type TreeContextTarget = { kind: "entry"; entry: RemoteEntry } | { kind: "blank" };
  const parentTreeKey = "__vcode_parent_directory__";

  export let connected = false;
  export let entries: RemoteEntry[] = [];
  export let currentPath = ".";
  export let directoryChange: DirectoryChange | null = null;
  export let busy = false;
  export let canNavigateUp = false;
  export let onNavigateUp: () => void | Promise<void> = () => {};
  export let onLoadChildren: (path: string) => Promise<RemoteEntry[]> = async () => [];
  export let onOpenFile: (entry: RemoteEntry) => void | Promise<void> = () => {};
  export let onEnterDirectory: (entry: RemoteEntry) => void | Promise<void> = () => {};
  export let onRename: (entry: RemoteEntry) => void | Promise<void> = () => {};
  export let onCreate: (kind: CreateEntryKind, parentPath: string) => void | Promise<void> = () => {};
  export let onRefresh: () => void | Promise<void> = () => {};
  export let onStatus: (message: string) => void = () => {};

  let selectedTreeKey = "";
  let expandedTreePaths = new Set<string>();
  let loadingTreePaths = new Set<string>();
  let childEntriesByPath: Record<string, RemoteEntry[]> = {};
  let treeRows: TreeRow[] = [];
  let contextMenu: TreeMenu | null = null;
  let activeContextMenuItems: ContextMenuItem[] = [];
  let previousEntries: RemoteEntry[] | null = null;
  let previousPath = "";
  let previousCanNavigateUp = false;
  let previousDirectoryChangeVersion = 0;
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

  $: if (currentPath !== previousPath) {
    previousPath = currentPath;
    previousCanNavigateUp = canNavigateUp;
    previousEntries = entries;
    selectedTreeKey = "";
    resetTreeExpansion();
    rebuildVisibleTreeRows();
  }

  $: if (currentPath === previousPath && (entries !== previousEntries || canNavigateUp !== previousCanNavigateUp)) {
    previousEntries = entries;
    previousCanNavigateUp = canNavigateUp;
    rebuildVisibleTreeRows();
  }

  $: if (!busy && directoryChange && directoryChange.version !== previousDirectoryChangeVersion) {
    previousDirectoryChangeVersion = directoryChange.version;
    void refreshChangedDirectory(directoryChange.path);
  }

  function resetTreeExpansion() {
    expandedTreePaths = new Set<string>();
    loadingTreePaths = new Set<string>();
    childEntriesByPath = {};
  }

  function rebuildVisibleTreeRows() {
    const rows: TreeRow[] = [];

    if (canNavigateUp) {
      rows.push({ kind: "parent", depth: 0 });
    }

    appendTreeRows(entries, 0, rows);
    treeRows = rows;

    if (selectedTreeKey && !findVisibleRow(selectedTreeKey)) {
      selectedTreeKey = "";
    }
  }

  function appendTreeRows(source: RemoteEntry[], depth: number, rows: TreeRow[]) {
    for (const entry of source) {
      rows.push({ kind: "entry", entry, depth });

      if (entry.metadata.kind === "directory" && isTreePathExpanded(entry.path)) {
        appendTreeRows(childEntriesByPath[entry.path] ?? [], depth + 1, rows);
      }
    }
  }

  function selectTreeRow(row: TreeRow, focus = true) {
    if (row.kind === "parent") {
      selectParentDirectoryRow(focus);
      return;
    }

    selectTreeEntry(row.entry, focus);
  }

  function selectParentDirectoryRow(focus = true) {
    closeContextMenu();
    selectedTreeKey = parentTreeKey;
    if (focus) {
      void focusTreeRow(parentTreeKey);
    }
    onStatus("Selected parent directory");
  }

  function selectTreeEntry(entry: RemoteEntry, focus = true) {
    closeContextMenu();
    selectedTreeKey = entry.path;
    if (focus) {
      void focusTreeRow(entry.path);
    }
    onStatus(`Selected ${entry.path}`);
  }

  async function handleTreeItemClick(event: MouseEvent, row: TreeRow) {
    if (busy) {
      onStatus("Wait for the current operation");
      return;
    }

    if (event.detail >= 2) {
      event.preventDefault();
      await openTreeRow(row);
      return;
    }

    selectTreeRow(row);
  }

  async function handleTreeItemKeydown(event: KeyboardEvent, row: TreeRow) {
    if (event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      await openTreeRow(row);
      return;
    }

    if (event.key === " ") {
      event.preventDefault();
      event.stopPropagation();
      selectTreeRow(row);
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      event.stopPropagation();
      moveTreeSelection(treeRowKey(row), 1);
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      moveTreeSelection(treeRowKey(row), -1);
      return;
    }

    if (event.key === "Home") {
      event.preventDefault();
      event.stopPropagation();
      moveTreeSelectionToIndex(0);
      return;
    }

    if (event.key === "End") {
      event.preventDefault();
      event.stopPropagation();
      moveTreeSelectionToIndex(treeRows.length - 1);
      return;
    }

    if (event.key === "ArrowLeft") {
      event.preventDefault();
      event.stopPropagation();
      await moveTreeSelectionLeft(row);
      return;
    }

    if (event.key !== "ArrowRight") {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    await moveTreeSelectionRight(row);
  }

  async function openTreeRow(row: TreeRow) {
    if (row.kind === "parent") {
      await openParentDirectoryRow();
      return;
    }

    await openTreeEntry(row.entry);
  }

  async function openParentDirectoryRow() {
    if (!connected || busy) {
      onStatus(busy ? "Wait for the current operation" : "Not connected");
      return;
    }

    if (!canNavigateUp) {
      onStatus("Already at root");
      return;
    }

    closeContextMenu();
    selectedTreeKey = parentTreeKey;
    await onNavigateUp();
  }

  function moveTreeSelection(fallbackKey: string, delta: number) {
    const index = currentTreeRowIndex(fallbackKey);
    moveTreeSelectionToIndex(index + delta);
  }

  function moveTreeSelectionToIndex(index: number) {
    if (treeRows.length === 0) {
      return;
    }

    const nextIndex = Math.min(Math.max(index, 0), treeRows.length - 1);
    const nextRow = treeRows[nextIndex];

    if (!nextRow) {
      return;
    }

    selectTreeRow(nextRow);
  }

  async function moveTreeSelectionRight(row: TreeRow) {
    if (row.kind === "parent") {
      return;
    }

    const entry = row.entry;
    if (entry.metadata.kind !== "directory") {
      return;
    }

    const index = currentTreeRowIndex(treeRowKey(row));

    if (!isTreePathExpanded(entry.path)) {
      selectedTreeKey = entry.path;
      await toggleDirectoryExpansion(entry);
      await focusTreeRow(entry.path);
      return;
    }

    const nextRow = treeRows[index + 1];
    if (nextRow && nextRow.depth > treeRows[index].depth) {
      selectTreeRow(nextRow);
    }
  }

  async function moveTreeSelectionLeft(row: TreeRow) {
    if (row.kind === "parent") {
      return;
    }

    const entry = row.entry;
    const index = currentTreeRowIndex(treeRowKey(row));
    const currentRow = treeRows[index];

    if (!currentRow) {
      return;
    }

    if (entry.metadata.kind === "directory" && isTreePathExpanded(entry.path)) {
      selectedTreeKey = entry.path;
      setTreePathExpanded(entry.path, false);
      await focusTreeRow(entry.path);
      onStatus(`Collapsed ${entry.path}`);
      return;
    }

    const parentIndex = findParentTreeRowIndex(index);
    if (parentIndex >= 0) {
      selectTreeRow(treeRows[parentIndex]);
    }
  }

  function currentTreeRowIndex(fallbackKey = "") {
    const preferredKey = selectedTreeKey || fallbackKey;
    const index = treeRows.findIndex((row) => treeRowKey(row) === preferredKey);
    return index >= 0 ? index : 0;
  }

  function findParentTreeRowIndex(index: number) {
    const row = treeRows[index];
    if (!row || row.kind === "parent") {
      return -1;
    }

    if (row.depth === 0) {
      return treeRows.findIndex((candidate) => candidate.kind === "parent");
    }

    for (let candidateIndex = index - 1; candidateIndex >= 0; candidateIndex -= 1) {
      if (treeRows[candidateIndex].depth === row.depth - 1) {
        return candidateIndex;
      }
    }

    return -1;
  }

  function treeItemTabIndex(key: string, index: number) {
    if (selectedTreeKey) {
      return selectedTreeKey === key ? 0 : -1;
    }

    return index === 0 ? 0 : -1;
  }

  async function focusTreeRow(key: string) {
    await tick();
    const element = findTreeItemElement(key);
    element?.focus({ preventScroll: true });
    element?.scrollIntoView({ block: "nearest" });
  }

  function findTreeItemElement(key: string) {
    if (!treeElement) {
      return null;
    }

    return Array.from(treeElement.querySelectorAll<HTMLElement>(".tree-item")).find(
      (element) => element.dataset.treeKey === key,
    ) ?? null;
  }

  function treeRowKey(row: TreeRow) {
    return row.kind === "parent" ? parentTreeKey : row.entry.path;
  }

  async function openTreeEntry(entry: RemoteEntry) {
    if (!connected || busy) {
      onStatus(busy ? "Wait for the current operation" : "Not connected");
      return;
    }

    closeContextMenu();
    selectedTreeKey = entry.path;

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

    selectedTreeKey = entry.path;
    await toggleDirectoryExpansion(entry);
  }

  async function toggleDirectoryExpansion(entry: RemoteEntry) {
    if (entry.metadata.kind !== "directory" || isTreePathLoading(entry.path)) {
      return;
    }

    if (!connected || busy) {
      onStatus(busy ? "Wait for the current operation" : "Not connected");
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

  async function refreshChangedDirectory(path: string) {
    if (!connected || path === currentPath || (!isTreePathExpanded(path) && !childEntriesByPath[path])) {
      return;
    }

    try {
      const children = await onLoadChildren(path);
      setTreeChildren(path, children);
    } catch (error) {
      onStatus(errorMessage(error));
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
    selectedTreeKey = entry.path;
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
        const key = treeItem.dataset.treeKey;
        const row = key ? findVisibleRow(key) : null;
        return row?.kind === "entry" ? { kind: "entry", entry: row.entry } : { kind: "blank" };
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

  function findVisibleRow(key: string) {
    return treeRows.find((row) => treeRowKey(row) === key) ?? null;
  }

  function clearTreeSelection(event: MouseEvent) {
    event.stopPropagation();
    closeContextMenu();

    if (!selectedTreeKey) {
      return;
    }

    selectedTreeKey = "";
    onStatus("Selection cleared");
  }

  function handleBlankZoneKeydown(event: KeyboardEvent) {
    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }

    event.preventDefault();
    closeContextMenu();
    selectedTreeKey = "";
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
    const items: ContextMenuItem[] = [
      {
        id: "open",
        label:
          entry.metadata.kind === "directory"
            ? isTreePathExpanded(entry.path)
              ? "Collapse"
              : "Expand"
            : "Open",
      },
    ];

    if (entry.metadata.kind === "directory") {
      items.push(
        { id: "newFile", label: "New File", separatorBefore: true },
        { id: "newDirectory", label: "New Folder" },
      );
    }

    items.push(
      { id: "rename", label: "Rename", separatorBefore: entry.metadata.kind !== "directory" },
      { id: "copyPath", label: "Copy Path" },
      { id: "refresh", label: "Refresh", separatorBefore: true },
    );

    return items;
  }

  async function selectContextMenuItem(id: string) {
    const menu = contextMenu;
    closeContextMenu();

    if (!menu) {
      return;
    }

    if (menu.kind === "blank") {
      if (id === "newFile") {
        await onCreate("file", currentPath);
      } else if (id === "newDirectory") {
        await onCreate("directory", currentPath);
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
        selectedTreeKey = entry.path;
        await toggleDirectoryExpansion(entry);
      } else {
        await openTreeEntry(entry);
      }
    } else if (id === "newFile" && entry.metadata.kind === "directory") {
      await onCreate("file", entry.path);
    } else if (id === "newDirectory" && entry.metadata.kind === "directory") {
      await onCreate("directory", entry.path);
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
    {:else if treeRows.length === 0}
      <div class="empty-tree">No entries</div>
    {:else}
      {#each treeRows as row, index (treeRowKey(row))}
        <div
          class="tree-item"
          class:file-row={row.kind === "entry" && row.entry.metadata.kind === "file"}
          class:parent-row={row.kind === "parent"}
          class:selected={selectedTreeKey === treeRowKey(row)}
          style={`--tree-indent: ${row.depth * 16}px`}
          data-tree-key={treeRowKey(row)}
          role="treeitem"
          tabindex={treeItemTabIndex(treeRowKey(row), index)}
          aria-level={row.depth + 1}
          aria-selected={selectedTreeKey === treeRowKey(row)}
          aria-expanded={row.kind === "entry" && row.entry.metadata.kind === "directory"
            ? isTreePathExpanded(row.entry.path)
            : undefined}
          onclick={(event) => handleTreeItemClick(event, row)}
          onkeydown={(event) => void handleTreeItemKeydown(event, row)}
          oncontextmenu={(event) =>
            row.kind === "entry" ? openEntryContextMenu(event, row.entry) : openBlankContextMenu(event)}
        >
          {#if row.kind === "parent"}
            <span class="tree-disclosure-placeholder"></span>
          {:else if row.entry.metadata.kind === "directory"}
            <button
              class="tree-disclosure"
              class:expanded={isTreePathExpanded(row.entry.path) && !isTreePathLoading(row.entry.path)}
              type="button"
              tabindex="-1"
              title={isTreePathExpanded(row.entry.path) ? "Collapse" : "Expand"}
              onclick={(event) => toggleTreeDirectory(event, row.entry)}
            >
              {isTreePathLoading(row.entry.path) ? "..." : ">"}
            </button>
          {:else}
            <span class="tree-disclosure-placeholder"></span>
          {/if}
          <span class="tree-row">
            <span class="tree-name">{row.kind === "parent" ? ".." : row.entry.name}</span>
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
