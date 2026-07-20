<script lang="ts">
  import type { StatusBarState } from "./statusBarModel";

  export let state: StatusBarState;
</script>

<footer class="statusbar">
  <span>{state.hostText}</span>
  <span>{state.pathText}</span>
  <span>{state.metaText}</span>
  <span>{state.statusText}</span>
</footer>
