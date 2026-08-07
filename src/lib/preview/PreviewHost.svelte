<script lang="ts">
  import ImagePreview from "./image/ImagePreview.svelte";
  import type { PreviewRecord } from "./previewTypes";

  export let record: PreviewRecord | null = null;
  export let onRetry: () => void | Promise<void> = () => {};
</script>

{#if record?.kind === "image"}
  <ImagePreview {record} {onRetry} />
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
