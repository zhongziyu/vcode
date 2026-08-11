<script lang="ts">
  import { RefreshCw } from "lucide-svelte";
  import { afterUpdate, onDestroy } from "svelte";
  import type { RemoteTorchValueNode } from "../../api/api";
  import ArrayPlot from "../array/ArrayPlot.svelte";
  import type { TorchTensorView } from "../previewTypes";

  export let node: RemoteTorchValueNode;
  export let view: TorchTensorView | null = null;
  export let onSelectTensor: (nodeId: number) => void | Promise<void> = () => {};
  export let onSelectAxes: (
    nodeId: number,
    rowAxis: number,
    columnAxis: number | null,
    fixedIndices: number[],
  ) => void | Promise<void> = () => {};
  export let onLoadMore: () => void | Promise<void> = () => {};

  const ROW_HEIGHT = 28;
  const OVERSCAN = 8;
  let mode: "data" | "plot" = "data";
  let viewport: HTMLDivElement | null = null;
  let observedViewport: HTMLDivElement | null = null;
  let observer: ResizeObserver | null = null;
  let scrollTop = 0;
  let viewportHeight = 0;
  let loadingMore = false;
  let requestedNodeId: number | null = null;

  $: activeView = view?.nodeId === node.id ? view : null;
  $: rows = activeView?.rows ?? [];
  $: columns = activeView?.columns ?? [];
  $: visibleStart = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  $: visibleEnd = Math.min(
    rows.length,
    Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN,
  );
  $: visibleRows = rows.slice(visibleStart, visibleEnd);
  $: columnStyle = "grid-template-columns: repeat("
    + Math.max(columns.length, 1) + ", minmax(120px, 220px));";
  $: plotRecord = { columns, rows };
  $: tensorSummary = activeView
    ? `${activeView.dtype} | ${rows.length}/${activeView.totalRows} rows | ${columns.length}/${activeView.totalColumns} columns${activeView.truncated ? " | limited" : ""}`
    : `${node.dtype} [${node.shape.join(", ")}]`;
  $: if (activeView) {
    requestedNodeId = null;
  } else if (requestedNodeId !== node.id) {
    requestedNodeId = node.id;
    void onSelectTensor(node.id);
  }

  function syncViewport() {
    if (!viewport) return;
    scrollTop = viewport.scrollTop;
    viewportHeight = viewport.clientHeight;
  }

  afterUpdate(() => {
    if (viewport !== observedViewport) {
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

  async function handleScroll() {
    syncViewport();
    if (
      !viewport
      || loadingMore
      || activeView?.phase !== "ready"
      || !activeView.hasMore
      || viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight > ROW_HEIGHT * 12
    ) return;
    loadingMore = true;
    try {
      await onLoadMore();
    } finally {
      loadingMore = false;
    }
  }

  function defaultColumnAxis(rowAxis: number) {
    return node.shape.length > 1 ? (rowAxis === 0 ? 1 : 0) : null;
  }

  function rowAxisChanged(event: Event) {
    const rowAxis = Number((event.currentTarget as HTMLSelectElement).value);
    const columnAxis = activeView?.columnAxis === rowAxis
      ? defaultColumnAxis(rowAxis)
      : activeView?.columnAxis ?? defaultColumnAxis(rowAxis);
    void onSelectAxes(node.id, rowAxis, columnAxis, activeView?.fixedIndices ?? []);
  }

  function columnAxisChanged(event: Event) {
    const columnAxis = Number((event.currentTarget as HTMLSelectElement).value);
    void onSelectAxes(
      node.id,
      activeView?.rowAxis ?? 0,
      columnAxis,
      activeView?.fixedIndices ?? [],
    );
  }

  function fixedIndexChanged(axis: number, event: Event) {
    const fixedIndices = [...(activeView?.fixedIndices ?? node.shape.map(() => 0))];
    fixedIndices[axis] = Math.max(0, Number((event.currentTarget as HTMLInputElement).value) || 0);
    void onSelectAxes(
      node.id,
      activeView?.rowAxis ?? 0,
      activeView?.columnAxis ?? defaultColumnAxis(activeView?.rowAxis ?? 0),
      fixedIndices,
    );
  }

  function bodyHeight() {
    return "height: " + Math.max(rows.length * ROW_HEIGHT, ROW_HEIGHT) + "px;";
  }

  function rowStyle(index: number) {
    return columnStyle + " transform: translateY(" + index * ROW_HEIGHT + "px);";
  }
</script>

<section class="torch-tensor-view">
  <div class="torch-tensor-toolbar">
    <div class="torch-tensor-tabs" role="tablist" aria-label="Tensor views">
      <button class:active={mode === "data"} type="button" onclick={() => mode = "data"}>Data</button>
      <button class:active={mode === "plot"} type="button" onclick={() => mode = "plot"}>Plot</button>
    </div>
    <span class="torch-tensor-summary" title={tensorSummary}>{tensorSummary}</span>
  </div>

  {#if activeView}
    <div class="torch-tensor-axes">
      <label>Row
        <select value={activeView.rowAxis} onchange={rowAxisChanged} disabled={activeView.phase === "loading"}>
          {#each node.shape as size, axis}<option value={axis}>Axis {axis} ({size})</option>{/each}
        </select>
      </label>
      {#if node.shape.length > 1}
        <label>Column
          <select value={activeView.columnAxis ?? defaultColumnAxis(activeView.rowAxis)} onchange={columnAxisChanged} disabled={activeView.phase === "loading"}>
            {#each node.shape as size, axis}
              {#if axis !== activeView.rowAxis}<option value={axis}>Axis {axis} ({size})</option>{/if}
            {/each}
          </select>
        </label>
      {/if}
      {#each node.shape as size, axis}
        {#if axis !== activeView.rowAxis && axis !== activeView.columnAxis}
          <label>Index {axis}
            <input type="number" min="0" max={Math.max(0, size - 1)} value={activeView.fixedIndices[axis] ?? 0} onchange={(event) => fixedIndexChanged(axis, event)} disabled={activeView.phase === "loading"} />
          </label>
        {/if}
      {/each}
    </div>
  {/if}

  {#if !activeView || (activeView.phase === "loading" && rows.length === 0)}
    <div class="torch-tensor-state"><span class="torch-tensor-spinner"></span></div>
  {:else if activeView.phase === "failed"}
    <div class="torch-tensor-state tensor-error">
      <p>{activeView.error}</p>
      <button type="button" onclick={() => void onSelectTensor(node.id)}><RefreshCw size={14} />Retry</button>
    </div>
  {:else if mode === "plot"}
    <ArrayPlot record={plotRecord} />
  {:else if columns.length === 0 || activeView.totalRows === 0}
    <div class="torch-tensor-state">Empty tensor</div>
  {:else}
    <div class="torch-tensor-viewport" bind:this={viewport} onscroll={handleScroll}>
      <div class="tensor-grid" style={columnStyle}>
        <div class="tensor-header tensor-row" style={columnStyle}>
          {#each columns as column}<div class="tensor-cell">{column}</div>{/each}
        </div>
        <div class="tensor-body" style={bodyHeight()}>
          {#each visibleRows as row, rowIndex (visibleStart + rowIndex)}
            <div class="tensor-row data-row" style={rowStyle(visibleStart + rowIndex)}>
              {#each columns as _, columnIndex}
                <div class="tensor-cell" title={row[columnIndex] ?? ""}>{row[columnIndex] ?? ""}</div>
              {/each}
            </div>
          {/each}
        </div>
      </div>
      {#if activeView.phase === "loading" || loadingMore}<div class="tensor-more">Loading more rows...</div>{/if}
    </div>
  {/if}
</section>

<style>
  .torch-tensor-view { display:grid; grid-template-rows:30px auto minmax(0,1fr); min-width:0; min-height:0; height:100%; border:1px solid #333; background:#1e1e1e; }
  .torch-tensor-toolbar { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:0 8px; border-bottom:1px solid #333; color:#9d9d9d; font-size:11px; }
  .torch-tensor-summary { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .torch-tensor-tabs { display:flex; gap:2px; }
  .torch-tensor-tabs button { height:23px; padding:0 8px; border:1px solid transparent; border-radius:3px; color:#999; background:transparent; cursor:pointer; }
  .torch-tensor-tabs button.active,.torch-tensor-tabs button:hover { border-color:#454545; color:#eee; background:#333; }
  .torch-tensor-axes { display:flex; flex-wrap:wrap; gap:7px 12px; padding:6px 8px; border-bottom:1px solid #333; background:#202020; }
  .torch-tensor-axes label { display:flex; align-items:center; gap:5px; color:#aaa; font-size:11px; }
  .torch-tensor-axes select,.torch-tensor-axes input { height:24px; border:1px solid #454545; border-radius:3px; color:#ddd; background:#2d2d2d; font-size:11px; }
  .torch-tensor-axes input { width:62px; padding:0 5px; }
  .torch-tensor-state { display:flex; align-items:center; justify-content:center; min-height:0; color:#999; font-size:12px; }
  .tensor-error { flex-direction:column; gap:10px; padding:16px; text-align:center; }
  .tensor-error p { margin:0; }
  .tensor-error button { display:flex; align-items:center; gap:5px; height:27px; border:1px solid #4b4b4b; border-radius:3px; color:#ddd; background:#333; }
  .torch-tensor-spinner { width:16px; height:16px; border:2px solid #555; border-top-color:#ccc; border-radius:50%; animation:spin .8s linear infinite; }
  .torch-tensor-viewport { min-width:0; min-height:0; overflow:auto; }
  .tensor-grid { position:relative; min-width:max-content; }
  .tensor-row { display:grid; height:28px; }
  .tensor-header { position:sticky; top:0; z-index:2; background:#252526; }
  .tensor-body { position:relative; }
  .data-row { position:absolute; top:0; left:0; right:0; }
  .data-row:hover { background:#2a2d2e; }
  .tensor-cell { overflow:hidden; padding:0 7px; border-right:1px solid #303030; border-bottom:1px solid #303030; color:#ccc; font:12px/28px ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace; text-overflow:ellipsis; white-space:nowrap; }
  .tensor-more { position:sticky; bottom:0; padding:4px 8px; color:#999; background:#252526; font-size:11px; }
  @keyframes spin { to { transform:rotate(360deg); } }
</style>
