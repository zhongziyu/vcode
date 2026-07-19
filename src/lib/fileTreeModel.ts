import type { RemoteEntry } from "./api";
import type { TreeRow } from "./fileTreeTypes";

export const DEFAULT_MAX_CACHED_TREE_DIRECTORIES = 24;
export const parentTreeKey = "__vcode_parent_directory__";

export type FileTreeModelInput = {
  entries: RemoteEntry[];
  canNavigateUp: boolean;
  maxCachedTreeDirectories?: number;
};

export type FileTreeModelState = {
  selectedTreeKey: string;
  expandedTreePaths: Set<string>;
  loadingTreePaths: Set<string>;
  childEntriesByPath: Record<string, RemoteEntry[]>;
  loadedTreePathOrder: string[];
  treeRows: TreeRow[];
};

export function createFileTreeModelState(): FileTreeModelState {
  return {
    selectedTreeKey: "",
    expandedTreePaths: new Set(),
    loadingTreePaths: new Set(),
    childEntriesByPath: {},
    loadedTreePathOrder: [],
    treeRows: [],
  };
}

export function resetFileTreeModelState(input: FileTreeModelInput): FileTreeModelState {
  return rebuildFileTreeRows(createFileTreeModelState(), input);
}

export function rebuildFileTreeRows(
  state: FileTreeModelState,
  input: FileTreeModelInput,
): FileTreeModelState {
  const rows = buildVisibleTreeRows(input.entries, input.canNavigateUp, state);
  const pruned = pruneDetachedDirectoryState(state, rows);
  const selectedTreeKey =
    pruned.selectedTreeKey && findFileTreeRowInRows(rows, pruned.selectedTreeKey)
      ? pruned.selectedTreeKey
      : "";

  return {
    ...pruned,
    selectedTreeKey,
    treeRows: rows,
  };
}

export function selectFileTreeRowKey(
  state: FileTreeModelState,
  selectedTreeKey: string,
): FileTreeModelState {
  return {
    ...state,
    selectedTreeKey,
  };
}

export function clearFileTreeSelection(state: FileTreeModelState): FileTreeModelState {
  if (!state.selectedTreeKey) {
    return state;
  }

  return {
    ...state,
    selectedTreeKey: "",
  };
}

export function setFileTreePathExpanded(
  state: FileTreeModelState,
  path: string,
  expanded: boolean,
  input: FileTreeModelInput,
): FileTreeModelState {
  return rebuildFileTreeRows(
    {
      ...state,
      expandedTreePaths: setPathMembership(state.expandedTreePaths, path, expanded),
    },
    input,
  );
}

export function setFileTreePathLoading(
  state: FileTreeModelState,
  path: string,
  loading: boolean,
  input: FileTreeModelInput,
): FileTreeModelState {
  return rebuildFileTreeRows(
    {
      ...state,
      loadingTreePaths: setPathMembership(state.loadingTreePaths, path, loading),
    },
    input,
  );
}

export function setFileTreeChildren(
  state: FileTreeModelState,
  path: string,
  children: RemoteEntry[],
  input: FileTreeModelInput,
): FileTreeModelState {
  const childEntriesByPath = {
    ...state.childEntriesByPath,
    [path]: children,
  };
  const loadedTreePathOrder = touchLoadedTreePath(state.loadedTreePathOrder, path);
  const limitedCache = enforceLoadedTreePathLimit(
    childEntriesByPath,
    loadedTreePathOrder,
    state.expandedTreePaths,
    state.loadingTreePaths,
    input.maxCachedTreeDirectories ?? DEFAULT_MAX_CACHED_TREE_DIRECTORIES,
  );

  return rebuildFileTreeRows(
    {
      ...state,
      childEntriesByPath: limitedCache.childEntriesByPath,
      loadedTreePathOrder: limitedCache.loadedTreePathOrder,
    },
    input,
  );
}

export function isFileTreePathExpanded(state: FileTreeModelState, path: string) {
  return state.expandedTreePaths.has(path);
}

export function isFileTreePathLoading(state: FileTreeModelState, path: string) {
  return state.loadingTreePaths.has(path);
}

export function hasLoadedFileTreeChildren(state: FileTreeModelState, path: string) {
  return Object.prototype.hasOwnProperty.call(state.childEntriesByPath, path);
}

export function findVisibleFileTreeRow(state: FileTreeModelState, key: string) {
  return findFileTreeRowInRows(state.treeRows, key);
}

export function currentFileTreeRowIndex(state: FileTreeModelState, fallbackKey = "") {
  const preferredKey = state.selectedTreeKey || fallbackKey;
  const index = state.treeRows.findIndex((row) => fileTreeRowKey(row) === preferredKey);
  return index >= 0 ? index : 0;
}

export function findFileTreeParentRowIndex(rows: TreeRow[], index: number) {
  const row = rows[index];
  if (!row || row.kind === "parent") {
    return -1;
  }

  if (row.depth === 0) {
    return rows.findIndex((candidate) => candidate.kind === "parent");
  }

  for (let candidateIndex = index - 1; candidateIndex >= 0; candidateIndex -= 1) {
    if (rows[candidateIndex].depth === row.depth - 1) {
      return candidateIndex;
    }
  }

  return -1;
}

export function treeItemTabIndex(state: FileTreeModelState, key: string, index: number) {
  if (state.selectedTreeKey) {
    return state.selectedTreeKey === key ? 0 : -1;
  }

  return index === 0 ? 0 : -1;
}

export function fileTreeRowKey(row: TreeRow) {
  return row.kind === "parent" ? parentTreeKey : row.entry.path;
}

function buildVisibleTreeRows(
  entries: RemoteEntry[],
  canNavigateUp: boolean,
  state: FileTreeModelState,
) {
  const rows: TreeRow[] = [];

  if (canNavigateUp) {
    rows.push({ kind: "parent", depth: 0 });
  }

  appendTreeRows(entries, 0, rows, state);
  return rows;
}

function appendTreeRows(
  source: RemoteEntry[],
  depth: number,
  rows: TreeRow[],
  state: FileTreeModelState,
) {
  for (const entry of source) {
    rows.push({ kind: "entry", entry, depth });

    if (entry.metadata.kind === "directory" && isFileTreePathExpanded(state, entry.path)) {
      appendTreeRows(state.childEntriesByPath[entry.path] ?? [], depth + 1, rows, state);
    }
  }
}

function pruneDetachedDirectoryState(
  state: FileTreeModelState,
  rows: TreeRow[],
): FileTreeModelState {
  const visibleDirectories = new Set(
    rows
      .filter((row): row is Extract<TreeRow, { kind: "entry" }> =>
        row.kind === "entry" && row.entry.metadata.kind === "directory",
      )
      .map((row) => row.entry.path),
  );

  return {
    ...state,
    expandedTreePaths: intersectPathSet(state.expandedTreePaths, visibleDirectories),
    loadingTreePaths: intersectPathSet(state.loadingTreePaths, visibleDirectories),
    childEntriesByPath: pruneChildEntries(state.childEntriesByPath, visibleDirectories),
    loadedTreePathOrder: state.loadedTreePathOrder.filter((path) => visibleDirectories.has(path)),
  };
}

function pruneChildEntries(
  childEntriesByPath: Record<string, RemoteEntry[]>,
  visibleDirectories: Set<string>,
) {
  const nextChildEntriesByPath: Record<string, RemoteEntry[]> = {};

  for (const [path, children] of Object.entries(childEntriesByPath)) {
    if (visibleDirectories.has(path)) {
      nextChildEntriesByPath[path] = children;
    }
  }

  return nextChildEntriesByPath;
}

function intersectPathSet(source: Set<string>, allowedPaths: Set<string>) {
  const next = new Set<string>();

  for (const path of source) {
    if (allowedPaths.has(path)) {
      next.add(path);
    }
  }

  return next;
}

function setPathMembership(source: Set<string>, path: string, present: boolean) {
  const next = new Set(source);

  if (present) {
    next.add(path);
  } else {
    next.delete(path);
  }

  return next;
}

function touchLoadedTreePath(loadedTreePathOrder: string[], path: string) {
  return [...loadedTreePathOrder.filter((loadedPath) => loadedPath !== path), path];
}

function enforceLoadedTreePathLimit(
  childEntriesByPath: Record<string, RemoteEntry[]>,
  loadedTreePathOrder: string[],
  expandedTreePaths: Set<string>,
  loadingTreePaths: Set<string>,
  maxCachedTreeDirectories: number,
) {
  if (loadedTreePathOrder.length <= maxCachedTreeDirectories) {
    return { childEntriesByPath, loadedTreePathOrder };
  }

  const nextChildEntriesByPath = { ...childEntriesByPath };
  const nextLoadedTreePathOrder = [...loadedTreePathOrder];

  while (nextLoadedTreePathOrder.length > maxCachedTreeDirectories) {
    const pathToEvict = nextLoadedTreePathOrder.find(
      (path) => !expandedTreePaths.has(path) && !loadingTreePaths.has(path),
    );

    if (!pathToEvict) {
      break;
    }

    delete nextChildEntriesByPath[pathToEvict];
    nextLoadedTreePathOrder.splice(nextLoadedTreePathOrder.indexOf(pathToEvict), 1);
  }

  return {
    childEntriesByPath: nextChildEntriesByPath,
    loadedTreePathOrder: nextLoadedTreePathOrder,
  };
}

function findFileTreeRowInRows(rows: TreeRow[], key: string) {
  return rows.find((row) => fileTreeRowKey(row) === key) ?? null;
}
