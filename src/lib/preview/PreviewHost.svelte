<script lang="ts">
  import ImagePreview from "./image/ImagePreview.svelte";
  import ArrayPreview from "./array/ArrayPreview.svelte";
  import TorchPreview from "./torch/TorchPreview.svelte";
  import TablePreview from "./table/TablePreview.svelte";
  import type { PreviewRecord } from "./previewTypes";

  export let record: PreviewRecord | null = null;
  export let onRetry: () => void | Promise<void> = () => {};
  export let onLoadMore: () => void | Promise<void> = () => {};
  export let onSelectSheet: (sheetIndex: number) => void | Promise<void> = () => {};
  export let onSelectAxes: (
    rowAxis: number,
    columnAxis: number | null,
    fixedIndices: number[],
  ) => void | Promise<void> = () => {};
  export let onSelectTensor: (nodeId: number) => void | Promise<void> = () => {};
  export let onSelectTensorAxes: (
    nodeId: number,
    rowAxis: number,
    columnAxis: number | null,
    fixedIndices: number[],
  ) => void | Promise<void> = () => {};
  export let onLoadMoreTensor: () => void | Promise<void> = () => {};
</script>

{#if record?.kind === "image"}
  <ImagePreview {record} {onRetry} />
{:else if record?.kind === "table"}
  <TablePreview {record} {onRetry} {onLoadMore} {onSelectSheet} />
{:else if record?.kind === "array"}
  <ArrayPreview {record} {onRetry} {onLoadMore} {onSelectAxes} />
{:else if record?.kind === "torch"}
  <TorchPreview
    {record}
    {onRetry}
    {onSelectTensor}
    {onSelectTensorAxes}
    {onLoadMoreTensor}
  />
{:else}
  <div class="preview-empty">Preview unavailable</div>
{/if}

<style>
  .preview-empty {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    color: #9d9d9d;
    background: #1e1e1e;
  }
</style>
