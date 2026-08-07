import { describe, expect, it } from "vitest";
import type { RemoteEntry, RemoteFileKind, RemoteMetadata } from "../api/api";
import {
  applyFileTreeChildrenLoadFailure,
  applyFileTreeChildrenLoadSuccess,
  beginFileTreeChildrenLoad,
  createFileTreeModelState,
  currentFileTreeRowIndex,
  fileTreeRowKey,
  fileTreeRowIndex,
  findFileTreeParentRowIndex,
  hasLoadedFileTreeChildren,
  isFileTreeChildrenLoadCurrent,
  isFileTreePathExpanded,
  isFileTreePathLoading,
  loadedExpandedFileTreeDirectories,
  parentTreeKey,
  rebuildFileTreeRows,
  resetFileTreeModelState,
  selectFileTreeRowKey,
  setFileTreeChildren,
  setFileTreePathExpanded,
  setFileTreePathLoading,
  treeItemTabIndex,
} from "./fileTreeModel";

function metadata(kind: RemoteFileKind): RemoteMetadata {
  return {
    kind,
    size: 0,
    mtimeMs: null,
    permissions: null,
    uid: null,
    gid: null,
  };
}

function entry(path: string, kind: RemoteFileKind): RemoteEntry {
  return {
    path,
    name: path.split("/").pop() || path,
    metadata: metadata(kind),
  };
}

function rowKeys(rows: ReturnType<typeof createFileTreeModelState>["treeRows"]) {
  return rows.map(fileTreeRowKey);
}

describe("fileTreeModel", () => {
  it("builds visible rows with the parent row and expanded children", () => {
    const src = entry("/work/src", "directory");
    const readme = entry("/work/README.md", "file");
    const main = entry("/work/src/main.py", "file");
    const input = {
      entries: [src, readme],
      canNavigateUp: true,
    };

    let state = resetFileTreeModelState(input);
    expect(rowKeys(state.treeRows)).toEqual([parentTreeKey, src.path, readme.path]);

    state = setFileTreePathExpanded(state, src.path, true, input);
    state = setFileTreeChildren(state, src.path, [main], input);

    expect(rowKeys(state.treeRows)).toEqual([parentTreeKey, src.path, main.path, readme.path]);
    expect(state.treeRows.find((row) => fileTreeRowKey(row) === main.path)?.depth).toBe(1);
    expect(fileTreeRowIndex(state, parentTreeKey)).toBe(0);
    expect(fileTreeRowIndex(state, main.path)).toBe(2);
    expect(fileTreeRowIndex(state, "/work/missing.py")).toBe(-1);
  });

  it("resets expansion and selection for a new directory view", () => {
    const src = entry("/work/src", "directory");
    const input = { entries: [src], canNavigateUp: false };
    let state = resetFileTreeModelState(input);

    state = selectFileTreeRowKey(state, src.path);
    state = setFileTreePathExpanded(state, src.path, true, input);
    state = setFileTreeChildren(state, src.path, [entry("/work/src/main.py", "file")], input);

    const reset = resetFileTreeModelState({
      entries: [entry("/tmp/app.log", "file")],
      canNavigateUp: true,
    });

    expect(reset.selectedTreeKey).toBe("");
    expect(reset.expandedTreePaths.size).toBe(0);
    expect(reset.loadedTreePathOrder).toEqual([]);
    expect(rowKeys(reset.treeRows)).toEqual([parentTreeKey, "/tmp/app.log"]);
  });

  it("prunes detached expansion, loading, cache, and selection state", () => {
    const src = entry("/work/src", "directory");
    const input = { entries: [src], canNavigateUp: false };
    let state = resetFileTreeModelState(input);

    state = setFileTreePathExpanded(state, src.path, true, input);
    const load = beginFileTreeChildrenLoad(state, src.path, input);
    state = load.state;
    state = setFileTreeChildren(state, src.path, [entry("/work/src/main.py", "file")], input);
    state = selectFileTreeRowKey(state, src.path);

    state = rebuildFileTreeRows(state, {
      entries: [entry("/work/README.md", "file")],
      canNavigateUp: false,
    });

    expect(state.selectedTreeKey).toBe("");
    expect(isFileTreePathExpanded(state, src.path)).toBe(false);
    expect(isFileTreePathLoading(state, src.path)).toBe(false);
    expect(isFileTreeChildrenLoadCurrent(state, load.request)).toBe(false);
    expect(hasLoadedFileTreeChildren(state, src.path)).toBe(false);
    expect(state.loadedTreePathOrder).toEqual([]);
  });

  it("evicts the oldest cached unloaded collapsed directory first", () => {
    const one = entry("/work/one", "directory");
    const two = entry("/work/two", "directory");
    const three = entry("/work/three", "directory");
    const input = {
      entries: [one, two, three],
      canNavigateUp: false,
      maxCachedTreeDirectories: 2,
    };
    let state = resetFileTreeModelState(input);

    state = setFileTreeChildren(state, one.path, [], input);
    state = setFileTreeChildren(state, two.path, [], input);
    state = setFileTreeChildren(state, three.path, [], input);

    expect(hasLoadedFileTreeChildren(state, one.path)).toBe(false);
    expect(hasLoadedFileTreeChildren(state, two.path)).toBe(true);
    expect(hasLoadedFileTreeChildren(state, three.path)).toBe(true);
    expect(state.loadedTreePathOrder).toEqual([two.path, three.path]);
  });

  it("keeps expanded or loading cached directories over collapsed idle directories", () => {
    const one = entry("/work/one", "directory");
    const two = entry("/work/two", "directory");
    const three = entry("/work/three", "directory");
    const input = {
      entries: [one, two, three],
      canNavigateUp: false,
      maxCachedTreeDirectories: 2,
    };
    let state = resetFileTreeModelState(input);

    state = setFileTreePathExpanded(state, one.path, true, input);
    state = setFileTreeChildren(state, one.path, [], input);
    state = setFileTreeChildren(state, two.path, [], input);
    state = setFileTreeChildren(state, three.path, [], input);

    expect(hasLoadedFileTreeChildren(state, one.path)).toBe(true);
    expect(hasLoadedFileTreeChildren(state, two.path)).toBe(false);
    expect(hasLoadedFileTreeChildren(state, three.path)).toBe(true);
    expect(state.loadedTreePathOrder).toEqual([one.path, three.path]);
  });

  it("lists only expanded directories whose child entries are still cached", () => {
    const expanded = entry("/work/expanded", "directory");
    const collapsed = entry("/work/collapsed", "directory");
    const unloaded = entry("/work/unloaded", "directory");
    const input = {
      entries: [expanded, collapsed, unloaded],
      canNavigateUp: false,
    };
    let state = resetFileTreeModelState(input);
    state = setFileTreePathExpanded(state, expanded.path, true, input);
    state = setFileTreePathExpanded(state, unloaded.path, true, input);
    state = setFileTreeChildren(state, expanded.path, [], input);
    state = setFileTreeChildren(state, collapsed.path, [], input);

    expect(loadedExpandedFileTreeDirectories(state)).toEqual([expanded.path]);
  });

  it("starts child loads with per-path request generations", () => {
    const src = entry("/work/src", "directory");
    const input = { entries: [src], canNavigateUp: false };
    const state = setFileTreePathExpanded(resetFileTreeModelState(input), src.path, true, input);

    const load = beginFileTreeChildrenLoad(state, src.path, input);

    expect(load.request).toEqual({ path: src.path, generation: 1 });
    expect(load.state.childLoadGeneration).toBe(1);
    expect(isFileTreePathLoading(load.state, src.path)).toBe(true);
    expect(isFileTreeChildrenLoadCurrent(load.state, load.request)).toBe(true);
  });

  it("applies fresh child load results and clears the loading request", () => {
    const src = entry("/work/src", "directory");
    const main = entry("/work/src/main.py", "file");
    const input = { entries: [src], canNavigateUp: false };
    const expanded = setFileTreePathExpanded(resetFileTreeModelState(input), src.path, true, input);
    const load = beginFileTreeChildrenLoad(expanded, src.path, input);

    const result = applyFileTreeChildrenLoadSuccess(load.state, load.request, [main], input);

    expect(result.kind).toBe("loaded");
    expect(isFileTreePathLoading(result.state, src.path)).toBe(false);
    expect(isFileTreeChildrenLoadCurrent(result.state, load.request)).toBe(false);
    expect(hasLoadedFileTreeChildren(result.state, src.path)).toBe(true);
    expect(rowKeys(result.state.treeRows)).toEqual([src.path, main.path]);
  });

  it("ignores stale child load results after a later request starts for the same path", () => {
    const src = entry("/work/src", "directory");
    const main = entry("/work/src/main.py", "file");
    const input = { entries: [src], canNavigateUp: false };
    let state = setFileTreePathExpanded(resetFileTreeModelState(input), src.path, true, input);
    const firstLoad = beginFileTreeChildrenLoad(state, src.path, input);
    const secondLoad = beginFileTreeChildrenLoad(firstLoad.state, src.path, input);
    state = secondLoad.state;

    const stale = applyFileTreeChildrenLoadSuccess(state, firstLoad.request, [main], input);

    expect(stale.kind).toBe("stale");
    expect(isFileTreePathLoading(stale.state, src.path)).toBe(true);
    expect(hasLoadedFileTreeChildren(stale.state, src.path)).toBe(false);
    expect(isFileTreeChildrenLoadCurrent(stale.state, secondLoad.request)).toBe(true);
  });

  it("ignores child load results after the directory view resets", () => {
    const src = entry("/work/src", "directory");
    const input = { entries: [src], canNavigateUp: false };
    const expanded = setFileTreePathExpanded(resetFileTreeModelState(input), src.path, true, input);
    const load = beginFileTreeChildrenLoad(expanded, src.path, input);
    const reset = resetFileTreeModelState({
      entries: [entry("/tmp/app.log", "file")],
      canNavigateUp: true,
    });

    const stale = applyFileTreeChildrenLoadSuccess(
      reset,
      load.request,
      [entry("/work/src/main.py", "file")],
      {
        entries: [entry("/tmp/app.log", "file")],
        canNavigateUp: true,
      },
    );

    expect(stale.kind).toBe("stale");
    expect(rowKeys(stale.state.treeRows)).toEqual([parentTreeKey, "/tmp/app.log"]);
  });

  it("clears current child load failures and can collapse initial expansions", () => {
    const src = entry("/work/src", "directory");
    const input = { entries: [src], canNavigateUp: false };
    const expanded = setFileTreePathExpanded(resetFileTreeModelState(input), src.path, true, input);
    const load = beginFileTreeChildrenLoad(expanded, src.path, input);

    const failed = applyFileTreeChildrenLoadFailure(
      load.state,
      load.request,
      input,
      { collapse: true },
    );

    expect(failed.kind).toBe("failed");
    expect(isFileTreePathLoading(failed.state, src.path)).toBe(false);
    expect(isFileTreePathExpanded(failed.state, src.path)).toBe(false);
    expect(isFileTreeChildrenLoadCurrent(failed.state, load.request)).toBe(false);
  });

  it("derives keyboard navigation indexes and tab stops", () => {
    const src = entry("/work/src", "directory");
    const input = { entries: [src], canNavigateUp: true };
    let state = resetFileTreeModelState(input);

    expect(currentFileTreeRowIndex(state, src.path)).toBe(1);
    expect(findFileTreeParentRowIndex(state.treeRows, 1)).toBe(0);
    expect(treeItemTabIndex(state, parentTreeKey, 0)).toBe(0);
    expect(treeItemTabIndex(state, src.path, 1)).toBe(-1);

    state = selectFileTreeRowKey(state, src.path);
    expect(currentFileTreeRowIndex(state)).toBe(1);
    expect(treeItemTabIndex(state, parentTreeKey, 0)).toBe(-1);
    expect(treeItemTabIndex(state, src.path, 1)).toBe(0);
  });
});
