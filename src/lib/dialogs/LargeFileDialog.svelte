<script lang="ts">
  import type { LargeFileChoice } from "./types";

  export let filePath = "";
  export let sizeLabel = "";
  export let onAnswer: (choice: LargeFileChoice) => void = () => {};
</script>

<section class="modal-backdrop" aria-label="Large file dialog">
  <div class="dirty-dialog" role="dialog" aria-modal="true" aria-labelledby="large-file-dialog-title">
    <h2 id="large-file-dialog-title">Large file</h2>
    <p>
      <span>{filePath}</span>
      is {sizeLabel}.
    </p>
    <p class="dialog-detail">
      Large remote files can take longer to transfer and render.
    </p>
    <div class="dialog-actions">
      <button class="dialog-button" type="button" onclick={() => onAnswer("cancel")}>
        Cancel
      </button>
      <button class="dialog-button" type="button" onclick={() => onAnswer("edit")}>
        Edit Anyway
      </button>
      <button class="dialog-button primary" type="button" onclick={() => onAnswer("view")}>
        View
      </button>
    </div>
  </div>
</section>
