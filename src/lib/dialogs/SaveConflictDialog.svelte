<script lang="ts">
  import type { SaveConflictDetails, RemoteMetadata } from "../api";
  import { formatBytes, formatMetadataTime } from "../format";
  import type { SaveConflictChoice } from "./types";

  export let filePath = "";
  export let message = "";
  export let details: SaveConflictDetails | null = null;
  export let onAnswer: (choice: SaveConflictChoice) => void = () => {};

  function metadataSize(metadata: RemoteMetadata) {
    return formatBytes(metadata.size);
  }

  function metadataMtime(metadata: RemoteMetadata) {
    return formatMetadataTime(metadata.mtimeMs);
  }
</script>

<section class="modal-backdrop" aria-label="Save conflict dialog">
  <div class="dirty-dialog" role="dialog" aria-modal="true" aria-labelledby="conflict-dialog-title">
    <h2 id="conflict-dialog-title">Remote file changed</h2>
    <p>
      <span>{filePath}</span> changed on the remote host since it was opened.
    </p>
    <p class="dialog-detail">{message}</p>
    {#if details}
      <div class="conflict-metadata" aria-label="Save conflict metadata">
        <div class="conflict-metadata-row">
          <span class="conflict-metadata-label">Opened</span>
          <span>{metadataSize(details.expectedMetadata)}</span>
          <span>{metadataMtime(details.expectedMetadata)}</span>
        </div>
        <div class="conflict-metadata-row">
          <span class="conflict-metadata-label">Remote</span>
          <span>{metadataSize(details.currentMetadata)}</span>
          <span>{metadataMtime(details.currentMetadata)}</span>
        </div>
      </div>
    {/if}
    <div class="dialog-actions">
      <button class="dialog-button" type="button" onclick={() => onAnswer("cancel")}>
        Cancel
      </button>
      <button class="dialog-button primary" type="button" onclick={() => onAnswer("reload")}>
        Reload
      </button>
      <button class="dialog-button danger" type="button" onclick={() => onAnswer("overwrite")}>
        Overwrite
      </button>
    </div>
  </div>
</section>
