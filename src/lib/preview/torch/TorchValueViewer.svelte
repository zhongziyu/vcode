<script lang="ts">
  import { Braces, ChevronDown, ChevronRight, Hash, List, Parentheses, Sigma, Type } from "lucide-svelte";
  import { afterUpdate, onDestroy } from "svelte";
  import type { RemoteTorchValueNode } from "../../api/api";

  export let nodes: RemoteTorchValueNode[] = [];
  export let path = "";
  export let truncated = false;

  const ROW_HEIGHT = 28;
  const OVERSCAN = 10;
  let viewport: HTMLDivElement | null = null;
  let observedViewport: HTMLDivElement | null = null;
  let observer: ResizeObserver | null = null;
  let scrollTop = 0;
  let viewportHeight = 0;
  let selectedId = 0;
  let expanded = new Set<number>();
  let initializedPath = "";

  $: nodeById = new Map(nodes.map((node) => [node.id, node]));
  $: childrenByParent = buildChildren(nodes);
  $: roots = childrenByParent.get(null) ?? [];
  $: if (path !== initializedPath || !nodeById.has(selectedId)) {
    initializedPath = path;
    const rootId = roots[0]?.id ?? 0;
    selectedId = rootId;
    expanded = new Set([rootId]);
    if (viewport) viewport.scrollTop = 0;
  }
  $: visibleTree = flattenVisible(roots, childrenByParent, expanded);
  $: visibleStart = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  $: visibleEnd = Math.min(
    visibleTree.length,
    Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN,
  );
  $: visibleRows = visibleTree.slice(visibleStart, visibleEnd);
  $: selected = nodeById.get(selectedId) ?? roots[0] ?? null;
  $: breadcrumb = selected ? nodeBreadcrumb(selected, nodeById) : [];

  function buildChildren(values: RemoteTorchValueNode[]) {
    const result = new Map<number | null, RemoteTorchValueNode[]>();
    for (const node of values) {
      const children = result.get(node.parentId) ?? [];
      children.push(node);
      result.set(node.parentId, children);
    }
    return result;
  }

  function flattenVisible(
    rootNodes: RemoteTorchValueNode[],
    children: Map<number | null, RemoteTorchValueNode[]>,
    open: Set<number>,
  ) {
    const result: Array<{ node: RemoteTorchValueNode; depth: number }> = [];
    const stack = rootNodes.slice().reverse().map((node) => ({ node, depth: 0 }));
    while (stack.length > 0) {
      const current = stack.pop()!;
      result.push(current);
      if (!open.has(current.node.id)) continue;
      const nested = children.get(current.node.id) ?? [];
      for (let index = nested.length - 1; index >= 0; index -= 1) {
        stack.push({ node: nested[index], depth: current.depth + 1 });
      }
    }
    return result;
  }

  function nodeBreadcrumb(node: RemoteTorchValueNode, index: Map<number, RemoteTorchValueNode>) {
    const parts = [node.key];
    let parentId = node.parentId;
    while (parentId !== null && parts.length < 16) {
      const parent = index.get(parentId);
      if (!parent) break;
      parts.unshift(parent.key);
      parentId = parent.parentId;
    }
    return parts;
  }

  function toggle(node: RemoteTorchValueNode) {
    if (node.childCount === 0) return;
    const next = new Set(expanded);
    if (next.has(node.id)) next.delete(node.id);
    else next.add(node.id);
    expanded = next;
  }

  function handleDoubleClick(node: RemoteTorchValueNode) {
    selectedId = node.id;
    toggle(node);
  }

  function syncViewport() {
    if (!viewport) return;
    scrollTop = viewport.scrollTop;
    viewportHeight = viewport.clientHeight;
  }

  afterUpdate(() => {
    if (observedViewport !== viewport) {
      observer?.disconnect();
      observedViewport = viewport;
      observer = null;
      if (viewport) {
        observer = new ResizeObserver(syncViewport);
        observer.observe(viewport);
      }
    }
    syncViewport();
  });

  onDestroy(() => observer?.disconnect());

  function iconFor(node: RemoteTorchValueNode) {
    if (node.kind === "tensor") return Sigma;
    if (node.kind === "dict" || node.kind === "object") return Braces;
    if (node.kind === "list" || node.kind === "set") return List;
    if (node.kind === "tuple") return Parentheses;
    if (node.typeName === "str") return Type;
    return Hash;
  }

  function titleFor(node: RemoteTorchValueNode) {
    if (node.kind === "tensor") return "Tensor";
    if (node.kind === "dict") return "Dictionary";
    if (node.kind === "list") return "List";
    if (node.kind === "tuple") return "Tuple";
    if (node.kind === "object") return node.summary;
    return "Scalar";
  }

  function treeHeight() {
    return "height: " + visibleTree.length * ROW_HEIGHT + "px;";
  }

  function rowStyle(index: number, depth: number) {
    return "transform: translateY(" + index * ROW_HEIGHT + "px); padding-left: "
      + (6 + depth * 16) + "px;";
  }
</script>

<div class="torch-value-viewer">
  <aside class="torch-tree-pane">
    <div class="torch-tree-heading">
      <Braces size={15} />
      <span>{path.split("/").at(-1) ?? path}</span>
    </div>
    <div class="torch-tree-viewport" bind:this={viewport} onscroll={syncViewport}>
      <div class="torch-tree-space" style={treeHeight()}>
        {#each visibleRows as row, index (row.node.id)}
          {@const NodeIcon = iconFor(row.node)}
          <button
            type="button"
            class="torch-tree-row"
            class:selected={row.node.id === selectedId}
            style={rowStyle(visibleStart + index, row.depth)}
            title={row.node.key + ": " + row.node.summary}
            onclick={() => selectedId = row.node.id}
            ondblclick={() => handleDoubleClick(row.node)}
          >
            <span
              class="torch-tree-toggle"
              role="button"
              tabindex="-1"
              onclick={(event) => {
                event.stopPropagation();
                toggle(row.node);
              }}
              onkeydown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  event.stopPropagation();
                  toggle(row.node);
                }
              }}
            >
              {#if row.node.childCount > 0}
                {#if expanded.has(row.node.id)}
                  <ChevronDown size={14} />
                {:else}
                  <ChevronRight size={14} />
                {/if}
              {/if}
            </span>
            <NodeIcon size={14} />
            <span class="torch-tree-key">
              {row.depth === 0 ? (path.split("/").at(-1) ?? row.node.key) : row.node.key}
            </span>
            <span class="torch-tree-summary">{row.node.summary}</span>
          </button>
        {/each}
      </div>
    </div>
    {#if truncated}<div class="torch-tree-limit">Tree preview limit reached</div>{/if}
  </aside>

  <main class="torch-detail">
    {#if selected}
      <header class="torch-detail-header">
        <div class="torch-breadcrumb">
          {#each breadcrumb as part, index}
            {#if index > 0}<ChevronRight size={13} />{/if}
            <span>{part}</span>
          {/each}
        </div>
        <span class="torch-detail-type">{selected.typeName}</span>
      </header>
      <section class="torch-detail-content">
        <h2>{titleFor(selected)}</h2>
        {#if selected.kind === "tensor"}
          <dl class="torch-tensor-meta">
            <div><dt>dtype</dt><dd>{selected.dtype ?? "unknown"}</dd></div>
            <div><dt>shape</dt><dd>[{selected.shape.join(", ")}]</dd></div>
            <div><dt>stride</dt><dd>[{selected.stride.join(", ")}]</dd></div>
            <div><dt>elements</dt><dd>{selected.numel?.toLocaleString() ?? "unknown"}</dd></div>
            <div><dt>storage</dt><dd>{selected.storageKey ?? "unknown"}</dd></div>
            <div><dt>offset</dt><dd>{selected.storageOffset ?? 0}</dd></div>
          </dl>
          <div class="torch-tensor-placeholder">Tensor values are not loaded in metadata view.</div>
        {:else if selected.childCount > 0}
          <div class="torch-container-summary">
            <strong>{selected.summary}</strong>
            <span>Select a child in the tree to inspect its value.</span>
          </div>
        {:else}
          <pre class="torch-scalar-value">{selected.summary}</pre>
        {/if}
      </section>
    {:else}
      <div class="torch-detail-empty">No dictionary value selected</div>
    {/if}
  </main>
</div>

<style>
  .torch-value-viewer { display:grid; grid-template-columns:minmax(220px,38%) minmax(0,1fr); min-width:0; min-height:0; height:100%; background:#1e1e1e; }
  .torch-tree-pane { display:grid; grid-template-rows:32px minmax(0,1fr) auto; min-width:0; min-height:0; border-right:1px solid #3c3c3c; background:#252526; }
  .torch-tree-heading,.torch-detail-header { display:flex; align-items:center; min-width:0; border-bottom:1px solid #333; }
  .torch-tree-heading { gap:7px; padding:0 9px; color:#d4d4d4; font-size:12px; }
  .torch-tree-heading span,.torch-tree-key,.torch-tree-summary { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .torch-tree-viewport { min-height:0; overflow:auto; }
  .torch-tree-space { position:relative; min-width:100%; }
  .torch-tree-row { position:absolute; top:0; left:0; display:grid; grid-template-columns:16px 16px minmax(70px,auto) minmax(0,1fr); align-items:center; gap:3px; width:100%; height:28px; padding-top:0; padding-right:7px; padding-bottom:0; border:0; border-radius:0; color:#ccc; background:transparent; cursor:default; font:12px/28px ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace; text-align:left; }
  .torch-tree-row:hover { background:#2a2d2e; }
  .torch-tree-row.selected { color:#fff; background:#094771; }
  .torch-tree-toggle { display:flex; align-items:center; justify-content:center; width:16px; height:28px; }
  .torch-tree-summary { color:#8f8f8f; }
  .torch-tree-row.selected .torch-tree-summary { color:#d6e7f3; }
  .torch-tree-limit { padding:5px 8px; border-top:1px solid #333; color:#cca700; font-size:11px; }
  .torch-detail { display:grid; grid-template-rows:40px minmax(0,1fr); min-width:0; min-height:0; background:#1e1e1e; }
  .torch-detail-header { justify-content:space-between; gap:12px; padding:0 12px; background:#252526; }
  .torch-breadcrumb { display:flex; align-items:center; min-width:0; overflow:hidden; color:#d4d4d4; font-size:12px; white-space:nowrap; }
  .torch-breadcrumb span { overflow:hidden; text-overflow:ellipsis; }
  .torch-detail-type { flex:0 0 auto; color:#9d9d9d; font-size:11px; }
  .torch-detail-content { min-width:0; min-height:0; overflow:auto; padding:18px 22px; }
  .torch-detail-content h2 { margin:0 0 18px; color:#eee; font-size:16px; font-weight:500; }
  .torch-scalar-value { margin:0; padding:12px; overflow:auto; border:1px solid #333; color:#e8e8e8; background:#181818; font:14px/1.6 ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace; white-space:pre-wrap; overflow-wrap:anywhere; }
  .torch-container-summary { display:flex; flex-direction:column; gap:7px; color:#9d9d9d; font-size:12px; }
  .torch-container-summary strong { color:#d4d4d4; font-weight:500; }
  .torch-tensor-meta { display:grid; grid-template-columns:repeat(2,minmax(180px,1fr)); gap:1px; max-width:720px; margin:0; border:1px solid #333; background:#333; }
  .torch-tensor-meta div { display:grid; grid-template-columns:76px minmax(0,1fr); padding:8px 10px; background:#202020; }
  .torch-tensor-meta dt { color:#9d9d9d; }
  .torch-tensor-meta dd { min-width:0; margin:0; overflow:hidden; color:#d4d4d4; font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace; text-overflow:ellipsis; white-space:nowrap; }
  .torch-tensor-placeholder { margin-top:12px; color:#858585; font-size:11px; }
  .torch-detail-empty { grid-row:1/-1; display:flex; align-items:center; justify-content:center; color:#858585; }
  @media (max-width:720px) { .torch-value-viewer { grid-template-columns:minmax(180px,45%) minmax(0,1fr); } .torch-tensor-meta { grid-template-columns:1fr; } }
</style>
