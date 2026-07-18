<script lang="ts">
  import type { SaveConflictChoice } from "./types";

  export let filePath = "";
  export let message = "";
  export let onAnswer: (choice: SaveConflictChoice) => void = () => {};
</script>

<section class="modal-backdrop" aria-label="Save conflict dialog">
  <div class="dirty-dialog" role="dialog" aria-modal="true" aria-labelledby="conflict-dialog-title">
    <h2 id="conflict-dialog-title">Remote file changed</h2>
    <p>
      <span>{filePath}</span> changed on the remote host since it was opened.
    </p>
    <p class="dialog-detail">{message}</p>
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
