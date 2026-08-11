<script lang="ts">
  import { Braces, RefreshCw } from "lucide-svelte";
  import { formatBytes } from "../../shared/format";
  import type { TorchPreviewRecord } from "../previewTypes";
  import TorchValueViewer from "./TorchValueViewer.svelte";

  export let record: TorchPreviewRecord;
  export let onRetry: () => void | Promise<void> = () => {};
  export let onSelectTensor: (nodeId: number) => void | Promise<void> = () => {};
  export let onSelectTensorAxes: (
    nodeId: number,
    rowAxis: number,
    columnAxis: number | null,
    fixedIndices: number[],
  ) => void | Promise<void> = () => {};
  export let onLoadMoreTensor: () => void | Promise<void> = () => {};
</script>

<section class="torch-preview" aria-label="PyTorch dictionary preview">
  <header class="torch-preview-toolbar">
    <div class="torch-preview-heading">
      <Braces size={16} />
      <span>{record.path.split("/").at(-1) ?? record.path}</span>
    </div>
    <span class="torch-preview-meta">
      {formatBytes(record.metadata.size)}
      {#if record.storageCount > 0}| {record.storageCount.toLocaleString()} tensor storages{/if}
    </span>
  </header>

  {#if record.phase === "failed"}
    <div class="torch-preview-state torch-preview-error">
      <p>{record.error}</p>
      <button type="button" onclick={() => void onRetry()}><RefreshCw size={15} /><span>Retry</span></button>
    </div>
  {:else if record.phase === "loading"}
    <div class="torch-preview-state"><span class="torch-preview-spinner"></span></div>
  {:else if record.valueNodes.length > 0}
    <TorchValueViewer
      nodes={record.valueNodes}
      path={record.path}
      truncated={record.valueTruncated}
      tensorView={record.tensorView}
      {onSelectTensor}
      {onSelectTensorAxes}
      {onLoadMoreTensor}
    />
  {:else}
    <div class="torch-preview-state torch-preview-unavailable">
      <Braces size={22} />
      <strong>Dictionary preview unavailable</strong>
      <p>{record.valueError || record.message}</p>
    </div>
  {/if}
</section>

<style>
  .torch-preview { display:grid; grid-template-rows:34px minmax(0,1fr); width:100%; height:100%; min-width:0; min-height:0; color:#d4d4d4; background:#1e1e1e; }
  .torch-preview-toolbar { display:flex; align-items:center; justify-content:space-between; gap:12px; min-width:0; padding:0 10px; border-bottom:1px solid #333; background:#252526; }
  .torch-preview-heading { display:flex; align-items:center; gap:7px; min-width:0; }
  .torch-preview-heading span,.torch-preview-meta { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .torch-preview-meta { color:#9d9d9d; font-size:11px; }
  .torch-preview-state { display:flex; align-items:center; justify-content:center; min-height:0; color:#9d9d9d; }
  .torch-preview-error,.torch-preview-unavailable { flex-direction:column; gap:10px; padding:24px; text-align:center; }
  .torch-preview-error p,.torch-preview-unavailable p { max-width:720px; margin:0; }
  .torch-preview-unavailable strong { color:#d4d4d4; font-weight:500; }
  .torch-preview-error button { display:inline-flex; align-items:center; gap:6px; height:28px; padding:0 10px; border:1px solid #4b4b4b; border-radius:3px; color:#d4d4d4; background:#333; cursor:pointer; }
  .torch-preview-spinner { width:18px; height:18px; border:2px solid #555; border-top-color:#ccc; border-radius:50%; animation:torch-preview-spin .8s linear infinite; }
  @keyframes torch-preview-spin { to { transform:rotate(360deg); } }
</style>
