<script lang="ts">
  import type { DirtyChoice } from "./types";

  export let filePath = "";
  export let actionLabel = "";
  export let onAnswer: (choice: DirtyChoice) => void = () => {};
</script>

<section class="modal-backdrop" aria-label="Unsaved changes dialog">
  <div class="dirty-dialog" role="dialog" aria-modal="true" aria-labelledby="dirty-dialog-title">
    <h2 id="dirty-dialog-title">Unsaved changes</h2>
    <p>Save changes to <span>{filePath}</span> before {actionLabel}?</p>
    <div class="dialog-actions">
      <button class="dialog-button" type="button" onclick={() => onAnswer("cancel")}>
        Cancel
      </button>
      <button class="dialog-button" type="button" onclick={() => onAnswer("discard")}>
        Don't Save
      </button>
      <button class="dialog-button primary" type="button" onclick={() => onAnswer("save")}>
        Save
      </button>
    </div>
  </div>
</section>
