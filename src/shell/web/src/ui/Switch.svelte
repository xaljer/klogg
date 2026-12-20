<script lang="ts">
  /** Accessible name; also the tooltip when set. */
  export let label = '';
  export let checked = false;
  export let disabled = false;
</script>

<input
  type="checkbox"
  class="ui-switch"
  bind:checked
  {disabled}
  aria-label={label || undefined}
  title={label || undefined}
/>
