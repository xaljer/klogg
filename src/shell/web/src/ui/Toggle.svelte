<script lang="ts">
  import { createEventDispatcher } from 'svelte';

  /** Accessible name; also the tooltip. */
  export let label: string;
  export let pressed = false;
  export let disabled = false;
  let className = '';
  export { className as class };

  const dispatch = createEventDispatcher<{ change: boolean }>();
</script>

<label
  class="ui-toggle {className}"
  class:ui-toggle--on={pressed}
  class:ui-toggle--disabled={disabled}
  class:active={pressed}
  title={label}
>
  <input
    type="checkbox"
    checked={pressed}
    {disabled}
    aria-label={label}
    on:change={(event) => dispatch('change', event.currentTarget.checked)}
  />
  <slot />
</label>
