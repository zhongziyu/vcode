<script lang="ts">
  export let value = "";
  export let disabled = true;
  export let onChange: (value: string) => void = () => {};
  export let onSubmit: () => void | Promise<void> = () => {};

  async function submit() {
    if (disabled || !value.trim()) {
      return;
    }

    await onSubmit();
  }
</script>

<form
  class="agent-composer"
  onsubmit={(event) => {
    event.preventDefault();
    void submit();
  }}
>
  <textarea
    value={value}
    placeholder="Codex prompt"
    rows="3"
    disabled={disabled}
    oninput={(event) => onChange(event.currentTarget.value)}
  ></textarea>
  <button type="submit" disabled={disabled || !value.trim()}>Send</button>
</form>
